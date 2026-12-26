/**
 * Files of the backups (backup.ts): one folder, on the server /root/led-backups mounted as /backups (BACKUP_DIR).
 *   led-20261226-033000-nightly.dump   the whole database (pg_dump custom format)
 *   led-20261226-033000-nightly.json   its description: when, who, size, sha256, rows of every table, result of the check
 *   photos/products/<id>/<file>        copies of the product photos the site uses (deleting a photo in the admin removes the original at once)
 *   journal.jsonl                      failures and restores, one line each
 *   job.json                           the restore that is waiting for the restart of the API
 * The list is read from the files, never from the database: a restore can't lose it. Private data: folder 700, files 600, never under a web folder.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, appendFile, constants, copyFile, mkdir, readdir, readFile, rename, rm, stat, statfs, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MEDIA_DIR, MEDIA_URL } from './photos';

export const BACKUP_DIR = process.env.BACKUP_DIR || '/backups';
const PHOTOS = join(BACKUP_DIR, 'photos');
const DAY = 86_400_000;

export type Kind = 'nightly' | 'manual' | 'before';
/** nightly copies live 14 days; a copy made by hand or before a restore 30 days */
export const KEEP_DAYS: Record<Kind, number> = { nightly: 14, manual: 30, before: 30 };
/** … but the newest ones stay however old they are: when copying stops working, the last good copies must not run out */
const KEEP_LAST: Record<Kind, number> = { nightly: 3, manual: 1, before: 1 };
/** a photo no copy has used for so long is deleted from the archive (longer than any copy lives) */
const PHOTO_KEEP_DAYS = 45;

export interface Meta {
  v: 1; id: string; kind: Kind; at: string; by: string | null;
  /** the whole job, seconds */ sec: number; bytes: number; sha256: string;
  /** rows of every table at the moment of the copy */ rows: Record<string, number>;
  info: { /** products shown on the site */ onSite: number; categories: number; /** orders made on this site */ orders: number; lastOrder: string | null; customers: number };
  photos: { files: number; /** the site lists them, but the file is nowhere */ missing: number };
}
export interface Event {
  at: string; type: 'failed' | 'restored' | 'downloaded'; copy: string | null; by: string | null;
  /** failed: making a copy or a restore */ what?: string; error?: string;
  /** restored */ areas?: string[]; exact?: boolean; changed?: number; /** the copy made just before */ undo?: string;
  /** downloaded */ photos?: boolean;
}

const ID = /^led-\d{8}-\d{6}-(nightly|manual|before)$/;
export const validId = (id: unknown): id is string => typeof id === 'string' && ID.test(id);
export const dumpFile = (id: string) => join(BACKUP_DIR, `${id}.dump`);
const metaFile = (id: string) => join(BACKUP_DIR, `${id}.json`);
export const partFile = (id: string) => join(BACKUP_DIR, `${id}.part`);

/** "led-20261226-033000-nightly", Armenian time */
export function newId(kind: Kind, at = new Date()) {
  const t = new Date(at.getTime() + 4 * 3_600_000).toISOString();
  return `led-${t.slice(0, 10).replace(/-/g, '')}-${t.slice(11, 19).replace(/:/g, '')}-${kind}`;
}

/** The folder is there and can be written to; the reason when it isn't. */
export async function folderProblem(): Promise<string | null> {
  try { await access(BACKUP_DIR, constants.R_OK | constants.W_OK | constants.X_OK); return null; } catch (e) { return `${BACKUP_DIR}: ${(e as NodeJS.ErrnoException).code || (e as Error).message}`; }
}
export async function freeBytes() { const f = await statfs(BACKUP_DIR); return f.bavail * f.bsize; }

export async function sha256(file: string) {
  const h = createHash('sha256');
  for await (const c of createReadStream(file)) h.update(c as Buffer);
  return h.digest('hex');
}

const exists = (f: string) => stat(f).then((s) => s.isFile(), () => false);
/** writes next to the target and renames: a crash never leaves half a file under the real name */
async function writeSafe(file: string, text: string) { await writeFile(`${file}.tmp`, text, { mode: 0o600 }); await rename(`${file}.tmp`, file); }

/** Finished copies, newest first. A copy without its dump or description is not a copy. */
export async function listCopies(): Promise<Meta[]> {
  const files = await readdir(BACKUP_DIR).catch(() => [] as string[]);
  const out: Meta[] = [];
  for (const f of files) {
    const id = f.replace(/\.json$/, '');
    if (!f.endsWith('.json') || !validId(id)) continue;
    try {
      const m = JSON.parse(await readFile(metaFile(id), 'utf8')) as Meta;
      if (m.id === id && (await stat(dumpFile(id))).size === m.bytes) out.push(m);
    } catch { /* unreadable: not listed */ }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** Makes a checked dump a copy: only now it gets its name and appears in the list. */
export async function finishCopy(m: Meta) {
  await rename(partFile(m.id), dumpFile(m.id));
  await writeSafe(metaFile(m.id), JSON.stringify(m, null, 1));
}
export async function dropPart(id: string) { await rm(partFile(id), { force: true }); }

/** Leftovers of a job that was cut off by a restart. */
export async function dropLeftovers() {
  for (const f of await readdir(BACKUP_DIR).catch(() => [] as string[])) if (/\.(part|tmp|lst)$/.test(f)) await rm(join(BACKUP_DIR, f), { force: true });
}

/** Deletes copies older than their time. Called only after a new copy has been checked. */
export async function dropOld(now = Date.now()): Promise<string[]> {
  const gone: string[] = [], seen: Record<string, number> = {};
  for (const m of await listCopies()) {
    seen[m.kind] = (seen[m.kind] || 0) + 1;
    if (seen[m.kind] <= KEEP_LAST[m.kind] || now - Date.parse(m.at) < KEEP_DAYS[m.kind] * DAY) continue;
    await unlink(metaFile(m.id)); await rm(dumpFile(m.id), { force: true });
    gone.push(m.id);
  }
  return gone;
}

// ------------------------------------------------------------------ photos

/** "/api/media/products/5/0123456789abcdef.webp" → "products/5/0123456789abcdef.webp"; null for anything else */
export function photoPath(url: unknown): string | null {
  const m = typeof url === 'string' && url.startsWith(`${MEDIA_URL}/`) ? url.slice(MEDIA_URL.length + 1) : '';
  return /^products\/\d+\/[a-f0-9]{16}\.(jpg|png|webp|gif)$/.test(m) ? m : null;
}

/** Copies the photos the site uses now into the archive (only the new ones) and marks the others as still in use. */
export async function archivePhotos(urls: string[]): Promise<Meta['photos']> {
  let files = 0, missing = 0;
  const now = new Date();
  for (const u of urls) {
    const p = photoPath(u);
    if (!p) continue;
    const to = join(PHOTOS, p);
    if (await exists(to)) { await utimes(to, now, now); files++; continue; }
    if (await copyPhoto(join(MEDIA_DIR, p), to)) files++; else missing++;
  }
  return { files, missing };
}
async function copyPhoto(from: string, to: string) {
  if (!(await exists(from))) return false;
  await mkdir(dirname(to), { recursive: true });
  await copyFile(from, `${to}.tmp`); await rename(`${to}.tmp`, to);
  return true;
}

/** Where the photos of a copy are now: still on the site, only in the archive (`back`), or nowhere (`lost`). */
export async function findPhotos(urls: string[]) {
  const back: string[] = [], lost: string[] = [];
  for (const u of new Set(urls)) {
    const p = photoPath(u);
    if (!p) continue; // not a file of ours: left as it is
    if (await exists(join(MEDIA_DIR, p))) continue;
    (await exists(join(PHOTOS, p)) ? back : lost).push(u);
  }
  return { back, lost };
}
/** Puts photos from the archive back on the site. The name is the hash of the content, so a damaged file is noticed and not used. */
export async function returnPhotos(urls: string[]) {
  const bad: string[] = [];
  for (const u of urls) {
    const p = photoPath(u)!;
    const hash = createHash('sha1').update(await readFile(join(PHOTOS, p))).digest('hex').slice(0, 16);
    if (!p.includes(`/${hash}.`) || !(await copyPhoto(join(PHOTOS, p), join(MEDIA_DIR, p)))) bad.push(u);
  }
  return bad;
}

/** Deletes archived photos that no copy needs any more. */
export async function dropOldPhotos(now = Date.now()) {
  let n = 0;
  const root = join(PHOTOS, 'products');
  for (const id of await readdir(root).catch(() => [] as string[])) {
    for (const f of await readdir(join(root, id)).catch(() => [] as string[])) {
      const file = join(root, id, f);
      if (now - (await stat(file)).mtimeMs > PHOTO_KEEP_DAYS * DAY) { await unlink(file); n++; }
    }
  }
  return n;
}

// ------------------------------------------------------------------ download: one .tar, with the names of this folder, so that unpacking it into
// the folder of the copies is enough for restore-full.sh. Written here and not by `tar`: the size is known before, and the browser shows how much
// is left and notices a file that was cut off.

export interface TarItem { file: string; name: string; size: number }
export async function tarItems(id: string, photos: boolean): Promise<TarItem[]> {
  const out: TarItem[] = [];
  const add = async (file: string, name: string) => { const s = await stat(file).catch(() => null); if (s?.isFile()) out.push({ file, name, size: s.size }); };
  await add(metaFile(id), `${id}.json`);
  await add(dumpFile(id), `${id}.dump`);
  const root = join(PHOTOS, 'products');
  if (photos) for (const p of await readdir(root).catch(() => [] as string[])) {
    for (const f of await readdir(join(root, p)).catch(() => [] as string[])) if (!f.endsWith('.tmp')) await add(join(root, p, f), `photos/products/${p}/${f}`);
  }
  return out;
}
const BLOCK = 512, padded = (n: number) => Math.ceil(n / BLOCK) * BLOCK;
export const tarSize = (items: TarItem[]) => items.reduce((n, i) => n + BLOCK + padded(i.size), 2 * BLOCK);
function tarHead(i: TarItem, time: number) {
  const h = Buffer.alloc(BLOCK), oct = (n: number, at: number, len: number) => h.write(`${n.toString(8).padStart(len - 1, '0')}\0`, at, 'latin1');
  if (Buffer.byteLength(i.name) > 100 || i.size >= 8 ** 11) throw new Error(`doesn't fit into a tar file: ${i.name}`);
  h.write(i.name, 0); oct(0o600, 100, 8); oct(1000, 108, 8); oct(1000, 116, 8); oct(i.size, 124, 12); oct(time, 136, 12);
  h.write('        ', 148); h.write('0', 156); h.write('ustar\x0000', 257, 'latin1');
  h.write(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return h;
}
export async function* tar(items: TarItem[]): AsyncGenerator<Buffer> {
  const time = Math.floor(Date.now() / 1000);
  for (const i of items) {
    yield tarHead(i, time);
    let n = 0;
    if (i.size) for await (const c of createReadStream(i.file, { end: i.size - 1 })) { n += (c as Buffer).length; yield c as Buffer; }
    if (n !== i.size) throw new Error(`${i.name} changed while it was being read`);
    if (padded(n) > n) yield Buffer.alloc(padded(n) - n);
  }
  yield Buffer.alloc(2 * BLOCK);
}

// ------------------------------------------------------------------ journal, the restore that waits for the restart

export async function addEvent(e: Event) { await appendFile(join(BACKUP_DIR, 'journal.jsonl'), `${JSON.stringify(e)}\n`, { mode: 0o600 }); }
/** newest first */
export async function events(limit = 30): Promise<Event[]> {
  const t = await readFile(join(BACKUP_DIR, 'journal.jsonl'), 'utf8').catch(() => '');
  return t.split('\n').filter(Boolean).slice(-limit).reverse().flatMap((l) => { try { return [JSON.parse(l) as Event]; } catch { return []; } });
}
export async function saveJob(job: unknown) { await writeSafe(join(BACKUP_DIR, 'job.json'), JSON.stringify(job)); }
export async function takeJob<T>(): Promise<T | null> {
  const f = join(BACKUP_DIR, 'job.json');
  try { const j = JSON.parse(await readFile(f, 'utf8')) as T; await unlink(f); return j; } catch { return null; }
}
