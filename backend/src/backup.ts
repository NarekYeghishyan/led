/**
 * Backups of the site database (admin «Резервные копии», /api/admin/backups, super admin only).
 *  - Every night at 03:30 Armenian time the whole database is copied, and at any time by a button. A night missed because the server was off is
 *    made up for as soon as the API runs again. A copy counts only after it has really been restored into a temporary database and every table
 *    has as many rows as the site had (backup-db.ts). Kept 14 days (KEEP_DAYS in backup-files.ts); the photos the site uses are archived too.
 *  - "Restore": the copy is opened next to the live database and compared with it, the admin sees what would change and ticks the areas; the
 *    rules are in backup-restore.ts (Access data, orders and customers never change). First a copy of the present state is made, so a restore
 *    can itself be undone. At the end the API restarts (5–10 s): many parts of it keep lists in memory, and a fresh start is the only way to be
 *    sure that none of them goes on with the old ones.
 *  - Trouble (no good copy for more than a day, folder not there) is shown on the page and on the admin home page, and told in Telegram.
 *  - "Download": one .tar with the database and the photos. The person types their password and gets an address that works for two minutes: the
 *    browser downloads by itself (hundreds of MB don't fit through fetch) and can't send the admin token. Every download is in the journal.
 * The whole server is lost → deploy/restore-full.sh, see README "Backups".
 */
import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpException, HttpStatus, Injectable, Logger,
  NotFoundException, OnApplicationBootstrap, OnApplicationShutdown, Param, Post, Req, Res, UseGuards,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { Server } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DataSource, EntityManager } from 'typeorm';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { checkCopy, CHECK_DB, dropSide, dump, openCopy, RESTORE_DB } from './backup-db';
import {
  addEvent, archivePhotos, dropLeftovers, dropOld, dropOldPhotos, dropPart, dumpFile, events, findPhotos, finishCopy, folderProblem, freeBytes,
  KEEP_DAYS, type Kind, listCopies, type Meta, newId, partFile, returnPhotos, saveJob, sha256, takeJob, tar, tarItems, tarSize, validId,
} from './backup-files';
import { applyCopy, type Area, type AreaKey, AREAS, compare, type Done, newPhotos, notCovered, readSite, type Site, withoutPhotos } from './backup-restore';
import { DiscountsService } from './discounts';
import { SELLABLE } from './price';
import { revalidateSite } from './revalidate';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, GB = 2 ** 30;
/** the last 03:30 in Armenia (23:30 UTC) before `now` */
const lastNight = (now: number) => Math.floor((now + 30 * MIN) / DAY) * DAY - 30 * MIN;
/** no good copy for so long = trouble */
const STALE = 26 * HOUR;
/** a nightly copy failed: again after half an hour, then after 1, 2, 4, 4… hours */
const RETRY = [30 * MIN, HOUR, 2 * HOUR, 4 * HOUR];
/** an opened copy is closed when nobody has restored it for so long */
const OPEN_FOR = 30 * MIN;
const MAX_ITEMS = 200;

type Step = 'dump' | 'check' | 'photos' | 'open' | 'compare' | 'safety' | 'write' | 'prices' | 'restart';
interface Job {
  type: 'copy' | 'open' | 'restore'; copy: string | null; by: string | null; startedAt: string; step: Step; steps: Step[];
  doneAt?: string; error?: string; /** the restore: what was done */ result?: Done & { photosBack: number; photosLost: number; exact: boolean; undo: string };
}
interface Open {
  copy: Meta; side: DataSource; site: Site; at: number;
  view: { id: string; areas: Area[]; photos: { back: number; lost: number }; /** newer now than in the copy, and what is in the copy but not on the site */ kept: Record<'orders' | 'customers', { newer: number; gone: number }> };
}

@Injectable()
export class BackupService implements OnApplicationBootstrap, OnApplicationShutdown {
  private log = new Logger('Backup');
  private started = Date.now();
  private first: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private retryAt = 0;
  private failures = 0;
  /** the running job, or the last finished one */
  job: Job | null = null;
  open: Open | null = null;
  constructor(@InjectDataSource() private ds: DataSource, private discounts: DiscountsService, private host: HttpAdapterHost) {}

  async onApplicationBootstrap() {
    if (await folderProblem()) { this.log.warn('no backup folder: copies are not made'); }
    else {
      const j = await takeJob<Job>(); // a restore ends here, after the restart
      if (j) { this.job = { ...j, doneAt: new Date().toISOString() }; revalidateSite(['products', 'categories', 'blocks']); this.log.log(`restore from ${j.copy} finished`); }
      await dropLeftovers();
    }
    for (const db of [CHECK_DB, RESTORE_DB]) await dropSide(this.ds, db).catch((e) => this.log.warn((e as Error).message));
    this.first = setTimeout(() => { void this.tick(); this.timer = setInterval(() => void this.tick(), MIN); }, 3 * MIN);
  }
  onApplicationShutdown() { if (this.first) clearTimeout(this.first); if (this.timer) clearInterval(this.timer); }

  get busy() { return !!this.job && !this.job.doneAt; }

  /** Runs one job; a second one is refused while it lasts. The caller doesn't wait for it: the page asks how it goes. */
  private start(type: Job['type'], copy: string | null, by: string | null, steps: Step[], run: (step: (s: Step) => void, job: Job) => Promise<void>): Promise<boolean> {
    if (this.busy) throw new ConflictException('busy');
    const job: Job = this.job = { type, copy, by, startedAt: new Date().toISOString(), step: steps[0], steps };
    return run((s) => { job.step = s; }, job).then(() => { job.doneAt ??= new Date().toISOString(); return true; }, async (e) => {
      const error = String((e as Error)?.message || e).slice(0, 500), at = new Date().toISOString();
      this.log.error(`${type} ${copy ?? ''}: ${error}`);
      if (type !== 'open') await addEvent({ at, type: 'failed', what: type, copy, by, error }).catch(() => undefined);
      Object.assign(job, { error, doneAt: at });
      return false;
    });
  }

  // ---------------------------------------------------------------- copies

  private async tick() {
    if (this.busy) return;
    if (this.open && Date.now() - this.open.at > OPEN_FOR) await this.close();
    const now = Date.now();
    if (now < this.retryAt || (await folderProblem())) return;
    if ((await listCopies()).some((m) => m.kind === 'nightly' && Date.parse(m.at) >= lastNight(now)) || this.busy) return;
    const ok = await this.start('copy', null, null, ['dump', 'check', 'photos'], async (step) => { await this.copy('nightly', null, step); });
    if (!ok) { this.retryAt = Date.now() + RETRY[Math.min(this.failures++, RETRY.length - 1)]; return; }
    this.failures = 0;
    const gone = await dropOld().catch((e) => { this.log.warn((e as Error).message); return []; });
    const photos = await dropOldPhotos().catch(() => 0);
    if (gone.length || photos) this.log.log(`deleted old copies: ${gone.join(', ') || 'none'}, photos nobody needs: ${photos}`);
  }

  makeCopy(by: string) { void this.start('copy', null, by, ['dump', 'check', 'photos'], async (step) => { await this.copy('manual', by, step); }); }

  /** Makes a copy and proves it. Anything wrong → error, and there is no copy. */
  private async copy(kind: Kind, by: string | null, step: (s: Step) => void): Promise<Meta> {
    const t0 = Date.now(), id = newId(kind), part = partFile(id), last = (await listCopies())[0];
    const problem = await folderProblem(), free = problem ? 0 : await freeBytes();
    if (problem) throw new Error(`the folder of the copies can't be used (${problem})`);
    if (free < Math.max(2 * GB, 4 * (last?.bytes || 0))) throw new Error(`not enough disk space: ${(free / GB).toFixed(1)} GB free`);
    try {
      const { rows, extra } = await dump(this.ds, part, async (q) => ({
        info: (await q.query(`SELECT (SELECT COUNT(*)::int FROM products p WHERE ${SELLABLE}) AS "onSite", (SELECT COUNT(*)::int FROM site_categories) AS categories,
          (SELECT COUNT(*)::int FROM customer_orders WHERE source = 'site') AS orders, (SELECT number FROM customer_orders WHERE source = 'site' ORDER BY id DESC LIMIT 1) AS "lastOrder",
          (SELECT COUNT(*)::int FROM customers) AS customers`))[0] as Meta['info'],
        photos: (await q.query(`SELECT DISTINCT x.url FROM products, jsonb_array_elements_text(images) AS x(url)`)).map((r) => r.url as string),
      }));
      step('check');
      await checkCopy(this.ds, part, rows);
      step('photos');
      const photos = await archivePhotos(extra.photos), bytes = (await stat(part)).size;
      const m: Meta = { v: 1, id, kind, at: new Date(t0).toISOString(), by, sec: Math.round((Date.now() - t0) / 1000), bytes, sha256: await sha256(part), rows, info: extra.info, photos };
      await finishCopy(m);
      this.log.log(`${id}: ${(bytes / 2 ** 20).toFixed(0)} MB, ${photos.files} photos, checked, ${m.sec} s`);
      return m;
    } catch (e) { await dropPart(id); throw e; }
  }

  /** When the last good copy was made, and what is wrong with the copies now (null = nothing). */
  async state(): Promise<{ at: string | null; problem: string | null }> {
    const folder = await folderProblem();
    if (folder) return { at: null, problem: `the folder of the copies can't be used (${folder})` };
    const at = (await listCopies())[0]?.at ?? null;
    if ((at && Date.now() - Date.parse(at) < STALE) || Date.now() - this.started < HOUR) return { at, problem: null };
    const why = (await events()).find((e) => e.what === 'copy');
    return { at, problem: why?.error || 'no fresh copy' };
  }

  /** Restores of the last time, newest first (for the Telegram alert). */
  async restores() {
    const made = new Map((await listCopies()).map((m) => [m.id, m.at]));
    return (await events()).filter((e) => e.type === 'restored').map((e) => ({ ...e, madeAt: made.get(e.copy!) ?? e.at }));
  }

  // ---------------------------------------------------------------- download

  private tickets = new Map<string, { id: string; photos: boolean; until: number }>();

  /** An address for the browser, for two minutes (not for one use only: some phones ask twice). */
  async ticket(id: string, photos: boolean, by: string) {
    const m = await this.meta(id);
    if ((await sha256(dumpFile(id))) !== m.sha256) throw new HttpException('the file of the copy is damaged', HttpStatus.UNPROCESSABLE_ENTITY);
    const now = Date.now(), key = randomBytes(32).toString('hex'), bytes = tarSize(await tarItems(id, photos));
    for (const [k, t] of this.tickets) if (t.until < now) this.tickets.delete(k);
    this.tickets.set(key, { id, photos, until: now + 2 * MIN });
    await addEvent({ at: new Date(now).toISOString(), type: 'downloaded', copy: id, by, photos });
    return { key, bytes };
  }
  async file(key: string) {
    const t = this.tickets.get(key);
    if (!t || t.until < Date.now()) throw new NotFoundException('The link has expired');
    return { name: `${t.id}${t.photos ? '' : '-db'}.tar`, items: await tarItems(t.id, t.photos) };
  }

  // ---------------------------------------------------------------- restore

  private async meta(id: string) {
    const m = validId(id) ? (await listCopies()).find((x) => x.id === id) : undefined;
    if (!m) throw new NotFoundException('no such copy');
    return m;
  }

  async close() {
    const o = this.open;
    this.open = null;
    if (o) { await o.side.destroy().catch(() => undefined); await dropSide(this.ds, RESTORE_DB).catch((e) => this.log.warn((e as Error).message)); }
  }

  /** Opens a copy and compares it with the site: what "restore" would change. */
  async look(id: string, by: string) {
    const copy = await this.meta(id);
    void this.start('open', id, by, ['open', 'compare'], (step) => this.openFor(copy, step));
  }
  private async openFor(copy: Meta, step: (s: Step) => void) {
    await this.close();
    step('open');
    if ((await sha256(dumpFile(copy.id))) !== copy.sha256) throw new Error('the file of the copy is damaged');
    const side = await openCopy(this.ds, dumpFile(copy.id));
    try {
      step('compare');
      const site = await readSite(side), live = await readSite(this.ds), photos = await findPhotos(newPhotos(live, site));
      const ids = async (q: DataSource, t: string) => new Set((await q.query(`SELECT id FROM ${t}`)).map((r: { id: number }) => Number(r.id)));
      const kept = {} as Open['view']['kept'];
      for (const [k, t] of [['orders', 'customer_orders'], ['customers', 'customers']] as const) {
        const now = await ids(this.ds, t), then = await ids(side, t);
        kept[k] = { newer: [...now].filter((x) => !then.has(x)).length, gone: [...then].filter((x) => !now.has(x)).length };
      }
      const { areas } = compare(live, withoutPhotos(site, photos.lost), false);
      this.open = { copy, side, site, at: Date.now(), view: { id: copy.id, areas, photos: { back: photos.back.length, lost: photos.lost.length }, kept } };
    } catch (e) { await side.destroy(); await dropSide(this.ds, RESTORE_DB).catch(() => undefined); throw e; }
  }

  async restore(id: string, o: { areas: AreaKey[]; exact: boolean }, by: string) {
    const copy = await this.meta(id);
    const steps: Step[] = [...(this.open?.copy.id === id ? [] : ['open', 'compare'] as Step[]), 'safety', 'write', 'prices', 'restart'];
    void this.start('restore', id, by, steps, async (step, job) => {
      if (this.open?.copy.id !== id) await this.openFor(copy, step);
      const { site } = this.open!;
      step('safety');
      const undo = (await this.copy('before', by, () => undefined)).id;
      step('write');
      let photosBack = 0, photosLost = 0;
      const done = await this.write((m) => applyCopy(m, site, { ...o, copyId: id, by }, async (urls) => {
        const { back, lost } = await findPhotos(urls), bad = await returnPhotos(back);
        photosBack = back.length - bad.length; photosLost = lost.length + bad.length;
        return [...lost, ...bad];
      }));
      step('prices');
      await this.discounts.refresh().catch((e) => this.log.warn(`prices: ${(e as Error).message}`)); // done again a minute after the start
      step('restart');
      job.result = { ...done, exact: o.exact, undo, photosBack, photosLost };
      await addEvent({ at: new Date().toISOString(), type: 'restored', copy: id, by, areas: o.areas, exact: o.exact, undo, changed: done.changed }).catch((e) => this.log.warn((e as Error).message));
      await saveJob(job);
      await this.close();
      this.restart();
      await new Promise(() => undefined); // stays "running" until the process ends
    });
  }

  /** One transaction. The Access agent or another admin may be writing at this moment: wait and try again. */
  private async write<T>(run: (m: EntityManager) => Promise<T>): Promise<T> {
    for (let i = 1; ; i++) {
      try { return await this.ds.transaction(run); }
      catch (e) {
        const code = (e as { code?: string }).code;
        if (i >= 12 || (code !== '55P03' && code !== '40P01')) throw e; // lock timeout, deadlock
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }

  /** Finishes the requests in progress, takes no new ones, ends the process; Docker starts it again. */
  private restart() {
    this.log.log('restarting after a restore');
    const server = this.host.httpAdapter.getHttpServer() as Server;
    setTimeout(() => { // the page gets the last step first
      server.close(() => process.exit(0));
      server.closeIdleConnections();
      setTimeout(() => process.exit(0), 10_000);
    }, 1500);
  }
}

// wrong passwords at "restore", in memory: 5 per person in 15 minutes
const wrong = new Map<number, number[]>();
type R = { user: AdminClaims };

@Controller('admin/backups')
@UseGuards(JwtGuard)
export class BackupsController {
  constructor(private svc: BackupService, @InjectDataSource() private ds: DataSource) {}

  @Get()
  async get(@Req() req: R) {
    requireAdmin(req);
    const { open } = this.svc, job = this.svc.job && { ...this.svc.job }, now = Date.now(); // the job first: when it says "done", the list below already has the new copy
    const [state, items, log, folder] = [await this.svc.state(), await listCopies(), await events(), await folderProblem()];
    return {
      ...state, job, events: log, keepDays: KEEP_DAYS,
      items: items.map(({ rows: _rows, sha256: _sha, v: _v, ...m }) => m),
      nextAt: new Date(lastNight(now) + DAY).toISOString(),
      disk: folder ? null : { free: await freeBytes(), copies: items.reduce((n, m) => n + m.bytes, 0) },
      notCovered: await notCovered(this.ds),
      preview: open && !(job?.type === 'open' && !job.doneAt) ? { ...open.view, areas: open.view.areas.map((a) => ({ ...a, parts: a.parts.map((p) => ({ ...p, items: p.items.slice(0, MAX_ITEMS), more: Math.max(0, p.items.length - MAX_ITEMS) })) })) } : null,
    };
  }

  @Post()
  make(@Req() req: R) { requireAdmin(req); this.svc.makeCopy(req.user.email); return { ok: true }; }

  @Post(':id/preview')
  async preview(@Req() req: R, @Param('id') id: string) { requireAdmin(req); await this.svc.look(id, req.user.email); return { ok: true }; }

  @Delete('preview')
  async close(@Req() req: R) { requireAdmin(req); if (!this.svc.busy) await this.svc.close(); return { ok: true }; }

  @Post(':id/restore')
  async restore(@Req() req: R, @Param('id') id: string, @Body() b: { areas?: unknown; exact?: unknown; password?: unknown }) {
    requireAdmin(req);
    const areas = AREAS.filter((a) => Array.isArray(b?.areas) && b.areas.includes(a));
    if (!areas.length) throw new BadRequestException('Choose what to restore');
    await this.checkPassword(req.user, String(b?.password || ''));
    await this.svc.restore(id, { areas, exact: b?.exact === true }, req.user.email);
    return { ok: true };
  }

  @Post(':id/download')
  async download(@Req() req: R, @Param('id') id: string, @Body() b: { photos?: unknown; password?: unknown }) {
    requireAdmin(req);
    await this.checkPassword(req.user, String(b?.password || ''));
    return this.svc.ticket(id, b?.photos !== false, req.user.email);
  }

  /** A restore changes a lot at once, a download takes all customers with it: an admin page left open is not enough, the person types their password again. */
  private async checkPassword(user: AdminClaims, password: string) {
    const now = Date.now(), tries = (wrong.get(user.sub) || []).filter((t) => now - t < 15 * MIN);
    if (tries.length >= 5) throw new HttpException('Too many wrong passwords, try again in 15 minutes', HttpStatus.TOO_MANY_REQUESTS);
    const [u] = await this.ds.query('SELECT password_hash AS hash FROM admin_users WHERE id = $1 AND active', [user.sub]);
    if (u && (await bcrypt.compare(password, u.hash))) { wrong.delete(user.sub); return; }
    wrong.set(user.sub, [...tries, now]);
    throw new ForbiddenException('Wrong password');
  }
}

/** No JwtGuard: the address itself is the key (256 random bits, two minutes), given out by POST admin/backups/:id/download. */
@Controller('admin/backup-file')
export class BackupFileController {
  private log = new Logger('Backup');
  constructor(private svc: BackupService) {}

  @Get(':key')
  async get(@Param('key') key: string, @Req() req: Request, @Res() res: Response) {
    const { name, items } = await this.svc.file(key);
    res.set({
      'Content-Type': 'application/x-tar', 'Content-Length': String(tarSize(items)), 'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no', // nginx: don't keep it in a temporary file
    });
    if (req.method === 'HEAD') { res.end(); return; }
    try { await pipeline(Readable.from(tar(items), { objectMode: false }), res); }
    catch (e) { this.log.warn(`download of ${name} stopped: ${(e as Error).message}`); } // the connection is closed: the browser shows a failed download
  }
}
