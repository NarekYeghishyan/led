/**
 * Products of the site on the marketplace OnlineAjurd: everything that is for sale here is an item there; after the first load only changes are sent.
 * Admin «OnlineAjurd» (/admin/onlineajurd, super admin). Requests and limits: onlineajurd-api.ts, texts and specs: onlineajurd-map.ts, README "OnlineAjurd".
 *
 * A round every minute, at most 50 seconds long, compares our products with what we sent before (table oa_items):
 *  1. pickup codes of buyers: a piece with an open code is kept aside, so it comes off the number we show there (stockOf)
 *  2. every 5 minutes, in every round while an item waits for approval there: which of our items changed over there? (somebody approved, edited,
 *     removed, rejected or blocked one)
 *  3. price and stock → photos → texts and specs → new products (draft, photos, publish: 3 requests each)
 *  4. one item is read in full and compared (each about once a day): edits made there are undone, LED is the source
 * Not for sale here any more (hidden, out of the price list, without a photo): stock 0 at once, which takes it out of their lists, and removed after
 * 24 hours. Out of stock in Access: stock 0 and it stays.
 *
 * Nothing gets lost when something breaks in the middle: every step is saved, the next round goes on. Creating has an idempotency key; for the rest the
 * item is read first when an answer was lost. Row.error = what they answered to a step: a refusal isn't repeated until our data change, a failure on
 * their side is tried again later. Row.hold = somebody removed, rejected or blocked the item there: we leave it alone. "Send again" lifts both.
 * Modes (app_settings 'onlineajurd'): off | first (5 products to look at before the rest) | all | clear (take everything down, then off).
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { BadRequestException, BeforeApplicationShutdown, Body as ReqBody, Controller, Get, Injectable, Logger, NotFoundException, OnApplicationBootstrap, Param, ParseIntPipe, Post, Query, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { OaApi, type OaCategory, type OaCode, OaError, oaKey, type OaShop, oaSite, OaStop, type OaView } from './onlineajurd-api';
import { type Body, itemOf, MAX_PHOTOS, MAX_STOCK, type OaSpec, type Out, placeOf, type Source } from './onlineajurd-map';
import { CASH_MAX } from './orders';
import { MEDIA_DIR, MEDIA_URL } from './photos';
import { OFFERED, OLD_PRICE, SITE_PRICE } from './price';
import { creditMin } from './site-blocks';
import { loadSpecEdits } from './spec-edits';
import { specsOf } from './specs';
import { brandOf } from './storefront';
import { TelegramService } from './telegram';
import { categoryWarranties } from './warranty';

type Mode = 'off' | 'first' | 'all' | 'clear';
interface Settings { mode: Mode; /** where "Continue" goes back to */ was?: Mode; /** Access codes of the trial products */ first?: number[] }
type Part = 'price' | 'photos' | 'text' | 'new';
/** What they answered to a step with this data (hash). retry = try again then (ms); null = a refusal. */
interface Trouble { code: string; fields: Record<string, string>; hash: string; tries: number; retry: number | null }
/** Values we only compare: numbers as they are, everything longer as a short hash. */
type Marks = Record<string, string | number | boolean | null>;
interface Row {
  product_id: number; lot_id: number | null; gen: number; step: 'draft' | 'live'; status: string | null; url: string | null; stock: number | null;
  sent: Marks; seen: Marks; photos: { src: string; id: number }[]; there: number[]; pending: string[]; bad_photos: string[];
  hold: 'removed' | 'rejected' | 'blocked' | null; error: Partial<Record<Part, Trouble>>; gone_since: Date | null; checked_at: Date | null; sent_at: Date | null;
}
/** Why a product isn't sent. ru / en = the name of the missing spec. */
interface Why { k: 'hidden' | 'photo' | 'category' | 'skip' | 'spec'; ru?: string; en?: string }
interface Mine {
  id: number; code: number; name: string; price: number; old: number | null; stock: number; photos: string[]; section: string;
  offered: boolean; /** must not be on sale there */ gone: boolean; why: Why[]; src: Source; cat: OaCategory | null;
}
interface State { s: string; why?: Why[]; trouble?: Omit<Trouble, 'hash' | 'tries'> }

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, EVERY = Number(process.env.OA_EVERY_MS) || MIN; // OA_EVERY_MS: tests only
const LOCK = 74_402;
const LIVE = ['moderation', 'on_sale', 'sold_out'], KNOWN = ['draft', ...LIVE, 'sale_ended', 'suspended'];
/** A new shop's first items are looked at by a person; no more than this many wait for it at once. */
const APPROVALS = 5;
const TEXT = ['title', 'description', 'categoryId', 'specs', 'specValues', 'condition', 'pickupMethods', 'paymentMethods', 'saleHold', 'codeValidHours'] as const;
const FIELDS: readonly string[] = ['startPrice', 'oldPrice', ...TEXT];
/** "No" because the item is not as we remember it */
const stale = (e: OaError) => e.status === 404 || e.status === 409 || ['PHOTO_ORDER', 'TOO_MANY_PHOTOS', 'PHOTOS_REQUIRED'].includes(e.code);
const OWN_PHOTO = new RegExp(`^${MEDIA_URL}/(products/\\d+/[0-9a-f]{8,40}\\.(jpg|png|webp))$`);
const TYPE: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** the same data gives the same text, whatever the order of the keys */
const canon = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? 'null';
const hashOf = (v: unknown) => createHash('sha1').update(canon(v)).digest('hex').slice(0, 16);
const mark = (v: unknown) => (v === undefined || v === null ? null : typeof v === 'object' || typeof v === 'string' ? hashOf(v) : (v as number | boolean));
const textChanges = (want: Body, r: Row): Record<string, unknown> => Object.fromEntries(TEXT.filter((k) => r.sent[k] !== mark(want[k])).map((k) => [k, want[k]]));
/** always both: their old price must stay above the price */
const priceChanges = (want: { price: number; old: number | null }, r: Row) => (r.sent.startPrice === want.price && r.sent.oldPrice === want.old ? {} : { startPrice: want.price, oldPrice: want.old });
const some = (o: object) => Object.keys(o).length > 0;
/** a person there has to approve it first */
const unapproved = (r: Row) => r.status === 'moderation' && !r.hold;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class OnlineAjurdService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private log = new Logger('OnlineAjurd');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private again = false; // asked for a round while one was running
  private asked = 0; // somebody in the admin waits for the running round to stop: no new one before that
  private api = new OaApi();
  private tree: OaCategory[] = [];
  private cats = new Map<string, OaCategory>(); // the ones an item can be in, by slug
  private catsAt = 0;
  private forms = new Map<string, { at: number; list: OaSpec[] }>(); // their specs of a category
  private shop: OaShop | null = null;
  private shopAt = 0;
  private listAt = 0;
  private fullAt = 0;
  private failed = 0; // failures in a row
  private noFile = new Set<string>(); // told in the log already
  private quiet = new Set<number>(); // came together with many other new products: buyers there get no message about each of them
  private perItem = 2000; // milliseconds a new product takes, as measured lately
  private pausedUntil = 0;
  private doneAt = Date.now(); // the last round without trouble
  private link: { ok: boolean; why: '' | OaStop['why']; text: string; until: number } = { ok: true, why: '', text: '', until: 0 };
  constructor(@InjectDataSource() private ds: DataSource, private telegram: TelegramService) {}

  onApplicationBootstrap() { if (oaKey()) this.timer = setInterval(() => this.kick(), EVERY); }
  /** The answer to the last request is still written down. */
  async beforeApplicationShutdown() {
    this.api.closing = true;
    if (this.timer) clearInterval(this.timer);
    for (let i = 0; this.busy && i < 70; i++) await pause(100);
  }
  private kick(what?: 'forms') { void this.tick(what).catch((e) => this.log.error((e as Error).stack || e)); }

  private async settings(): Promise<Settings> {
    const [r] = await this.ds.query(`SELECT data FROM app_settings WHERE key = 'onlineajurd'`);
    return { mode: 'off', ...(r?.data as Partial<Settings>) };
  }
  private async save(s: Settings, by: string) {
    const before = (await this.settings()).mode;
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('onlineajurd', $1, now(), $2)
      ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = now(), updated_by = $2`, [JSON.stringify(s), by]);
    await this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('settings', 'updated', 'OnlineAjurd', $1)`, [JSON.stringify({ mode: [before, s.mode], by: [null, by] })]);
  }

  // ------------------------------------------------------------------ the round

  /** forms / categories = only read what the admin page needs */
  private async tick(what: 'round' | 'forms' | 'categories' = 'round') {
    if (!oaKey() || this.api.closing || Date.now() < this.pausedUntil) return;
    if (this.busy || this.asked) { this.again ||= what === 'round'; return; }
    this.busy = true;
    const lock = this.ds.createQueryRunner(); // while the site is being updated two copies of this program may run for a moment
    try {
      const set = await this.settings();
      if (what === 'round' && set.mode === 'off') return;
      await lock.connect();
      if (!(await lock.query(`SELECT pg_try_advisory_lock(${LOCK}) AS ok`))[0].ok) return;
      try {
        this.api.until = Date.now() + 50_000;
        await this.prepare();
        if (what === 'forms') { for (const m of (await this.mine(await this.rows())).values()) if (!m.gone) await this.item(m, true); }
        if (what === 'round') { await (set.mode === 'clear' ? this.clear(set) : this.round(set)); await this.tell(); }
        this.works();
      } finally { await lock.query(`SELECT pg_advisory_unlock(${LOCK})`); }
    } catch (e) { this.stopped(e); } finally {
      await lock.release();
      this.busy = false;
      if (this.again) { this.again = false; this.kick(); }
    }
  }
  private works() { this.failed = 0; this.doneAt = Date.now(); this.link = { ok: true, why: '', text: '', until: 0 }; }
  private stopped(e: unknown) {
    const stop = e instanceof OaStop ? e : new OaStop(e instanceof OaError ? 'down' : 'bug', (e as Error).message);
    if (stop.why === 'time') return this.works(); // the round is over, the next one goes on
    if (stop.why === 'bug') this.log.error((e as Error).stack || stop.message); else this.log.warn(`${stop.why}: ${stop.message}`);
    this.failed = 0;
    if (stop.why === 'limit') this.shopAt = 0; // perhaps the shop's limit is lower now: read it again
    // 20 wrong keys close their door for 15 minutes; the wait for a new day may end sooner than they say
    this.pausedUntil = Date.now() + (stop.why === 'limit' ? Math.min(stop.seconds * 1000, HOUR / 2) : stop.why === 'key' ? 10 * EVERY : 0);
    this.link = { ok: false, why: stop.why, text: stop.message, until: this.pausedUntil };
  }

  /** The shop's limits and their categories. The specs of a category are read when a product needs them (item). */
  private async prepare() {
    if (Date.now() - this.shopAt > 30 * MIN) { this.shop = await this.api.shop(); this.api.pace.set(this.shop.limits); this.shopAt = Date.now(); }
    if (Date.now() - this.catsAt > DAY) {
      this.tree = await this.api.categories(); this.catsAt = Date.now();
      const parents = new Set(this.tree.map((c) => c.parentId));
      this.cats = new Map(this.tree.filter((c) => !parents.has(c.id)).map((c) => [c.slug, c]));
    }
  }

  private async round(set: Settings) {
    const rows = await this.rows();
    for (const id of await this.readCodes()) { const r = rows.get(id); if (r?.lot_id && r.step === 'live') await this.look(r); }
    if (Date.now() - this.listAt > 5 * EVERY || [...rows.values()].some(unapproved)) await this.readList(rows);
    const mine = await this.mine(rows), items = [...rows.values()].filter((r) => r.lot_id && !r.hold);
    for (const r of items) await this.money(r, mine.get(r.product_id));
    if (this.api.pace.scarce()) return; // everything below can wait
    const shown = items.map((r) => ({ r, m: mine.get(r.product_id)! })).filter(({ r, m }) => r.lot_id && r.step === 'live' && !r.hold && m && !m.gone && m.stock > 0);
    for (const { r, m } of shown) await this.part(r, 'photos', m.photos, () => this.photos(r, m.photos));
    for (const { r, m } of shown) {
      const item = await this.item(m, true), patch = item && !item.missing.length ? textChanges(item.body, r) : {};
      if (some(patch)) await this.part(r, 'text', patch, () => this.change(r, patch));
    }
    const todo = this.next(mine, rows, set);
    if (todo.length > 20) for (const m of todo) this.quiet.add(m.id);
    for (const m of todo) {
      if ([...rows.values()].filter(unapproved).length >= APPROVALS) break;
      const item = await this.item(m, true);
      if (item && !item.missing.length) await this.fresh(m, item.body, rows);
    }
    const old = [...rows.values()].filter((r) => r.lot_id && r.step === 'live' && !r.hold && r.stock).sort((a, b) => Number(a.checked_at) - Number(b.checked_at))[0];
    if (old && Date.now() - Number(old.checked_at) > 20 * HOUR) await this.look(old);
  }

  /** Products to be added, the ones already begun first. */
  private next(mine: Map<number, Mine>, rows: Map<number, Row>, set: Settings): Mine[] {
    const first = new Set(set.first || []), begun = (m: Mine) => (rows.get(m.id)?.lot_id ? 0 : 1);
    return [...mine.values()].filter((m) => {
      const r = rows.get(m.id);
      return !m.why.length && m.stock > 0 && (set.mode === 'all' || first.has(m.code)) && r?.step !== 'live' && !r?.hold;
    }).sort((a, b) => begun(a) - begun(b) || a.id - b.id);
  }

  // ------------------------------------------------------------------ our side

  /** Every product that is for sale here or was ever sent, without asking them anything. */
  private async mine(rows: Map<number, Row>): Promise<Map<number, Mine>> {
    await loadSpecEdits(this.ds);
    const list: { id: number; code: number; name: string; images: string[] | null; qty: number; price: string | null; old: string | null; warranty: number | null; offered: boolean; hy: string | null }[] = await this.ds.query(`
      SELECT p.id, p.external_id AS code, p.name, p.images, FLOOR(p.quantity)::int AS qty, ${SITE_PRICE} AS price, ${OLD_PRICE} AS old, p.warranty, COALESCE(${OFFERED}, false) AS offered, NULLIF(TRIM(m.data->>'Марка2'), '') AS hy
        FROM products p LEFT JOIN mirror_rows m ON m.tbl = 'Товары' AND m.key = p.external_id::text AND m.deleted_at IS NULL
       WHERE (${OFFERED} AND p.quantity > 0) OR p.id = ANY($1::int[]) ORDER BY p.id`, [[...rows.keys()]]);
    const ids = list.map((p) => p.id), terms = await categoryWarranties(this.ds, ids), min = await creditMin(this.ds), codes = await this.codes();
    const cats = new Map((await this.ds.query(`SELECT id, parent_id, slug, oa_slug FROM site_categories`) as { id: number; parent_id: number | null; slug: string; oa_slug: string | null }[]).map((c) => [c.id, c]));
    const up = (id: number) => { const l = []; for (let c = cats.get(id); c && l.length < 5; c = c.parent_id ? cats.get(c.parent_id) : undefined) l.push(c); return l; };
    const placed = new Map<number, ReturnType<typeof up>[]>();
    for (const x of await this.ds.query(`SELECT product_id AS p, site_category_id AS c FROM product_site_categories WHERE product_id = ANY($1::int[])
      ORDER BY CASE source WHEN 'manual' THEN 0 WHEN 'rule' THEN 1 ELSE 2 END, site_category_id`, [ids]) as { p: number; c: number }[]) placed.set(x.p, [...(placed.get(x.p) || []), up(x.c)]);
    const out = new Map<number, Mine>();
    for (const p of list) {
      const chains = (placed.get(p.id) || []).sort((a, b) => b.length - a.length); // the deepest category first
      const slug = chains.map((l) => l.find((c) => c.oa_slug)?.oa_slug).find(Boolean) || null;
      const bad = rows.get(p.id)?.bad_photos || [], photos = (p.images || []).filter((x) => OWN_PHOTO.test(x) && !bad.includes(x)).slice(0, MAX_PHOTOS), why: Why[] = [];
      if (!p.offered) why.push({ k: 'hidden' });
      if (slug === '-') why.push({ k: 'skip' });
      if (!photos.length) why.push({ k: 'photo' });
      const gone = why.length > 0, price = Number(p.price), old = Number(p.old) > price ? Number(p.old) : null, stock = stockOf(p.qty, codes.get(p.id) || []);
      const src: Source = {
        code: p.code, name: p.name, nameHy: p.hy, brand: brandOf(p.name), specs: specsOf(p.name), path: chains.map((l) => l.map((c) => c.slug).reverse().join('/')).join(' '),
        price, old, stock, warranty: p.warranty ?? terms.get(p.id)?.months ?? null, credit: price >= min, cash: price <= CASH_MAX,
      };
      const cat = (slug && this.cats.get(placeOf(slug, src))) || null;
      if (!cat && slug !== '-' && this.cats.size) why.push({ k: 'category' });
      out.set(p.id, { id: p.id, code: p.code, name: p.name, price, old, stock, photos, section: chains[0]?.at(-1)?.slug || '', offered: p.offered, gone, why, src, cat });
    }
    return out;
  }
  /** The product as an item for them. `ask` = read their form of this category if we don't have it; otherwise null then. */
  private async item(m: Mine, ask: boolean): Promise<Out | null> {
    if (!m.cat) return null;
    let form = this.forms.get(m.cat.slug);
    if (ask && (!form || Date.now() - form.at > DAY)) {
      try { form = { at: Date.now(), list: await this.api.specs(m.cat.id) }; this.forms.set(m.cat.slug, form); } catch (e) {
        if (!(e instanceof OaError) || e.status < 400 || e.status >= 500) throw e;
        this.catsAt = 0; return null; // the category is gone: read the list again
      }
    }
    return form ? itemOf(m.src, m.cat.id, form.list) : null;
  }

  /** Codes that count for the stock: open ones and the ones handed over in the last 24 hours. */
  private async codes() {
    const out = new Map<number, Code[]>();
    for (const c of await this.ds.query(`SELECT product_id, status, base_qty FROM oa_codes WHERE product_id IS NOT NULL AND reserved
      AND (status = 'active' OR (status = 'issued' AND closed_at > now() - interval '24 hours'))`) as (Code & { product_id: number })[]) out.set(c.product_id, [...(out.get(c.product_id) || []), c]);
    return out;
  }

  private async rows(): Promise<Map<number, Row>> {
    return new Map((await this.ds.query(`SELECT * FROM oa_items ORDER BY product_id`) as Row[]).map((r) => [r.product_id, { ...r, error: r.error || {} }]));
  }
  private async keep(r: Row) {
    await this.ds.query(`UPDATE oa_items SET lot_id = $2, gen = $3, step = $4, status = $5, url = $6, stock = $7, sent = $8, seen = $9, photos = $10, there = $11, pending = $12, bad_photos = $13,
      hold = $14, error = $15, gone_since = $16, checked_at = $17, sent_at = $18 WHERE product_id = $1`,
      [r.product_id, r.lot_id, r.gen, r.step, r.status, r.url, r.stock, JSON.stringify(r.sent), JSON.stringify(r.seen), JSON.stringify(r.photos), r.there, r.pending, r.bad_photos,
        r.hold, some(r.error) ? JSON.stringify(r.error) : null, r.gone_since, r.checked_at, r.sent_at]);
  }

  // ------------------------------------------------------------------ their side

  /** Takes over what they answered. `wrote` = the fields we just sent; another field that isn't as before was changed there → it will be sent again. */
  private saw(r: Row, v: OaView, wrote: readonly string[] = []) {
    r.status = v.status; r.stock = v.stock; r.url = v.url;
    for (const f of FIELDS) if (f in v) {
      const m = mark(v[f]);
      if (wrote.includes(f)) r.seen[f] = m; else if (f in r.seen && r.seen[f] !== m) delete r.sent[f];
    }
    if (v.photos) {
      const ids = v.photos.map((p) => p.id), fresh = ids.filter((id) => !r.there.includes(id));
      // an upload keeps our order; after a lost answer this is how we know which photo is which
      fresh.slice(0, r.pending.length).forEach((id, i) => r.photos.push({ src: r.pending[i], id }));
      r.pending = []; r.there = ids; r.photos = r.photos.filter((p) => ids.includes(p.id));
    }
    if (LIVE.includes(v.status)) { r.step = 'live'; delete r.error.new; } // also when the answer to "publish" got lost
    r.hold = LIVE.includes(v.status) ? null : v.status === 'suspended' ? 'blocked' : v.status === 'draft' ? (r.step === 'live' ? 'rejected' : null) : 'removed';
  }
  /** Reads one item in full. */
  private async look(r: Row) {
    try { this.saw(r, await this.api.item(r.lot_id!)); } catch (e) {
      if (!(e instanceof OaError) || e.status !== 404) throw e;
      r.hold = 'removed'; r.status = 'deleted';
    }
    r.checked_at = new Date(); await this.keep(r);
  }

  /**
   * What changed over there since the last time, once a day the whole list: an item missing in it is looked at. An item we don't know that has the code
   * of a product is taken over (the answer to "create" got lost, or our database came back from a copy).
   */
  private async readList(rows: Map<number, Row>) {
    const now = Date.now(), whole = now - this.fullAt > DAY, byLot = new Map([...rows.values()].filter((r) => r.lot_id).map((r) => [r.lot_id, r]));
    const list = await this.api.list<OaView>(whole ? `/sales?status=${KNOWN.join(',')}` : `/sales?updatedSince=${new Date(this.listAt - MIN).toISOString()}`);
    for (const v of list) {
      const r = byLot.get(v.id), before = r && canon(r);
      if (r) { this.saw(r, v); if (canon(r) !== before) await this.keep(r); }
    }
    if (whole) { const ids = new Set(list.map((v) => v.id)); for (const r of byLot.values()) if (!r.hold && !ids.has(r.lot_id!)) await this.look(r); }
    const lost = list.filter((v) => !byLot.has(v.id) && KNOWN.includes(v.status) && /^\d{1,9}$/.test(v.externalId || ''));
    const products = new Map(lost.length ? (await this.ds.query(`SELECT id, external_id AS code FROM products WHERE external_id = ANY($1::int[])`, [lost.map((v) => Number(v.externalId))]) as { id: number; code: number }[]).map((p) => [String(p.code), p.id]) : []);
    for (const v of lost) {
      const id = products.get(v.externalId!);
      if (id && !rows.get(id)?.lot_id) { const r = await this.row(id, rows); r.lot_id = v.id; await this.look(r); }
    }
    this.listAt = now; if (whole) this.fullAt = now;
  }

  /** Pickup codes. Returns the products whose codes changed: their number of pieces over there has changed too. */
  private async readCodes(): Promise<Set<number>> {
    const moved = new Set<number>();
    const got = new Map((await this.api.list<OaCode>(`/vouchers?status=active,issued&since=${new Date(Date.now() - 4 * DAY).toISOString()}`)).map((c) => [c.code, c])); // a code works 72 hours at most
    const known = new Map((await this.ds.query(`SELECT code, status, product_id FROM oa_codes WHERE status = 'active' OR created_at > now() - interval '5 days'`) as { code: string; status: string; product_id: number | null }[]).map((c) => [c.code, c]));
    for (const c of got.values()) {
      if (known.get(c.code)?.status === c.status) continue;
      const [x] = await this.ds.query(`INSERT INTO oa_codes (code, product_id, lot_id, title, status, amount, reserved, valid_until, created_at, closed_at, base_qty)
        SELECT $1, p.id, $2, $3, $4, $5, $6, $7, $8, $9, p.quantity FROM (SELECT 1) one LEFT JOIN products p ON p.external_id = $10
        ON CONFLICT (code) DO UPDATE SET status = $4, valid_until = $7, closed_at = $9 RETURNING product_id`,
        [c.code, c.lot.id, c.lot.title, c.status, Math.round(c.amount), c.reserved, c.validUntil, c.createdAt, c.status === 'active' ? null : c.closedAt || new Date(), /^\d{1,9}$/.test(c.lot.externalId || '') ? Number(c.lot.externalId) : null]);
      if (x?.product_id) moved.add(x.product_id);
    }
    // neither open nor handed over: it ran out or was cancelled, and they have put the piece back themselves
    for (const [code, k] of known) if (k.status === 'active' && !got.has(code)) {
      await this.ds.query(`UPDATE oa_codes SET status = 'closed', closed_at = now() WHERE code = $1`, [code]);
      if (k.product_id) moved.add(k.product_id);
    }
    return moved;
  }
  /** New purchases for the staff chats; not delivered → again in the next round, for a day. */
  private async tell() {
    for (const c of await this.ds.query(`SELECT c.code, c.title, c.amount, c.valid_until AS until, c.status, c.created_at AS at, p.external_id AS article FROM oa_codes c LEFT JOIN products p ON p.id = c.product_id
      WHERE NOT c.told ORDER BY c.created_at`) as { code: string; title: string; amount: number; until: Date | null; status: string; at: Date; article: number | null }[]) {
      if (c.status !== 'active' || Date.now() - Number(c.at) > DAY || await this.telegram.marketSale(c)) await this.ds.query(`UPDATE oa_codes SET told = true WHERE code = $1`, [c.code]);
    }
  }

  // ------------------------------------------------------------------ sending

  /** One step with one item. What they answer when it doesn't work is written down in r.error (see the top); three failures in a row = they are down. */
  private async part(r: Row, part: Part, data: unknown, run: () => Promise<void>) {
    const hash = hashOf(data), old = r.error[part]?.hash === hash ? r.error[part] : undefined;
    if (r.hold || (old && (!old.retry || old.retry > Date.now()))) return;
    try {
      await run();
      this.failed = 0;
      if (r.error[part]) { delete r.error[part]; await this.keep(r); }
    } catch (e) {
      if (!(e instanceof OaError)) throw e;
      this.log.warn(`product ${r.product_id}, item ${r.lot_id ?? '-'}, ${part}: ${e.message}`);
      const t: Trouble = { code: e.code, fields: e.fields, hash, tries: (old?.tries || 0) + 1, retry: null }, theirs = !e.status || e.status >= 500;
      if (theirs) t.retry = Date.now() + Math.min(6 * HOUR, 2 ** t.tries * EVERY);
      else if (stale(e) && t.tries < 4) { t.retry = Date.now() + EVERY; if (r.lot_id) await this.look(r); }
      else if (Object.keys(e.fields).some((f) => f.startsWith('spec_') || f === 'categoryId')) { this.forms.clear(); this.catsAt = 0; } // their forms have changed: read them again
      if (part === 'new' && r.step === 'live') delete r.error.new; else r.error[part] = t; // live: published after all
      await this.keep(r);
      if (theirs && ++this.failed >= 3) throw new OaStop('down', e.message);
    }
  }
  private async change(r: Row, patch: Record<string, unknown>) {
    const v = await this.api.change(r.lot_id!, patch);
    for (const k of Object.keys(patch)) r.sent[k] = mark(patch[k]);
    r.sent_at = new Date(); this.saw(r, v, Object.keys(patch)); await this.keep(r);
  }

  /** Price and pieces, and an item that must not be there any more. */
  private async money(r: Row, m: Mine | undefined) {
    const gone = !m || m.gone;
    if (gone !== !!r.gone_since) { r.gone_since = gone ? new Date() : null; await this.keep(r); }
    if (gone && Date.now() - Number(r.gone_since) > DAY) return this.part(r, 'price', 'remove', () => this.takeDown(r));
    if (r.step !== 'live') return;
    const stock = gone ? 0 : m.stock, patch = { ...(stock ? priceChanges(m!, r) : {}), ...(stock === r.stock ? {} : { stock }) };
    if (some(patch)) await this.part(r, 'price', patch, () => this.change(r, patch));
  }
  /** Off their site; codes bought before stay valid there. A removed item can't come back, a new one is made then (gen). */
  private async takeDown(r: Row) {
    await this.api.remove(r.lot_id!).catch((e) => { if (!(e instanceof OaError) || e.status !== 404) throw e; });
    this.forget(r); await this.keep(r);
  }
  private forget(r: Row) { Object.assign(r, { lot_id: null, gen: r.gen + 1, step: 'draft', status: null, url: null, stock: null, sent: {}, seen: {}, photos: [], there: [], pending: [], bad_photos: [], hold: null, error: {}, gone_since: null }); }
  /** An item blocked by them stays in our list as blocked, so that nobody sends it again by accident. */
  private async clear(set: Settings) {
    const left = async () => [...(await this.rows()).values()].filter((r) => r.lot_id && r.hold !== 'blocked');
    for (const r of await left()) {
      if (r.hold === 'rejected') r.hold = null;
      await this.part(r, 'price', 'remove', () => this.takeDown(r));
      if (r.hold === 'removed') { this.forget(r); await this.keep(r); }
    }
    if (!(await left()).length) await this.save({ mode: 'off', first: set.first }, 'OnlineAjurd');
  }

  private async row(id: number, rows: Map<number, Row>): Promise<Row> {
    if (!rows.has(id)) rows.set(id, { ...(await this.ds.query(`INSERT INTO oa_items (product_id) VALUES ($1) RETURNING *`, [id]))[0], error: {} });
    return rows.get(id)!;
  }
  /** A new item: draft → photos → publish. */
  private async fresh(m: Mine, body: Body, rows: Map<number, Row>) {
    const r = await this.row(m.id, rows), t = Date.now();
    await this.part(r, 'new', [body, m.photos, r.gen], async () => {
      if (!r.lot_id) await this.create(r, { externalId: String(m.code), ...body });
      if (r.hold || r.step === 'live') return; // it is there already; the next round brings it up to date
      const patch = { ...textChanges(body, r), ...priceChanges(m, r), ...(body.stock === r.stock ? {} : { stock: body.stock }) };
      if (some(patch)) await this.change(r, patch);
      await this.photos(r, m.photos);
      const v = await this.api.publish(r.lot_id!, this.quiet.has(m.id));
      r.sent_at = r.checked_at = new Date(); this.saw(r, v); await this.keep(r); this.quiet.delete(m.id);
      this.perItem = this.perItem * 0.9 + (Date.now() - t) * 0.1;
    });
  }
  private async create(r: Row, item: Body & { externalId: string }) {
    try {
      const v = await this.api.create(item, `led-${item.externalId}-${r.gen}-${hashOf(item)}`);
      r.lot_id = v.id; r.sent = Object.fromEntries(Object.entries(item).map(([k, x]) => [k, mark(x)])); r.sent_at = new Date();
      this.saw(r, v, FIELDS); await this.keep(r);
    } catch (e) {
      if (!(e instanceof OaError) || e.code !== 'EXTERNAL_ID_TAKEN' || !e.lotId) throw e;
      r.lot_id = e.lotId; await this.look(r);
    }
  }

  /** The same photos in the same order. New ones are added before old ones go, so the item is never without a photo. */
  private async photos(r: Row, want: string[]) {
    if (r.pending.length) await this.look(r);
    const lost = new Set<string>(); // not on our disk
    for (let i = 0; i < 60; i++) {
      const good = want.filter((s) => !r.bad_photos.includes(s) && !lost.has(s)), add = good.filter((s) => !r.photos.some((p) => p.src === s));
      const extra = r.there.filter((id) => { const p = r.photos.find((x) => x.id === id); return !p || !good.includes(p.src); }), room = MAX_PHOTOS - r.there.length;
      if (add.length && room && (add.length <= room || !extra.length || r.there.length <= 1)) await this.upload(r, add.slice(0, room), lost);
      else if (extra.length && good.length && r.there.length > 1) { this.saw(r, await this.api.dropPhoto(r.lot_id!, extra[0])); await this.keep(r); } else break;
    }
    const order = want.map((s) => r.photos.find((p) => p.src === s)?.id).filter((x): x is number => !!x);
    order.push(...r.there.filter((id) => !order.includes(id)));
    if (order.length > 1 && order.join() !== r.there.join()) { this.saw(r, await this.api.orderPhotos(r.lot_id!, order)); await this.keep(r); }
  }
  private async upload(r: Row, srcs: string[], lost: Set<string>) {
    const files = [];
    for (const src of srcs) {
      const path = OWN_PHOTO.exec(src)![1], data = await readFile(join(MEDIA_DIR, path)).catch(() => null);
      if (!data) { if (!this.noFile.has(path)) this.log.warn(`product ${r.product_id}: no file ${path}`); this.noFile.add(path); lost.add(src); return; }
      files.push({ name: basename(path), type: TYPE[path.slice(path.lastIndexOf('.') + 1)], data });
    }
    const before = r.photos.length;
    r.pending = srcs; await this.keep(r);
    try { this.saw(r, await this.api.addPhotos(r.lot_id!, files)); await this.keep(r); } catch (e) {
      if (!(e instanceof OaError) || e.code !== 'PHOTO_INVALID') throw e;
      await this.look(r); // the photos in front of the bad one have arrived
      r.bad_photos.push(srcs[r.photos.length - before] ?? srcs[srcs.length - 1]); await this.keep(r);
    }
  }

  // ------------------------------------------------------------------ admin

  /** For the administrator alerts: no good round for a quarter of an hour. null = switched off. */
  async health() {
    if (!oaKey() || (await this.settings()).mode === 'off') return null;
    const why = { key: 'ключ не принят', limit: 'исчерпан лимит запросов', down: 'OnlineAjurd не отвечает', bug: 'ошибка программы', time: '', '': 'нет обмена' }[this.link.why];
    return { ok: Date.now() - this.doneAt < 15 * EVERY, text: `${why}${this.link.text ? ` (${this.link.text})` : ''}` };
  }

  /** How a product stands. null = nothing to tell: it isn't for sale here and isn't there either. */
  private state(m: Mine, r: Row | undefined, item: Out | null): State | null {
    const bad = Object.values(r?.error || {}).find((e) => !e.retry || e.tries >= 3), trouble = bad && { code: bad.code, fields: bad.fields, retry: bad.retry };
    const why = [...m.why, ...(item?.missing || []).map((s) => ({ k: 'spec' as const, ru: s.nameRu || s.nameHy, en: s.nameEn || s.nameHy }))], wanted = m.offered && m.stock > 0;
    if (r?.hold) return wanted ? { s: r.hold } : null;
    if (r?.lot_id && r.step === 'live') return trouble ? { s: 'refused', trouble } : m.gone ? { s: 'gone', why } : { s: r.status || 'on_sale', ...(why.length ? { why } : {}) };
    if (!wanted) return null;
    if (trouble) return { s: 'refused', trouble };
    if (why.length) return { s: why.some((w) => w.k === 'skip') ? 'skipped' : 'not_ready', why };
    return { s: item ? 'waiting' : 'loading' };
  }
  private async states() {
    const rows = await this.rows(), out: { m: Mine; r?: Row; st: State }[] = [];
    for (const m of (await this.mine(rows)).values()) { const r = rows.get(m.id), st = this.state(m, r, m.gone ? null : await this.item(m, false)); if (st) out.push({ m, r, st }); }
    return out;
  }
  private line({ m, r, st }: { m: Mine; r?: Row; st: State }) { return { id: m.id, code: m.code, name: m.name, price: m.price, stock: m.stock, photo: m.photos[0] || null, url: r?.url || null, at: r?.sent_at || null, ...st }; }

  async view() {
    if (!oaKey()) return { key: false };
    const set = await this.settings(), all = await this.states(), n: Record<string, number> = {};
    for (const x of all) n[x.st.s] = (n[x.st.s] || 0) + 1;
    const loading = !this.tree.length || !!n.loading, ready = all.filter((x) => x.st.s === 'waiting');
    if (loading) this.kick('forms');
    // somebody is looking at the page and waits for an approval: ask them now, not at the next full minute
    else if (['first', 'all'].includes(set.mode) && Date.now() - this.listAt > 8000 && !this.api.pace.scarce() && all.some((x) => x.r && unapproved(x.r))) this.kick();
    const first = set.first?.length ? all.filter((x) => set.first!.includes(x.m.code)) : pickFirst(ready.map((x) => x.m)).map((m) => ready.find((x) => x.m === m)!);
    return {
      key: true, loading, mode: set.mode, was: set.was, link: this.link, n, problems: all.filter(isProblem).length, minutes: this.minutes(ready.length), scarce: this.api.pace.scarce(),
      shop: this.shop && { name: this.shop.name, url: `${oaSite()}/shop/${this.shop.slug}` },
      first: first.map((x) => this.line(x)), trial: !!set.first?.length,
      codes: await this.ds.query(`SELECT c.code, c.title, c.status, c.amount, c.valid_until AS "validUntil", c.created_at AS at, p.id AS "productId", p.external_id AS article FROM oa_codes c LEFT JOIN products p ON p.id = c.product_id ORDER BY c.created_at DESC LIMIT 30`),
    };
  }
  /** for n new products: 3 changes each within their limit, or as long as it really takes (a round works 50 of 60 seconds) */
  private minutes(n: number) { return Math.ceil((n * Math.max((3 * 62_000) / this.api.pace.perMinuteWrites, this.perItem * 1.2)) / MIN); }
  async items(tab: string, q: string, page: number) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), tabs: Record<string, string[]> = { waiting: ['waiting', 'loading'], skipped: ['skipped'], live: [...LIVE, 'gone'] };
    const all = (await this.states()).filter((x) => (tab === 'problems' ? isProblem(x) : tabs[tab]?.includes(x.st.s)) && words.every((w) => `${x.m.code} ${x.m.name}`.toLowerCase().includes(w)));
    return { total: all.length, items: all.slice((page - 1) * 50, page * 50).map((x) => this.line(x)) };
  }

  /** The running round stops at its next request, then `f` has the table to itself. */
  private async alone(f: () => Promise<void>) {
    this.asked++;
    try {
      this.api.until = 0;
      for (let i = 0; this.busy && i < 250; i++) await pause(100);
      if (this.busy) throw new ServiceUnavailableException('OnlineAjurd: попробуйте ещё раз через минуту');
      this.busy = true;
      try { await f(); } finally { this.busy = false; }
    } finally { this.asked--; }
    this.kick();
  }
  async start(mode: string, codes: unknown, by: string) {
    await this.alone(async () => {
      const set = await this.settings(), first = (Array.isArray(codes) ? codes : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, APPROVALS);
      if (mode === 'off') await this.save({ ...set, mode, was: set.mode === 'off' ? set.was : set.mode }, by);
      else if (mode === 'on' && set.was) await this.save({ ...set, mode: set.was, was: undefined }, by);
      else if (mode === 'first' && first.length) await this.save({ mode, first }, by);
      else if (mode === 'all' || mode === 'clear') await this.save({ mode, first: set.first }, by); else throw new BadRequestException('mode');
      if (this.link.why === 'key') this.pausedUntil = 0; // perhaps the key works now
      this.doneAt = Date.now();
    });
  }
  async sendAgain(id: number) {
    await this.alone(async () => {
      const r = (await this.rows()).get(id);
      if (!r) throw new NotFoundException();
      if (r.hold === 'blocked') throw new BadRequestException('Товар заблокирован на OnlineAjurd');
      if (r.hold === 'removed' || !r.lot_id) this.forget(r); else Object.assign(r, { step: r.hold === 'rejected' ? 'draft' : r.step, hold: null, error: {}, bad_photos: [] });
      await this.keep(r);
    });
  }
  /** For the category form: every category an item can be in, with the names of its parents. */
  async categories() {
    if (!this.tree.length) await this.tick('categories');
    const byId = new Map(this.tree.map((c) => [c.id, c])), path = (c: OaCategory, k: 'nameRu' | 'nameEn'): string => (c.parentId && byId.has(c.parentId) ? `${path(byId.get(c.parentId)!, k)} › ` : '') + (c[k] || c.nameHy);
    return [...this.cats.values()].map((c) => ({ slug: c.slug, ru: path(c, 'nameRu'), en: path(c, 'nameEn') }));
  }
}

/** Somebody has to do something: they said no, a person there took it down, or data is missing here. */
const isProblem = ({ st }: { st: State }) => ['refused', 'removed', 'rejected', 'blocked', 'not_ready'].includes(st.s) || (LIVE.includes(st.s) && !!st.why);

interface Code { status: string; /** pieces in Access when the code came */ base_qty: number | null }
/**
 * Pieces to show there. Access knows nothing of their buyers until the sale is written down, so a piece comes off for every open code and for every code
 * handed over in the last 24 hours whose sale isn't in Access yet (Access still has as many pieces as when the code came).
 */
export function stockOf(qty: number, codes: Code[]): number {
  const open = codes.filter((c) => c.status === 'active').length, issued = codes.filter((c) => c.status !== 'active');
  const left = Math.max(0, ...issued.map((c) => (c.base_qty ?? qty) - qty)); // pieces that have left Access since
  return Math.max(0, Math.min(MAX_STOCK, qty - open - Math.max(0, issued.length - left)));
}
/** Products to look at first: different kinds, several photos, more than one piece. */
function pickFirst(ready: Mine[]): Mine[] {
  const l = [...ready].sort((a, b) => Math.min(b.photos.length, 5) - Math.min(a.photos.length, 5) || Number(b.stock > 1) - Number(a.stock > 1) || b.price - a.price), out: Mine[] = [];
  for (const other of [(m: Mine) => !out.some((x) => x.section === m.section || x.cat === m.cat), (m: Mine) => !out.some((x) => x.cat === m.cat)]) for (const m of l) if (out.length < APPROVALS && other(m)) out.push(m);
  return out;
}

type AdminReq = { user?: AdminClaims };
@Controller('admin/onlineajurd')
@UseGuards(JwtGuard)
export class OnlineAjurdController {
  constructor(private oa: OnlineAjurdService) {}
  @Get() view(@Req() req: AdminReq) { requireAdmin(req); return this.oa.view(); }
  @Get('items') items(@Req() req: AdminReq, @Query('tab') tab = '', @Query('q') q = '', @Query('page') page = '1') { requireAdmin(req); return this.oa.items(tab, String(q).slice(0, 100), Math.max(1, Math.trunc(Number(page)) || 1)); }
  @Get('categories') categories(@Req() req: AdminReq) { requireAdmin(req); return this.oa.categories(); }
  @Post('mode') async mode(@Req() req: AdminReq, @ReqBody() b: { mode?: string; codes?: number[] }) { requireAdmin(req); await this.oa.start(String(b?.mode), b?.codes, req.user?.email || 'admin'); return this.oa.view(); }
  @Post('items/:id/again') async sendAgain(@Req() req: AdminReq, @Param('id', ParseIntPipe) id: number) { requireAdmin(req); await this.oa.sendAgain(id); return { ok: true }; }
}
