/**
 * Warranty in months, as on old led.am (a list on the product and on the category; 0 = without warranty).
 * The product's own value wins; null = the nearest site category that has one (subcategory → group → section).
 * Bought items keep the term they were sold with: customer_order_items.warranty, written once by saveOrderWarranties().
 */
import { BadRequestException, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

type Db = Pick<DataSource, 'query'>; // the data source or a transaction's manager

export const monthsOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 120) throw new BadRequestException('Гарантия: от 0 до 120 месяцев');
  return n;
};

/** What each product gets from its categories: deepest placement first (manual > rule > AI), then up the tree. */
export async function categoryWarranties(ds: Db, productIds: number[]): Promise<Map<number, { months: number; category: string }>> {
  if (!productIds.length) return new Map();
  const rows: { id: number; months: number; category: string }[] = await ds.query(`
    WITH RECURSIVE up AS (
      SELECT x.product_id AS id, c.id AS leaf, x.source, c.parent_id, c.warranty, COALESCE(NULLIF(c.name_ru, ''), c.name_en) AS name, 0 AS d
        FROM product_site_categories x JOIN site_categories c ON c.id = x.site_category_id WHERE x.product_id = ANY($1::int[])
      UNION ALL SELECT up.id, up.leaf, up.source, c.parent_id, c.warranty, COALESCE(NULLIF(c.name_ru, ''), c.name_en), up.d + 1
        FROM site_categories c JOIN up ON c.id = up.parent_id),
      deep AS (SELECT id, leaf, MAX(d) AS depth FROM up GROUP BY id, leaf)
    SELECT DISTINCT ON (up.id) up.id, up.warranty AS months, up.name AS category FROM up JOIN deep USING (id, leaf) WHERE up.warranty IS NOT NULL
    ORDER BY up.id, deep.depth DESC, CASE up.source WHEN 'manual' THEN 0 WHEN 'rule' THEN 1 ELSE 2 END, up.leaf, up.d`, [productIds]);
  return new Map(rows.map((r) => [Number(r.id), { months: r.months, category: r.category }]));
}
export const categoryWarranty = async (ds: Db, productId: number) => (await categoryWarranties(ds, [productId])).get(Number(productId)) || null;

/**
 * Saves today's term on order items that have none yet (one order, or all). A saved term is never overwritten.
 * An item sold while no term was set gets the first one that is set later.
 */
export async function saveOrderWarranties(ds: Db, orderId: number | null = null): Promise<number> {
  const rows: { id: number; pid: number; own: number | null }[] = await ds.query(`
    SELECT i.id, p.id AS pid, p.warranty AS own FROM customer_order_items i JOIN products p ON p.external_id = i.product_external_id
     WHERE i.warranty IS NULL AND ($1::int IS NULL OR i.order_id = $1::int)`, [orderId]);
  const cat = await categoryWarranties(ds, [...new Set(rows.filter((r) => r.own === null).map((r) => Number(r.pid)))]);
  const set = rows.map((r) => ({ id: r.id, m: r.own ?? cat.get(Number(r.pid))?.months ?? null })).filter((r) => r.m !== null);
  if (set.length) {
    await ds.query(`UPDATE customer_order_items i SET warranty = v.m FROM unnest($1::int[], $2::int[]) AS v(id, m) WHERE i.id = v.id AND i.warranty IS NULL`,
      [set.map((r) => r.id), set.map((r) => r.m)]);
  }
  return set.length;
}

/** Orders save their terms when placed; this covers old orders, led.am re-imports and terms filled in later (at start, then every 10 min). */
@Injectable()
export class OrderWarrantyService implements OnApplicationBootstrap, OnApplicationShutdown {
  private log = new Logger('OrderWarranty');
  private tick: NodeJS.Timeout | null = null;
  constructor(@InjectDataSource() private ds: DataSource) {}
  onApplicationBootstrap() {
    const run = () => saveOrderWarranties(this.ds).then((n) => { if (n) this.log.log(`${n} order items got their warranty term`); }, (e) => this.log.error((e as Error).message));
    void run();
    this.tick = setInterval(run, 10 * 60_000);
  }
  onApplicationShutdown() { if (this.tick) clearInterval(this.tick); }
}

/** Last warranty day: 'YYYY-MM-DD' + months, clamped to the month's end (31 Jan + 1 → 28 Feb). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate(); // day 0 of the next month
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}
