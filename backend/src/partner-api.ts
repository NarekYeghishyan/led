/**
 * Partner API: the same API as api.led.am of the old site, so that partner sites go on working without a change (README "Partner API").
 * Same addresses, logins (HTTP Basic), field names, ids, page size and error answers; compared answer by answer with the old program (tools/partner-api-test).
 *
 *   https://api.led.am/s1_product?page=2      by the Host header (PARTNER_API_HOST, default api.led.am)
 *   https://<site>/api/partner/s1_product     the same on the site's own address, for testing
 *   /img/product/<small|middle|big>/<file>    photos by the file names partners have stored (nginx: files of old led.am first, then servePhoto here)
 *
 * It is a plain middleware and not a Nest controller: the answers must stay byte for byte as they were, whatever Nest does with errors and routes.
 * Data: partner_rows (partner-cli.ts imports the old tables once, partner-sync.ts keeps products up to date). Logins: table partners, admin «Партнёры (API)».
 */
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnApplicationShutdown, Param, ParseIntPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { createHash, timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { mkdir, readFile, rename, writeFile } from 'fs/promises';
import { basename, join } from 'path';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { clientIp } from './login-record';
import { MEDIA_DIR, MEDIA_URL } from './photos';
import { OWN_PHOTO, syncPartnerRows, type SyncResult } from './partner-sync';

/** What the old API really sent (its public documentation lists more fields). The order of fields is the order of vals. */
export const RESOURCES: Record<string, string[]> = {
  s1_brand: ['id', 'active', 'alias'], s1_brand_ml: ['id', 'lng_id', 'name'],
  s1_category: ['id', 'active', 'alias'], s1_category_ml: ['id', 'lng_id', 'name'],
  s1_datasource: ['id', 'active', 'position', 'alias', 'pid'], s1_datasource_ml: ['id', 'lng_id', 'name'],
  s1_options: ['id', 'position', 'alias', 'active', 'datasource', 'control'], s1_options_ml: ['id', 'lng_id', 'label'],
  s1_options_usage: ['id', 'options', 'value', 'used', 'category'],
  s1_product: ['id', 'category', 'active', 'image', 'warranty', 'brand', 'articule', 'dealer_price'], s1_product_ml: ['id', 'lng_id', 'name'],
  s1_product_options_rel: ['id', 'options', 'value'], s1_product_gallery_rel: ['id', 'gallery'],
};
const PAGE = 50;
const RFC = 'http://www.w3.org/Protocols/rfc2616/rfc2616-sec10.html';
const PREFIX = '/api/partner', IMG = '/api/partner-img/';
const SIZES: Record<string, number> = { small: 160, middle: 560, big: 1500 };
const HTML = (title: string, text: string) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Apigility</title></head><body><h1>${title}</h1><h2>${text}</h2></body></html>`;

/** PHP's json_encode with the flags of the old program: / → \/ , " & ' < > and everything outside ASCII → \uXXXX */
const HEX: Record<string, string> = { '\\"': '\\u0022', '&': '\\u0026', "'": '\\u0027', '<': '\\u003C', '>': '\\u003E', '/': '\\/' };
export const phpJson = (v: unknown) => JSON.stringify(v).replace(/\\\\|\\"|[&'<>/]/g, (c) => HEX[c] ?? c)
  .replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

/** Checks a password against an Apache {SHA} hash (logins of the old API) or bcrypt (new ones). bcrypt is slow on purpose, so a right one is remembered for 10 min. */
const good = new Map<string, number>();
async function passwordOk(pass: string, hash: string): Promise<boolean> {
  if (hash.startsWith('{SHA}')) {
    const a = createHash('sha1').update(pass, 'utf8').digest(), b = Buffer.from(hash.slice(5), 'base64');
    return a.length === b.length && timingSafeEqual(a, b);
  }
  const key = createHash('sha256').update(`${hash}\0${pass}`).digest('hex');
  if ((good.get(key) || 0) > Date.now()) return true;
  if (!(await bcrypt.compare(pass, hash))) return false;
  if (good.size > 500) good.clear();
  good.set(key, Date.now() + 10 * 60_000);
  return true;
}

@Injectable()
export class PartnerApiService implements OnApplicationBootstrap, OnApplicationShutdown {
  private log = new Logger('PartnerApi');
  private timers: NodeJS.Timeout[] = [];
  private wrong = new Map<string, number[]>(); // address → times of wrong passwords
  private used = new Map<number, { n: number; ip: string }>(); // not yet written to partners
  last: { at: string; result?: SyncResult; error?: string } | null = null;
  private host = (process.env.PARTNER_API_HOST || 'api.led.am').toLowerCase();
  constructor(@InjectDataSource() private ds: DataSource) {}

  onApplicationBootstrap() {
    this.timers = [setTimeout(() => void this.sync(), 45_000), setInterval(() => void this.sync(), 5 * 60_000), setInterval(() => void this.saveUse(), 60_000)];
  }
  async onApplicationShutdown() { this.timers.forEach((t) => clearTimeout(t)); await this.saveUse(); }

  async sync() {
    try {
      const r = await syncPartnerRows(this.ds);
      if (!r) return;
      this.last = { at: new Date().toISOString(), result: r };
      if (r.changed || r.added || r.renamed) this.log.log(`products changed ${r.changed}, renamed ${r.renamed}, new ${r.added}, active ${r.active}`);
    } catch (e) {
      this.last = { at: new Date().toISOString(), error: (e as Error).message };
      this.log.error(`sync: ${(e as Error).message}`);
    }
  }

  private async saveUse() {
    const list = [...this.used]; this.used.clear();
    for (const [id, u] of list) {
      await this.ds.query(`UPDATE partners SET requests = requests + $2, last_at = now(), last_ip = $3 WHERE id = $1`, [id, u.n, u.ip]).catch((e) => this.log.error(e.message));
    }
  }

  /** Runs before Nest's routes (main.ts). */
  middleware = (req: Request, res: Response, next: NextFunction) => {
    const url = req.originalUrl || req.url || '/', own = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '') === this.host;
    const fail = (e: Error) => {
      this.log.error(`${req.method} ${url.split('?')[0]}: ${e.message}`);
      if (!res.headersSent) this.problem(res, 500, 'Internal Server Error', 'Internal Server Error');
    };
    if (url.startsWith(IMG)) return void this.photo(url, res).catch(fail);
    const base = own ? '' : PREFIX;
    if (!own && url !== PREFIX && !url.startsWith(`${PREFIX}/`) && !url.startsWith(`${PREFIX}?`)) return next();
    void this.answer(req, res, url.slice(base.length) || '/', `${req.protocol}://${req.headers.host}${base}`).catch(fail);
  };

  private problem(res: Response, status: number, title: string, detail: string, body = JSON.stringify({ type: RFC, title, status, detail })) {
    this.send(res, status, 'application/problem+json', body);
  }
  private send(res: Response, status: number, type: string, body: string) {
    res.status(status).setHeader('Content-Type', type); // no "; charset", as before
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  }

  private async answer(req: Request, res: Response, url: string, origin: string) {
    const [path, query = ''] = [url.split('?')[0], url.includes('?') ? url.slice(url.indexOf('?') + 1) : ''];
    if (path === '/' && req.method === 'GET') return this.send(res, 200, 'text/html; charset=UTF-8', HTML('LED Computers', 'Partner API'));
    const m = /^(\/v1)?\/([a-z0-9_]+)(?:\/([^/]+))?$/.exec(path), fields = m && Object.prototype.hasOwnProperty.call(RESOURCES, m[2]) ? RESOURCES[m[2]] : null;
    const accept = req.headers.accept, noPage = () => /json|application\/\*/i.test(accept || '')
      ? this.problem(res, 404, 'Not Found', '', phpJson({ type: RFC, title: 'Not Found', status: 404, detail: 'Page not found.' }))
      : this.send(res, 404, 'text/html; charset=UTF-8', HTML('A 404 error occurred', 'Page not found.'));
    if (!m || !fields || /vnd\.led\.v(?!1\+)\d+/i.test(accept || '')) return noPage();
    const [, version = '', tbl, rawId] = m;

    // a wrong login is refused before everything else, a missing one only when data is asked for — as the old program did
    const auth = req.headers.authorization;
    if (auth && !(await this.login(req, auth))) {
      if (this.blocked(req)) { res.setHeader('Retry-After', '900'); return this.problem(res, 429, 'Too Many Requests', 'Too many wrong passwords, try again in 15 minutes'); }
      if (/^basic/i.test(auth)) res.setHeader('WWW-Authenticate', 'Basic realm="api"');
      return this.problem(res, 401, 'Unauthorized', 'Unauthorized');
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return this.send(res, req.method === 'OPTIONS' ? 200 : 405, 'text/html; charset=UTF-8', '');
    }
    if (!auth) return this.problem(res, 403, 'Forbidden', 'Forbidden');
    if (accept !== undefined && !/(^|[\s,])(\*\/\*|application\/(\*|json|hal\+json|vnd\.led\.v1\+json))\s*(;|,|$)/i.test(accept)) {
      return this.problem(res, 406, 'Not Acceptable', accept.trim() ? 'Cannot honor Accept type specified' : 'Unable to resolve Accept header to a representation');
    }

    const self = `${origin}${version}/${tbl}`;
    const item = (vals: (string | null)[]) => ({ ...Object.fromEntries(fields.map((f, i) => [f, vals[i] ?? null])), _links: { self: { href: `${self}/${encodeURIComponent(vals[0] ?? '')}` } } });
    if (rawId !== undefined) {
      let id = NaN;
      try { id = parseInt(decodeURIComponent(rawId), 10); } catch { /* broken % code → not found */ }
      const [row] = Math.abs(id) < 2 ** 31 ? await this.ds.query(`SELECT vals FROM partner_rows WHERE tbl = $1 AND id = $2 ORDER BY ${tbl.endsWith('_ml') ? 'vals[2]::int, ' : ''}seq LIMIT 1`, [tbl, id]) : [];
      if (!row) return this.problem(res, 404, 'Not Found', 'Item not found');
      return this.send(res, 200, 'application/hal+json', phpJson(item(row.vals)));
    }

    const params = new URLSearchParams(query);
    let page = 1;
    if ([...params.keys()].some((k) => k.startsWith('page['))) return this.problem(res, 400, 'Bad Request', 'Page must be an integer; received "array"');
    if (params.has('page')) {
      const raw = params.getAll('page').pop()!;
      if (!/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(raw)) return this.problem(res, 400, 'Bad Request', 'Page must be an integer; received "string"');
      page = Math.trunc(Number(raw));
      if (page < 1) return this.problem(res, 400, 'Bad Request', `Page must be a positive integer; received "${page}"`);
    }
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM partner_rows WHERE tbl = $1`, [tbl]);
    const pages = Math.ceil(n / PAGE);
    if (page > Math.max(pages, 1)) return this.problem(res, 409, 'Conflict', '', phpJson({ type: RFC, title: 'Conflict', status: 409, detail: 'Invalid page provided' }));
    const rows: { vals: (string | null)[] }[] = await this.ds.query(`SELECT vals FROM partner_rows WHERE tbl = $1 ORDER BY seq LIMIT ${PAGE} OFFSET $2`, [tbl, (page - 1) * PAGE]);
    const link = (p: number) => ({ href: `${self}?page=${p}` });
    this.send(res, 200, 'application/hal+json', phpJson({
      _links: { self: link(page), first: { href: self }, last: link(Math.max(pages, 1)), ...(page > 1 ? { prev: link(page - 1) } : {}), ...(page < pages ? { next: link(page + 1) } : {}) },
      _embedded: { [tbl]: rows.map((r) => item(r.vals)) }, page_count: pages, page_size: PAGE, total_items: n, page,
    }));
  }

  private recentWrong = (ip: string) => (this.wrong.get(ip) || []).filter((t) => Date.now() - t < 15 * 60_000);
  private blocked = (req: Request) => this.recentWrong(clientIp(req)).length > 30;
  private async login(req: Request, header: string): Promise<boolean> {
    const ip = clientIp(req);
    if (this.blocked(req)) return false;
    const m = /^Basic\s+(\S+)\s*$/i.exec(header), text = m ? Buffer.from(m[1], 'base64').toString('utf8') : '', at = text.indexOf(':');
    if (at > 0) {
      const [p] = await this.ds.query(`SELECT id, hash FROM partners WHERE login = $1 AND active`, [text.slice(0, at)]);
      if (p && await passwordOk(text.slice(at + 1), p.hash)) {
        this.used.set(p.id, { n: (this.used.get(p.id)?.n || 0) + 1, ip });
        return true;
      }
    }
    if (this.wrong.size > 5000) this.wrong.clear();
    this.wrong.set(ip, [...this.recentWrong(ip), Date.now()]);
    return false;
  }

  /** Photo by the name partners have: our own names (<product>-<hash>.jpg) and names of old led.am whose file is not on this server → the product's photo here. */
  private async photo(url: string, res: Response) {
    const notFound = () => this.send(res, 404, 'text/plain', 'Not found');
    const m = /^(small|middle|big)\/([^/?]+)$/.exec(url.slice(IMG.length).split('?')[0]);
    let file = '';
    try { file = m ? decodeURIComponent(m[2]) : ''; } catch { /* not found */ }
    if (!m || !file) return notFound();
    const src = await this.photoSource(file);
    if (!src || !src.startsWith(`${MEDIA_URL}/`)) return notFound();
    const type = /\.png$/i.test(file) ? 'png' : 'jpeg', dir = join(MEDIA_DIR, 'partner'), cached = join(dir, `${m[1]}-${createHash('sha1').update(src).digest('hex')}.${type}`);
    let body: Uint8Array | null = await readFile(cached).catch(() => null);
    if (!body) {
      const orig = await readFile(join(MEDIA_DIR, src.slice(MEDIA_URL.length + 1).split('/').map((x) => basename(x)).join('/'))).catch(() => null);
      if (!orig) return notFound();
      const img = sharp(orig).resize(SIZES[m[1]], SIZES[m[1]], { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' });
      body = await (type === 'png' ? img.png() : img.jpeg({ quality: 88 })).toBuffer();
      await mkdir(dir, { recursive: true });
      const tmp = `${cached}.${process.pid}.${Date.now()}`;
      await writeFile(tmp, body); await rename(tmp, cached).catch(() => undefined);
    }
    res.setHeader('Content-Type', `image/${type}`); res.setHeader('Cache-Control', 'public, max-age=604800'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(body);
  }
  private async photoSource(file: string): Promise<string | null> {
    const own = OWN_PHOTO.exec(file);
    if (own) {
      const [p] = Number(own[1]) < 2 ** 31 ? await this.ds.query(`SELECT images FROM products WHERE id = $1`, [own[1]]) : [];
      return ((p?.images || []) as string[]).find((x) => x.includes(`/${own[2]}.`)) || null;
    }
    const [r] = await this.ds.query(`SELECT id, 0 AS n FROM partner_rows WHERE tbl = 's1_product' AND vals[4] = $1
      UNION ALL SELECT g.id, (SELECT COUNT(*)::int FROM partner_rows x WHERE x.tbl = g.tbl AND x.id = g.id AND x.seq <= g.seq) FROM partner_rows g WHERE g.tbl = 's1_product_gallery_rel' AND g.vals[2] = $1 LIMIT 1`, [file]);
    if (!r) return null;
    const [p] = await this.ds.query(`SELECT p.images FROM partner_rows x JOIN products p ON p.external_id::text = x.vals[7] WHERE x.tbl = 's1_product' AND x.id = $1`, [r.id]);
    const images = (p?.images || []) as string[];
    return images[r.n] || images[0] || null;
  }
}

// ------------------------------------------------------------------ admin «Партнёры (API)», super admin only

type Rq = { user?: AdminClaims };
const LOGIN = /^[a-zA-Z0-9._-]{2,40}$/;
const password = (v: unknown) => {
  const s = String(v ?? '');
  if (s.length < 10 || Buffer.byteLength(s) > 72) throw new BadRequestException('Пароль: от 10 до 72 символов / Password: 10 to 72 characters');
  return s;
};

@Controller('admin/partners')
@UseGuards(JwtGuard)
export class PartnersController {
  constructor(@InjectDataSource() private ds: DataSource, private api: PartnerApiService) {}

  private log(action: string, name: string, changes: Record<string, [unknown, unknown]>, req: Rq) {
    return this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('partner', $1, $2, $3)`, [action, name, JSON.stringify({ ...changes, by: [null, req.user?.email ?? 'admin'] })]);
  }
  private async one(id: number) {
    const [p] = await this.ds.query(`SELECT id, login, name, active FROM partners WHERE id = $1`, [id]);
    if (!p) throw new NotFoundException();
    return p as { id: number; login: string; name: string | null; active: boolean };
  }

  @Get()
  async list(@Req() req: Rq) {
    requireAdmin(req);
    const [data] = await this.ds.query(`SELECT COUNT(*)::int AS products, COUNT(*) FILTER (WHERE vals[3] = '1')::int AS active, COUNT(*) FILTER (WHERE id >= 100000)::int AS added FROM partner_rows WHERE tbl = 's1_product'`);
    return {
      data, last: this.api.last,
      partners: await this.ds.query(`SELECT id, login, name, active, requests::float8 AS requests, last_at AS "lastAt", last_ip AS "lastIp", created_at AS "createdAt", hash LIKE '{SHA}%' AS old FROM partners ORDER BY login`),
    };
  }

  @Post()
  async create(@Body() b: { login?: string; name?: string; password?: string }, @Req() req: Rq) {
    requireAdmin(req);
    const login = String(b?.login ?? '').trim(), name = String(b?.name ?? '').trim().slice(0, 120) || null;
    if (!LOGIN.test(login)) throw new BadRequestException('Логин: латинские буквы, цифры, . _ - / Login: Latin letters, digits, . _ -');
    const [r] = await this.ds.query(`INSERT INTO partners (login, name, hash) VALUES ($1, $2, $3) ON CONFLICT (login) DO NOTHING RETURNING id`, [login, name, await bcrypt.hash(password(b?.password), 10)]);
    if (!r) throw new ConflictException('Такой логин уже есть / This login already exists');
    await this.log('created', login, { name: [null, name] }, req);
    return { id: r.id };
  }

  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() b: { name?: string; active?: boolean; password?: string }, @Req() req: Rq) {
    requireAdmin(req);
    const p = await this.one(id), ch: Record<string, [unknown, unknown]> = {};
    const name = b?.name === undefined ? p.name : String(b.name ?? '').trim().slice(0, 120) || null, active = b?.active === undefined ? p.active : b.active === true;
    if (name !== p.name) ch.name = [p.name, name];
    if (active !== p.active) ch.active = [p.active, active];
    const hash = b?.password ? await bcrypt.hash(password(b.password), 10) : null;
    if (hash) ch.password = ['…', 'changed'];
    if (Object.keys(ch).length) {
      await this.ds.query(`UPDATE partners SET name = $2, active = $3, hash = COALESCE($4, hash) WHERE id = $1`, [id, name, active, hash]);
      await this.log('updated', p.login, ch, req);
    }
    return { ok: true };
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req: Rq) {
    requireAdmin(req);
    const p = await this.one(id);
    await this.ds.query(`DELETE FROM partners WHERE id = $1`, [id]);
    await this.log('deleted', p.login, { name: [p.name, null] }, req);
    return { ok: true };
  }
}
