import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Res, NotFoundException, Param, ParseIntPipe, Patch, Post,
  Query, Req, UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';
import { COOKIE, COOKIE_PATH } from './shop';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { hashCustomerPassword } from './legacy';
import { loadLoyalty, silverOf } from './loyalty';
import { isPhoneTaken, parsePhone, phoneKeySql } from './phone';

const SORTS: Record<string, string> = {
  name: 'c.name', registered: 'c.registered_at', lastOrder: '"lastOrderAt"', orders: '"orderCount"', spent: '"totalSpent"', id: 'c.id',
};
/** Fields an admin may change. */
const EDITABLE = ['name', 'email', 'login', 'phone', 'address', 'postal_code', 'city', 'country', 'type', 'company',
  'law_name', 'law_address', 'factual_address', 'taxcode', 'bankinfo', 'confirmed', 'blocked', 'blocked_reason', 'admin_note'];
const BOOL = new Set(['confirmed', 'blocked']);

/** Staff note of the Silver status a company gets with the confirmation; it tells that status from one set by hand. */
const AUTO_SILVER = 'Автоматически: компания подтверждена';
const CUSTOMER_COLS = `c.id, c.legacy_id AS "legacyId", c.name, c.email, c.login, c.phone, c.address, c.postal_code AS "postalCode",
  c.city, c.country, c.type, c.company, c.law_name AS "lawName", c.law_address AS "lawAddress",
  c.factual_address AS "factualAddress", c.taxcode, c.bankinfo, c.password_scheme AS "passwordScheme", c.confirmed, c.blocked,
  c.blocked_reason AS "blockedReason", c.admin_note AS "adminNote", c.registered_at AS "registeredAt",
  c.last_visit_at AS "lastVisitAt", c.last_login_at AS "lastLoginAt", c.edited_at AS "editedAt",
  c.source, c.org_ok_at AS "orgOkAt", c.org_ok_by AS "orgOkBy"`;

@Controller('admin/customers')
@UseGuards(JwtGuard)
export class CustomersController {
  constructor(@InjectDataSource() private ds: DataSource, private jwt: JwtService) {}

  @Get()
  async list(@Query() q: Record<string, string>) {
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
    const where: string[] = ['TRUE'];
    const args: unknown[] = [];
    if (q.search?.trim()) {
      const s = q.search.trim();
      args.push(`%${s}%`);
      const p = `$${args.length}`;
      args.push(s.replace(/\D/g, '') ? `%${s.replace(/\D/g, '')}%` : '');
      const d = `$${args.length}`;
      args.push(s);
      const e = `$${args.length}`;
      args.push(parsePhone(s)?.key || ''); // a whole number finds the phone in any format ("091 12-34-56" = "+37491123456")
      const k = `$${args.length}`;
      where.push(`(c.name ILIKE ${p} OR c.email ILIKE ${p} OR c.login ILIKE ${p} OR c.company ILIKE ${p} OR c.taxcode ILIKE ${p}
        OR (${d} <> '' AND regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g') LIKE ${d})
        OR (${k} <> '' AND ${phoneKeySql('c.phone')} = ${k})
        OR c.id::text = ${e} OR c.legacy_id::text = ${e})`);
    }
    if (q.type) { args.push(q.type); where.push(`c.type = $${args.length}`); }
    if (q.status === 'blocked') where.push('c.blocked');
    if (q.status === 'active') where.push('NOT c.blocked AND c.confirmed');
    if (q.status === 'unconfirmed') where.push('NOT c.confirmed');
    if (q.status === 'org_wait') where.push(`c.type IN ('dealer', 'corporate') AND c.source = 'site' AND c.org_ok_at IS NULL AND NOT c.blocked`);
    if (q.orders === '1') where.push('EXISTS (SELECT 1 FROM customer_orders o WHERE o.customer_id = c.id)');
    const w = where.join(' AND ');
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM customers c WHERE ${w}`, args);
    const sort = SORTS[q.sort] || 'c.registered_at';
    const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
    const items = await this.ds.query(`
      SELECT c.id, c.legacy_id AS "legacyId", c.name, c.email, c.login, c.phone, c.city, c.type, COALESCE(NULLIF(c.company, ''), c.law_name) AS company,
             c.confirmed, c.blocked, c.registered_at AS "registeredAt", c.source, c.org_ok_at AS "orgOkAt",
             COALESCE(o.n, 0)::int AS "orderCount", COALESCE(o.spent, 0)::float AS "totalSpent", o.last AS "lastOrderAt"
      FROM customers c
      LEFT JOIN (SELECT customer_id, COUNT(*) AS n, SUM(total) AS spent, MAX(ordered_at) AS last
                 FROM customer_orders GROUP BY customer_id) o ON o.customer_id = c.id
      WHERE ${w}
      ORDER BY ${sort} ${dir} NULLS LAST, c.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, args);
    return { items, total: n, page, limit };
  }

  @Get('stats')
  async stats() {
    const [row] = await this.ds.query(`
      SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE blocked)::int AS blocked,
             COUNT(*) FILTER (WHERE NOT confirmed)::int AS unconfirmed,
             COUNT(*) FILTER (WHERE password_scheme = 'reset')::int AS "needReset",
             (SELECT COUNT(*)::int FROM customer_orders) AS orders
      FROM customers`);
    const imports = await this.ds.query(`SELECT id, at, file, stats, error FROM customer_import_log ORDER BY id DESC LIMIT 10`);
    return { ...row, imports };
  }

  /** Phone, e-mail and login are what a customer logs in with, so each belongs to one customer only: 409 with the number of the one who has it. */
  private async phoneFree(key: string, id = 0) {
    const [d] = await this.ds.query(`SELECT id FROM customers c WHERE ${phoneKeySql('c.phone')} = $1 AND c.id <> $2 ORDER BY c.phone_dup, c.id LIMIT 1`, [key, id]);
    if (d) throw new ConflictException(`This phone is already used by customer #${d.id}`);
  }
  private async nameFree(what: 'e-mail' | 'login', v: string, id = 0) {
    const [d] = await this.ds.query(`SELECT id FROM customers WHERE (lower(email) = $1 OR lower(login) = $1) AND id <> $2 LIMIT 1`, [v.toLowerCase(), id]);
    if (d) throw new ConflictException(`This ${what} is already used by customer #${d.id}`);
  }
  /** Somebody took the phone between the check and the save: the database refused it, answer with the same 409. */
  private async lostRace(e: unknown, key?: string, id = 0): Promise<never> {
    if (isPhoneTaken(e) && key) await this.phoneFree(key, id);
    throw e;
  }

  /**
   * Admin adds a customer by hand. Phone or e-mail is required (it is the login on the site) and must be free.
   * Without a password the account is 'reset': the customer can't log in until one is set (card → Password, or "forgot password").
   */
  @Post()
  async create(@Body() body: Record<string, unknown>, @Req() req: { user: { email: string } }) {
    const s = (k: string, max = 300) => String(body?.[k] ?? '').trim().slice(0, max);
    const type = s('type') || 'consumer';
    if (!['consumer', 'dealer', 'corporate'].includes(type)) throw new BadRequestException('Bad type');
    const rawPhone = s('phone', 60), email = s('email', 200).toLowerCase(), pw = String(body?.password ?? '');
    if (!rawPhone && !email) throw new BadRequestException('Phone or e-mail is required');
    const ph = rawPhone ? parsePhone(rawPhone) : null;
    if (rawPhone && !ph) throw new BadRequestException('Bad phone number');
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new BadRequestException('Bad e-mail');
    if (pw && (pw.length < 6 || pw.length > 200)) throw new BadRequestException('Password must be at least 6 characters');
    const tier = s('loyalty_tier', 40) || null; // hand status, same as PUT /admin/loyalty/customer/:id
    if (tier && !(await loadLoyalty(this.ds)).tiers.some((t) => t.id === tier)) throw new BadRequestException('Unknown customer status');
    if (ph) await this.phoneFree(ph.key);
    if (email) await this.nameFree('e-mail', email);
    const row: Record<string, unknown> = {
      name: s('name'), phone: ph?.e164 ?? null, email: email || null, type, city: s('city') || null, country: 'Armenia',
      address: s('address') || null, company: s('company') || null, taxcode: s('taxcode', 40) || null, admin_note: s('admin_note', 2000) || null,
      password_hash: pw ? await hashCustomerPassword(pw) : null, password_scheme: pw ? 'bcrypt' : 'reset', confirmed: true, source: 'admin',
      loyalty_tier: tier,
    };
    if (type !== 'consumer') { row.org_ok_at = new Date(); row.org_ok_by = req.user?.email ?? 'admin'; } // added by the admin = confirmed
    const cols = Object.keys(row);
    const [c] = await this.ds.query(`INSERT INTO customers (${cols.join(', ')}, registered_at)
      VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, now()) RETURNING id`, Object.values(row)).catch((e: unknown) => this.lostRace(e, ph?.key));
    const log: Record<string, unknown> = { by: [null, req.user?.email ?? 'admin'] };
    for (const k of ['name', 'phone', 'email', 'type', 'company']) if (row[k]) log[k] = [null, row[k]];
    if (tier) log.loyalty = [null, tier];
    if (pw) log.password = [null, '•••'];
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('customer', 'created', $1, $2, $3)`,
      [c.id, row.name || row.phone || row.email, JSON.stringify(log)]);
    return { id: c.id };
  }

  @Get(':id')
  async one(@Param('id', ParseIntPipe) id: number) {
    const [c] = await this.ds.query(`SELECT ${CUSTOMER_COLS} FROM customers c WHERE c.id = $1`, [id]);
    if (!c) throw new NotFoundException();
    const orders = await this.ds.query(`
      SELECT o.id, o.legacy_id AS "legacyId", o.number, o.source, o.ordered_at AS "orderedAt", o.contact_person AS "contactPerson",
             o.contact_phone AS "contactPhone", o.contact_email AS "contactEmail", o.country, o.city, o.address,
             o.address_extra AS "addressExtra", o.total::float AS total, o.shipping, o.shipping_cost::float AS "shippingCost",
             o.currency, o.payment_type AS "paymentType", o.shop_address AS "shopAddress", o.status, o.paid, o.paid_at AS "paidAt",
             COALESCE((SELECT json_agg(json_build_object(
               'id', i.id, 'article', i.article, 'name', i.name, 'price', i.price::float, 'qty', i.qty, 'total', i.total::float,
               'currency', i.currency, 'productId', p.id, 'productName', p.name, 'productDeleted', p.deleted_at IS NOT NULL
             ) ORDER BY i.id) FROM customer_order_items i LEFT JOIN products p ON p.external_id = i.product_external_id
             WHERE i.order_id = o.id), '[]') AS items
      FROM customer_orders o WHERE o.customer_id = $1 ORDER BY o.ordered_at DESC NULLS LAST, o.id DESC`, [id]);
    const favorites = await this.ds.query(`
      SELECT f.article, f.name, p.id AS "productId", p.name AS "productName"
      FROM customer_favorites f LEFT JOIN products p ON p.external_id = f.product_external_id
      WHERE f.customer_id = $1 ORDER BY f.name`, [id]);
    const history = await this.ds.query(`
      SELECT id, at, action, changes FROM change_log WHERE entity = 'customer' AND external_id = $1 ORDER BY id DESC LIMIT 50`, [id]);
    return { ...c, orders, favorites, history };
  }

  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>, @Req() req: { user: { email: string } }) {
    const [cur] = await this.ds.query(`SELECT * FROM customers WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    const sets: string[] = [];
    const args: unknown[] = [id];
    const changes: Record<string, [unknown, unknown]> = {};
    let newKey = '';
    for (const k of EDITABLE) {
      if (!(k in (body || {}))) continue;
      let v = body[k];
      if (BOOL.has(k)) v = v === true || v === 'true' || v === 1;
      else v = v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim();
      if (k === 'name' && !v) v = '';
      if (k === 'type' && !['consumer', 'dealer', 'corporate'].includes(String(v))) throw new BadRequestException('Bad type');
      if (v === cur[k]) continue;
      // only a changed value is checked: other fields of an old led.am profile with a repeated or broken phone can still be saved
      if (k === 'phone' && v) {
        const ph = parsePhone(v);
        if (!ph) throw new BadRequestException('Bad phone number');
        v = ph.e164;
        if (v === cur.phone) continue;
        if (parsePhone(cur.phone)?.key !== ph.key) { await this.phoneFree(ph.key, id); newKey = ph.key; sets.push('phone_dup = false'); }
      }
      if (k === 'email' && v) {
        v = String(v).toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(String(v))) throw new BadRequestException('Bad e-mail');
        if (v === cur.email) continue;
        if (v !== String(cur.email ?? '').toLowerCase()) await this.nameFree('e-mail', String(v), id);
      }
      if (k === 'login' && v && String(v).toLowerCase() !== String(cur.login ?? '').toLowerCase()) await this.nameFree('login', String(v), id);
      changes[k] = [cur[k], v];
      args.push(v);
      sets.push(`${k} = $${args.length}`);
    }
    if (!sets.length) return this.one(id);
    if ('type' in changes && cur.org_ok_at) { // the confirmation was for the old type
      sets.push('org_ok_at = NULL', 'org_ok_by = NULL'); changes.org_ok = ['подтверждён', null];
      if (cur.loyalty_note === AUTO_SILVER) { sets.push('loyalty_tier = NULL', 'loyalty_until = NULL', 'loyalty_note = NULL'); changes.loyalty = [cur.loyalty_tier, null]; }
    }
    if ('blocked' in changes && !changes.blocked[1]) sets.push('blocked_reason = NULL');
    await this.ds.query(`UPDATE customers SET ${sets.join(', ')}, edited_at = now(), updated_at = now() WHERE id = $1`, args).catch((e: unknown) => this.lostRace(e, newKey, id));
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('customer', $1, $2, $3, $4)`,
      ['updated', id, cur.name, JSON.stringify({ ...changes, by: [null, req.user?.email ?? 'admin'] })]);
    return this.one(id);
  }

  /**
   * { ok } — confirm the registration of a dealer or a company, or take the confirmation back (owner, 24 Dec). Prices don't change for a dealer.
   * A company gets the Silver status without an end date (a status set by hand stays); taking it back removes only the Silver given here.
   */
  @Post(':id/confirm')
  async confirmOrg(@Param('id', ParseIntPipe) id: number, @Body() body: { ok?: boolean }, @Req() req: { user: { email: string } }) {
    if (typeof body?.ok !== 'boolean') throw new BadRequestException('ok: true / false');
    const [cur] = await this.ds.query(`SELECT name, type, org_ok_at, loyalty_tier, loyalty_note, loyalty_until < CURRENT_DATE AS ended FROM customers WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    if (body.ok && !['dealer', 'corporate'].includes(cur.type)) throw new BadRequestException('The customer is not a dealer or a company');
    if (body.ok === !!cur.org_ok_at) return this.one(id);
    const who = req.user?.email ?? 'admin';
    const changes: Record<string, unknown> = { org_ok: body.ok ? [null, 'подтверждён'] : ['подтверждён', null] };
    let tier = '';
    const args: unknown[] = [id, body.ok, who];
    if (body.ok && cur.type === 'corporate' && (!cur.loyalty_tier || cur.ended)) {
      const silver = silverOf(await loadLoyalty(this.ds));
      if (silver) { args.push(silver.id, AUTO_SILVER); tier = ', loyalty_tier = $4, loyalty_until = NULL, loyalty_note = $5'; changes.loyalty = [cur.loyalty_tier, silver.id]; }
    } else if (!body.ok && cur.loyalty_note === AUTO_SILVER) {
      tier = ', loyalty_tier = NULL, loyalty_until = NULL, loyalty_note = NULL'; changes.loyalty = [cur.loyalty_tier, null];
    }
    await this.ds.query(`UPDATE customers SET org_ok_at = CASE WHEN $2 THEN now() END, org_ok_by = CASE WHEN $2 THEN $3 END${tier}, edited_at = now(), updated_at = now()
      WHERE id = $1`, args);
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('customer', 'updated', $1, $2, $3)`,
      [id, cur.name, JSON.stringify({ ...changes, by: [null, who] })]);
    return this.one(id);
  }

  /** Admin sets a new password for the customer (e.g. on a phone call). */
  @Post(':id/password')
  async setPassword(@Param('id', ParseIntPipe) id: number, @Body() body: { password?: string }, @Req() req: { user: { email: string } }) {
    const pw = String(body?.password || '');
    if (pw.length < 6) throw new BadRequestException('Password must be at least 6 characters');
    const [cur] = await this.ds.query(`SELECT name FROM customers WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    await this.ds.query(`UPDATE customers SET password_hash = $2, password_scheme = 'bcrypt', edited_at = now(), updated_at = now()
      WHERE id = $1`, [id, await hashCustomerPassword(pw)]);
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('customer', $1, $2, $3, $4)`,
      ['updated', id, cur.name, JSON.stringify({ password: ['•••', '•••'], by: [null, req.user?.email ?? 'admin'] })]);
    return { ok: true };
  }

  /** "Log in as this customer": sets the storefront session cookie in the admin's browser (2 h, ends with the browser).
   *  Admin role only, not logged (owner's decision 2026-11-22); the site shows a banner and the customer's last-login date is not touched. */
  @Post(':id/login-as')
  async loginAs(@Param('id', ParseIntPipe) id: number, @Req() req: Request & { user: { email: string; role: string } },
    @Res({ passthrough: true }) res: Response) {
    if (req.user?.role !== 'admin') throw new ForbiddenException('Admins only');
    const [c] = await this.ds.query(`SELECT name, blocked, token_version FROM customers WHERE id = $1`, [id]);
    if (!c) throw new NotFoundException();
    if (c.blocked) throw new BadRequestException('Customer is blocked — unblock first');
    const token = this.jwt.sign({ sub: id, kind: 'customer', v: c.token_version, imp: req.user.email || 'admin' }, { expiresIn: '2h' });
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: COOKIE_PATH });
    return { ok: true, url: '/account' };
  }
}
