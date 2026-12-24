/**
 * Storefront orders (plan step 10).
 *   POST /api/shop/orders               checkout or 1-click; guests allowed, linked to the customer when logged in.
 *                                       Prices, names and stock are taken from the DB (StorefrontController.orderLines),
 *                                       never from the browser; only in-stock products; qty 1–99, max 50 lines.
 *   GET  /api/shop/orders/track?n=&phone=  status of one site order. The customer it belongs to needs no phone (login session); others need the
 *                                       order's phone or the account's one (orderAccess in shop.ts). Only status, dates, delivery kind and
 *                                       items are returned (no name/address); the order's phone only to its customer.
 *   /api/admin/orders                   list (status / search / page), card, status change with note (JwtGuard; logged in
 *                                       change_log entity 'order' and in customer_order_events).
 *   /api/admin/orders/:id/customer      POST puts a guest order into a registered customer's account, DELETE takes it out again
 *                                       (super admin only; only orders linked by hand can be taken out).
 * Staff alert: e-mail to ORDER_NOTIFY_EMAIL (comma list) once SMTP is set; the customer gets a confirmation e-mail when they
 * gave one. Statuses: new → confirmed → shipped → done | cancelled. New and confirmed orders hold their pieces (held.ts).
 * pay = 'online' (card on the bank's page) or 'idram' (Idram wallet), both payments.ts: only while configured; the answer then carries the signed
 * form for the browser (`payment`) and the result-page key `k`. Staff moving such an order to shipped / done charges a blocked
 * payment, cancelling releases it (PaymentService.onStatus).
 */
import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, HttpStatus, NotFoundException, Param, Patch, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { saveOrderWarranties } from './warranty';
import { countHeld, HOLDS, withHold } from './held';
import { revalidateSite } from './revalidate';
import type { Request } from 'express';
import { JwtGuard, requireAdmin, type AdminClaims } from './auth';
import { fail, ip, limit, orderAccess, otherPhone, sessionOf } from './shop';
import { parsePhone, phoneKeySql } from './phone';
import { StorefrontController } from './storefront';
import { sendMail } from './mailer';
import { TelegramService } from './telegram';
import { NET_PAY, PaymentService, payable, payReady } from './payments';
import { LoyaltyService } from './loyalty';
import { dealerPricesOf } from './dealer';

export const ORDER_STATUSES = ['new', 'confirmed', 'shipped', 'done', 'cancelled'] as const;
const LEGACY_STATUSES = ['received', 'process', 'resolved'] as const;
type Status = (typeof ORDER_STATUSES)[number];
const SHIP = ['pick', 'cour', 'reg'] as const;
const PAY = ['cash', 'card', 'online', 'idram', 'inst', 'bank'] as const;
/** An order with a product dearer than this can't be paid in cash (owner's rule; same constant in web/src/lib/pay.ts). */
const CASH_MAX = 300_000;
const SLOTS = ['10:00–13:00', '13:00–16:00', '16:00–19:00'];

const str = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const oneOf = <T extends string>(v: unknown, list: readonly T[], def: T): T => ((list as readonly string[]).includes(String(v)) ? (v as T) : def);
const fmt = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ֏`;

type Line = { code: number; name: string; price: number; qty: number; was?: number; dealer?: boolean };
/** Customer-status price of one line: price − pct rounded to 100 ֏; a product on sale keeps its sale price (owner, 2026-12-23). Same in web/src/lib/loyalty.ts. */
const statusPrice = (price: number, sale: boolean, pct: number) => (pct > 0 && !sale ? Math.min(price, Math.round((price * (100 - pct)) / 10000) * 100) : price);

@Controller('shop/orders')
export class OrdersPublicController {
  constructor(@InjectDataSource() private ds: DataSource, private jwt: JwtService, private shop: StorefrontController, private tg: TelegramService,
    private pay: PaymentService, private loyalty: LoyaltyService) {}

  /** Throws 'gone' (not on sale / every piece held by other orders) or, when strict, 'stock' (more pieces than are left) with what is left. */
  private inStock(want: Map<number, number>, rows: { code: number; quantity: number }[], strict: boolean) {
    const gone = [...want.keys()].filter((c) => !rows.some((r) => r.code === c));
    const low = rows.map((r) => ({ code: r.code, have: Math.max(1, Math.floor(r.quantity)) })).filter((x) => want.get(x.code)! > x.have);
    if (gone.length) throw new BadRequestException({ statusCode: 400, code: 'gone', message: 'Some products are no longer on sale', gone, low });
    if (strict && low.length) throw new BadRequestException({ statusCode: 400, code: 'stock', message: 'Fewer pieces are left in stock', low });
  }

  /** items [{ code, q }] → merged, re-priced from the DB, customer status / dealer price applied (the lowest wins). Throws 'empty' / 'gone'. */
  private async price(items: unknown, customerId: number | null, strict = false) {
    const want = new Map<number, number>();
    for (const x of (Array.isArray(items) ? items : []).slice(0, 50) as { code?: unknown; q?: unknown }[]) {
      const code = parseInt(String(x?.code), 10), q = Math.max(1, Math.min(99, parseInt(String(x?.q), 10) || 1));
      if (code > 0 && code < 1e9) want.set(code, Math.min(99, (want.get(code) || 0) + q));
    }
    if (!want.size) throw fail(HttpStatus.BAD_REQUEST, 'empty', 'No products');
    const rows = await this.shop.orderLines([...want.keys()]);
    this.inStock(want, rows, strict);
    const st = await this.loyalty.discountFor(customerId).catch(() => null);
    const pct = st?.pct || 0;
    const dealer = await dealerPricesOf(this.ds, customerId, [...want.keys()]);
    const lines: Line[] = rows.map((r) => {
      const price = statusPrice(r.price, r.sale, pct), d = dealer?.[r.code];
      if (d && d <= price) return { code: r.code, name: r.name, price: d, qty: want.get(r.code)!, dealer: true }; // the dealer's usual price: nothing crossed out
      return { code: r.code, name: r.name, price, qty: want.get(r.code)!, ...(price < r.price ? { was: r.price } : {}), ...(r.sale ? { sale: true } : {}) };
    });
    const total = lines.reduce((s, x) => s + x.price * x.qty, 0);
    const saved = lines.reduce((s, x) => s + ((x.was ?? x.price) - x.price) * x.qty, 0);
    return { lines, total, saved, dealer: lines.some((x) => x.dealer), status: st ? { id: st.tier.id, name: st.tier.name, look: st.tier.look, pct } : null };
  }

  /** POST /api/shop/orders/quote { items } → prices as the order would get them (cart / checkout summary). */
  @Post('quote')
  @Header('Cache-Control', 'no-store')
  async quote(@Body() b: Record<string, unknown>, @Req() req: Request) {
    limit(`quote:${ip(req)}`, 120, 600_000);
    const s = await sessionOf(this.jwt, this.ds, req);
    return this.price(b?.items, s && !s.imp ? s.sub : null);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(@Body() b: Record<string, unknown>, @Req() req: Request) {
    limit(`order:${ip(req)}`, 10, 3600_000);
    const kind = b?.kind === 'oneclick' ? 'oneclick' : 'checkout';
    const lang = oneOf(b?.lang, ['hy', 'ru', 'en'] as const, 'hy');

    const s = await sessionOf(this.jwt, this.ds, req);
    const customerId = s && !s.imp ? s.sub : null; // an admin "viewing as" the customer doesn't order in their name (nor gets their status)
    // items re-priced from the DB, customer status applied
    const { lines, total, saved, status, dealer } = await this.price(b?.items, customerId, true);

    // contact
    const ph = parsePhone(b?.phone); const p8 = ph?.key || '';
    if (!p8) throw fail(HttpStatus.BAD_REQUEST, 'bad_phone', 'Phone number is wrong');
    const name = str(b?.name, 120);
    const email = str(b?.email, 160);
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw fail(HttpStatus.BAD_REQUEST, 'bad_email', 'E-mail is wrong');
    let who: 'person' | 'company' = 'person', company = '', tax = '';
    let ship: (typeof SHIP)[number] = 'pick', region = '', city = '', address = '', day: string | null = null, slot = '';
    let pay: (typeof PAY)[number] = 'cash';
    if (kind === 'checkout') {
      if (name.length < 2) throw fail(HttpStatus.BAD_REQUEST, 'required', 'Name is required');
      who = b?.who === 'company' ? 'company' : 'person';
      if (who === 'company') {
        company = str(b?.company, 160); tax = str(b?.tax, 8).replace(/\D/g, '');
        if (!company || tax.length !== 8) throw fail(HttpStatus.BAD_REQUEST, 'required', 'Company name and 8-digit tax code are required');
      }
      ship = oneOf(b?.ship, SHIP, 'pick');
      if (ship !== 'pick') {
        address = str(b?.address, 240);
        if (address.length < 3) throw fail(HttpStatus.BAD_REQUEST, 'required', 'Address is required');
        if (ship === 'reg') { region = str(b?.region, 60); city = str(b?.city, 80); if (!region || !city) throw fail(HttpStatus.BAD_REQUEST, 'required', 'Province and city are required'); }
        else city = 'Երևան';
        if (ship === 'cour') {
          const d = str(b?.day, 10);
          const max = new Date(Date.now() + 8 * 86400_000).toISOString().slice(0, 10), min = new Date().toISOString().slice(0, 10);
          day = /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= min && d <= max ? d : null;
          slot = SLOTS.includes(str(b?.slot, 20)) ? str(b?.slot, 20) : '';
        }
      }
      pay = oneOf(b?.pay, PAY, 'cash');
      if (pay === 'bank' && who !== 'company') pay = 'cash';
      if (NET_PAY.includes(pay) && !payReady(pay)) throw fail(HttpStatus.BAD_REQUEST, 'pay_off', 'Online payment is not available');
    }
    if (pay === 'cash' && lines.some((x) => x.price > CASH_MAX)) {
      if (kind === 'checkout') throw fail(HttpStatus.BAD_REQUEST, 'no_cash', 'Products over 300 000 AMD cannot be paid in cash');
      pay = 'card'; // 1-click has no payment choice
    }
    const comment = str(b?.comment, 1000);
    const callMe = b?.call !== false;

    const { number, id: orderId } = await withHold(this.ds, async (m) => { // one order at a time: the last piece goes to one customer
      this.inStock(new Map(lines.map((x) => [x.code, x.qty])), await this.shop.orderLines(lines.map((x) => x.code), m), true);
      const [{ n }] = await m.query(`SELECT 'LED-' || nextval('customer_order_number_seq') AS n`);
      const [o] = await m.query(`
        INSERT INTO customer_orders (customer_id, source, ordered_at, contact_person, contact_phone, contact_email, country, city, address,
          total, shipping, currency, payment_type, shop_address, status, number, kind, lang, customer_type, company, tax_code, delivery, region,
          delivery_day, delivery_slot, comment, call_me, updated_at, client_ip, pay_status, loyalty_tier, loyalty_pct, loyalty_saved, dealer)
        VALUES ($1, 'site', now(), $2, $3, $4, 'Armenia', $5, $6, $7, $8, 'AMD', $9, $10, 'new', $11, $12, $13, $14, $15, $16, $17, $18,
          $19, $20, $21, $22, now(), $23, $24, $25, $26, $27, $28) RETURNING id`,
        [customerId, name || null, ph!.e164, email || null, city || null, address || null, total, ship !== 'pick', pay,
          ship === 'pick' ? 'Կիևյան 11' : null, n, kind, lang, who, company || null, tax || null, ship, region || null, day, slot || null,
          comment || null, callMe, ip(req), NET_PAY.includes(pay) ? 'pending' : null,
          status?.name.ru || status?.id || null, status?.pct ?? null, status ? saved : null, dealer]);
      for (const x of lines) {
        await m.query(`INSERT INTO customer_order_items (order_id, article, product_external_id, name, price, qty, total, currency)
          VALUES ($1, $2, $3, $4, $5, $6, $7, 'AMD')`, [o.id, String(x.code), x.code, x.name, x.price, x.qty, x.price * x.qty]);
      }
      await saveOrderWarranties(m, o.id); // later changes of the term don't touch this order
      await m.query(`INSERT INTO customer_order_events (order_id, status, by) VALUES ($1, 'new', 'site')`, [o.id]);
      await countHeld(m);
      return { number: n as string, id: o.id as number };
    });

    revalidateSite(['products']); // fewer pieces left on the site
    this.notify(number, { status: [dealer ? 'confirmed dealer, dealer prices' : '', status ? `${status.name.ru || status.id} −${status.pct}% (−${fmt(saved)})` : ''].filter(Boolean).join('; '), kind, name, phone: ph!.e164, email, ship, address: [region, city, address].filter(Boolean).join(', '), pay, comment, lines, total, company, tax, lang })
      .catch(() => { /* mail problems never fail the order */ });
    void this.tg.orderCreated(orderId); // Telegram alert, never fails the order
    // online / idram: the form for the bank's card page or Idram; if that fails now, the order stays and can be paid from the result page
    const payment = NET_PAY.includes(pay) ? await this.pay.start(orderId, req, b?.browser).catch(() => null) : undefined;
    return { number, total, saved, status, items: lines.map((x) => ({ code: x.code, name: x.name, price: x.price, qty: x.qty, was: x.was })),
      ...(NET_PAY.includes(pay) ? { k: PaymentService.key(number), payment } : {}) };
  }

  private async notify(number: string, o: { status: string; kind: string; name: string; phone: string; email: string; ship: string; address: string; pay: string;
    comment: string; lines: Line[]; total: number; company: string; tax: string; lang: string }) {
    const list = o.lines.map((x) => `${x.qty} × ${x.name} (${x.code}) — ${fmt(x.price * x.qty)}`).join('\n');
    const staff = String(process.env.ORDER_NOTIFY_EMAIL || '').split(',').map((x) => x.trim()).filter(Boolean);
    const text = `${o.kind === 'oneclick' ? '1-click' : 'Checkout'} ${number}\n${o.name} ${o.phone} ${o.email}\n${o.company ? `${o.company} ${o.tax}\n` : ''}` +
      `Delivery: ${o.ship} ${o.address}\nPayment: ${o.pay}\n${o.status ? `Customer status: ${o.status}\n` : ''}${o.comment ? `Comment: ${o.comment}\n` : ''}\n${list}\n\nTotal: ${fmt(o.total)}\n` +
      `${process.env.SITE_URL || 'https://led.creativeweb.am'}/admin/orders`;
    for (const to of staff) await sendMail(to, `New order ${number} — ${fmt(o.total)}`, text);
    if (o.email) {
      const H = { hy: ['Ձեր պատվերը', 'ընդունված է։ Մենեջերը շուտով կզանգի։', 'Ընդամենը'], ru: ['Ваш заказ', 'принят. Менеджер скоро позвонит.', 'Итого'],
        en: ['Your order', 'is received. A manager will call you soon.', 'Total'] }[o.lang as 'hy'] || ['Your order', 'is received.', 'Total'];
      await sendMail(o.email, `LED Computers — ${number}`, `${H[0]} ${number} ${H[1]}\n\n${list}\n\n${H[2]}: ${fmt(o.total)}\n\n+374 10 502802 · led.am`);
    }
  }

  @Get('track')
  @Header('Cache-Control', 'no-store')
  async track(@Query('n') n: string, @Query('phone') phone: string, @Req() req: Request) {
    const num = String(n || '').trim().toUpperCase().replace(/^(LED-?)?/, 'LED-');
    const bad = () => fail(HttpStatus.BAD_REQUEST, 'bad_query', 'Order number and phone are required');
    if (!/^LED-\d{4,9}$/.test(num)) throw bad();
    const [o] = await this.ds.query(`
      SELECT o.id, o.number, o.status, o.ordered_at AS "orderedAt", o.updated_at AS "updatedAt", o.kind, o.delivery, o.payment_type AS pay, o.pay_status AS "payStatus",
             o.delivery_day AS "day", o.delivery_slot AS slot, o.total::float AS total, o.contact_phone AS phone, o.customer_id AS "customerId", c.phone AS "accountPhone",
             COALESCE((SELECT json_agg(json_build_object('code', i.product_external_id, 'name', i.name, 'price', i.price::float, 'qty', i.qty) ORDER BY i.id)
               FROM customer_order_items i WHERE i.order_id = o.id), '[]') AS items,
             COALESCE((SELECT json_agg(json_build_object('status', e.status, 'at', e.at) ORDER BY e.at) FROM customer_order_events e WHERE e.order_id = o.id), '[]') AS history
      FROM customer_orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.source = 'site' AND o.number = $1`, [num]);
    const who = o ? await orderAccess(this.jwt, this.ds, req, o, phone) : null;
    if (!who?.own) { // number + phone can be guessed, so these tries are counted; a customer's own orders are not
      limit(`track:${ip(req)}`, 30, 15 * 60_000);
      if (!parsePhone(phone)) throw bad();
    }
    if (!who) throw new NotFoundException({ statusCode: 404, code: 'not_found', message: 'Order not found' });
    if (who.own) o.otherPhone = otherPhone(o.phone, o.accountPhone); else delete o.phone;
    delete o.id; delete o.customerId; delete o.accountPhone;
    o.canPay = !!who.pay && payable(o);
    return o;
  }
}

@Controller('admin/orders')
@UseGuards(JwtGuard)
export class OrdersAdminController {
  constructor(@InjectDataSource() private ds: DataSource, private tg: TelegramService, private pay: PaymentService) {}

  @Get()
  async list(@Query() q: { status?: string; q?: string; page?: string; src?: string }, @Req() req: { user?: { role?: string } }) {
    const worker = req.user?.role !== 'admin';
    // src=legacy → orders imported from the old led.am (read-only, statuses received / process / resolved)
    const legacy = q.src === 'legacy';
    const where = [legacy ? `o.source = 'legacy'` : `o.source = 'site'`], args: unknown[] = [];
    const sts: readonly string[] = legacy ? LEGACY_STATUSES : ORDER_STATUSES;
    if (sts.includes(String(q.status))) { args.push(q.status); where.push(`o.status = $${args.length}`); }
    const s = String(q.q || '').trim();
    if (s) {
      args.push(`%${s.toLowerCase()}%`);
      const d = s.replace(/\D/g, '');
      where.push(`(lower(coalesce(o.number, o.legacy_id::text)) LIKE $${args.length} OR lower(coalesce(o.contact_person,'')) LIKE $${args.length} OR lower(coalesce(o.contact_email,'')) LIKE $${args.length}
        OR lower(coalesce(o.company,'')) LIKE $${args.length}${d.length >= 4 ? ` OR regexp_replace(coalesce(o.contact_phone,''), '\\D', '', 'g') LIKE '%${d}%'${worker ? '' : ` OR EXISTS (SELECT 1 FROM customers c WHERE c.id = o.customer_id AND regexp_replace(coalesce(c.phone,''), '\\D', '', 'g') LIKE '%${d}%')`}` : ''})`);
    }
    const page = Math.max(1, parseInt(String(q.page), 10) || 1), per = 50;
    const W = where.join(' AND ');
    const items = await this.ds.query(`
      SELECT o.id, COALESCE(o.number, 'led.am #' || o.legacy_id) AS number, o.source, o.shipping, o.status, o.kind, o.ordered_at AS "orderedAt", o.contact_person AS name, o.contact_phone AS phone, o.company,
             o.total::float AS total, o.delivery, o.payment_type AS pay, o.pay_status AS "payStatus", o.customer_id AS "customerId",
             (SELECT COALESCE(SUM(qty), 0)::int FROM customer_order_items i WHERE i.order_id = o.id) AS qty
      FROM customer_orders o WHERE ${W} ORDER BY o.ordered_at DESC, o.id DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, args);
    const [{ total }] = await this.ds.query(`SELECT COUNT(*)::int AS total FROM customer_orders o WHERE ${W}`, args);
    const counts = await this.ds.query(`SELECT status, COUNT(*)::int AS n FROM customer_orders WHERE source = $1 GROUP BY status`, [legacy ? 'legacy' : 'site']);
    const [{ legacyN }] = worker ? [{ legacyN: 0 }] : await this.ds.query(`SELECT COUNT(*)::int AS "legacyN" FROM customer_orders WHERE source = 'legacy'`);
    return { items, total, page, per, counts: Object.fromEntries(counts.map((c: { status: string; n: number }) => [c.status, c.n])), statuses: sts, legacyN };
  }

  @Get(':id')
  async one(@Param('id') id: string, @Req() req?: { user?: { role?: string } }) {
    const sources = req?.user && req.user.role !== 'admin' ? `('site')` : `('site', 'legacy')`; // store workers: site orders only
    const [o] = await this.ds.query(`
      SELECT o.id, COALESCE(o.number, 'led.am #' || o.legacy_id) AS number, o.source, o.shipping, o.status, o.kind, o.lang, o.shop_address AS shop, o.paid, o.ordered_at AS "orderedAt", o.updated_at AS "updatedAt", o.customer_id AS "customerId",
             COALESCE(NULLIF(c.name, ''), NULLIF(c.company, ''), NULLIF(c.law_name, '')) AS "customerName", c.phone AS "accountPhone", o.linked_by AS "linkedBy", o.linked_at AS "linkedAt", o.contact_person AS name, o.contact_phone AS phone, o.contact_email AS email, o.customer_type AS "customerType",
             o.company, o.tax_code AS tax, o.delivery, o.region, o.city, o.address, o.delivery_day AS "day", o.delivery_slot AS slot,
             o.payment_type AS pay, o.pay_status AS "payStatus", o.comment, o.call_me AS "callMe", o.staff_note AS "staffNote", o.total::float AS total,
             o.loyalty_tier AS "loyaltyTier", o.loyalty_pct::float AS "loyaltyPct", o.loyalty_saved::float AS "loyaltySaved", o.dealer,
             COALESCE((SELECT json_agg(json_build_object('code', i.product_external_id, 'name', i.name, 'price', i.price::float, 'qty', i.qty,
               'total', i.total::float, 'article', i.article, 'productId', p.id, 'stock', p.quantity::float,
               'other', CASE WHEN ${HOLDS} THEN GREATEST(p.held - i.qty, 0) END) ORDER BY i.id)
               FROM customer_order_items i LEFT JOIN products p ON p.external_id = i.product_external_id WHERE i.order_id = o.id), '[]') AS items,
             COALESCE((SELECT json_agg(json_build_object('status', e.status, 'at', e.at, 'note', e.note, 'by', e.by) ORDER BY e.at)
               FROM customer_order_events e WHERE e.order_id = o.id), '[]') AS history,
             COALESCE((SELECT json_agg(json_build_object('id', p.id, 'provider', p.provider, 'gwOrder', p.gw_order, 'trtype', p.trtype, 'amount', p.amount::float,
               'authAmount', p.auth_amount::float, 'currency', p.currency, 'status', p.status, 'action', p.action, 'rc', p.rc, 'approval', p.approval,
               'rrn', p.rrn, 'intRef', p.int_ref, 'card', p.card, 'error', p.error, 'at', p.created_at, 'updatedAt', p.updated_at,
               'events', COALESCE((SELECT json_agg(json_build_object('at', e.at, 'kind', e.kind, 'ok', e.ok, 'mac', e.mac, 'by', e.by, 'data', e.data) ORDER BY e.at, e.id)
                 FROM order_payment_events e WHERE e.payment_id = p.id), '[]')) ORDER BY p.id)
               FROM order_payments p WHERE p.order_id = o.id), '[]') AS payments
      FROM customer_orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = $1 AND o.source IN ${sources}`, [parseInt(id, 10) || 0]);
    if (!o) throw new NotFoundException();
    o.payOn = payReady(o.pay);
    // the account's phone, only when it is not the one in the order (super admin only)
    if (req?.user?.role !== 'admin' || !o.accountPhone || !otherPhone(o.phone, o.accountPhone)) delete o.accountPhone;
    // guest order (super admin only): registered customers with the same phone or e-mail, and the other guest orders of the same person.
    // Only a hint: nothing is linked until the admin does it (linkCustomer)
    if (!o.customerId && o.source === 'site' && req?.user?.role === 'admin') {
      const same = (phone: string, email: string) => `(($1 <> '' AND ${phoneKeySql(phone)} = $1) OR ($2 <> '' AND lower(trim(${email})) = $2))`;
      const who = [parsePhone(o.phone)?.key || '', String(o.email || '').trim().toLowerCase()];
      o.profiles = await this.ds.query(`SELECT c.id, COALESCE(NULLIF(c.name, ''), NULLIF(c.company, '')) AS name, c.phone, c.email, c.company, c.blocked,
          ($1 <> '' AND ${phoneKeySql('c.phone')} = $1) AS "samePhone", ($2 <> '' AND lower(trim(coalesce(c.email, ''))) = $2) AS "sameEmail",
          (SELECT COUNT(*)::int FROM customer_orders x WHERE x.customer_id = c.id) AS "orderCount"
        FROM customers c WHERE ${same('c.phone', 'c.email')} ORDER BY c.last_login_at DESC NULLS LAST, c.id DESC LIMIT 10`, who);
      o.sameOrders = await this.ds.query(`SELECT x.id, x.number, x.ordered_at AS "orderedAt", x.total::float AS total, x.contact_person AS name FROM customer_orders x
        WHERE x.source = 'site' AND x.customer_id IS NULL AND x.id <> $3 AND ${same('x.contact_phone', 'x.contact_email')}
        ORDER BY x.ordered_at DESC, x.id DESC LIMIT 50`, [...who, o.id]);
    }
    return o;
  }

  /**
   * POST { customerId, others?: order ids } — a guest order goes into this customer's account (their order history, and their purchases for the
   * customer status once it is "done"); prices and contact data stay as ordered. `others` = more guest orders of the same person (o.sameOrders).
   */
  @Post(':id/customer')
  async linkCustomer(@Param('id') id: string, @Body() b: { customerId?: unknown; others?: unknown }, @Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    const o = await this.one(id, req);
    if (o.source !== 'site') throw new BadRequestException('Old led.am orders are read-only');
    if (o.customerId) throw new ConflictException('This order already belongs to a customer');
    const [c] = await this.ds.query(`SELECT id, COALESCE(NULLIF(name, ''), NULLIF(company, ''), phone, email) AS name FROM customers WHERE id = $1`,
      [parseInt(String(b?.customerId), 10) || 0]);
    if (!c) throw new BadRequestException('Customer not found');
    const asked = (Array.isArray(b?.others) ? b.others : []).map(Number);
    const ids: number[] = [o.id, ...o.sameOrders.map((x: { id: number }) => x.id).filter((x: number) => asked.includes(x))];
    const who = req.user?.name ? `${req.user.name} (${req.user.email})` : req.user?.email ?? 'admin';
    await this.ds.transaction(async (m) => {
      const free: { id: number; number: string }[] = await m.query(`SELECT id, number FROM customer_orders
        WHERE id = ANY($1::int[]) AND source = 'site' AND customer_id IS NULL ORDER BY id FOR UPDATE`, [ids]);
      if (!free.some((x) => x.id === o.id)) throw new ConflictException('This order already belongs to a customer');
      await m.query(`UPDATE customer_orders SET customer_id = $2, linked_by = $3, linked_at = now(), updated_at = now() WHERE id = ANY($1::int[])`,
        [free.map((x) => x.id), c.id, who]);
      for (const x of free) await this.logLink(m, x.number, c, true, who);
    });
    return this.one(id, req);
  }

  /** DELETE — undo of linkCustomer: back to a guest order. An order the customer placed while logged in can't be taken away from them. */
  @Delete(':id/customer')
  async unlinkCustomer(@Param('id') id: string, @Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    const o = await this.one(id, req);
    if (!o.customerId || !o.linkedBy) throw new BadRequestException('Only an order linked by hand can be unlinked');
    const who = req.user?.name ? `${req.user.name} (${req.user.email})` : req.user?.email ?? 'admin';
    await this.ds.transaction(async (m) => {
      await m.query(`UPDATE customer_orders SET customer_id = NULL, linked_by = NULL, linked_at = NULL, updated_at = now() WHERE id = $1 AND linked_by IS NOT NULL`, [o.id]);
      await this.logLink(m, o.number, { id: o.customerId, name: o.customerName }, false, who);
    });
    return this.one(id, req);
  }

  /** a link / unlink goes to the journal twice: on the order and on the customer card */
  private async logLink(m: { query: (q: string, a?: unknown[]) => Promise<unknown> }, number: string, c: { id: number; name: string | null }, on: boolean, who: string) {
    const label = `#${c.id} ${c.name || ''}`.trim(), pair = (v: string) => (on ? [null, v] : [v, null]);
    await m.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('order', 'updated', $1, $2)`,
      [number, JSON.stringify({ customer: pair(label), by: [null, who] })]);
    await m.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('customer', 'updated', $1, $2, $3)`,
      [c.id, c.name || `#${c.id}`, JSON.stringify({ order: pair(number), by: [null, who] })]);
  }

  /** PATCH { status?, note?, staffNote? } — status change (with an optional note for the history) and/or the internal staff note. */
  @Patch(':id')
  async update(@Param('id') id: string, @Body() b: { status?: string; note?: string; staffNote?: string }, @Req() req: { user?: { email?: string; name?: string | null; role?: string } }) {
    const o = await this.one(id, req);
    if (o.source !== 'site') throw new BadRequestException('Old led.am orders are read-only');
    const who = req.user?.name ? `${req.user.name} (${req.user.email})` : req.user?.email ?? 'admin';
    const changes: Record<string, [unknown, unknown]> = {};
    let payMsg = '';
    if (b?.status !== undefined && b.status !== o.status) {
      if (!(ORDER_STATUSES as readonly string[]).includes(String(b.status))) throw new BadRequestException('Unknown status');
      const held = await withHold(this.ds, async (m) => {
        await m.query(`UPDATE customer_orders SET status = $2, updated_at = now(), paid = CASE WHEN $2 = 'done' THEN true ELSE paid END WHERE id = $1`, [o.id, b.status as Status]);
        await m.query(`INSERT INTO customer_order_events (order_id, status, note, by) VALUES ($1, $2, $3, $4)`, [o.id, b.status, str(b.note, 500) || null, who]);
        return countHeld(m); // cancelled / shipped / done → its pieces are free again; back to new → held again
      });
      if (held) revalidateSite(['products']);
      changes.status = [o.status, b.status];
      void this.tg.statusChanged(o.id, o.status, String(b.status), who, str(b.note, 500));
      payMsg = await this.pay.onStatus(o.id, String(b.status), who); // shipped / done → charge a blocked payment; cancelled → release it
    }
    if (b?.staffNote !== undefined && str(b.staffNote, 2000) !== (o.staffNote || '')) {
      await this.ds.query(`UPDATE customer_orders SET staff_note = $2, updated_at = now() WHERE id = $1`, [o.id, str(b.staffNote, 2000) || null]);
      changes.staffNote = [o.staffNote, str(b.staffNote, 2000)];
    }
    if (Object.keys(changes).length) {
      await this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('order', 'updated', $1, $2)`,
        [o.number, JSON.stringify({ ...changes, by: [null, who] })]);
    }
    return { ...(await this.one(id, req)), payMsg };
  }
}
