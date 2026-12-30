/**
 * Requests to the Partner API of OnlineAjurd (https://onlineajurd.am/developers) with the shop's key, for onlineajurd.ts and onlineajurd-auctions.ts.
 * Env: OA_KEY = the key ("oa_live_…", empty = the exchange does not exist), OA_URL = another address (tests).
 */
import type { OaSpec } from './onlineajurd-map';

export const oaKey = () => (process.env.OA_KEY || '').trim();
const base = () => (process.env.OA_URL || 'https://onlineajurd.am/api/v1/partner').replace(/\/+$/, '');
/** their site, for links */
export const oaSite = () => new URL(base()).origin;

export interface OaCategory { id: number; slug: string; parentId: number | null; nameHy: string; nameRu: string; nameEn: string }
/** An item or an auction as they answer it; lists leave out the fields from `description` on. */
export interface OaView {
  id: number; externalId: string | null; status: string; title: string; startPrice: number | null; stock: number | null; categoryId: number | null; url: string | null;
  /** auctions */ currentPrice?: number | null; buyNowPrice?: number | null; bidStep?: number | null; bidCount?: number; bidderCount?: number; startsAt?: string | null; endsAt?: string | null;
  closedAt?: string | null; /** the winner dropped out: the shop has to decide */ offerPendingSince?: string | null; relistedFromId?: number | null;
  photo?: string | null; /** people who have it in their favourites */ watchCount?: number;
  description?: string; photos?: { id: number; url: string; position: number }[]; durationDays?: number | null; endHour?: number | null; codeValidHours?: number; [field: string]: unknown;
}
/** A buyer's name and phone are only shown to a person who needs them now, never stored. */
export interface OaBuyer { firstName: string | null; lastName: string | null; phone: string | null; rating?: number | null; noShowCount?: number }
export interface OaCode {
  code: string; /** active, issued, offered (auctions: the next bidder hasn't answered yet), … */ status: string; /** auctions: 1 = the winner */ place: number; amount: number;
  validUntil: string | null; createdAt: string; closedAt: string | null; reserved: boolean;
  lot: { id: number; kind: 'sale' | 'auction'; title: string; externalId: string | null }; buyer?: OaBuyer;
}
/** Their answer to "check this code" */
export interface OaCheck {
  result: 'valid' | 'expired' | 'used' | 'closed' | 'not_found'; canIssue?: boolean; code?: string; status?: string; amount?: number; validUntil?: string; closedAt?: string | null;
  lot?: { id: number; title: string; kind: 'sale' | 'auction' }; buyer?: OaBuyer & { noshowCount?: number };
}
export interface OaBids { total: number; bidderCount: number; data: { amount: number; isAuto: boolean; createdAt: string; bidder: number | null; bidderName: string; leading: boolean }[] }
/** An auction whose winner dropped out, with the next bidder */
export interface OaOffer {
  lotId: number; place: number; amount: number; bidderName: string; codeValidHours: number; decideBy: string;
  dropped: { place: number; amount: number; status: string; name: string } | null;
}
export interface OaShop { name: string; slug: string; status: string; key?: { name: string; scopes: string[] }; limits: { perMinute: number; writesPerMinute: number; perDay?: number } }

/** They answered "no" to this one request (4xx) or failed on it (5xx, no answer = status 0). */
export class OaError extends Error {
  constructor(public status: number, public code: string, public fields: Record<string, string> = {}, public lotId?: number) { super(`${status} ${code} ${Object.entries(fields).map((x) => x.join('=')).join(', ')}`.trim()); }
}
/** Nothing more can be sent now: this round is over (time), their limit is used up (limit), the key is refused (key), no answer (down), our own mistake (bug). */
export class OaStop extends Error {
  constructor(public why: 'time' | 'limit' | 'key' | 'down' | 'bug', message = '', public seconds = 0) { super(message); }
}

/**
 * Their limits count per minute from the first request on. We count over the last 62 seconds and stay a little below, so their minute is never full
 * and the owner can still use the key for something else. They also have a limit per day; whoever goes over it waits for hours (scarce).
 */
class Pace {
  private all: number[] = []; private writes: number[] = []; private hours = new Map<number, number>(); // requests in every hour of the last day
  perMinute = 54; perMinuteWrites = 18; perDay = 10_000;
  set(l: OaShop['limits']) { this.perMinute = Math.max(1, l.perMinute - 6); this.perMinuteWrites = Math.max(1, l.writesPerMinute - 2); this.perDay = l.perDay || 10_000; }
  /** Four fifths of the day's requests are used: the rest is kept for codes, prices and stock. */
  scarce() { const day = Date.now() / 3_600_000 - 24; let n = 0; for (const [h, x] of this.hours) if (h < day) this.hours.delete(h); else n += x; return n >= this.perDay * 0.8; }
  /** milliseconds until the next request may go */
  wait(write: boolean): number {
    const now = Date.now(), since = now - 62_000;
    this.all = this.all.filter((t) => t > since); this.writes = this.writes.filter((t) => t > since);
    const free = (l: number[], max: number) => (l.length < max ? 0 : l[l.length - max] - since);
    return Math.max(free(this.all, this.perMinute), write ? free(this.writes, this.perMinuteWrites) : 0);
  }
  hit(write: boolean) { const now = Date.now(), h = Math.floor(now / 3_600_000); this.all.push(now); if (write) this.writes.push(now); this.hours.set(h, (this.hours.get(h) || 0) + 1); }
}

export class OaApi {
  /** requests are allowed until this moment (ms); the worker sets it for every round */
  until = 0;
  closing = false;
  readonly sales = new OaItems(this, '/sales');
  readonly lots = new OaItems(this, '/lots');
  /** patience (ms) = for a person who waits for the answer: outside of the rounds, but with the same limits (pace) */
  constructor(readonly pace = new Pace(), private patience = 0) {}

  async call<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const write = method !== 'GET', asked = Date.now(), over = (ms: number) => this.closing || Date.now() + ms > (this.patience ? asked + this.patience : this.until);
    for (let ms = this.pace.wait(write); ms > 0; ms = this.pace.wait(write)) {
      if (over(ms)) throw new OaStop('time');
      await new Promise((r) => setTimeout(r, Math.min(ms, 1000)));
    }
    if (over(0)) throw new OaStop('time');
    this.pace.hit(write);
    const form = body instanceof FormData;
    const r = await fetch(base() + path, {
      method, body: form ? body : body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(form ? 90_000 : 25_000),
      headers: { Authorization: `Bearer ${oaKey()}`, ...(form || body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    }).catch((e: Error) => { throw new OaError(0, e.name === 'TimeoutError' ? 'TIMEOUT' : 'NO_ANSWER'); });
    const j = (await r.json().catch(() => null)) as ({ code?: string; fields?: Record<string, string>; lotId?: number; retryAfter?: number } & T) | null;
    if (r.ok && j) return j;
    const code = String(j?.code || `HTTP_${r.status}`).slice(0, 60);
    if (r.status === 429) throw new OaStop('limit', code, Math.max(5, Number(r.headers.get('retry-after')) || Number(j?.retryAfter) || 60));
    if (r.status === 401 || r.status === 403) throw new OaStop('key', code);
    throw new OaError(r.ok ? 502 : r.status, code, j?.fields && typeof j.fields === 'object' ? j.fields : {}, j?.lotId);
  }
  shop() { return this.call<OaShop>('GET', '/shop'); }
  categories() { return this.call<OaCategory[]>('GET', '/categories'); }
  specs(categoryId: number) { return this.call<OaSpec[]>('GET', `/categories/${categoryId}/specs`); }
  // auctions
  /** a new draft from an auction nobody bid on: people who asked to be told when it is back get a message */
  relist(id: number, key: string) { return this.call<OaView>('POST', `/lots/${id}/relist`, {}, key); }
  bids(id: number) { return this.call<OaBids>('GET', `/lots/${id}/bids?limit=100`); }
  offers() { return this.call<{ data: OaOffer[] }>('GET', '/offers/pending'); }
  offerNext(id: number, codeValidHours: number, key: string) { return this.call<{ code: string; place: number; amount: number }>('POST', `/lots/${id}/offer-next`, { codeValidHours }, key); }
  offerSkip(id: number, key: string) { return this.call<{ ok: true }>('POST', `/lots/${id}/offer-skip`, {}, key); }
  // pickup codes
  codesOf(lotId: number) { return this.list<OaCode>(`/vouchers?lotId=${lotId}`); }
  check(code: string) { return this.call<OaCheck>('POST', '/vouchers/check', { code }); }
  issue(code: string) { return this.call<OaCode>('POST', `/vouchers/${encodeURIComponent(code)}/issue`); }
  noShow(code: string) { return this.call<OaCode>('POST', `/vouchers/${encodeURIComponent(code)}/no-show`); }
  /** all pages of a list, the newest first */
  async list<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    for (let cursor = '', n = 0; n < 60; n++) {
      const r = await this.call<{ data: T[]; nextCursor: string | null }>('GET', `${path}&limit=200${cursor && `&cursor=${cursor}`}`);
      out.push(...r.data);
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    return out;
  }
}

/** Items for sale (/sales) or auctions (/lots): the same requests. */
export class OaItems {
  constructor(private api: OaApi, private path: '/sales' | '/lots') {}
  read(id: number) { return this.api.call<OaView>('GET', `${this.path}/${id}`); }
  create(body: object, key: string) { return this.api.call<OaView>('POST', this.path, body, key); }
  change(id: number, body: object) { return this.api.call<OaView>('PATCH', `${this.path}/${id}`, body); }
  /** silent = without a message to every buyer whose saved search fits and to the followers of the shop (many at once) */
  publish(id: number, silent: boolean) { return this.api.call<OaView>('POST', `${this.path}/${id}/publish`, { silent }); }
  /** a draft is deleted, a listed one withdrawn; an auction with bids can't go (409 LOT_HAS_BIDS) */
  remove(id: number) { return this.api.call<{ result: string; lot: OaView | null }>('DELETE', `${this.path}/${id}`); }
  orderPhotos(id: number, ids: number[]) { return this.api.call<OaView>('PUT', `${this.path}/${id}/photos/order`, { ids }); }
  dropPhoto(id: number, photoId: number) { return this.api.call<OaView>('DELETE', `${this.path}/${id}/photos/${photoId}`); }
  addPhotos(id: number, files: { name: string; type: string; data: Buffer }[]) {
    const f = new FormData();
    for (const x of files) f.append('photos', new Blob([new Uint8Array(x.data)], { type: x.type }), x.name);
    return this.api.call<OaView>('POST', `${this.path}/${id}/photos`, f);
  }
}
