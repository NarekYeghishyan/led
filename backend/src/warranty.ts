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

/** What the product gets from its categories: deepest placement first (manual > rule > AI), then up the tree. */
export async function categoryWarranty(ds: DataSource, productId: number): Promise<{ months: number; category: string } | null> {
  const [r] = await ds.query(`
    WITH RECURSIVE up AS (
      SELECT c.id AS leaf, x.source, c.parent_id, c.warranty, COALESCE(NULLIF(c.name_ru, ''), c.name_en) AS name, 0 AS d
        FROM product_site_categories x JOIN site_categories c ON c.id = x.site_category_id WHERE x.product_id = $1
      UNION ALL SELECT up.leaf, up.source, c.parent_id, c.warranty, COALESCE(NULLIF(c.name_ru, ''), c.name_en), up.d + 1
        FROM site_categories c JOIN up ON c.id = up.parent_id),
      deep AS (SELECT leaf, MAX(d) AS depth FROM up GROUP BY leaf)
    SELECT up.warranty AS months, up.name AS category FROM up JOIN deep USING (leaf) WHERE up.warranty IS NOT NULL
    ORDER BY deep.depth DESC, CASE up.source WHEN 'manual' THEN 0 WHEN 'rule' THEN 1 ELSE 2 END, up.leaf, up.d LIMIT 1`, [productId]);
  return r || null;
}
