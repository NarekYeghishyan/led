/**
 * Storefront accounts (/api/shop/*): registration by phone, login (phone / e-mail / old login), logout,
 * password reset by a 6-digit code, profile, saved addresses, password change, order history.
 * Uses the `customers` tables only (old led.am users are already there). The session is an httpOnly cookie
 * holding a JWT with kind = 'customer' — JwtGuard refuses such tokens, so they never open /api/admin.
 */
import { isPhoneTaken, parsePhone, phoneKeySql } from './phone';
import { DEALER_OK } from './dealer';
import { loadLoyalty, silverOf } from './loyalty-settings';
import {
  CanActivate, Controller, ExecutionContext, Get, HttpException, HttpStatus, Injectable, Patch, Post, Req, Res, UseGuards, Body,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { Request, Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import { checkCustomerPassword, hashCustomerPassword } from './legacy';
import { mailConfigured, sendResetCode, smsConfigured } from './mailer';
import { clientIp, recordLogin } from './login-record';
import { addMonths } from './warranty';
import { SELLABLE } from './price';

export const COOKIE = 'led_s';
export const COOKIE_PATH = '/api/shop';
const DAY = 24 * 3600 * 1000;
const PHONE_KEY = phoneKeySql('c.phone');

/** Error with a code the site translates (HY/RU/EN). */
export const fail = (status: HttpStatus, code: string, message: string) => new HttpException({ statusCode: status, code, message }, status);

/** phone matching key (see phone.ts); kept under the old name */
export const phone8 = (v: unknown) => parsePhone(v)?.key || '';

// ---------------------------------------------------------------- tiny in-memory rate limiter (one API instance)
const hits = new Map<string, number[]>();
export function limit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) throw fail(HttpStatus.TOO_MANY_REQUESTS, 'too_many', 'Too many attempts, try again later');
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 20000) for (const [k, v] of hits) if (!v.some((t) => now - t < 3600_000)) hits.delete(k);
}
export const ip = (req: Request) => clientIp(req as never); // real visitor behind Cloudflare (login-record.ts)

function readCookie(req: Request, name: string) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

type CustomerReq = Request & { customerId?: number; adminView?: string };

@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private jwt: JwtService, @InjectDataSource() private ds: DataSource) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<CustomerReq>();
    const p = await sessionOf(this.jwt, this.ds, req);
    if (!p) throw fail(HttpStatus.UNAUTHORIZED, 'no_session', 'Not logged in');
    req.customerId = p.sub;
    if (p.imp) req.adminView = p.imp;
    return true;
  }
}

/** The logged-in customer of this request (valid, not blocked, current token version), or null. Used by optional-login endpoints (orders). */
export async function sessionOf(jwt: JwtService, ds: DataSource, req: Request) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  let p: { sub: number; kind: string; v: number; imp?: string };
  try { p = jwt.verify(token); } catch { return null; }
  if (p?.kind !== 'customer') return null;
  const [c] = await ds.query(`SELECT blocked, token_version FROM customers WHERE id = $1`, [p.sub]);
  if (!c || c.blocked || c.token_version !== (p.v ?? 0)) return null;
  return p;
}

/** The order's phone is a real number and not the account's one (the order was placed with another phone). */
export const otherPhone = (order: unknown, account: unknown) => { const k = parsePhone(order)?.key; return !!k && k !== parsePhone(account)?.key; };

/**
 * Who may open one site order outside the admin (tracking, online payment): the customer it belongs to when logged in, whatever phone is
 * written in it, or anyone who knows the order's phone or the phone of the account it belongs to (an order linked by hand often has another
 * phone). `own` = by login; `pay` = may also pay (an admin "viewing as" the customer only looks). null → answer "not found".
 */
export async function orderAccess(jwt: JwtService, ds: DataSource, req: Request,
  o: { customerId: number | null; phone: string | null; accountPhone: string | null }, phone: unknown): Promise<{ own: boolean; pay: boolean } | null> {
  const s = o.customerId ? await sessionOf(jwt, ds, req) : null;
  const own = !!s && s.sub === o.customerId;
  const key = parsePhone(phone)?.key;
  const byPhone = !!key && [o.phone, o.accountPhone].some((x) => parsePhone(x)?.key === key);
  return own || byPhone ? { own, pay: byPhone || !s?.imp } : null;
}

const ME_COLS = `c.id, c.name, c.phone, c.email, c.login, c.city, c.country, c.address, c.postal_code AS "postalCode", c.type,
  c.company, c.law_name AS "lawName", c.law_address AS "lawAddress", c.factual_address AS "factualAddress", c.taxcode, c.bankinfo,
  c.addresses, c.source, c.registered_at AS "registeredAt", c.created_at AS "createdAt",
  ${DEALER_OK} AS "dealerOk"`;

/** Profile fields a customer may change: body key → column. Type and block status are admin-only. */
const SELF_EDIT: Record<string, string> = {
  name: 'name', email: 'email', phone: 'phone', city: 'city', country: 'country', address: 'address', postalCode: 'postal_code',
  company: 'company', lawName: 'law_name', lawAddress: 'law_address', factualAddress: 'factual_address', taxcode: 'taxcode',
  bankinfo: 'bankinfo',
};

/** Registration: customer type → the fields it must fill in, body key → column (dealers the same ones as companies + the city, owner 23 Dec;
 *  a dealer's name stays in `company`, as in the old led.am accounts). A company gets the Silver status at once, without an end date; a dealer
 *  gets dealer prices only after an admin confirms the account, dealer.ts (owner, 24 Dec). */
const ORG_FIELDS = { taxcode: 'taxcode', bankinfo: 'bankinfo', lawAddress: 'law_address', factualAddress: 'factual_address' };
const REG_FIELDS: Record<string, Record<string, string>> = {
  consumer: {}, dealer: { lawName: 'company', ...ORG_FIELDS }, corporate: { lawName: 'law_name', ...ORG_FIELDS },
};

/** the site's location list (web/src/lib/auth.ts REGIONS): any other text from a form is dropped */
const REGION_KEYS = ['Yerevan', 'Aragatsotn', 'Ararat', 'Armavir', 'Gegharkunik', 'Kotayk', 'Lori', 'Shirak', 'Syunik', 'Tavush', 'Vayots Dzor', 'Outside Armenia'];
const region = (v: unknown) => { const s = String(v ?? '').trim(); return REGION_KEYS.includes(s) ? s : ''; };

const checkPassword = (pw: string) => {
  if (pw.length < 6) throw fail(HttpStatus.BAD_REQUEST, 'weak_password', 'Password must be at least 6 characters');
  if (pw.length > 200) throw fail(HttpStatus.BAD_REQUEST, 'weak_password', 'Password is too long');
};

@Controller('shop')
export class ShopController {
  constructor(@InjectDataSource() private ds: DataSource, private jwt: JwtService) {}

  private async startSession(req: Request, res: Response, id: number, remember = true, method = 'password') {
    if (method !== 'change') await recordLogin(this.ds, 'customer', id, req as never, true, method, remember);
    await this.ds.query(`UPDATE customers SET last_login_at = now(), last_visit_at = now() WHERE id = $1`, [id]);
    // TypeORM returns [rows, count] for UPDATE … RETURNING, so read it with a SELECT
    const [c] = await this.ds.query(`SELECT token_version FROM customers WHERE id = $1`, [id]);
    const token = this.jwt.sign({ sub: id, kind: 'customer', v: c.token_version }, { expiresIn: '30d' });
    res.cookie(COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: req.secure, path: COOKIE_PATH, ...(remember ? { maxAge: 30 * DAY } : {}),
    });
    return this.profile(id);
  }

  private async profile(id: number) {
    const [c] = await this.ds.query(`SELECT ${ME_COLS},
      (SELECT COUNT(*)::int FROM customer_orders o WHERE o.customer_id = c.id) AS "orderCount"
      FROM customers c WHERE c.id = $1`, [id]);
    return c;
  }

  private async changeLog(id: number, name: string, changes: Record<string, unknown>) {
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('customer', 'updated', $1, $2, $3)`,
      [id, name, JSON.stringify({ ...changes, by: [null, 'customer (site)'] })]);
  }

  // ---------------------------------------------------------------- registration / login

  @Post('register')
  async register(@Body() b: { phone?: string; password?: string; city?: string; remember?: boolean; type?: string } & Record<string, unknown>, @Req() req: Request,
    @Res({ passthrough: true }) res: Response) {
    limit(`reg:${ip(req)}`, 5, 3600_000);
    const ph = parsePhone(b?.phone); const p8 = ph?.key || '';
    if (!p8) throw fail(HttpStatus.BAD_REQUEST, 'bad_phone', 'Enter a valid phone number');
    const password = String(b?.password || '');
    checkPassword(password);
    const city = region(b?.city);
    const type = b?.type === undefined ? 'consumer' : String(b.type);
    const need = Object.prototype.hasOwnProperty.call(REG_FIELDS, type) ? REG_FIELDS[type] : null;
    if (!need) throw fail(HttpStatus.BAD_REQUEST, 'bad_type', 'Unknown customer type');
    const org = Object.entries(need).map(([key, col]) => [col, String(b[key] ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300)] as const);
    if (org.some(([col, v]) => col !== 'taxcode' && v.length < 3) || (org.length && !city)) throw fail(HttpStatus.BAD_REQUEST, 'company_required', 'Fill in the company details');
    if (org.some(([col, v]) => col === 'taxcode' && !/^\d{8}$/.test(v))) throw fail(HttpStatus.BAD_REQUEST, 'bad_taxcode', 'Tax code: 8 digits');
    const [taken] = await this.ds.query(`SELECT id FROM customers c WHERE ${PHONE_KEY} = $1 LIMIT 1`, [p8]);
    const phoneTaken = () => fail(HttpStatus.CONFLICT, 'phone_taken', 'This phone number is already registered');
    if (taken) throw phoneTaken();
    const silver = type === 'corporate' ? silverOf(await loadLoyalty(this.ds)) : null;
    const cols: (readonly [string, string])[] = silver ? [...org, ['loyalty_tier', silver.id], ['loyalty_note', 'Автоматически: регистрация компании на сайте']] : org;
    const [c] = await this.ds.query(`
      INSERT INTO customers (name, phone, city, country, type, password_hash, password_scheme, confirmed, source, registered_at${cols.map(([col]) => `, ${col}`).join('')})
      VALUES ('', $1, $2, 'Armenia', $4, $3, 'bcrypt', true, 'site', now()${cols.map((_, i) => `, $${i + 5}`).join('')}) RETURNING id`,
      [ph!.e164, city, await hashCustomerPassword(password), type, ...cols.map(([, v]) => v)]).catch((e: unknown) => { throw isPhoneTaken(e) ? phoneTaken() : e; });
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('customer', 'created', $1, $2, $3)`,
      [c.id, ph!.e164, JSON.stringify({ phone: [null, ph!.e164], city: [null, city], type: [null, type],
        ...Object.fromEntries(org.map(([col, v]) => [col, [null, v]])), ...(silver ? { loyalty: [null, silver.id] } : {}), by: [null, 'customer (site)'] })]);
    return this.startSession(req, res, c.id, b?.remember !== false, 'register');
  }

  @Post('login')
  async login(@Body() b: { login?: string; password?: string; remember?: boolean }, @Req() req: Request,
    @Res({ passthrough: true }) res: Response) {
    const login = String(b?.login || '').trim().toLowerCase();
    const password = String(b?.password || '');
    limit(`login-ip:${ip(req)}`, 30, 15 * 60_000);
    limit(`login:${login}`, 10, 15 * 60_000);
    if (!login || !password) throw fail(HttpStatus.UNAUTHORIZED, 'bad_login', 'Wrong login or password');
    const ph = parsePhone(login); const p8 = ph?.key || '';
    const rows = await this.ds.query(`
      SELECT c.id, c.blocked, c.password_hash, c.password_scheme FROM customers c
      WHERE lower(c.email) = $1 OR lower(c.login) = $1 OR ($2 <> '' AND ${PHONE_KEY} = $2)
      ORDER BY c.last_login_at DESC NULLS LAST, c.last_visit_at DESC NULLS LAST, c.id DESC LIMIT 20`, [login, p8]);
    for (const c of rows) {
      if (!(await checkCustomerPassword(password, c.password_scheme, c.password_hash))) continue;
      if (c.blocked) throw fail(HttpStatus.FORBIDDEN, 'blocked', 'Account is blocked');
      if (c.password_scheme !== 'bcrypt') {   // old led.am hash → plain bcrypt
        await this.ds.query(`UPDATE customers SET password_hash = $2, password_scheme = 'bcrypt' WHERE id = $1`,
          [c.id, await hashCustomerPassword(password)]);
      }
      return this.startSession(req, res, c.id, b?.remember !== false);
    }
    if (rows.length === 1) await recordLogin(this.ds, 'customer', rows[0].id, req as never, false, 'password', b?.remember !== false);
    if (rows.length && rows.every((c: { password_scheme: string }) => c.password_scheme === 'reset')) {
      throw fail(HttpStatus.UNAUTHORIZED, 'reset_required', 'Please set a new password');
    }
    throw fail(HttpStatus.UNAUTHORIZED, 'bad_login', 'Wrong login or password');
  }

  @Post('logout')
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: COOKIE_PATH });
    return { ok: true };
  }

  /** Logs out every device (also this one). */
  @Post('logout-all')
  @UseGuards(CustomerGuard)
  async logoutAll(@Req() req: CustomerReq, @Res({ passthrough: true }) res: Response) {
    await this.ds.query(`UPDATE customers SET token_version = token_version + 1 WHERE id = $1`, [req.customerId]);
    return this.logout(req, res);
  }

  // ---------------------------------------------------------------- password reset

  @Post('password/forgot')
  async forgot(@Body() b: { login?: string; lang?: string }, @Req() req: Request) {
    const login = String(b?.login || '').trim().toLowerCase();
    if (!login) throw fail(HttpStatus.BAD_REQUEST, 'no_login', 'Enter your phone or e-mail');
    limit(`forgot-ip:${ip(req)}`, 10, 3600_000);
    limit(`forgot:${login}`, 3, 15 * 60_000);
    const ph = parsePhone(login); const p8 = ph?.key || '';
    const [c] = await this.ds.query(`
      SELECT c.id, c.email, c.phone FROM customers c
      WHERE NOT c.blocked AND (lower(c.email) = $1 OR lower(c.login) = $1 OR ($2 <> '' AND ${PHONE_KEY} = $2))
      ORDER BY (c.email IS NOT NULL AND c.email LIKE '%@%') DESC, c.last_login_at DESC NULLS LAST, c.last_visit_at DESC NULLS LAST, c.id DESC
      LIMIT 1`, [login, p8]);
    // Same answer whether or not the account exists.
    if (!c) return { ok: true, channel: p8 ? 'sms' : 'email' };
    const hasEmail = !!c.email && /\S+@\S+\.\S+/.test(c.email);
    // Typed a phone and an SMS provider exists → SMS; otherwise e-mail when the account has one.
    const channel: 'email' | 'sms' = (p8 && smsConfigured()) || !hasEmail ? 'sms' : 'email';
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.ds.query(`UPDATE customer_reset_codes SET used_at = now() WHERE customer_id = $1 AND used_at IS NULL`, [c.id]);
    await this.ds.query(`INSERT INTO customer_reset_codes (customer_id, code_hash, channel, expires_at)
      VALUES ($1, $2, $3, now() + interval '15 minutes')`, [c.id, await bcrypt.hash(code, 8), channel]);
    const to = channel === 'email' ? c.email : c.phone;
    await sendResetCode(channel, to, code, ['hy', 'ru', 'en'].includes(String(b?.lang)) ? String(b?.lang) : 'hy')
      .catch((e) => console.error('reset code send failed', e?.message));
    const masked = channel === 'email' ? c.email.replace(/^(.)[^@]*(@.*)$/, '$1***$2') : `***${String(c.phone).slice(-3)}`;
    return { ok: true, channel, to: masked, configured: channel === 'email' ? mailConfigured() : smsConfigured() };
  }

  @Post('password/reset')
  async reset(@Body() b: { login?: string; code?: string; password?: string }, @Req() req: Request,
    @Res({ passthrough: true }) res: Response) {
    const login = String(b?.login || '').trim().toLowerCase();
    const code = String(b?.code || '').trim();
    const password = String(b?.password || '');
    limit(`reset-ip:${ip(req)}`, 20, 3600_000);
    if (!/^\d{6}$/.test(code)) throw fail(HttpStatus.BAD_REQUEST, 'bad_code', 'Wrong or expired code');
    checkPassword(password);
    const ph = parsePhone(login); const p8 = ph?.key || '';
    const [r] = await this.ds.query(`
      SELECT r.id, r.customer_id, r.code_hash, r.attempts FROM customer_reset_codes r JOIN customers c ON c.id = r.customer_id
      WHERE r.used_at IS NULL AND r.expires_at > now() AND NOT c.blocked
        AND (lower(c.email) = $1 OR lower(c.login) = $1 OR ($2 <> '' AND ${PHONE_KEY} = $2))
      ORDER BY r.created_at DESC LIMIT 1`, [login, p8]);
    if (!r || r.attempts >= 5) throw fail(HttpStatus.BAD_REQUEST, 'bad_code', 'Wrong or expired code');
    if (!(await bcrypt.compare(code, r.code_hash))) {
      await this.ds.query(`UPDATE customer_reset_codes SET attempts = attempts + 1 WHERE id = $1`, [r.id]);
      throw fail(HttpStatus.BAD_REQUEST, 'bad_code', 'Wrong or expired code');
    }
    await this.ds.query(`UPDATE customer_reset_codes SET used_at = now() WHERE id = $1`, [r.id]);
    await this.ds.query(`UPDATE customers SET password_hash = $2, password_scheme = 'bcrypt', token_version = token_version + 1,
      updated_at = now() WHERE id = $1`, [r.customer_id, await hashCustomerPassword(password)]);
    const [c] = await this.ds.query(`SELECT name FROM customers WHERE id = $1`, [r.customer_id]);
    await this.changeLog(r.customer_id, c.name, { password: ['•••', 'reset by code'] });
    return this.startSession(req, res, r.customer_id, true, 'reset');
  }

  // ---------------------------------------------------------------- account

  @Get('me')
  @UseGuards(CustomerGuard)
  async me(@Req() req: CustomerReq) {
    return { ...(await this.profile(req.customerId!)), adminView: req.adminView || null };
  }

  @Patch('me')
  @UseGuards(CustomerGuard)
  async updateMe(@Body() body: Record<string, unknown>, @Req() req: CustomerReq) {
    const id = req.customerId!;
    const [cur] = await this.ds.query(`SELECT * FROM customers WHERE id = $1`, [id]);
    const sets: string[] = [];
    const args: unknown[] = [id];
    const changes: Record<string, [unknown, unknown]> = {};
    for (const [key, col] of Object.entries(SELF_EDIT)) {
      if (!(key in (body || {}))) continue;
      let v: string | null = body[key] === null || body[key] === undefined ? null : String(body[key]).trim().slice(0, 300) || null;
      if (col === 'name') v = v || '';
      if (col === 'city') v = region(v) || null;
      if (col === 'phone') {
        const ph = parsePhone(v); const p8 = ph?.key || '';
        if (!p8) throw fail(HttpStatus.BAD_REQUEST, 'bad_phone', 'Enter a valid phone number');
        v = ph!.e164;
        if (parsePhone(cur.phone)?.key === p8) continue;
        const [t] = await this.ds.query(`SELECT 1 FROM customers c WHERE ${PHONE_KEY} = $1 AND c.id <> $2 LIMIT 1`, [p8, id]);
        if (t) throw fail(HttpStatus.CONFLICT, 'phone_taken', 'This phone number is already registered');
      }
      if (col === 'email' && v) {
        v = v.toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(v)) throw fail(HttpStatus.BAD_REQUEST, 'bad_email', 'Enter a valid e-mail');
        if (v !== (cur.email || '').toLowerCase()) {
          const [t] = await this.ds.query(`SELECT 1 FROM customers WHERE lower(email) = $1 AND id <> $2 LIMIT 1`, [v, id]);
          if (t) throw fail(HttpStatus.CONFLICT, 'email_taken', 'This e-mail is already used by another account');
        }
      }
      if (v === cur[col]) continue;
      if (col === 'phone') sets.push('phone_dup = false'); // checked above: a new number, this account owns it
      changes[col] = [cur[col], v];
      args.push(v);
      sets.push(`${col} = $${args.length}`);
    }
    if (Array.isArray(body?.addresses)) {
      const list = (body.addresses as Record<string, unknown>[]).slice(0, 20).map((a) => ({
        l: String(a?.l ?? '').trim().slice(0, 60), city: String(a?.city ?? '').trim().slice(0, 120),
        a: String(a?.a ?? '').trim().slice(0, 300), def: a?.def ? 1 : 0,
      })).filter((a) => a.city || a.a);
      if (list.length && !list.some((a) => a.def)) list[0].def = 1;
      args.push(JSON.stringify(list));
      sets.push(`addresses = $${args.length}::jsonb`);
    }
    if (sets.length) {
      // edited_at makes a later re-import of the old site keep what the customer typed here
      await this.ds.query(`UPDATE customers SET ${sets.join(', ')}, edited_at = now(), updated_at = now() WHERE id = $1`, args)
        .catch((e: unknown) => { throw isPhoneTaken(e) ? fail(HttpStatus.CONFLICT, 'phone_taken', 'This phone number is already registered') : e; });
      if (Object.keys(changes).length) await this.changeLog(id, cur.name, changes);
    }
    return this.profile(id);
  }

  @Post('me/password')
  @UseGuards(CustomerGuard)
  async changePassword(@Body() b: { old?: string; password?: string }, @Req() req: CustomerReq, @Res({ passthrough: true }) res: Response) {
    const id = req.customerId!;
    limit(`pwd:${id}`, 10, 15 * 60_000);
    const [c] = await this.ds.query(`SELECT name, password_hash, password_scheme FROM customers WHERE id = $1`, [id]);
    if (!(await checkCustomerPassword(String(b?.old || ''), c.password_scheme, c.password_hash))) {
      throw fail(HttpStatus.BAD_REQUEST, 'bad_old_password', 'Current password is wrong');
    }
    const password = String(b?.password || '');
    checkPassword(password);
    await this.ds.query(`UPDATE customers SET password_hash = $2, password_scheme = 'bcrypt', token_version = token_version + 1,
      updated_at = now() WHERE id = $1`, [id, await hashCustomerPassword(password)]);
    await this.changeLog(id, c.name, { password: ['•••', '•••'] });
    await this.startSession(req, res, id, true, 'change');   // other devices are logged out, this one stays in
    return { ok: true };
  }

  /**
   * Order history. Items carry `code` (product page link; null = not in our product list), `onSale`, and `warranty`:
   * { months, until?, active? } from the term saved on the item when it was bought (warranty.ts). It starts on the day the order was completed
   * (site orders; no `until` before that) or on the order date (old led.am orders: they were never marked completed).
   * `otherPhone` = the order was placed with another phone than the account's (contactPhone is shown next to it).
   */
  @Get('me/orders')
  @UseGuards(CustomerGuard)
  async orders(@Req() req: CustomerReq) {
    type Item = { months?: number | null; warranty?: { months: number; until?: string; active?: boolean } | null };
    const orders: { status: string; warrantyFrom?: string | null; contactPhone: string | null; accountPhone?: string | null; otherPhone?: boolean; items: Item[] }[] = await this.ds.query(`
      SELECT o.id, o.legacy_id AS "legacyId", o.source, o.ordered_at AS "orderedAt", o.contact_person AS "contactPerson",
             o.contact_phone AS "contactPhone", o.city, o.address, o.total::float AS total, o.shipping,
             o.shipping_cost::float AS "shippingCost", o.currency, o.payment_type AS "paymentType", o.shop_address AS "shopAddress",
             o.status, o.paid, o.number, o.kind, o.delivery, (SELECT c.phone FROM customers c WHERE c.id = o.customer_id) AS "accountPhone",
             to_char((CASE WHEN o.source = 'site' THEN (SELECT MAX(e.at) FROM customer_order_events e WHERE e.order_id = o.id AND e.status = 'done' AND o.status = 'done')
               ELSE o.ordered_at END) AT TIME ZONE 'Asia/Yerevan', 'YYYY-MM-DD') AS "warrantyFrom",
             COALESCE((SELECT json_agg(json_build_object('article', i.article, 'name', COALESCE(i.name, p.name), 'price', i.price::float,
               'qty', i.qty, 'total', i.total::float, 'code', p.external_id, 'onSale', COALESCE((${SELLABLE}), false),
               'months', i.warranty) ORDER BY i.id)
               FROM customer_order_items i LEFT JOIN products p ON p.external_id = i.product_external_id WHERE i.order_id = o.id), '[]') AS items
      FROM customer_orders o WHERE o.customer_id = $1 ORDER BY o.ordered_at DESC NULLS LAST, o.id DESC`, [req.customerId]);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Yerevan' });
    for (const o of orders) {
      for (const i of o.items) {
        const months = i.months ?? null;
        const until = months && o.warrantyFrom ? addMonths(o.warrantyFrom, months) : undefined;
        i.warranty = months === null || o.status === 'cancelled' ? null : { months, ...(until ? { until, active: until >= today } : {}) };
        delete i.months;
      }
      delete o.warrantyFrom;
      o.otherPhone = otherPhone(o.contactPhone, o.accountPhone);
      delete o.accountPhone;
    }
    return orders;
  }

  /** GET /api/shop/me/wishlist → { codes } (Access product codes, newest first). The site merges them with its local list. */
  @Get('me/wishlist')
  @UseGuards(CustomerGuard)
  async wishlist(@Req() req: CustomerReq) {
    const rows: { c: number }[] = await this.ds.query(
      `SELECT product_external_id AS c FROM customer_wishlist WHERE customer_id = $1 ORDER BY added_at DESC LIMIT 500`, [req.customerId]);
    return { codes: rows.map((r) => r.c) };
  }

  /** POST /api/shop/me/wishlist { add?: number[], remove?: number[] } → { codes }. Max 500 per list; unknown codes are ignored. */
  @Post('me/wishlist')
  @UseGuards(CustomerGuard)
  async wishlistChange(@Body() body: { add?: unknown; remove?: unknown }, @Req() req: CustomerReq) {
    if (req.adminView) return this.wishlist(req); // an admin viewing as the customer doesn't change their list
    const codes = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => parseInt(String(x), 10)).filter((n) => n > 0 && n < 1e9).slice(0, 500);
    const add = codes(body?.add), remove = codes(body?.remove);
    if (remove.length) {
      await this.ds.query(`DELETE FROM customer_wishlist WHERE customer_id = $1 AND product_external_id = ANY($2::int[])`, [req.customerId, remove]);
    }
    if (add.length) {
      await this.ds.query(
        `INSERT INTO customer_wishlist (customer_id, product_external_id)
         SELECT $1, p.external_id FROM products p WHERE p.external_id = ANY($2::int[]) AND p.deleted_at IS NULL
         ON CONFLICT DO NOTHING`, [req.customerId, add]);
      await this.ds.query(
        `DELETE FROM customer_wishlist WHERE customer_id = $1 AND product_external_id NOT IN
           (SELECT product_external_id FROM customer_wishlist WHERE customer_id = $1 ORDER BY added_at DESC LIMIT 500)`, [req.customerId]);
    }
    return this.wishlist(req);
  }
}
