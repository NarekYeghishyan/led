/**
 * What items for sale (onlineajurd.ts, table oa_items) and auctions (onlineajurd-auctions.ts, table oa_auctions) have in common over there: one thing is
 * read in full, changed, gets the same photos as our product, and a step that didn't work is written down in its row (error, hold: see onlineajurd.ts).
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Logger } from '@nestjs/common';
import { OaError, type OaItems, OaStop, type OaView } from './onlineajurd-api';
import { type Body, MAX_PHOTOS } from './onlineajurd-map';
import { MEDIA_DIR, MEDIA_URL } from './photos';

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, EVERY = Number(process.env.OA_EVERY_MS) || MIN; // OA_EVERY_MS: tests only

export type Part = 'price' | 'photos' | 'text' | 'new';
/** What they answered to a step with this data (hash). retry = try again then (ms); null = a refusal. */
export interface Trouble { code: string; fields: Record<string, string>; hash: string; tries: number; retry: number | null }
/** Values we only compare: numbers as they are, everything longer as a short hash. */
export type Marks = Record<string, string | number | boolean | null>;
export interface OaRow {
  lot_id: number | null; step: string; status: string | null; url: string | null; sent: Marks;
  photos: { src: string; id: number }[]; /** all photo ids there, in their order */ there: number[]; /** being uploaded */ pending: string[]; bad_photos: string[];
  hold: 'removed' | 'rejected' | 'blocked' | null; error: Partial<Record<Part, Trouble>>; checked_at: Date | null; sent_at: Date | null;
}

const OWN_PHOTO = new RegExp(`^${MEDIA_URL}/(products/\\d+/[0-9a-f]{8,40}\\.(jpg|png|webp))$`);
const TYPE: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
/** photos of a product that can be sent: files on our own disk */
export const ownPhotos = (images: string[] | null, bad: string[] = []) => (images || []).filter((x) => OWN_PHOTO.test(x) && !bad.includes(x)).slice(0, MAX_PHOTOS);

/** the same data gives the same text, whatever the order of the keys */
export const canon = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? 'null';
export const hashOf = (v: unknown) => createHash('sha1').update(canon(v)).digest('hex').slice(0, 16);
export const mark = (v: unknown) => (v === undefined || v === null ? null : typeof v === 'object' || typeof v === 'string' ? hashOf(v) : (v as number | boolean));
export const some = (o: object) => Object.keys(o).length > 0;
export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** the fields of `want` that are not as we last sent them */
export const changes = (fields: readonly string[], want: object, r: OaRow): Record<string, unknown> =>
  Object.fromEntries(fields.filter((k) => r.sent[k] !== mark((want as Record<string, unknown>)[k])).map((k) => [k, (want as Record<string, unknown>)[k]]));
/** text and specs, the same for an item and an auction */
export const TEXT = ['title', 'description', 'categoryId', 'specs', 'specValues', 'condition', 'pickupMethods', 'paymentMethods'] as const satisfies readonly (keyof Body)[];

/** "No" because it is not as we remember it */
const stale = (e: OaError) => e.status === 404 || e.status === 409 || ['PHOTO_ORDER', 'TOO_MANY_PHOTOS', 'PHOTOS_REQUIRED'].includes(e.code);

export abstract class OaRows<R extends OaRow> {
  protected failed = 0; // failures in a row
  private noFile = new Set<string>(); // told in the log already
  constructor(protected log: Logger) {}

  /** their /sales or /lots */
  protected abstract remote: OaItems;
  protected abstract keep(r: R): Promise<void>;
  /** Takes over what they answered. `wrote` = the fields we just sent. */
  protected abstract saw(r: R, v: OaView, wrote?: readonly string[]): void;
  protected abstract nameOf(r: R): string;
  /** They refused a spec or the category: their forms are not as we remember them. */
  protected formsChanged() {}

  /** Reads one in full. */
  protected async look(r: R) {
    try { this.saw(r, await this.remote.read(r.lot_id!)); } catch (e) {
      if (!(e instanceof OaError) || e.status !== 404) throw e;
      r.hold = 'removed'; r.status = 'deleted';
    }
    r.checked_at = new Date(); await this.keep(r);
  }
  /** One step. What they answer when it doesn't work is written down in r.error; three failures in a row = they are down. */
  protected async part(r: R, part: Part, data: unknown, run: () => Promise<void>) {
    const hash = hashOf(data), old = r.error[part]?.hash === hash ? r.error[part] : undefined;
    if (r.hold || (old && (!old.retry || old.retry > Date.now()))) return;
    try {
      await run();
      this.failed = 0;
      if (r.error[part]) { delete r.error[part]; await this.keep(r); }
    } catch (e) {
      if (!(e instanceof OaError)) throw e;
      this.log.warn(`${this.nameOf(r)}, ${r.lot_id ?? '-'} there, ${part}: ${e.message}`);
      const t: Trouble = { code: e.code, fields: e.fields, hash, tries: (old?.tries || 0) + 1, retry: null }, theirs = !e.status || e.status >= 500;
      if (theirs) t.retry = Date.now() + Math.min(6 * HOUR, 2 ** t.tries * EVERY);
      else if (stale(e) && t.tries < 4) { t.retry = Date.now() + EVERY; if (r.lot_id) await this.look(r); }
      else if (Object.keys(e.fields).some((f) => f.startsWith('spec_') || f === 'categoryId')) this.formsChanged();
      if (part === 'new' && r.step === 'live') delete r.error.new; else r.error[part] = t; // live: published after all
      await this.keep(r);
      if (theirs && ++this.failed >= 3) throw new OaStop('down', e.message);
    }
  }
  protected async change(r: R, patch: Record<string, unknown>) {
    const v = await this.remote.change(r.lot_id!, patch);
    for (const k of Object.keys(patch)) r.sent[k] = mark(patch[k]);
    r.sent_at = new Date(); this.saw(r, v, Object.keys(patch)); await this.keep(r);
  }

  // ------------------------------------------------------------------ photos

  protected sawPhotos(r: R, v: OaView) {
    if (!v.photos) return;
    const ids = v.photos.map((p) => p.id), fresh = ids.filter((id) => !r.there.includes(id));
    // an upload keeps our order; after a lost answer this is how we know which photo is which
    fresh.slice(0, r.pending.length).forEach((id, i) => r.photos.push({ src: r.pending[i], id }));
    r.pending = []; r.there = ids; r.photos = r.photos.filter((p) => ids.includes(p.id));
  }
  /** The same photos in the same order. New ones are added before old ones go, so it is never without a photo. */
  protected async bringPhotos(r: R, want: string[]) {
    if (r.pending.length) await this.look(r);
    const lost = new Set<string>(); // not on our disk
    for (let i = 0; i < 60; i++) {
      const good = want.filter((s) => !r.bad_photos.includes(s) && !lost.has(s)), add = good.filter((s) => !r.photos.some((p) => p.src === s));
      const extra = r.there.filter((id) => { const p = r.photos.find((x) => x.id === id); return !p || !good.includes(p.src); }), room = MAX_PHOTOS - r.there.length;
      if (add.length && room && (add.length <= room || !extra.length || r.there.length <= 1)) await this.upload(r, add.slice(0, room), lost);
      else if (extra.length && good.length && r.there.length > 1) { this.saw(r, await this.remote.dropPhoto(r.lot_id!, extra[0])); await this.keep(r); } else break;
    }
    const order = want.map((s) => r.photos.find((p) => p.src === s)?.id).filter((x): x is number => !!x);
    order.push(...r.there.filter((id) => !order.includes(id)));
    if (order.length > 1 && order.join() !== r.there.join()) { this.saw(r, await this.remote.orderPhotos(r.lot_id!, order)); await this.keep(r); }
  }
  private async upload(r: R, srcs: string[], lost: Set<string>) {
    const files = [];
    for (const src of srcs) {
      const path = OWN_PHOTO.exec(src)![1], data = await readFile(join(MEDIA_DIR, path)).catch(() => null);
      if (!data) { if (!this.noFile.has(path)) this.log.warn(`${this.nameOf(r)}: no file ${path}`); this.noFile.add(path); lost.add(src); return; }
      files.push({ name: basename(path), type: TYPE[path.slice(path.lastIndexOf('.') + 1)], data });
    }
    const before = r.photos.length;
    r.pending = srcs; await this.keep(r);
    try { this.saw(r, await this.remote.addPhotos(r.lot_id!, files)); await this.keep(r); } catch (e) {
      if (!(e instanceof OaError) || e.code !== 'PHOTO_INVALID') throw e;
      await this.look(r); // the photos in front of the bad one have arrived
      r.bad_photos.push(srcs[r.photos.length - before] ?? srcs[srcs.length - 1]); await this.keep(r);
    }
  }
}
