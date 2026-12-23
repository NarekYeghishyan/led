/**
 * Discounts (admin "Скидки", /api/admin/discounts, super admin only) and the products' own special price / discount.
 * A rule = who + percent (1–90) + optional period. Who: site categories (subcategories included) and / or brands — both given =
 * products of these brands inside these categories — plus a list of product codes (Access codes, always added).
 * Period = whole days in Armenian time, both ends included; empty = no limit. When it ends the price goes back by itself.
 * In force today (recomputed every minute and on every change), stored on the product, read by price.ts:
 *   products.special_now  = today's "product of the day" price (deal.ts), else the product's own special price while its period lasts, else null
 *   products.discount_pct = the product's own discount while its period lasts, else the biggest rule covering it, else 0
 * Priority on the site: product of the day > special price > own discount > rule. Every rule change → change_log (entity 'discount').
 */
import {
  BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, NotFoundException, OnApplicationBootstrap,
  OnApplicationShutdown, Param, ParseIntPipe, Patch, Post, Req, UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { revalidateSite } from './revalidate';
import { BASE_PRICE, PCT_ON, SELLABLE, SPECIAL_ON } from './price';
import { brandOf } from './storefront';
import { ensureDeals } from './deal';
import { refreshHeld } from './held';
import { loadSpecEdits } from './spec-edits';

type Req = { user?: { email?: string } };
type DiscountBody = {
  name?: string; categoryIds?: number[]; brands?: string[]; codes?: number[]; pct?: number | string; active?: boolean;
  dateFrom?: string | null; dateTo?: string | null;
};
type Target = { site_category_ids: number[]; brands: string[]; product_codes: number[] };

const TODAY = `(now() AT TIME ZONE 'Asia/Yerevan')::date`;
const inPeriod = (from: string, to: string) => `(${from} IS NULL OR ${from} <= ${TODAY}) AND (${to} IS NULL OR ${to} >= ${TODAY})`;

/** "2026-01-10" (a real date) or null; anything else → 400. */
export function dateOrNull(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v);
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new BadRequestException('Неверная дата');
  return s;
}
export function checkPeriod(from: unknown, to: unknown) {
  if (from && to && String(from) > String(to)) throw new BadRequestException('Дата начала позже даты окончания');
}
export function pctOf(v: unknown): number {
  const pct = Math.round(Number(v) * 100) / 100;
  if (!(pct >= 1 && pct <= 90)) throw new BadRequestException('Скидка: от 1 до 90 %');
  return pct;
}

@Injectable()
export class DiscountsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private log = new Logger('Discounts');
  private tick: NodeJS.Timeout | null = null;
  constructor(@InjectDataSource() private ds: DataSource) {}

  onApplicationBootstrap() {
    const run = () => this.refresh().catch((e) => this.log.error((e as Error).message));
    setTimeout(run, 15_000);
    this.tick = setInterval(run, 60_000);
  }
  onApplicationShutdown() { if (this.tick) clearInterval(this.tick); }

  /** Product ids covered by each target, in the same order. Brand = the site's brand (read from the name, admin correction wins). */
  async match(targets: Target[]): Promise<number[][]> {
    if (!targets.length) return [];
    await loadSpecEdits(this.ds);
    const products: { id: number; code: number; name: string }[] = await this.ds.query(
      `SELECT id, external_id AS code, name FROM products WHERE deleted_at IS NULL`);
    const out: number[][] = [];
    for (const t of targets) {
      let inCats: Set<number> | null = null;
      if (t.site_category_ids.length) {
        const r: { id: number }[] = await this.ds.query(
          `WITH RECURSIVE t(id) AS (SELECT unnest($1::int[]) UNION SELECT s.id FROM site_categories s JOIN t ON s.parent_id = t.id)
           SELECT DISTINCT x.product_id AS id FROM product_site_categories x JOIN t ON t.id = x.site_category_id`, [t.site_category_ids]);
        inCats = new Set(r.map((x) => x.id));
      }
      const brands = new Set(t.brands.map((b) => b.toLowerCase()));
      const codes = new Set(t.product_codes);
      out.push(products.filter((p) => codes.has(p.code)
        || ((inCats || brands.size) && (!inCats || inCats.has(p.id)) && (!brands.size || brands.has((brandOf(p.name || '') || '').toLowerCase()))))
        .map((p) => p.id));
    }
    return out;
  }

  /** Recomputes what is in force today; refreshes the site when something changed. Returns the number of changed products. */
  async refresh(): Promise<number> {
    await refreshHeld(this.ds).catch((e) => this.log.error(`held pieces: ${(e as Error).message}`)); // before the deals: a held product can't be one
    const rules: (Target & { pct: number })[] = await this.ds.query(
      `SELECT pct::float AS pct, site_category_ids, brands, product_codes FROM discounts WHERE active AND ${inPeriod('date_from', 'date_to')}`);
    const best = new Map<number, number>();
    (await this.match(rules)).forEach((ids, i) => { for (const id of ids) best.set(id, Math.max(best.get(id) || 0, rules[i].pct)); });
    const deals = await ensureDeals(this.ds); // products of the day (deal.ts): their price goes into special_now
    const rows = await this.ds.query(`
      WITH r AS (SELECT * FROM unnest($1::int[], $2::numeric[]) AS u(id, pct)),
      v AS (SELECT q.id,
          COALESCE(CASE WHEN ${inPeriod('q.promo_from', 'q.promo_to')} THEN q.own_discount END, r.pct, 0) AS pct,
          CASE WHEN dl.id IS NOT NULL THEN dl.price WHEN ${inPeriod('q.promo_from', 'q.promo_to')} THEN q.special_price END AS special
        FROM products q LEFT JOIN r ON r.id = q.id LEFT JOIN unnest($3::int[], $4::numeric[]) AS dl(id, price) ON dl.id = q.id)
      UPDATE products p SET discount_pct = v.pct, special_now = v.special
      FROM v WHERE v.id = p.id AND (p.discount_pct IS DISTINCT FROM v.pct OR p.special_now IS DISTINCT FROM v.special)
      RETURNING p.id`, [[...best.keys()], [...best.values()], deals.map((x) => x.id), deals.map((x) => x.price)]);
    const n = Array.isArray(rows[0]) ? rows[0].length : rows.length;
    if (n) { this.log.log(`price changed on ${n} products`); revalidateSite(['products']); }
    return n;
  }
}

const RULE = `id, name, site_category_ids, brands, product_codes, pct::float AS pct, active, date_from::text AS date_from, date_to::text AS date_to`;

@Controller('admin/discounts')
@UseGuards(JwtGuard)
export class DiscountsController {
  constructor(@InjectDataSource() private ds: DataSource, private svc: DiscountsService) {}

  private async sellable(): Promise<Set<number>> {
    return new Set((await this.ds.query(`SELECT p.id FROM products p WHERE ${SELLABLE}`)).map((r: { id: number }) => r.id));
  }

  @Get()
  async list() {
    const rows = await this.ds.query(`
      SELECT ${RULE}, updated_at, updated_by,
        CASE WHEN NOT active THEN 'off' WHEN date_to < ${TODAY} THEN 'ended' WHEN date_from > ${TODAY} THEN 'planned' ELSE 'on' END AS state
      FROM discounts ORDER BY id DESC`);
    const ok = await this.sellable();
    const ids = await this.svc.match(rows);
    const items = rows.map((d: Record<string, unknown>, i: number) => ({
      id: d.id, name: d.name, categoryIds: d.site_category_ids, brands: d.brands, codes: d.product_codes, pct: d.pct, active: d.active,
      dateFrom: d.date_from, dateTo: d.date_to, state: d.state, updatedAt: d.updated_at, updatedBy: d.updated_by,
      products: ids[i].filter((x) => ok.has(x)).length,
    }));
    const [n] = await this.ds.query(
      `SELECT COUNT(*) FILTER (WHERE ${PCT_ON})::int AS pct, COUNT(*) FILTER (WHERE ${SPECIAL_ON})::int AS special FROM products p WHERE ${SELLABLE}`);
    return { items, discounted: n.pct, special: n.special };
  }

  /** POST /preview { categoryIds, brands, codes } → in-stock products the rule would cover (count, first 8) + codes not on sale. Saves nothing. */
  @Post('preview')
  async preview(@Body() b: DiscountBody) {
    const t = this.target(b);
    const ok = await this.sellable();
    const ids = (await this.svc.match([t]))[0].filter((x) => ok.has(x));
    const sample = await this.ds.query(
      `SELECT p.external_id AS code, p.name, ${BASE_PRICE}::float AS price FROM products p WHERE p.id = ANY($1::int[]) ORDER BY p.external_id DESC LIMIT 8`, [ids]);
    const known = new Set((await this.ds.query(`SELECT p.external_id AS c FROM products p WHERE ${SELLABLE} AND p.external_id = ANY($1::int[])`, [t.product_codes]))
      .map((r: { c: number }) => r.c));
    return { count: ids.length, sample, missing: t.product_codes.filter((c) => !known.has(c)) };
  }

  private target(b: DiscountBody): Target {
    const ints = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31))];
    return {
      site_category_ids: ints(b.categoryIds), product_codes: ints(b.codes).slice(0, 5000),
      brands: [...new Set((Array.isArray(b.brands) ? b.brands : []).map((x) => String(x).trim().slice(0, 80)).filter((x) => x && x !== '-'))].slice(0, 200),
    };
  }

  /** Columns to save; `cur` = the saved rule on an update (checks look at the merged result). */
  private async clean(b: DiscountBody, cur: Record<string, unknown> | null) {
    const out: Record<string, unknown> = {};
    if (b.name !== undefined) out.name = String(b.name).trim().slice(0, 120);
    const t = this.target(b);
    if (b.categoryIds !== undefined) {
      const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM site_categories WHERE id = ANY($1::int[])`, [t.site_category_ids]);
      if (n !== t.site_category_ids.length) throw new BadRequestException('Неизвестная категория');
      out.site_category_ids = t.site_category_ids;
    }
    if (b.brands !== undefined) out.brands = t.brands;
    if (b.codes !== undefined) out.product_codes = t.product_codes;
    const all = { ...cur, ...out } as Partial<Target>;
    if (!all.site_category_ids?.length && !all.brands?.length && !all.product_codes?.length) throw new BadRequestException('Выберите бренд, категорию или товары');
    if (b.pct !== undefined || !cur) out.pct = pctOf(b.pct);
    if (b.active !== undefined) out.active = !!b.active;
    if (b.dateFrom !== undefined) out.date_from = dateOrNull(b.dateFrom);
    if (b.dateTo !== undefined) out.date_to = dateOrNull(b.dateTo);
    checkPeriod(out.date_from !== undefined ? out.date_from : cur?.date_from, out.date_to !== undefined ? out.date_to : cur?.date_to);
    return out;
  }

  private async logChange(action: string, id: number, name: string, changes: unknown) {
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('discount', $1, $2, $3, $4)`,
      [action, id, name || `Скидка #${id}`, JSON.stringify(changes)]);
  }

  @Post()
  async create(@Body() b: DiscountBody, @Req() req: Req) {
    const v = await this.clean(b, null);
    const by = req.user?.email || null;
    const keys = Object.keys(v);
    const [r] = await this.ds.query(
      `INSERT INTO discounts (${[...keys, 'updated_by'].join(', ')}) VALUES (${[...keys, 'by'].map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      [...keys.map((k) => v[k]), by]);
    await this.logChange('created', r.id, String(v.name ?? ''), { by: [null, by], ...Object.fromEntries(keys.map((k) => [k, [null, v[k]]])) });
    return { id: r.id, changed: await this.svc.refresh() };
  }

  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() b: DiscountBody, @Req() req: Req) {
    const [cur] = await this.ds.query(`SELECT ${RULE} FROM discounts WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    const v = await this.clean(b, cur);
    const by = req.user?.email || null;
    const keys = Object.keys(v).filter((k) => JSON.stringify(v[k]) !== JSON.stringify(cur[k]));
    if (keys.length) {
      await this.ds.query(
        `UPDATE discounts SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now(), updated_by = $${keys.length + 2} WHERE id = $1`,
        [id, ...keys.map((k) => v[k]), by]);
      await this.logChange('updated', id, String(v.name ?? cur.name), { by: [null, by], ...Object.fromEntries(keys.map((k) => [k, [cur[k], v[k]]])) });
    }
    return { ok: true, changed: await this.svc.refresh() };
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    const [cur] = await this.ds.query(`SELECT ${RULE} FROM discounts WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    await this.ds.query(`DELETE FROM discounts WHERE id = $1`, [id]);
    const { id: _id, name, active: _active, ...rest } = cur;
    await this.logChange('deleted', id, name, { by: [null, req.user?.email || null], ...Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, [x, null]])) });
    return { ok: true, changed: await this.svc.refresh() };
  }
}
