/**
 * Warranty in months, as on old led.am (a list on the product and on the category; 0 = without warranty).
 * The product's own value wins; null = the nearest site category that has one (subcategory → group → section).
 */
import { BadRequestException } from '@nestjs/common';
import type { DataSource } from 'typeorm';

export const monthsOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 120) throw new BadRequestException('Гарантия: от 0 до 120 месяцев');
  return n;
};

/** What each product gets from its categories: deepest placement first (manual > rule > AI), then up the tree. */
export async function categoryWarranties(ds: DataSource, productIds: number[]): Promise<Map<number, { months: number; category: string }>> {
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
export const categoryWarranty = async (ds: DataSource, productId: number) => (await categoryWarranties(ds, [productId])).get(Number(productId)) || null;

/** Last warranty day: 'YYYY-MM-DD' + months, clamped to the month's end (31 Jan + 1 → 28 Feb). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate(); // day 0 of the next month
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}
