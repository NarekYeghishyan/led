/**
 * Category discounts (admin "Скидки", /api/admin/discounts, super admin only).
 * A rule = one or more site categories (their subcategories included) + a percent (1–90). Each product gets
 * products.discount_pct = the biggest active rule that covers any of its site categories. The storefront price
 * (storefront.ts SITE_PRICE) is then base × (100 − pct) %, rounded to 100 ֏, and the base price is shown crossed out
 * as the old price; orders and online payment use the same price. Refreshed on every rule change and every 5 min
 * (new products, placement changes). Every change → change_log (entity 'discount').
 */
import {
  BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, NotFoundException, OnApplicationBootstrap,
  OnApplicationShutdown, Param, ParseIntPipe, Patch, Post, Req, UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { revalidateSite } from './revalidate';

type Req = { user?: { email?: string } };
type DiscountBody = { name?: string; categoryIds?: number[]; pct?: number | string; active?: boolean };

@Injectable()
export class DiscountsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private log = new Logger('Discounts');
  private tick: NodeJS.Timeout | null = null;
  constructor(@InjectDataSource() private ds: DataSource) {}

  onApplicationBootstrap() {
    setTimeout(() => this.refresh().catch((e) => this.log.error((e as Error).message)), 30_000);
    this.tick = setInterval(() => this.refresh().catch((e) => this.log.error((e as Error).message)), 5 * 60_000);
  }
  onApplicationShutdown() { if (this.tick) clearInterval(this.tick); }

  /** Recomputes products.discount_pct; refreshes the site when something changed. Returns the number of changed products. */
  async refresh(): Promise<number> {
    const rows = await this.ds.query(`
      WITH RECURSIVE t(pct, id) AS (
        SELECT d.pct, c FROM discounts d, unnest(d.site_category_ids) c WHERE d.active
        UNION ALL SELECT t.pct, s.id FROM site_categories s JOIN t ON s.parent_id = t.id),
      pp AS (SELECT x.product_id, MAX(t.pct) AS pct FROM product_site_categories x JOIN t ON t.id = x.site_category_id GROUP BY 1)
      UPDATE products p SET discount_pct = COALESCE(pp.pct, 0)
      FROM products p2 LEFT JOIN pp ON pp.product_id = p2.id
      WHERE p.id = p2.id AND p.discount_pct IS DISTINCT FROM COALESCE(pp.pct, 0)
      RETURNING p.id`);
    const n = Array.isArray(rows[0]) ? rows[0].length : rows.length;
    if (n) { this.log.log(`discount changed on ${n} products`); revalidateSite(['products']); }
    return n;
  }
}

@Controller('admin/discounts')
@UseGuards(JwtGuard)
export class DiscountsController {
  constructor(@InjectDataSource() private ds: DataSource, private svc: DiscountsService) {}

  @Get()
  async list() {
    const items = await this.ds.query(`
      SELECT d.id, d.name, d.site_category_ids AS "categoryIds", d.pct::float AS pct, d.active, d.updated_at AS "updatedAt", d.updated_by AS "updatedBy",
        (WITH RECURSIVE t(id) AS (SELECT unnest(d.site_category_ids) UNION SELECT s.id FROM site_categories s JOIN t ON s.parent_id = t.id)
         SELECT COUNT(DISTINCT p.id)::int FROM products p JOIN product_site_categories x ON x.product_id = p.id JOIN t ON t.id = x.site_category_id
         WHERE p.deleted_at IS NULL AND p.is_visible AND NOT p.discontinued AND p.price > 0 AND p.quantity > 0) AS products
      FROM discounts d ORDER BY d.id DESC`);
    const [{ n }] = await this.ds.query(
      `SELECT COUNT(*)::int AS n FROM products p WHERE p.discount_pct > 0 AND p.deleted_at IS NULL AND p.quantity > 0 AND p.price > 0`);
    return { items, discounted: n };
  }

  private async clean(b: DiscountBody, partial: boolean) {
    const out: Record<string, unknown> = {};
    if (b.name !== undefined) out.name = String(b.name).trim().slice(0, 120);
    if (b.categoryIds !== undefined || !partial) {
      const ids = [...new Set((b.categoryIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
      if (!ids.length) throw new BadRequestException('Выберите хотя бы одну категорию');
      const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM site_categories WHERE id = ANY($1::int[])`, [ids]);
      if (n !== ids.length) throw new BadRequestException('Неизвестная категория');
      out.site_category_ids = ids;
    }
    if (b.pct !== undefined || !partial) {
      const pct = Math.round(Number(b.pct) * 100) / 100;
      if (!(pct >= 1 && pct <= 90)) throw new BadRequestException('Скидка: от 1 до 90 %');
      out.pct = pct;
    }
    if (b.active !== undefined) out.active = !!b.active;
    return out;
  }

  private async logChange(action: string, id: number, name: string, changes: unknown) {
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('discount', $1, $2, $3, $4)`,
      [action, id, name || `Скидка #${id}`, JSON.stringify(changes)]);
  }

  @Post()
  async create(@Body() b: DiscountBody, @Req() req: Req) {
    const v = await this.clean(b, false);
    const by = req.user?.email || null;
    const [r] = await this.ds.query(
      `INSERT INTO discounts (name, site_category_ids, pct, active, updated_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [v.name ?? '', v.site_category_ids, v.pct, v.active ?? true, by]);
    await this.logChange('created', r.id, String(v.name ?? ''), { by: [null, by], categories: [null, v.site_category_ids], pct: [null, v.pct] });
    return { id: r.id, changed: await this.svc.refresh() };
  }

  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() b: DiscountBody, @Req() req: Req) {
    const [cur] = await this.ds.query(`SELECT id, name, site_category_ids, pct::float AS pct, active FROM discounts WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    const v = await this.clean(b, true);
    const by = req.user?.email || null;
    const keys = Object.keys(v);
    if (keys.length) {
      await this.ds.query(
        `UPDATE discounts SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now(), updated_by = $${keys.length + 2} WHERE id = $1`,
        [id, ...keys.map((k) => v[k]), by]);
      const changes: Record<string, unknown> = { by: [null, by] };
      for (const k of keys) changes[k] = [cur[k], v[k]];
      await this.logChange('updated', id, String(v.name ?? cur.name), changes);
    }
    return { ok: true, changed: await this.svc.refresh() };
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    const [cur] = await this.ds.query(`SELECT name, pct::float AS pct, site_category_ids FROM discounts WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    await this.ds.query(`DELETE FROM discounts WHERE id = $1`, [id]);
    await this.logChange('deleted', id, cur.name, { by: [null, req.user?.email || null], pct: [cur.pct, null], categories: [cur.site_category_ids, null] });
    return { ok: true, changed: await this.svc.refresh() };
  }
}
