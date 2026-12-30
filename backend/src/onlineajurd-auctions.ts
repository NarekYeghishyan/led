/**
 * Auctions on the marketplace OnlineAjurd with products of the site: admin «OnlineAjurd» → «Аукционы» (/admin/onlineajurd/auctions, super admin), README
 * "OnlineAjurd". A person chooses products, prices and times; the rest happens in the same rounds as the goods (onlineajurd.ts), also while those are off.
 *
 * - A row (table oa_auctions) is planned → live → over. When its time has come the lot is made over there (draft, photos, publish), with the title, text,
 *   specs and photos an item for sale gets. If it can't start (sold out, no photo, data missing, a refusal) it is tried again in every round, for a day.
 * - One piece is kept aside from the start to the end (holding): first it comes off the number the item for sale there shows, then the auction starts. The
 *   winner's code counts for the stock like any other code (leftOf). The stock on the LED site isn't touched: only Access changes it.
 * - Its piece was sold in the store: without bids it is withdrawn by itself after 5 minutes, with bids a person has to decide (short).
 * - Until the first bid text and photos follow our product, afterwards they stay. Terms changed by hand over there are taken over, not undone.
 * - Nobody bid → again at once, as often as asked, cheaper each time, as a relisting of the same lot: people there who wait for it get a message.
 * - Won → the buyer's code decides (settle): handed over = sold; ran out = the store says "handed over late" or "didn't come" (onlineajurd-desk.ts); the
 *   winner dropped out = the store offers it to the next bidder or doesn't (offer_since; without an answer it is over there after 7 days).
 * - Auctions made by hand in the shop's pages over there are shown as well (own = false) and never changed.
 * Names and phones of buyers are never stored.
 */
import { BadRequestException, Body as ReqBody, ConflictException, Controller, Delete, Get, HttpException, Injectable, Logger, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { dealerPrices } from './deal';
import { type AuctionsPart, type Mine, OnlineAjurdService, type Row, type Why } from './onlineajurd';
import { OaError, type OaOffer, OaStop, type OaView } from './onlineajurd-api';
import { MAX_STOCK, type Out } from './onlineajurd-map';
import { canon, changes, DAY, EVERY, hashOf, mark, MIN, type OaRow, OaRows, some, TEXT } from './onlineajurd-rows';
import { CASH_MAX } from './orders';
import { creditMin } from './site-blocks';
import { TelegramService } from './telegram';

/** days = from the day of the start, hour = the hour it ends at (Yerevan), codeHours = how long the winner has to come */
export interface Terms { start: number; step: number; buyNow: number | null; days: number; hour: number; codeHours: number }
/** nobody bid: so many times more, each time so many per cent cheaper */
export interface Again { times: number; drop: number }
/** gone = withdrawn by the program: its piece was sold in the store; failed = could not start for a day */
type Result = 'sold' | 'unsold' | 'nobids' | 'withdrawn' | 'gone' | 'blocked' | 'failed';
interface Auction extends OaRow {
  id: number; product_id: number | null; prev_id: number | null; run: number; own: boolean; title: string; terms: Terms; again: Again | null; tell: boolean; start_at: Date;
  step: 'planned' | 'live' | 'over'; result: Result | null; holding: boolean; gen: number; photo: string | null; price: number | null; bids: number; bidders: number; hearts: number;
  starts_at: Date | null; ends_at: Date | null; closed_at: Date | null; offer_since: Date | null; short_since: Date | null; site_price: number | null; told: string[];
  over_at: Date | null; created_by: string | null; created_at: Date;
}
/** What the form was filled in with last time: per cent of the site's price and the terms for all */
interface Form { startPct: number; stepPct: number; buyPct: number | null; days: number; hour: number; codeHours: number; again: Again | null; tell: boolean }

const RUNS = ['moderation', 'active'], WON = ['ended_with_winner', 'sold_buy_now'];
const ENDS: Record<string, Result> = { ended_no_bids: 'nobids', ended_reserve_not_met: 'nobids', withdrawn: 'withdrawn', suspended: 'blocked' };
const FORM: Form = { startPct: 80, stepPct: 1, buyPct: 100, days: 3, hour: 20, codeHours: 48, again: null, tell: true };
const MAX = 1_000_000_000, MANY = 100;
/** Auctions (a) a person has to do something about: the winner didn't come or dropped out, the piece is gone, it can't start. For the admin home page and the alerts. */
export const OA_WAITS = `(CASE a.step WHEN 'planned' THEN a.hold IS NOT NULL OR a.start_at < now() - interval '10 minutes'
  WHEN 'live' THEN a.offer_since IS NOT NULL OR (a.short_since IS NOT NULL AND a.bids > 0) OR EXISTS (SELECT 1 FROM oa_codes c WHERE c.lot_id = a.lot_id AND c.auction AND c.status = 'expired') ELSE false END)`;
/** Our mark on a lot. With the time of our row: a database brought back from a copy gives the same numbers again. */
const extOf = (r: Pick<Auction, 'id' | 'created_at'>) => `auction-${r.id}-${Math.floor(Number(r.created_at) / 1000).toString(36)}`;
/** The next start price after a round without bids (the same in admin/src/oa-auction-form.tsx). */
export const cheaper = (start: number, drop: number) => { const x = start * (1 - drop / 100); return Math.max(1, x >= 1000 ? Math.round(x / 100) * 100 : Math.round(x)); };
/** What keeps a product from an auction; hidden on the site is no reason: a person has chosen it. */
const missing = (m: Mine, item: Out | null): Why[] => [...m.why.filter((w) => w.k !== 'hidden'), ...(item?.missing || []).map((s) => ({ k: 'spec' as const, ru: s.nameRu || s.nameHy, en: s.nameEn || s.nameHy }))];

/** Their "no" and our "not now" as a code the admin page has the words for. Never 401: that would log the admin out. */
export async function ask<T>(f: () => Promise<T>): Promise<T> {
  try { return await f(); } catch (e) {
    if (e instanceof OaError) throw new HttpException({ message: e.status && e.status < 500 ? e.code : 'OA_DOWN', fields: e.fields }, e.status && e.status < 500 ? 409 : 503);
    if (e instanceof OaStop) throw new HttpException({ message: e.message === 'SCOPE_MISSING' ? e.message : `OA_${e.why.toUpperCase()}` }, 503);
    throw e;
  }
}

@Injectable()
export class OaAuctionsService extends OaRows<Auction> implements AuctionsPart {
  private listAt = 0; private fullAt = 0; private heartsAt = 0; readAt = 0;
  private offers = new Map<number, OaOffer>(); private offersAt = 0; // by lot; has the name of a buyer: in memory only
  private empty = new Map<number, number>(); // won, but nobody has a code: since when
  private doubt = new Map<number, number>(); // perhaps its piece is gone: since when
  constructor(@InjectDataSource() private ds: DataSource, private oa: OnlineAjurdService, private telegram: TelegramService) { super(new Logger('OnlineAjurd auctions')); oa.auctions = this; }
  protected get remote() { return this.oa.api.lots; }
  protected nameOf(r: Auction) { return `auction ${r.id}`; }

  private async rows(where: string, args: unknown[] = []): Promise<Auction[]> {
    return ((await this.ds.query(`SELECT a.* FROM oa_auctions a WHERE ${where} ORDER BY a.start_at, a.id`, args)) as Auction[]).map((r) => ({ ...r, error: r.error || {} }));
  }
  private async one(id: number): Promise<Auction> { const [r] = await this.rows('a.id = $1', [id]); if (!r) throw new NotFoundException(); return r; }
  /** `told` isn't written here: the messages have their own time (tell, admin-alerts.ts). */
  protected async keep(r: Auction) {
    await this.ds.query(`UPDATE oa_auctions SET title = $2, terms = $3, again = $4, tell = $5, start_at = $6, step = $7, result = $8, holding = $9, lot_id = $10, gen = $11, status = $12, url = $13, photo = $14, price = $15,
      bids = $16, bidders = $17, hearts = $18, starts_at = $19, ends_at = $20, closed_at = $21, offer_since = $22, sent = $23, photos = $24, there = $25, pending = $26, bad_photos = $27, hold = $28, error = $29,
      short_since = $30, checked_at = $31, sent_at = $32, over_at = $33, site_price = $34 WHERE id = $1`,
      [r.id, r.title, JSON.stringify(r.terms), r.again && JSON.stringify(r.again), r.tell, r.start_at, r.step, r.result, r.holding, r.lot_id, r.gen, r.status, r.url, r.photo, r.price,
        r.bids, r.bidders, r.hearts, r.starts_at, r.ends_at, r.closed_at, r.offer_since, JSON.stringify(r.sent), JSON.stringify(r.photos), r.there, r.pending, r.bad_photos, r.hold, some(r.error) ? JSON.stringify(r.error) : null,
        r.short_since, r.checked_at, r.sent_at, r.over_at, r.site_price]);
  }
  /** A quarter of an hour before a start too: their form of the category is read then, so a missing spec is known in time. */
  async busy() { return !!(await this.ds.query(`SELECT 1 FROM oa_auctions WHERE step = 'live' OR (step = 'planned' AND start_at < now() + interval '15 minutes') LIMIT 1`)).length; }

  // ------------------------------------------------------------------ their side

  protected saw(r: Auction, v: OaView) {
    const date = (x: string | null | undefined) => (x ? new Date(x) : null);
    Object.assign(r, { status: v.status, url: v.url, price: v.currentPrice ?? null, bids: v.bidCount ?? 0, bidders: v.bidderCount ?? 0, hearts: v.watchCount ?? r.hearts, photo: v.photo ?? r.photo,
      starts_at: date(v.startsAt), ends_at: date(v.endsAt), closed_at: date(v.closedAt), offer_since: date(v.offerPendingSince) });
    this.sawPhotos(r, v);
    if (v.status === 'draft') { if (r.step === 'live') Object.assign(r, { step: 'planned', hold: 'rejected', holding: false }); return; } // a moderator said no
    delete r.error.new; // published, also when the answer to it got lost
    r.title = v.title || r.title; r.hold = v.status === 'suspended' ? 'blocked' : null;
    r.terms = { ...r.terms, start: v.startPrice ?? r.terms.start, step: v.bidStep ?? r.terms.step, buyNow: v.buyNowPrice ?? null };
    if (v.durationDays && v.endHour) Object.assign(r.terms, { days: v.durationDays, hour: v.endHour, codeHours: v.codeValidHours ?? r.terms.codeHours });
    if (RUNS.includes(v.status)) Object.assign(r, { step: 'live', result: null, over_at: null, holding: true });
    else if (ENDS[v.status]) this.over(r, ENDS[v.status]);
    else if (r.step === 'planned' || (r.offer_since && r.result === 'unsold')) Object.assign(r, { step: 'live', result: null, over_at: null }); // won: settle() goes on
  }
  private over(r: Auction, result: Result) { if (r.step !== 'over' || (r.result !== result && r.result !== 'gone')) Object.assign(r, { step: 'over', result, holding: false, short_since: null, over_at: r.closed_at ?? new Date() }); }
  private forget(r: Auction) { Object.assign(r, { lot_id: null, gen: r.gen + 1, status: null, url: null, sent: {}, photos: [], there: [], pending: [], hold: null, checked_at: null }); }
  protected async look(r: Auction) {
    await super.look(r);
    if (r.hold !== 'removed') return;
    if (r.step === 'planned') this.forget(r); else { r.hold = null; this.over(r, 'withdrawn'); } // only a draft can disappear
    await this.keep(r);
  }

  /** What has changed over there since the last time, once a day the last 40 days. Bids count as a change, hearts don't: those are read every 5 minutes. */
  async read() {
    const now = Date.now();
    if (!this.oa.can('lots:read') || (now - this.listAt < 5 * EVERY && !(await this.busy()))) return; // nothing of ours to follow: now and then a look for auctions made by hand
    const whole = now - this.fullAt > DAY, rows = await this.rows(`a.step <> 'over' OR a.over_at > now() - interval '40 days'`), byLot = new Map(rows.filter((r) => r.lot_id).map((r) => [r.lot_id!, r]));
    const live = rows.filter((r) => r.step === 'live' && r.lot_id), list = await this.oa.api.list<OaView>(`/lots?kind=auction&updatedSince=${new Date(whole ? now - 40 * DAY : this.listAt - MIN).toISOString()}`);
    if (now - this.heartsAt > 5 * EVERY && live.some((r) => r.status === 'active')) { list.push(...(await this.oa.api.list<OaView>('/lots?kind=auction&status=active'))); this.heartsAt = now; }
    for (const v of list) {
      const r = byLot.get(v.id) ?? (await this.adopt(v, rows));
      if (!r) continue;
      byLot.set(v.id, r);
      const before = canon(r);
      this.saw(r, v); if (canon(r) !== before) await this.keep(r);
    }
    if (whole) for (const r of live) if (!list.some((v) => v.id === r.lot_id)) await this.look(r);
    this.listAt = now; if (whole) this.fullAt = now;
    await this.settle([...byLot.values()].filter((r) => r.step === 'live' && WON.includes(r.status!)));
    const asked = [...byLot.values()].filter((r) => r.step === 'live' && r.offer_since);
    if (!asked.length) this.offers.clear();
    else if (now - this.offersAt > 10 * EVERY || asked.some((r) => !this.offers.has(r.lot_id!))) { this.offers = new Map((await this.oa.api.offers()).data.map((o) => [o.lotId, o])); this.offersAt = now; }
    this.readAt = now;
  }
  /** A lot we don't know: ours after a lost answer, or made by hand in the shop's pages over there. */
  private async adopt(v: OaView, rows: Auction[]): Promise<Auction | null> {
    const id = Number(/^auction-(\d{1,9})-/.exec(v.externalId || '')?.[1]), src = id ? (await this.rows('a.id = $1', [id])).find((r) => extOf(r) === v.externalId) : undefined;
    const lost = src && rows.find((r) => !r.lot_id && r.step === 'planned' && (r.id === src.id || (r.prev_id === src.id && v.relistedFromId === src.lot_id)));
    if (lost) { lost.lot_id = v.id; return lost; }
    if (v.status === 'draft' || (!RUNS.includes(v.status) && !(v.closedAt && Date.parse(v.closedAt) > Date.now() - 30 * DAY))) return null;
    const again = src && src.lot_id === v.relistedFromId ? src : undefined; // relisted by hand: the next round of ours, so we don't make one too
    const [n] = await this.ds.query(`INSERT INTO oa_auctions (product_id, own, title, terms, start_at, lot_id, step, created_by, prev_id, run)
      VALUES (COALESCE($1::int, (SELECT id FROM products WHERE external_id = $2)), false, $3, $4, $5, $6, 'live', 'OnlineAjurd', $7, $8) ON CONFLICT (lot_id) DO NOTHING RETURNING id`,
      [src?.product_id ?? null, /^\d{1,9}$/.test(v.externalId || '') ? Number(v.externalId) : null, v.title, JSON.stringify({ start: v.startPrice ?? 0, step: v.bidStep ?? 0, buyNow: v.buyNowPrice ?? null, days: 0, hour: 0, codeHours: 0 }), v.startsAt ?? new Date(), v.id, again?.id ?? null, again ? again.run + 1 : 1]);
    if (!n) return null; // known already, but over long ago
    const r = await this.one(n.id);
    if (RUNS.includes(v.status)) await this.look(r); // the rest of its terms
    return r;
  }

  private async codesOf(rows: Auction[]) {
    const out = new Map<number, string[]>();
    for (const c of await this.ds.query(`SELECT lot_id, status FROM oa_codes WHERE lot_id = ANY($1::int[])`, [rows.map((r) => r.lot_id)]) as { lot_id: number; status: string }[]) out.set(c.lot_id, [...(out.get(c.lot_id) || []), c.status]);
    return out;
  }
  /** Won: who has it now? */
  private async settle(rows: Auction[]) {
    if (!rows.length) return;
    let codes = await this.codesOf(rows);
    if (rows.some((r) => !codes.has(r.lot_id!))) { await this.oa.readCodes(); codes = await this.codesOf(rows); } // it ended a moment ago
    for (const r of rows) {
      const before = canon(r), l = codes.get(r.lot_id!) || [], since = this.empty.get(r.lot_id!) ?? Date.now();
      this.empty.delete(r.lot_id!);
      if (l.includes('issued')) this.over(r, 'sold');
      else if (r.offer_since || ['active', 'offered', 'expired'].some((s) => l.includes(s))) r.holding = !l.includes('active'); // an open code counts itself
      else if (Date.now() - since > EVERY * 0.8) this.over(r, 'unsold'); // nobody is left. Between two of their steps it looks the same for a moment
      else { r.holding = true; this.empty.set(r.lot_id!, since); }
      if (canon(r) !== before) await this.keep(r);
    }
  }

  // ------------------------------------------------------------------ sending

  /** `all` = our products, `goods` = the items for sale there. */
  async send(all: Map<number, Mine>, goods: Map<number, Row>) {
    if (!this.oa.can('lots:read', 'lots:write')) return false;
    await this.repeat(all, goods);
    const rows = await this.rows(`a.step <> 'over'`), of = (r: Auction) => (r.product_id ? all.get(r.product_id) : undefined), min = await creditMin(this.ds);
    await this.short(rows, all);
    let more = false;
    for (const r of rows) {
      if (r.step !== 'planned' || r.hold) continue;
      if (Number(r.start_at) <= Date.now()) more = (await this.begin(r, of(r), goods, min)) || more; else if (of(r)) await this.oa.item(of(r)!, true);
    }
    for (const r of rows) if (r.own && r.step === 'live' && !r.bids && RUNS.includes(r.status!)) await this.follow(r, of(r), min);
    return more;
  }

  /** The product as an auction. The price in the end isn't known: cash and instalments are offered where they are possible at any price. */
  private body(r: Auction, m: Mine, item: Out, min: number) {
    const { title, categoryId, condition, description, specs, specValues, pickupMethods } = item.body, t = r.terms;
    return {
      externalId: extOf(r), title, categoryId, condition, description, specs, specValues, startPrice: t.start, bidStep: t.step, buyNowPrice: t.buyNow, durationDays: t.days, endHour: t.hour, codeValidHours: t.codeHours,
      pickupMethods, paymentMethods: [...(m.price <= CASH_MAX ? ['cash'] : []), 'card', ...(t.start >= min ? ['installment'] : [])],
    };
  }

  /** Its time has come. true = go on in another round right away. When it can't start the page says why (state). */
  private async begin(r: Auction, m: Mine | undefined, goods: Map<number, Row>, min: number): Promise<boolean> {
    if (Date.now() - Number(r.start_at) > DAY) {
      if (r.lot_id) await this.remote.remove(r.lot_id).catch((e) => { if (!(e instanceof OaError)) throw e; });
      this.over(r, 'failed'); await this.keep(r); return false;
    }
    const item = m ? await this.oa.item(m, true) : null;
    if (!m || !item || missing(m, item).length) return false;
    const body = this.body(r, m, item, min), data = [body, m.photos, r.gen], e = r.error.new;
    if (e?.hash === hashOf(data) && (!e.retry || e.retry > Date.now())) return false;
    // its piece leaves the item for sale first; bought there at this very moment → count again
    if (r.holding ? m.left < 0 : m.left < 1) { if (r.holding) { r.holding = false; await this.keep(r); } return false; }
    if (!r.holding) { r.holding = true; m.left--; m.stock = Math.min(MAX_STOCK, m.left); await this.keep(r); }
    if (!(await this.oa.giveUp(goods.get(m.id), m))) return false;
    if ((await this.oa.readCodes()).has(m.id)) return true;
    await this.part(r, 'new', data, async () => {
      if (!r.lot_id) await this.make(r, body); else if (!r.checked_at) await this.look(r); // its number came from their list, after a lost answer
      if (!r.lot_id || r.hold || r.step === 'live') return;
      if (r.prev_id && !r.photos.length && r.there.length) await this.samePhotos(r);
      const patch = changes(Object.keys(body), body, r);
      if (some(patch)) await this.change(r, patch);
      await this.bringPhotos(r, m.photos);
      const v = await this.remote.publish(r.lot_id, !r.tell);
      r.sent_at = r.checked_at = new Date(); r.site_price = m.price; this.saw(r, v); await this.keep(r);
    });
    if (r.step === 'planned' && r.holding && r.error.new && !r.error.new.retry) { r.holding = false; await this.keep(r); } // refused: the piece is for sale again
    return false;
  }
  private async make(r: Auction, body: Record<string, unknown>) {
    const [prev] = r.prev_id ? await this.rows('a.id = $1', [r.prev_id]) : [], key = `led-${extOf(r)}-${r.gen}`;
    try {
      const again = prev?.lot_id && ['ended_no_bids', 'withdrawn'].includes(prev.status!) ? await this.oa.api.relist(prev.lot_id, key).catch((e) => { if (e instanceof OaError && ['LOT_NOT_RELISTABLE', 'NOT_FOUND'].includes(e.code)) return null; throw e; }) : null;
      const v = again ?? (await this.remote.create(body, `${key}-${hashOf(body)}`));
      r.lot_id = v.id; r.checked_at = r.sent_at = new Date(); this.saw(r, v);
      if (!again) r.sent = Object.fromEntries(Object.entries(body).map(([k, x]) => [k, mark(x)])); // a relisted one has the old text and terms: everything is sent once
      await this.keep(r);
    } catch (e) {
      if (!(e instanceof OaError) || e.code !== 'EXTERNAL_ID_TAKEN' || !e.lotId) throw e;
      if ((await this.rows('a.lot_id = $1', [e.lotId])).length) { this.over(r, 'failed'); return this.keep(r); } // it runs already as another one of ours
      r.lot_id = e.lotId; await this.look(r);
    }
  }
  /** A relisted lot has copies of the photos in the same order: they needn't be sent again. */
  private async samePhotos(r: Auction) {
    const [p] = await this.rows('a.id = $1', [r.prev_id]);
    if (p?.there.length === r.there.length) r.photos = p.photos.map((x) => ({ src: x.src, id: r.there[p.there.indexOf(x.id)] })).filter((x) => x.id);
    await this.keep(r);
  }

  /** Until the first bid it looks like our product. */
  private async follow(r: Auction, m: Mine | undefined, min: number) {
    const item = m ? await this.oa.item(m, true) : null;
    if (!m || !item || missing(m, item).length) return;
    const patch = changes(TEXT, this.body(r, m, item, min), r);
    await this.part(r, 'photos', m.photos, () => this.bringPhotos(r, m.photos));
    if (some(patch)) await this.part(r, 'text', patch, () => this.change(r, patch));
  }

  /**
   * More pieces are promised than Access has. Running auctions without bids give way, the youngest first; one with bids is shown to a person. If Access has a
   * piece for every auction and only the open codes are too many, a buyer has most likely just got his one and the code isn't closed yet: wait two hours.
   */
  private async short(rows: Auction[], all: Map<number, Mine>) {
    const by = new Map<number, Auction[]>();
    for (const r of rows) if (r.step === 'live' && r.product_id && RUNS.includes(r.status!)) by.set(r.product_id, [...(by.get(r.product_id) || []), r]);
    for (const [id, l] of by) {
      const m = all.get(id);
      let n = m ? -m.left : 0, sure = m ? m.held - m.qty : 0;
      for (const r of l.sort((a, b) => Number(!!a.bids) - Number(!!b.bids) || Number(b.starts_at) - Number(a.starts_at))) {
        const maybe = n-- > 0, since = this.doubt.get(r.id) ?? Date.now();
        if (maybe) this.doubt.set(r.id, since); else this.doubt.delete(r.id);
        const is = maybe && Date.now() - since > (sure-- > 0 ? 2 : 120) * EVERY;
        if (is !== !!r.short_since) { r.short_since = is ? new Date() : null; await this.keep(r); }
        if (!is || !r.own || r.bids || Date.now() - Number(r.short_since) < 3 * EVERY) continue;
        await this.part(r, 'price', 'withdraw', () => this.withdraw(r, 'gone'));
        if (!r.holding) m!.left++;
      }
    }
  }
  private async withdraw(r: Auction, result: 'withdrawn' | 'gone' = 'withdrawn') {
    const a = await this.remote.remove(r.lot_id!);
    if (a.lot) this.saw(r, a.lot); else { this.forget(r); this.over(r, result); }
    if (r.result === 'withdrawn') r.result = result;
    await this.keep(r);
  }

  /** Nobody bid: the next round, cheaper. Not when the product is sold out by now. */
  private async repeat(all: Map<number, Mine>, goods: Map<number, Row>) {
    const l = await this.rows(`a.own AND a.result = 'nobids' AND (a.again->>'times')::int > 0 AND a.over_at > now() - interval '1 day' AND NOT EXISTS (SELECT 1 FROM oa_auctions n WHERE n.prev_id = a.id)`);
    const away = l.map((r) => r.product_id).filter((x): x is number => !!x && !all.has(x));
    if (away.length) for (const [id, m] of await this.oa.mine(goods, away)) all.set(id, m);
    for (const r of l) {
      const m = r.product_id ? all.get(r.product_id) : undefined, a = r.again!;
      if (!m || m.left < 1 || missing(m, null).length) { r.again = null; await this.keep(r); continue; }
      await this.add({ product_id: r.product_id!, prev_id: r.id, run: r.run + 1, title: r.title, terms: { ...r.terms, start: cheaper(r.terms.start, a.drop) }, again: a.times > 1 ? { ...a, times: a.times - 1 } : null, tell: r.tell, start_at: new Date(), site_price: m.price, by: r.created_by || '' });
    }
  }
  private async add(x: { product_id: number; prev_id: number | null; run: number; title: string; terms: Terms; again: Again | null; tell: boolean; start_at: Date; site_price: number; by: string }): Promise<number> {
    return (await this.ds.query(`INSERT INTO oa_auctions (product_id, prev_id, run, title, terms, again, tell, start_at, site_price, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [x.product_id, x.prev_id, x.run, x.title, JSON.stringify(x.terms), x.again && JSON.stringify(x.again), x.tell, x.start_at, x.site_price, x.by]))[0].id;
  }

  /** "It has started, put it aside" for the staff chats; the news for the administrator: admin-alerts.ts. */
  async tell() {
    const l = await this.ds.query(`SELECT a.id, a.title, a.terms, a.ends_at AS until, p.external_id AS article FROM oa_auctions a LEFT JOIN products p ON p.id = a.product_id
      WHERE a.own AND a.step = 'live' AND a.status = 'active' AND a.starts_at > now() - interval '1 day' AND NOT 'start' = ANY(a.told) ORDER BY a.id`) as { id: number; title: string; terms: Terms; until: Date | null; article: number | null }[];
    if (l.length && (await this.telegram.marketAuctions(l.map((x) => ({ ...x, start: x.terms.start }))))) await this.mark(l.map((x) => x.id), 'start');
  }
  async mark(ids: number[], what: string) { if (ids.length) await this.ds.query(`UPDATE oa_auctions SET told = array_append(told, $2) WHERE id = ANY($1::int[]) AND NOT $2 = ANY(told)`, [ids, what]); }

  // ------------------------------------------------------------------ admin

  /** What a person sees; `m` = the product, `code` = the newest code. */
  private state(r: Auction, m: Mine | undefined, item: Out | null, code: string | undefined): { s: string; why?: (Why | { k: 'stock' })[]; trouble?: { code: string; fields: Record<string, string>; retry: number | null } } {
    if (r.step === 'over') return { s: r.result || 'withdrawn' };
    if (r.step === 'planned') {
      if (r.hold) return { s: 'rejected' };
      const e = r.error.new, late = Number(r.start_at) <= Date.now(), why = m ? [...missing(m, item), ...(m.left < (r.holding ? 0 : 1) ? [{ k: 'stock' as const }] : [])] : [{ k: 'stock' as const }];
      if (late && e && (!e.retry || e.tries >= 3)) return { s: 'stuck', trouble: { code: e.code, fields: e.fields, retry: e.retry } };
      return { s: late ? (why.length ? 'stuck' : 'starting') : 'planned', ...(why.length ? { why } : {}) };
    }
    if (r.status === 'moderation') return { s: 'approval' };
    if (r.status === 'active') return { s: Number(r.ends_at) > Date.now() ? 'running' : 'closing' };
    return { s: code === 'active' ? 'won' : code === 'expired' ? 'late' : code === 'offered' ? 'offered' : r.offer_since ? 'decide' : code === 'issued' ? 'sold' : 'closing' };
  }
  private async lines(rows: Auction[]) {
    const all = await this.oa.mine(new Map(), [...new Set(rows.map((r) => r.product_id).filter((x): x is number => !!x))]);
    const codes = new Map((await this.ds.query(`SELECT DISTINCT ON (lot_id) lot_id, code, status, amount, valid_until AS until, place FROM oa_codes WHERE lot_id = ANY($1::int[]) ORDER BY lot_id, (status <> 'closed') DESC, created_at DESC`, [rows.map((r) => r.lot_id).filter(Boolean)]) as
      { lot_id: number; code: string; status: string; amount: number; until: Date | null; place: number | null }[]).map(({ lot_id, ...c }) => [lot_id, c]));
    const out = [];
    for (const r of rows) {
      const m = r.product_id ? all.get(r.product_id) : undefined, c = r.lot_id ? codes.get(r.lot_id) : undefined;
      out.push({
        id: r.id, own: r.own, productId: r.product_id, code: m?.code ?? null, name: m?.name ?? r.title, photo: m?.photos[0] ?? r.photo, ...this.state(r, m, m && r.step === 'planned' ? await this.oa.item(m, false) : null, c?.status),
        terms: r.terms, again: r.again, tell: r.tell, run: r.run, price: r.price, bids: r.bids, bidders: r.bidders, hearts: r.hearts, startAt: r.start_at, startsAt: r.starts_at, endsAt: r.ends_at, overAt: r.over_at, url: r.url,
        /** the site's price now, or the one it had when it was over */ sitePrice: r.step === 'over' ? r.site_price : m?.price ?? r.site_price, short: !!r.short_since,
        buyer: c && c.status !== 'closed' ? { status: c.status, amount: c.amount, until: c.until, place: c.place, code: c.code } : null, offer: r.offer_since && r.step === 'live' ? this.offers.get(r.lot_id!) ?? null : null,
      });
    }
    return out;
  }
  /** Which permissions of the key are missing? null = not known yet. */
  private lack() { const s = this.oa.about().scopes; return s && ['lots:read', 'lots:write', 'vouchers:write'].filter((x) => !s.includes(x)); }

  /** Somebody looks at the page: the last minutes of an auction are followed closely, not once a minute. */
  private watch(l: { s: string; endsAt: Date | null }[]) {
    const now = Date.now();
    if (now - this.readAt > 14_000 && !this.oa.about().scarce && l.some((x) => ['starting', 'closing'].includes(x.s) || (x.s === 'running' && Number(x.endsAt) - now < 10 * MIN))) this.oa.kick('auctions');
  }

  /** Everything that isn't over; the page filters it. */
  async view() {
    const { scopes, ...about } = this.oa.about();
    if (!about.key) return { key: false };
    const items = await this.lines(await this.rows(`a.step <> 'over'`)), lack = this.lack();
    if (!scopes || lack?.length) this.oa.kick('shop'); else this.watch(items); // the key may get its permissions this very moment
    const [sold] = await this.ds.query(`SELECT count(*)::int AS n, COALESCE(sum(c.amount), 0)::float AS sum, round(avg(100.0 * c.amount / NULLIF(a.site_price, 0)))::int AS pct
      FROM oa_auctions a JOIN oa_codes c ON c.lot_id = a.lot_id AND c.status = 'issued' WHERE a.result = 'sold' AND a.over_at > now() - interval '30 days'`);
    return { ...about, lack, items, sold, over: (await this.ds.query(`SELECT count(*)::int AS n FROM oa_auctions WHERE step = 'over'`))[0].n, now: new Date() };
  }
  /** Numbers next to the tabs «Аукционы» and «Выдача». */
  async tabs() { return (await this.ds.query(`SELECT (SELECT count(*)::int FROM oa_auctions a WHERE ${OA_WAITS}) AS waits, (SELECT count(*)::int FROM oa_codes WHERE status = 'active') AS codes`))[0]; }
  async history(q: string, page: number) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, where = `a.step = 'over' AND ($1 = '%%' OR a.title ILIKE $1 OR EXISTS (SELECT 1 FROM products p WHERE p.id = a.product_id AND (p.name ILIKE $1 OR p.external_id::text LIKE $1)))`;
    const [{ n }] = await this.ds.query(`SELECT count(*)::int AS n FROM oa_auctions a WHERE ${where}`, [like]);
    const ids = (await this.ds.query(`SELECT a.id FROM oa_auctions a WHERE ${where} ORDER BY a.over_at DESC, a.id DESC LIMIT 50 OFFSET $2`, [like, (page - 1) * 50]) as { id: number }[]).map((x) => x.id);
    const lines = new Map((await this.lines(await this.rows('a.id = ANY($1::int[])', [ids]))).map((x) => [x.id, x]));
    return { total: n, items: ids.map((id) => lines.get(id)!) };
  }
  /** One auction with its bids (asked now), the rounds before and after it, its codes and who did what. */
  async detail(id: number) {
    const r = await this.one(id), [line] = await this.lines([r]), about = this.oa.about();
    this.watch([line]);
    const bids = r.lot_id && r.bids && about.key && this.oa.can('lots:read') ? await this.oa.person.bids(r.lot_id).catch(() => null) : null;
    const chain = await this.ds.query(`WITH RECURSIVE b AS (SELECT id, prev_id FROM oa_auctions WHERE id = $1 UNION SELECT a.id, a.prev_id FROM oa_auctions a JOIN b ON a.id = b.prev_id),
        f AS (SELECT id FROM oa_auctions WHERE id = $1 UNION SELECT a.id FROM oa_auctions a JOIN f ON a.prev_id = f.id)
      SELECT a.id, a.run, a.step, a.result, a.price, a.bids, (a.terms->>'start')::float AS start, COALESCE(a.starts_at, a.start_at) AS at FROM oa_auctions a WHERE a.id IN (SELECT id FROM b UNION SELECT id FROM f) ORDER BY a.run, a.id`, [id]);
    const codes = r.lot_id ? await this.ds.query(`SELECT code, status, place, amount, valid_until AS until, created_at AS at, closed_at AS "closedAt" FROM oa_codes WHERE lot_id = $1 ORDER BY created_at`, [r.lot_id]) : [];
    const log = await this.ds.query(`SELECT at, action, changes FROM change_log WHERE entity = 'oa_auction' AND row_key = $1 ORDER BY at DESC, id DESC LIMIT 30`, [String(id)]);
    return { ...line, title: r.title, createdBy: r.created_by, createdAt: r.created_at, bidList: bids?.data ?? null, chain: chain.length > 1 ? chain : [], codes, log, lack: this.lack(), link: about.link };
  }

  /** Products for the form, by Access code: price, what is free, what is missing, how it went the last times. */
  async products(codes: number[]) {
    if (!this.oa.about().key) return { key: false, items: [], form: FORM };
    await this.oa.ready();
    if (this.lack()?.length) this.oa.kick('shop'); // perhaps it has just got them
    const ids = (await this.ds.query(`SELECT id FROM products WHERE external_id = ANY($1::int[]) AND deleted_at IS NULL`, [codes]) as { id: number }[]).map((x) => x.id), all = await this.oa.mine(new Map(), ids), dealer = await dealerPrices(this.ds, ids);
    const there = new Map((await this.ds.query(`SELECT product_id AS id, url, stock FROM oa_items WHERE product_id = ANY($1::int[]) AND step = 'live' AND hold IS NULL`, [ids]) as { id: number; url: string | null; stock: number | null }[]).map((x) => [x.id, x]));
    const before = new Map((await this.ds.query(`SELECT a.product_id AS id, count(*) FILTER (WHERE a.step <> 'over')::int AS busy,
        (SELECT jsonb_agg(z) FROM (SELECT b.id, b.result, b.bids, b.price, (b.terms->>'start')::float AS start, b.over_at AS at FROM oa_auctions b WHERE b.product_id = a.product_id AND b.step = 'over' ORDER BY b.over_at DESC LIMIT 3) z) AS last
      FROM oa_auctions a WHERE a.product_id = ANY($1::int[]) GROUP BY 1`, [ids]) as { id: number; busy: number; last: unknown[] | null }[]).map((x) => [x.id, x]));
    const items = [];
    for (const c of codes) {
      const m = [...all.values()].find((x) => x.code === c);
      if (!m) continue;
      const item = await ask(() => this.oa.item(m, true, this.oa.person)).catch(() => null);
      items.push({ id: m.id, code: m.code, name: m.name, photo: m.photos[0] ?? null, price: m.price, dealer: dealer.get(m.id) ?? null, qty: m.qty, free: m.left, hidden: !m.offered, why: missing(m, item), there: there.get(m.id) ?? null, busy: before.get(m.id)?.busy ?? 0, last: before.get(m.id)?.last ?? [] });
    }
    const [f] = await this.ds.query(`SELECT data FROM app_settings WHERE key = 'oa_auctions'`);
    return { key: true, lack: this.lack(), link: this.oa.about().link, items, form: { ...FORM, ...(f?.data as Partial<Form>) } };
  }

  private async note(action: string, r: { id: number; title: string }, code: number | null, changes: Record<string, unknown>) {
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, row_key, name, changes) VALUES ('oa_auction', $1, $2, $3, $4, $5)`, [action, code, String(r.id), r.title, JSON.stringify(changes)]);
  }
  private async articleOf(r: Auction): Promise<number | null> { return r.product_id ? (await this.ds.query(`SELECT external_id AS c FROM products WHERE id = $1`, [r.product_id]))[0]?.c ?? null : null; }

  async create(b: Record<string, unknown>, by: string) {
    if (!this.oa.about().key) throw new BadRequestException('OnlineAjurd не подключён');
    const list = (Array.isArray(b?.items) ? b.items : []) as Record<string, unknown>[], common = obj(b?.common), again = cleanAgain(common.again), tell = common.tell !== false;
    if (!list.length || list.length > MANY) throw new BadRequestException(`Выберите товары: от 1 до ${MANY}`);
    const ready = list.map((x) => ({ code: int(x.code, 1, 2 ** 31 - 1, 'товар'), terms: cleanTerms({ ...common, ...x }), at: cleanStart(x.startAt), prev: x.prevId ? int(x.prevId, 1, 2 ** 31 - 1, 'повтор') : null }));
    const codes = ready.map((x) => x.code), ids = (await this.ds.query(`SELECT id FROM products WHERE external_id = ANY($1::int[]) AND deleted_at IS NULL`, [codes]) as { id: number }[]).map((x) => x.id);
    const all = new Map([...(await this.oa.mine(new Map(), ids)).values()].map((m) => [m.code, m])), out: number[] = [];
    for (const x of ready) {
      const m = all.get(x.code);
      if (!m) throw new BadRequestException(`Товар с кодом ${x.code} не найден`);
      if (x.at ? m.qty < 1 : ready.filter((y) => y.code === x.code && !y.at).length > m.left) throw new BadRequestException(`Нет свободной штуки: ${m.name}, код ${x.code}`);
    }
    for (const x of ready) {
      const m = all.get(x.code)!, [prev] = x.prev ? await this.rows(`a.id = $1 AND a.product_id = $2 AND a.step = 'over' AND NOT EXISTS (SELECT 1 FROM oa_auctions n WHERE n.prev_id = a.id)`, [x.prev, m.id]) : [];
      const id = await this.add({ product_id: m.id, prev_id: prev?.id ?? null, run: prev ? prev.run + 1 : 1, title: m.src.nameHy || m.name, terms: x.terms, again, tell, start_at: x.at ?? new Date(), site_price: m.price, by });
      await this.note('created', { id, title: m.name }, m.code, { by: [null, by], start: [null, x.terms.start], buyNow: [null, x.terms.buyNow], startAt: [null, x.at] });
      out.push(id);
    }
    const pct = (v: unknown, or: number) => { const n = Number(v); return n > 0 && n <= 1000 ? n : or; }, t = ready[0].terms;
    const form: Form = { startPct: pct(common.startPct, FORM.startPct), stepPct: pct(common.stepPct, FORM.stepPct), buyPct: common.buyPct ? pct(common.buyPct, 100) : null, days: t.days, hour: t.hour, codeHours: t.codeHours, again, tell: list.length > 20 ? FORM.tell : tell };
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('oa_auctions', $1, now(), $2) ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = now(), updated_by = $2`, [JSON.stringify(form), by]);
    this.oa.kick();
    return { ids: out };
  }

  /** Terms change until the first bid; how often it is repeated at any time. */
  async edit(id: number, b: Record<string, unknown>, by: string) {
    await this.oa.alone(() => ask(async () => {
      const r = await this.one(id), was = { ...r.terms }, again = 'again' in b ? cleanAgain(b.again) : r.again;
      if (!r.own) throw new ConflictException('NOT_OURS');
      if (r.step === 'over' || (r.step === 'live' && !RUNS.includes(r.status!))) throw new ConflictException('AUCTION_OVER');
      const terms = 'start' in b ? cleanTerms({ ...r.terms, ...b }) : r.terms, moved = r.step === 'planned' && 'startAt' in b, start = moved ? cleanStart(b.startAt) ?? new Date() : r.start_at;
      if (r.step === 'planned') Object.assign(r, { terms, start_at: start, error: {}, tell: 'tell' in b ? b.tell === true : r.tell });
      else if (canon(terms) !== canon(was)) {
        await this.look(r);
        if (r.bids) throw new ConflictException('LOT_HAS_BIDS');
        if (!RUNS.includes(r.status!)) throw new ConflictException('AUCTION_OVER');
        const names = { start: 'startPrice', step: 'bidStep', buyNow: 'buyNowPrice', days: 'durationDays', hour: 'endHour', codeHours: 'codeValidHours' } as const;
        await this.change(r, Object.fromEntries((Object.keys(names) as (keyof Terms)[]).filter((k) => terms[k] !== r.terms[k]).map((k) => [names[k], terms[k]])));
      }
      r.again = again; await this.keep(r);
      const diff = Object.fromEntries((Object.keys(terms) as (keyof Terms)[]).filter((k) => r.terms[k] !== was[k]).map((k) => [k, [was[k], r.terms[k]]]));
      await this.note('updated', r, await this.articleOf(r), { by: [null, by], ...diff, ...(moved ? { startAt: [null, start] } : {}) });
    }));
  }
  /** A planned one is deleted, a running one taken off while nobody has bid. */
  async cancel(id: number, by: string) {
    await this.oa.alone(() => ask(async () => {
      const r = await this.one(id), code = await this.articleOf(r);
      if (!r.own) throw new ConflictException('NOT_OURS');
      if (r.step === 'planned') {
        if (r.lot_id) await this.remote.remove(r.lot_id).catch((e) => { if (!(e instanceof OaError) || e.status !== 404) throw e; });
        await this.ds.query(`UPDATE oa_auctions SET again = NULL WHERE id = $1`, [r.prev_id]); // or the next round of the one before would come back
        await this.ds.query(`DELETE FROM oa_auctions WHERE id = $1`, [id]);
      } else if (r.step === 'live' && RUNS.includes(r.status!)) {
        try { await this.withdraw(r); } catch (e) { if (e instanceof OaError && e.code === 'LOT_HAS_BIDS') await this.look(r); throw e; }
      } else throw new ConflictException('AUCTION_OVER');
      await this.note('deleted', r, code, { by: [null, by] });
    }));
  }
  /** Now instead of later, or once more after a refusal. */
  async startNow(id: number, by: string) {
    await this.oa.alone(async () => {
      const r = await this.one(id);
      if (r.step !== 'planned') throw new ConflictException('AUCTION_OVER');
      Object.assign(r, { start_at: new Date(), hold: null, error: {}, bad_photos: [] }); await this.keep(r);
      await this.note('updated', r, await this.articleOf(r), { by: [null, by], startAt: [null, r.start_at] });
    });
  }
  /** The winner dropped out: offer it to the next bidder, or let it be. */
  async offer(id: number, yes: boolean, codeHours: unknown, by: string) {
    const hours = yes ? int(codeHours, 1, 720, 'срок кода') : 0;
    await this.oa.alone(() => ask(async () => {
      const r = await this.one(id), key = `led-offer-${r.lot_id}-${Number(r.offer_since)}`;
      if (r.step !== 'live' || !r.offer_since) throw new ConflictException('NO_OFFER_PENDING');
      try { if (yes) await this.oa.api.offerNext(r.lot_id!, hours, `${key}-${hours}`); else await this.oa.api.offerSkip(r.lot_id!, `${key}-skip`); } finally { await this.look(r); }
      await this.oa.readCodes(); await this.settle([r]);
      if (!yes && r.step === 'live' && !r.offer_since) { this.over(r, 'unsold'); await this.keep(r); }
      await this.note('updated', r, await this.articleOf(r), { by: [null, by], offer: [null, yes ? `next, ${hours} h` : 'skip'] });
    }));
  }
}

const obj = (x: unknown) => (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
function int(x: unknown, min: number, max: number, name: string): number {
  const n = Number(x);
  if (x === null || x === '' || !Number.isInteger(n) || n < min || n > max) throw new BadRequestException(`Проверьте поле «${name}»: целое число от ${min} до ${max}`);
  return n;
}
function cleanTerms(x: Record<string, unknown>): Terms {
  const start = int(x.start, 1, MAX, 'начальная цена'), buyNow = x.buyNow === null || x.buyNow === undefined || x.buyNow === '' ? null : int(x.buyNow, 1, MAX, 'купить сразу');
  if (buyNow !== null && buyNow <= start) throw new BadRequestException('«Купить сразу» должно быть выше начальной цены');
  return { start, step: int(x.step, 1, MAX, 'шаг ставки'), buyNow, days: int(x.days, 1, 7, 'сколько дней'), hour: int(x.hour, 9, 22, 'час окончания'), codeHours: int(x.codeHours, 1, 720, 'срок кода') };
}
function cleanAgain(x: unknown): Again | null { const o = obj(x); return Number(o.times) > 0 ? { times: int(o.times, 1, 5, 'сколько раз повторить'), drop: int(o.drop ?? 0, 0, 50, 'снижение цены, %') } : null; }
function cleanStart(x: unknown): Date | null {
  if (x === null || x === undefined || x === '') return null;
  const d = new Date(String(x));
  if (Number.isNaN(Number(d)) || Number(d) > Date.now() + 60 * DAY) throw new BadRequestException('Начало: не позже чем через 60 дней');
  return Number(d) < Date.now() ? null : d;
}

type AdminReq = { user?: AdminClaims };
@Controller('admin/onlineajurd/auctions')
@UseGuards(JwtGuard)
export class OaAuctionsController {
  constructor(private a: OaAuctionsService) {}
  private by(req: AdminReq) { requireAdmin(req); return req.user?.email || 'admin'; }
  @Get() view(@Req() req: AdminReq) { requireAdmin(req); return this.a.view(); }
  @Get('tabs') tabs(@Req() req: AdminReq) { requireAdmin(req); return this.a.tabs(); }
  @Get('history') history(@Req() req: AdminReq, @Query('q') q = '', @Query('page') page = '1') { requireAdmin(req); return this.a.history(String(q).trim().slice(0, 100), Math.min(10_000, Math.max(1, Math.trunc(Number(page)) || 1))); }
  @Get('products') products(@Req() req: AdminReq, @Query('codes') codes = '') { requireAdmin(req); return this.a.products([...new Set(String(codes).split(',').map(Number).filter((x) => Number.isInteger(x) && x > 0 && x < 2 ** 31))].slice(0, MANY)); }
  @Get(':id') detail(@Req() req: AdminReq, @Param('id', ParseIntPipe) id: number) { requireAdmin(req); return this.a.detail(id); }
  @Post() create(@Req() req: AdminReq, @ReqBody() b: Record<string, unknown>) { return this.a.create(b, this.by(req)); }
  @Patch(':id') async edit(@Req() req: AdminReq, @Param('id', ParseIntPipe) id: number, @ReqBody() b: Record<string, unknown>) { await this.a.edit(id, obj(b), this.by(req)); return { ok: true }; }
  @Delete(':id') async cancel(@Req() req: AdminReq, @Param('id', ParseIntPipe) id: number) { await this.a.cancel(id, this.by(req)); return { ok: true }; }
  @Post(':id/start') async start(@Req() req: AdminReq, @Param('id', ParseIntPipe) id: number) { await this.a.startNow(id, this.by(req)); return { ok: true }; }
  @Post(':id/offer') async offer(@Req() req: AdminReq, @Param('id', ParseIntPipe) id: number, @ReqBody() b: { yes?: boolean; codeHours?: number }) { await this.a.offer(id, b?.yes === true, b?.codeHours, this.by(req)); return { ok: true }; }
}
