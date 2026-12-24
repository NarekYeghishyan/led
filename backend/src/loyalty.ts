/**
 * Customer status for purchases ("Статусы клиентов", loyalty card). Admin page /admin/loyalty, super admin only.
 *
 * Settings = site_blocks 'loyalty' (edited through /api/admin/site-blocks/loyalty, cleaned by cleanLoyalty below; public copy
 * GET /api/shop/blocks/loyalty — tier names / thresholds / percents are not secret, the site shows the ladder):
 *   { on, months, legacy, tiers: [{ id, name: L3, min, pct, look, perk: L3 }] }
 * Spent = sum of the customer's orders in the last `months` months:
 *   site orders with status 'done' (cancelled / unfinished never count)
 *   + old led.am orders (source 'legacy', ֏, any status but 'process') when `legacy` is on — led.am almost never marked
 *     orders as completed, so 'received' counts too.
 * Tier = the highest tier whose `min` ≤ spent. A super admin can give a customer a tier by hand (customers.loyalty_tier,
 * optional end date loyalty_until): it is a floor — the customer gets the higher of the hand tier and the earned one.
 * Order (orders.ts): logged-in customer (not an admin "viewing as") → each line = site price − tier %, rounded to 100 ֏.
 * A product on sale (discount from "Скидки", special price, crossed-out price) gets NO tier discount, even a bigger one
 * (owner, 2026-12-23). Stored on the order
 * (loyalty_tier / loyalty_pct / loyalty_saved) so later setting changes don't touch old orders.
 */
import { BadRequestException, Body, Controller, Get, Header, Injectable, NotFoundException, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { CustomerGuard } from './shop';

type L3 = Record<'hy' | 'ru' | 'en', string>;
export const LOOKS = ['bronze', 'silver', 'gold', 'platinum', 'black', 'blue'] as const;
export interface Tier { id: string; name: L3; min: number; pct: number; look: (typeof LOOKS)[number]; perk: L3 }
export interface Loyalty { on: boolean; months: number; legacy: boolean; tiers: Tier[] }

const L = (hy: string, ru: string, en: string): L3 => ({ hy, ru, en });
export const LOYALTY_DEFAULT: Loyalty = {
  on: true, months: 12, legacy: true,
  tiers: [
    { id: 'bronze', name: L('Բրոնզ', 'Бронза', 'Bronze'), min: 500_000, pct: 5, look: 'bronze', perk: L('', '', '') },
    { id: 'silver', name: L('Արծաթ', 'Серебро', 'Silver'), min: 1_000_000, pct: 8, look: 'silver', perk: L('', '', '') },
    { id: 'gold', name: L('Ոսկի', 'Золото', 'Gold'), min: 2_000_000, pct: 10, look: 'gold', perk: L('', '', '') },
  ],
};

const txt = (v: unknown, max: number): L3 => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { hy: String(o.hy ?? '').trim().slice(0, max), ru: String(o.ru ?? '').trim().slice(0, max), en: String(o.en ?? '').trim().slice(0, max) };
};

/** Whitelist + checks. Called with {} when nothing is saved yet → defaults. Throws on a broken ladder (admin sees the message). */
export function cleanLoyalty(b: Record<string, unknown>, strict = false): Loyalty {
  if (!b || !Object.keys(b).length) return LOYALTY_DEFAULT;
  const n = (v: unknown, lo: number, hi: number) => { const x = Number(v); return Number.isFinite(x) && x >= lo && x <= hi ? x : NaN; };
  const ids = new Set<string>();
  const tiers: Tier[] = [];
  for (const x of (Array.isArray(b.tiers) ? b.tiers : []).slice(0, 8) as Record<string, unknown>[]) {
    let id = String(x?.id ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
    if (!id || ids.has(id)) id = `t${Date.now().toString(36)}${tiers.length}`;
    const name = txt(x?.name, 30), min = Math.round(n(x?.min, 1, 10_000_000_000)), pct = Math.round(n(x?.pct, 0.5, 50) * 10) / 10;
    if (!name.ru && !name.hy && !name.en) { if (strict) throw new BadRequestException('Каждому статусу нужно название'); continue; }
    if (!Number.isFinite(min) || !Number.isFinite(pct)) { if (strict) throw new BadRequestException(`«${name.ru || name.hy || name.en}»: сумма от 1 ֏, скидка 0,5–50 %`); continue; }
    ids.add(id);
    tiers.push({ id, name, min, pct, look: (LOOKS as readonly string[]).includes(String(x?.look)) ? (x.look as Tier['look']) : 'blue', perk: txt(x?.perk, 120) });
  }
  tiers.sort((a, c) => a.min - c.min);
  if (strict) {
    for (let i = 1; i < tiers.length; i++) {
      if (tiers[i].min === tiers[i - 1].min) throw new BadRequestException('У двух статусов одинаковая сумма');
      if (tiers[i].pct <= tiers[i - 1].pct) throw new BadRequestException(`Скидка «${tiers[i].name.ru || tiers[i].name.en}» должна быть больше, чем у предыдущего статуса`);
    }
  }
  const months = Math.round(n(b.months, 1, 60));
  return { on: b.on !== false, months: Number.isFinite(months) ? months : 12, legacy: b.legacy !== false, tiers };
}

export async function loadLoyalty(ds: DataSource): Promise<Loyalty> {
  const [r] = await ds.query(`SELECT data FROM site_blocks WHERE key = 'loyalty'`);
  return cleanLoyalty(r?.data || {});
}

/** The Silver tier: by its id, else by its look (the admin may have renamed the tiers). A confirmed company gets it, customers.ts. */
export const silverOf = (s: Loyalty) => s.tiers.find((t) => t.id === 'silver') || s.tiers.find((t) => t.look === 'silver') || null;

/** WHERE part for the orders that count (alias o), $1 = months */
const counted = (s: Loyalty) => `o.ordered_at >= now() - make_interval(months => $1::int) AND ((o.source = 'site' AND o.status = 'done')${
  s.legacy ? ` OR (o.source = 'legacy' AND o.currency = 'AMD' AND o.status <> 'process')` : ''})`;

const tierFor = (s: Loyalty, spent: number) => [...s.tiers].reverse().find((t) => spent >= t.min) || null;

export interface Status {
  on: boolean; spent: number; months: number; since: string; orders: number;
  tier: Tier | null; earned: string | null; manual: { tier: string; until: string | null; note: string | null } | null;
  next: Tier | null; toNext: number; progress: number; tiers: Tier[]; card: string; name: string | null; memberSince: string | null;
}

@Injectable()
export class LoyaltyService {
  constructor(@InjectDataSource() private ds: DataSource) {}

  async status(customerId: number, s?: Loyalty): Promise<Status> {
    s ||= await loadLoyalty(this.ds);
    const [c] = await this.ds.query(`SELECT id, name, loyalty_tier, loyalty_until::text AS until, loyalty_note AS note, COALESCE(registered_at, created_at) AS since
      FROM customers WHERE id = $1`, [customerId]);
    if (!c) throw new NotFoundException();
    const [{ spent, n }] = await this.ds.query(`SELECT COALESCE(SUM(o.total), 0)::float AS spent, COUNT(*)::int AS n FROM customer_orders o
      WHERE o.customer_id = $2 AND ${counted(s)}`, [s.months, customerId]);
    const earned = tierFor(s, spent);
    const today = new Date().toISOString().slice(0, 10);
    const hand = c.loyalty_tier && (!c.until || c.until >= today) ? s.tiers.find((t) => t.id === c.loyalty_tier) || null : null;
    const tier = hand && (!earned || hand.min > earned.min) ? hand : earned;
    const next = s.tiers.find((t) => t.min > Math.max(spent, tier?.min ?? 0)) || null;
    const from = tier && tier.min > spent ? tier.min : spent; // hand tier: progress counts from that tier
    const base = tier?.min ?? 0;
    const since = new Date(); since.setMonth(since.getMonth() - s.months);
    return {
      on: s.on, spent, months: s.months, since: since.toISOString().slice(0, 10), orders: n,
      tier: s.on ? tier : null, earned: earned?.id ?? null,
      manual: c.loyalty_tier ? { tier: c.loyalty_tier, until: c.until, note: c.note } : null,
      next, toNext: next ? Math.max(0, next.min - spent) : 0,
      progress: next ? Math.min(1, Math.max(0, (from - base) / (next.min - base))) : 1,
      tiers: s.tiers, card: `LED ${String(c.id).padStart(8, '0').replace(/(\d{4})(?=\d)/g, '$1 ')}`, name: c.name || null, memberSince: c.since,
    };
  }

  /** Percent for an order: 0 when off / no tier. */
  async discountFor(customerId: number | null): Promise<{ tier: Tier; pct: number } | null> {
    if (!customerId) return null;
    const s = await loadLoyalty(this.ds);
    if (!s.on || !s.tiers.length) return null;
    const st = await this.status(customerId, s);
    return st.tier ? { tier: st.tier, pct: st.tier.pct } : null;
  }

  /** Customers per tier for a settings draft (admin preview + stats). Hand tiers count as in status(). */
  async distribution(s: Loyalty) {
    const rows: { id: number; name: string | null; phone: string | null; spent: number; n: number; hand: string | null; until: string | null }[] = await this.ds.query(`
      SELECT c.id, c.name, c.phone, COALESCE(x.spent, 0)::float AS spent, COALESCE(x.n, 0)::int AS n, c.loyalty_tier AS hand, c.loyalty_until::text AS until
      FROM customers c LEFT JOIN (SELECT o.customer_id, SUM(o.total) AS spent, COUNT(*) AS n FROM customer_orders o
        WHERE o.customer_id IS NOT NULL AND ${counted(s)} GROUP BY 1) x ON x.customer_id = c.id
      WHERE x.spent > 0 OR c.loyalty_tier IS NOT NULL`, [s.months]);
    const today = new Date().toISOString().slice(0, 10);
    const out = s.tiers.map((t) => ({ id: t.id, count: 0, hand: 0, top: [] as { id: number; name: string | null; phone: string | null; spent: number; orders: number; hand: boolean }[] }));
    let buyers = 0, almost = 0;
    for (const r of rows) {
      if (r.spent > 0) buyers++;
      const earned = tierFor(s, r.spent);
      const h = r.hand && (!r.until || r.until >= today) ? s.tiers.find((t) => t.id === r.hand) : undefined;
      const t = h && (!earned || h.min > earned.min) ? h : earned;
      const nx = s.tiers.find((x) => x.min > Math.max(r.spent, t?.min ?? 0));
      if (nx && r.spent >= nx.min * 0.8) almost++;
      if (!t) continue;
      const o = out.find((x) => x.id === t.id)!;
      o.count++; if (t !== earned) o.hand++;
      o.top.push({ id: r.id, name: r.name, phone: r.phone, spent: r.spent, orders: r.n, hand: t !== earned });
    }
    for (const o of out) o.top = o.top.sort((a, b) => b.spent - a.spent).slice(0, 30);
    return { tiers: out, buyers, almost };
  }
}

/** Site: GET /api/shop/me/loyalty — the logged-in customer's card. */
@Controller('shop/me/loyalty')
export class LoyaltyPublicController {
  constructor(private svc: LoyaltyService) {}

  @Get()
  @UseGuards(CustomerGuard)
  @Header('Cache-Control', 'no-store')
  async mine(@Req() req: { customerId?: number }) {
    const st = await this.svc.status(req.customerId!);
    const { manual, ...pub } = st; // the staff note / hand flag stay internal
    return { ...pub, manual: manual && st.tier?.id === manual.tier && st.earned !== manual.tier ? { until: manual.until } : null };
  }
}

/** Admin: stats, a preview for unsaved settings, a customer's status and the hand tier. */
@Controller('admin/loyalty')
@UseGuards(JwtGuard)
export class LoyaltyAdminController {
  constructor(@InjectDataSource() private ds: DataSource, private svc: LoyaltyService) {}

  @Get('stats')
  async stats() { return this.svc.distribution(await loadLoyalty(this.ds)); }

  @Post('preview')
  preview(@Body() b: Record<string, unknown>) { return this.svc.distribution(cleanLoyalty(b || {}, true)); }

  @Get('customer/:id')
  customer(@Param('id') id: string) { return this.svc.status(parseInt(id, 10) || 0); }

  /** PUT { tier: id | null, until: 'YYYY-MM-DD' | null, note } — hand tier (a floor). Logged on the customer. */
  @Put('customer/:id')
  async setHand(@Param('id') id: string, @Body() b: { tier?: string | null; until?: string | null; note?: string | null }, @Req() req: { user?: { email?: string; name?: string | null } }) {
    const cid = parseInt(id, 10) || 0;
    const s = await loadLoyalty(this.ds);
    const tier = b?.tier ? String(b.tier) : null;
    if (tier && !s.tiers.some((t) => t.id === tier)) throw new BadRequestException('Unknown tier');
    const until = tier && /^\d{4}-\d{2}-\d{2}$/.test(String(b?.until || '')) ? String(b.until) : null;
    const note = tier ? String(b?.note ?? '').trim().slice(0, 300) || null : null;
    const [old] = await this.ds.query(`SELECT name, loyalty_tier AS tier, loyalty_until::text AS until, loyalty_note AS note FROM customers WHERE id = $1`, [cid]);
    if (!old) throw new NotFoundException();
    await this.ds.query(`UPDATE customers SET loyalty_tier = $2, loyalty_until = $3, loyalty_note = $4, updated_at = now() WHERE id = $1`, [cid, tier, until, note]);
    const who = req.user?.name ? `${req.user.name} (${req.user.email})` : req.user?.email ?? 'admin';
    await this.ds.query(`INSERT INTO change_log (entity, external_id, action, name, changes) VALUES ('customer', $1, 'updated', $2, $3)`,
      [cid, old.name, JSON.stringify({ loyalty: [old.tier ? `${old.tier}${old.until ? ` до ${old.until}` : ''}` : null, tier ? `${tier}${until ? ` до ${until}` : ''}` : null], by: [null, who] })]);
    return this.svc.status(cid, s);
  }
}
