/**
 * Products of the site on the marketplace OnlineAjurd: everything that is for sale here is an item there; after the first load only changes are sent.
 * Admin «OnlineAjurd» (/admin/onlineajurd, super admin). Requests and limits: onlineajurd-api.ts, texts and specs: onlineajurd-map.ts, photos and
 * errors: onlineajurd-rows.ts, README "OnlineAjurd". Auctions there (onlineajurd-auctions.ts) take part in the same rounds, also while the goods are off.
 *
 * A round every minute, at most 50 seconds long, compares our products with what we sent before (table oa_items):
 *  1. pickup codes of buyers: a piece with an open code or in an auction is kept aside, so it comes off the number we show there (leftOf)
 *  2. every 5 minutes, in every round while an item waits for approval there: which of our items changed over there? (somebody approved, edited,
 *     removed, rejected or blocked one)
 *  3. price and stock → auctions → photos → texts and specs → new products (draft, photos, publish: 3 requests each)
 *  4. one item is read in full and compared (each about once a day): edits made there are undone, LED is the source
 * Not for sale here any more (hidden, out of the price list, without a photo): stock 0 at once, which takes it out of their lists, and removed after
 * 24 hours. Out of stock in Access: stock 0 and it stays.
 *
 * Nothing gets lost when something breaks in the middle: every step is saved, the next round goes on. Creating has an idempotency key; for the rest the
 * item is read first when an answer was lost. Row.error = what they answered to a step: a refusal isn't repeated until our data change, a failure on
 * their side is tried again later. Row.hold = somebody removed, rejected or blocked the item there: we leave it alone. "Send again" lifts both.
 * Modes (app_settings 'onlineajurd'): off | first (5 products to look at before the rest) | all | clear (take everything down, then off).
 */
import { BadRequestException, BeforeApplicationShutdown, Body as ReqBody, Controller, Get, Injectable, Logger, NotFoundException, OnApplicationBootstrap, Param, ParseIntPipe, Post, Query, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { OaApi, type OaCategory, type OaCode, OaError, oaKey, type OaShop, oaSite, OaStop, type OaView } from './onlineajurd-api';
import { type Body, itemOf, MAX_STOCK, type OaSpec, type Out, placeOf, type Source } from './onlineajurd-map';
import { canon, changes, DAY, EVERY, hashOf, HOUR, mark, type Marks, MIN, type OaRow, OaRows, ownPhotos, pause, some, TEXT as SAME, type Trouble } from './onlineajurd-rows';
import { CASH_MAX } from './orders';
import { OFFERED, OLD_PRICE, SITE_PRICE } from './price';
import { creditMin } from './site-blocks';
import { loadSpecEdits } from './spec-edits';
import { specsOf } from './specs';
import { brandOf } from './storefront';
import { TelegramService } from './telegram';
import { categoryWarranties } from './warranty';

type Mode = 'off' | 'first' | 'all' | 'clear';
interface Settings { mode: Mode; /** where "Continue" goes back to */ was?: Mode; /** Access codes of the trial products */ first?: number[] }
export interface Row extends OaRow { product_id: number; gen: number; step: 'draft' | 'live'; stock: number | null; seen: Marks; gone_since: Date | null }
/** Why a product isn't sent. ru / en = the name of the missing spec. */
export interface Why { k: 'hidden' | 'photo' | 'category' | 'skip' | 'spec'; ru?: string; en?: string }
export interface Mine {
  id: number; code: number; name: string; price: number; old: number | null; /** pieces in Access */ qty: number; /** … kept aside for auctions */ held: number; /** … without codes and auctions; below 0 = promised twice */ left: number;
  /** what we show there: `left`, 0–99 */ stock: number; photos: string[]; section: string;
  offered: boolean; /** must not be on sale there */ gone: boolean; why: Why[]; src: Source; cat: OaCategory | null;
}
interface State { s: string; why?: Why[]; trouble?: Omit<Trouble, 'hash' | 'tries'> }
/** The auctions hang themselves in here (onlineajurd-auctions.ts uses this file, not the other way round). */
export interface AuctionsPart {
  /** something is planned, runs or waits for its buyer */ busy(): Promise<boolean>;
  /** what has happened to them there */ read(): Promise<void>;
  /** repeats, starts, changes, stops; true = another round right away, please */ send(all: Map<number, Mine>, rows: Map<number, Row>): Promise<boolean>;
  /** messages for the staff chats */ tell(): Promise<void>;
}

const LOCK = 74_402;
const LIVE = ['moderation', 'on_sale', 'sold_out'], KNOWN = ['draft', ...LIVE, 'sale_ended', 'suspended'];
const ALL_SCOPES = ['shop:read', 'lots:read', 'lots:write', 'sales:read', 'sales:write', 'vouchers:read', 'vouchers:write'];
/** A new shop's first items are looked at by a person; no more than this many wait for it at once. */
const APPROVALS = 5;
const TEXT = [...SAME, 'saleHold', 'codeValidHours'] as const;
const FIELDS: readonly string[] = ['startPrice', 'oldPrice', ...TEXT];
/** always both: their old price must stay above the price */
const priceChanges = (want: { price: number; old: number | null }, r: Row) => (r.sent.startPrice === want.price && r.sent.oldPrice === want.old ? {} : { startPrice: want.price, oldPrice: want.old });
/** a person there has to approve it first */
const unapproved = (r: Row) => r.status === 'moderation' && !r.hold;

@Injectable()
export class OnlineAjurdService extends OaRows<Row> implements OnApplicationBootstrap, BeforeApplicationShutdown {
  auctions: AuctionsPart | null = null;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private again = false; // asked for a round while one was running
  private asked = 0; // somebody in the admin waits for the running round to stop: no new one before that
  readonly api = new OaApi();
  /** for a person in the admin who waits for the answer */
  readonly person = new OaApi(this.api.pace, 20_000);
  protected remote = this.api.sales;
  private tree: OaCategory[] = [];
  private cats = new Map<string, OaCategory>(); // the ones an item can be in, by slug
  private catsAt = 0;
  private forms = new Map<string, { at: number; list: OaSpec[] }>(); // their specs of a category
  private shop: OaShop | null = null;
  private shopAt = 0;
  private listAt = 0;
  private fullAt = 0;
  private codesAt = 0;
  private moved = new Set<number>(); // products whose codes have changed: their number of pieces over there has changed too
  private quiet = new Set<number>(); // came together with many other new products: buyers there get no message about each of them
  private perItem = 2000; // milliseconds a new product takes, as measured lately
  private pausedUntil = 0;
  private doneAt = Date.now(); // the last round without trouble
  private link: { ok: boolean; why: '' | OaStop['why']; text: string; until: number } = { ok: true, why: '', text: '', until: 0 };
  constructor(@InjectDataSource() private ds: DataSource, private telegram: TelegramService) { super(new Logger('OnlineAjurd')); }
  protected nameOf(r: Row) { return `product ${r.product_id}`; }
  protected formsChanged() { this.forms.clear(); this.catsAt = 0; }

  onApplicationBootstrap() { if (oaKey()) this.timer = setInterval(() => this.kick(), EVERY); }
  /** The answer to the last request is still written down. */
  async beforeApplicationShutdown() {
    this.api.closing = true;
    if (this.timer) clearInterval(this.timer);
    for (let i = 0; this.busy && i < 70; i++) await pause(100);
  }
  kick(what?: 'forms' | 'shop' | 'auctions') { void this.tick(what).catch((e) => this.log.error((e as Error).stack || e)); }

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

  /** forms / categories / shop / auctions = only read what an admin page needs */
  async tick(what: 'round' | 'forms' | 'categories' | 'shop' | 'auctions' = 'round') {
    if (!oaKey() || this.api.closing || Date.now() < this.pausedUntil) return;
    if (this.busy || this.asked) { this.again ||= what === 'round'; return; }
    this.busy = true;
    const lock = this.ds.createQueryRunner(); // while the site is being updated two copies of this program may run for a moment
    try {
      const set = await this.settings();
      if (what === 'round' && set.mode === 'off' && !(await this.auctions?.busy())) return;
      await lock.connect();
      if (!(await lock.query(`SELECT pg_try_advisory_lock(${LOCK}) AS ok`))[0].ok) return;
      try {
        this.api.until = Date.now() + 50_000;
        if (what === 'shop') this.shopAt = 0; // the key may have got new permissions
        await this.prepare();
        if (what === 'auctions') { await this.readCodes(); await this.auctions?.read(); }
        if (what === 'forms') { for (const m of (await this.mine(await this.rows())).values()) if (!m.gone) await this.item(m, true); }
        if (what === 'round') { await this.round(set); await this.tell(); await this.auctions?.tell(); }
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
    if (stop.why === 'limit' || stop.message === 'SCOPE_MISSING') this.shopAt = 0; // the shop's limit is lower now, or the key may do less: read it again
    // 20 wrong keys close their door for 15 minutes; the wait for a new day may end sooner than they say
    this.pausedUntil = Date.now() + (stop.why === 'limit' ? Math.min(stop.seconds * 1000, HOUR / 2) : stop.why === 'key' && stop.message !== 'SCOPE_MISSING' ? 10 * EVERY : 0);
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
    const rows = await this.rows(), goods = set.mode === 'first' || set.mode === 'all';
    await this.readCodes();
    await this.auctions?.read();
    if (goods) {
      for (const id of this.moved) { const r = rows.get(id); if (r?.lot_id && r.step === 'live') await this.look(r); this.moved.delete(id); }
      if (Date.now() - this.listAt > 5 * EVERY || [...rows.values()].some(unapproved)) await this.readList(rows);
    }
    const mine = await this.mine(rows), items = [...rows.values()].filter((r) => r.lot_id && !r.hold);
    if (goods) for (const r of items) await this.money(r, mine.get(r.product_id));
    if (await this.auctions?.send(mine, rows)) this.again = true;
    if (set.mode === 'clear') return this.clear(set);
    if (!goods || this.api.pace.scarce()) return; // everything below can wait
    const shown = items.map((r) => ({ r, m: mine.get(r.product_id)! })).filter(({ r, m }) => r.lot_id && r.step === 'live' && !r.hold && m && !m.gone && m.stock > 0);
    for (const { r, m } of shown) await this.part(r, 'photos', m.photos, () => this.bringPhotos(r, m.photos));
    for (const { r, m } of shown) {
      const item = await this.item(m, true), patch = item && !item.missing.length ? changes(TEXT, item.body, r) : {};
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

  /** Every product that is for sale here, was ever sent or is in an auction, without asking them anything. `only` = just these products. */
  async mine(rows: Map<number, Row>, only?: number[]): Promise<Map<number, Mine>> {
    await loadSpecEdits(this.ds);
    const held = new Map((await this.ds.query(`SELECT product_id AS p, count(*) FILTER (WHERE holding)::int AS n FROM oa_auctions WHERE product_id IS NOT NULL AND step <> 'over' GROUP BY 1`) as { p: number; n: number }[]).map((x) => [x.p, x.n]));
    const list: { id: number; code: number; name: string; images: string[] | null; qty: number; price: string | null; old: string | null; warranty: number | null; offered: boolean; hy: string | null }[] = await this.ds.query(`
      SELECT p.id, p.external_id AS code, p.name, p.images, CASE WHEN p.deleted_at IS NULL THEN FLOOR(p.quantity)::int ELSE 0 END AS qty, ${SITE_PRICE} AS price, ${OLD_PRICE} AS old, p.warranty, COALESCE(${OFFERED}, false) AS offered, NULLIF(TRIM(m.data->>'Марка2'), '') AS hy
        FROM products p LEFT JOIN mirror_rows m ON m.tbl = 'Товары' AND m.key = p.external_id::text AND m.deleted_at IS NULL
       WHERE (NOT $2 AND ${OFFERED} AND p.quantity > 0) OR p.id = ANY($1::int[]) ORDER BY p.id`, [only ?? [...rows.keys(), ...held.keys()], !!only]);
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
      const photos = ownPhotos(p.images, rows.get(p.id)?.bad_photos), why: Why[] = [];
      if (!p.offered) why.push({ k: 'hidden' });
      if (slug === '-') why.push({ k: 'skip' });
      if (!photos.length) why.push({ k: 'photo' });
      const gone = why.length > 0, price = Number(p.price), old = Number(p.old) > price ? Number(p.old) : null, left = leftOf(p.qty, codes.get(p.id) || [], held.get(p.id)), stock = Math.max(0, Math.min(MAX_STOCK, left));
      const src: Source = {
        code: p.code, name: p.name, nameHy: p.hy, brand: brandOf(p.name), specs: specsOf(p.name), path: chains.map((l) => l.map((c) => c.slug).reverse().join('/')).join(' '),
        price, old, stock, warranty: p.warranty ?? terms.get(p.id)?.months ?? null, credit: price >= min, cash: price <= CASH_MAX,
      };
      const cat = (slug && this.cats.get(placeOf(slug, src))) || null;
      if (!cat && slug !== '-' && this.cats.size) why.push({ k: 'category' });
      out.set(p.id, { id: p.id, code: p.code, name: p.name, price, old, qty: p.qty, held: held.get(p.id) || 0, left, stock, photos, section: chains[0]?.at(-1)?.slug || '', offered: p.offered, gone, why, src, cat });
    }
    return out;
  }
  /** The product as an item for them. `ask` = read their form of this category if we don't have it (null then otherwise); `api` = who asks. */
  async item(m: Mine, ask: boolean, api = this.api): Promise<Out | null> {
    if (!m.cat) return null;
    let form = this.forms.get(m.cat.slug);
    if (ask && (!form || Date.now() - form.at > DAY)) {
      try { form = { at: Date.now(), list: await api.specs(m.cat.id) }; this.forms.set(m.cat.slug, form); } catch (e) {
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

  async rows(): Promise<Map<number, Row>> {
    return new Map((await this.ds.query(`SELECT * FROM oa_items ORDER BY product_id`) as Row[]).map((r) => [r.product_id, { ...r, error: r.error || {} }]));
  }
  protected async keep(r: Row) {
    await this.ds.query(`UPDATE oa_items SET lot_id = $2, gen = $3, step = $4, status = $5, url = $6, stock = $7, sent = $8, seen = $9, photos = $10, there = $11, pending = $12, bad_photos = $13,
      hold = $14, error = $15, gone_since = $16, checked_at = $17, sent_at = $18 WHERE product_id = $1`,
      [r.product_id, r.lot_id, r.gen, r.step, r.status, r.url, r.stock, JSON.stringify(r.sent), JSON.stringify(r.seen), JSON.stringify(r.photos), r.there, r.pending, r.bad_photos,
        r.hold, some(r.error) ? JSON.stringify(r.error) : null, r.gone_since, r.checked_at, r.sent_at]);
  }

  // ------------------------------------------------------------------ their side

  /** Takes over what they answered. `wrote` = the fields we just sent; another field that isn't as before was changed there → it will be sent again. */
  protected saw(r: Row, v: OaView, wrote: readonly string[] = []) {
    r.status = v.status; r.stock = v.stock; r.url = v.url;
    for (const f of FIELDS) if (f in v) {
      const m = mark(v[f]);
      if (wrote.includes(f)) r.seen[f] = m; else if (f in r.seen && r.seen[f] !== m) delete r.sent[f];
    }
    this.sawPhotos(r, v);
    if (LIVE.includes(v.status)) { r.step = 'live'; delete r.error.new; } // also when the answer to "publish" got lost
    r.hold = LIVE.includes(v.status) ? null : v.status === 'suspended' ? 'blocked' : v.status === 'draft' ? (r.step === 'live' ? 'rejected' : null) : 'removed';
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

  /**
   * Pickup codes. Returns the products whose codes have changed. An item's code works 72 hours at most, a winner's one up to 30 days, and when it has run
   * out it waits for the store ("handed over late" or "didn't come"): we ask back to the oldest code that is still open, once a day for a whole month.
   */
  async readCodes(): Promise<Set<number>> {
    const moved = new Set<number>(), now = Date.now(), whole = now - this.codesAt > DAY;
    const [{ at }] = await this.ds.query(`SELECT min(created_at) AS at FROM oa_codes c WHERE status IN ('active', 'offered', 'expired') OR EXISTS (SELECT 1 FROM oa_auctions a WHERE a.lot_id = c.lot_id AND a.step = 'live')`);
    const since = new Date(Math.max(now - 60 * DAY, Math.min(now - (whole ? 31 : 4) * DAY, at ? Number(at) - HOUR : now)));
    const got = new Map((await this.api.list<OaCode>(`/vouchers?status=active,issued,offered,expired&since=${since.toISOString()}`)).filter((c) => c.lot.kind === 'auction' || !['offered', 'expired'].includes(c.status)).map((c) => [c.code, c]));
    const known = new Map((await this.ds.query(`SELECT code, status, product_id, auction FROM oa_codes WHERE status IN ('active', 'offered', 'expired') OR created_at > $1`, [new Date(Number(since) - DAY)]) as { code: string; status: string; product_id: number | null; auction: boolean }[]).map((c) => [c.code, c]));
    for (const c of got.values()) if (known.get(c.code)?.status !== c.status) { const id = await this.keepCode(c); if (id && c.lot.kind !== 'auction') moved.add(id); }
    // not in their answer: it ran out (an item's one) or was cancelled, and they have put the piece of an item back themselves
    for (const [code, k] of known) if (k.status !== 'issued' && k.status !== 'closed' && !got.has(code)) {
      await this.ds.query(`UPDATE oa_codes SET status = 'closed', closed_at = now() WHERE code = $1`, [code]);
      if (k.product_id && !k.auction) moved.add(k.product_id);
    }
    for (const id of moved) this.moved.add(id);
    if (whole) this.codesAt = now;
    return moved;
  }
  /** Returns the product. */
  async keepCode(c: OaCode): Promise<number | null> {
    const article = /^\d{1,9}$/.test(c.lot.externalId || '') ? Number(c.lot.externalId) : null;
    const [x] = await this.ds.query(`INSERT INTO oa_codes (code, product_id, lot_id, title, status, amount, reserved, valid_until, created_at, closed_at, base_qty, auction, place)
      SELECT $1, p.id, $2, $3, $4, $5, $6, $7, $8, $9, p.quantity, $11, $12 FROM (SELECT 1) one LEFT JOIN oa_auctions a ON a.lot_id = $2 LEFT JOIN products p ON p.id = a.product_id OR (a.id IS NULL AND p.external_id = $10)
      ON CONFLICT (code) DO UPDATE SET status = $4, valid_until = $7, created_at = $8, closed_at = $9 RETURNING product_id`,
      [c.code, c.lot.id, c.lot.title, c.status, Math.round(c.amount), c.reserved, c.validUntil, c.createdAt, ['issued', 'closed'].includes(c.status) ? c.closedAt || new Date() : null, article, c.lot.kind === 'auction', c.place ?? 1]);
    return x?.product_id ?? null;
  }
  /** New purchases for the staff chats; not delivered → again in the next round, for a day. An offer counts once the bidder has accepted it. */
  private async tell() {
    for (const c of await this.ds.query(`SELECT c.code, c.title, c.amount, c.valid_until AS until, c.status, c.created_at AS at, c.auction, c.place, p.external_id AS article FROM oa_codes c LEFT JOIN products p ON p.id = c.product_id
      WHERE NOT c.told AND c.status <> 'offered' ORDER BY c.created_at`) as { code: string; title: string; amount: number; until: Date | null; status: string; at: Date; auction: boolean; place: number | null; article: number | null }[]) {
      if (c.status !== 'active' || Date.now() - Number(c.at) > DAY || await this.telegram.marketSale(c)) await this.ds.query(`UPDATE oa_codes SET told = true WHERE code = $1`, [c.code]);
    }
  }

  // ------------------------------------------------------------------ sending

  /** Price and pieces, and an item that must not be there any more. */
  private async money(r: Row, m: Mine | undefined) {
    const gone = !m || m.gone;
    if (gone !== !!r.gone_since) { r.gone_since = gone ? new Date() : null; await this.keep(r); }
    if (gone && Date.now() - Number(r.gone_since) > DAY) return this.part(r, 'price', 'remove', () => this.takeDown(r));
    if (r.step !== 'live') return;
    const stock = gone ? 0 : m.stock, patch = { ...(stock ? priceChanges(m!, r) : {}), ...(stock === r.stock ? {} : { stock }) };
    if (some(patch)) await this.part(r, 'price', patch, () => this.change(r, patch));
  }
  /** An auction takes a piece: the item for sale there must not offer it any more, also while the goods are on pause. false = not done yet. */
  async giveUp(r: Row | undefined, m: Mine): Promise<boolean> {
    if (!r?.lot_id || r.step !== 'live' || r.hold) return true;
    if (this.moved.delete(m.id)) await this.look(r);
    if (r.hold || (r.stock ?? 0) <= m.stock) return true;
    await this.part(r, 'price', { stock: m.stock }, () => this.change(r, { stock: m.stock }));
    return r.stock === m.stock;
  }
  /** Off their site; codes bought before stay valid there. A removed item can't come back, a new one is made then (gen). */
  private async takeDown(r: Row) {
    await this.remote.remove(r.lot_id!).catch((e) => { if (!(e instanceof OaError) || e.status !== 404) throw e; });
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
      const patch = { ...changes(TEXT, body, r), ...priceChanges(m, r), ...(body.stock === r.stock ? {} : { stock: body.stock }) };
      if (some(patch)) await this.change(r, patch);
      await this.bringPhotos(r, m.photos);
      const v = await this.remote.publish(r.lot_id!, this.quiet.has(m.id));
      r.sent_at = r.checked_at = new Date(); this.saw(r, v); await this.keep(r); this.quiet.delete(m.id);
      this.perItem = this.perItem * 0.9 + (Date.now() - t) * 0.1;
    });
  }
  private async create(r: Row, item: Body & { externalId: string }) {
    try {
      const v = await this.remote.create(item, `led-${item.externalId}-${r.gen}-${hashOf(item)}`);
      r.lot_id = v.id; r.sent = Object.fromEntries(Object.entries(item).map(([k, x]) => [k, mark(x)])); r.sent_at = new Date();
      this.saw(r, v, FIELDS); await this.keep(r);
    } catch (e) {
      if (!(e instanceof OaError) || e.code !== 'EXTERNAL_ID_TAKEN' || !e.lotId) throw e;
      r.lot_id = e.lotId; await this.look(r);
    }
  }

  // ------------------------------------------------------------------ admin

  /** For the administrator alerts: no good round for a quarter of an hour. null = switched off. */
  async health() {
    if (!oaKey() || ((await this.settings()).mode === 'off' && !(await this.auctions?.busy()))) return null;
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
  private line({ m, r, st }: { m: Mine; r?: Row; st: State }) { return { id: m.id, code: m.code, name: m.name, price: m.price, stock: m.stock, held: m.held, photo: m.photos[0] || null, url: r?.url || null, at: r?.sent_at || null, ...st }; }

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
    };
  }
  /** for n new products: 3 changes each within their limit, or as long as it really takes (a round works 50 of 60 seconds) */
  private minutes(n: number) { return Math.ceil((n * Math.max((3 * 62_000) / this.api.pace.perMinuteWrites, this.perItem * 1.2)) / MIN); }
  async items(tab: string, q: string, page: number) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), tabs: Record<string, string[]> = { waiting: ['waiting', 'loading'], skipped: ['skipped'], live: [...LIVE, 'gone'] };
    const all = (await this.states()).filter((x) => (tab === 'problems' ? isProblem(x) : tabs[tab]?.includes(x.st.s)) && words.every((w) => `${x.m.code} ${x.m.name}`.toLowerCase().includes(w)));
    return { total: all.length, items: all.slice((page - 1) * 50, page * 50).map((x) => this.line(x)) };
  }

  /** What the auction pages have to know: is there a key, does the exchange work, what may the key do (null = not known yet)? */
  about() { return { key: !!oaKey(), link: this.link, scopes: this.shop ? this.shop.key?.scopes ?? ALL_SCOPES : null, scarce: this.api.pace.scarce(), shop: this.shop && { name: this.shop.name, url: `${oaSite()}/shop/${this.shop.slug}` } }; }
  can(...scopes: string[]) { const l = this.about().scopes; return !!l && scopes.every((x) => l.includes(x)); }

  /** The running round stops at its next request, then `f` has the tables and the requests to itself. */
  async alone(f: () => Promise<void>) {
    this.asked++;
    try {
      this.api.until = 0;
      for (let i = 0; this.busy && i < 250; i++) await pause(100);
      if (this.busy) throw new ServiceUnavailableException('OnlineAjurd: попробуйте ещё раз через минуту');
      this.busy = true; this.api.until = Date.now() + 25_000;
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
  /** Their categories are known (after a start of the program they aren't yet, and nothing runs while everything is off). */
  async ready() { if (!this.tree.length) await this.tick('categories'); }
  /** For the category form: every category an item can be in, with the names of its parents. */
  async categories() {
    await this.ready();
    const byId = new Map(this.tree.map((c) => [c.id, c])), path = (c: OaCategory, k: 'nameRu' | 'nameEn'): string => (c.parentId && byId.has(c.parentId) ? `${path(byId.get(c.parentId)!, k)} › ` : '') + (c[k] || c.nameHy);
    return [...this.cats.values()].map((c) => ({ slug: c.slug, ru: path(c, 'nameRu'), en: path(c, 'nameEn') }));
  }
}

/** Somebody has to do something: they said no, a person there took it down, or data is missing here. */
const isProblem = ({ st }: { st: State }) => ['refused', 'removed', 'rejected', 'blocked', 'not_ready'].includes(st.s) || (LIVE.includes(st.s) && !!st.why);

interface Code { status: string; /** pieces in Access when the code came */ base_qty: number | null }
/**
 * Pieces nobody over there has a right to. Access knows nothing of their buyers until the sale is written down, so a piece comes off for every open code,
 * for every code handed over in the last 24 hours whose sale isn't in Access yet (Access still has as many pieces as when the code came) and for every
 * auction (`held`). Below 0 = a promised piece was sold in the store.
 */
export function leftOf(qty: number, codes: Code[], held = 0): number {
  const open = codes.filter((c) => c.status === 'active').length, issued = codes.filter((c) => c.status !== 'active');
  const left = Math.max(0, ...issued.map((c) => (c.base_qty ?? qty) - qty)); // pieces that have left Access since
  return qty - open - Math.max(0, issued.length - left) - held;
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
