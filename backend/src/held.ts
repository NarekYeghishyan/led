/**
 * Pieces in open orders ("new" / "confirmed"): information for the staff only (products list, product and order cards).
 * It does NOT change what the site sells: the stock on the site is the Access stock, whatever was ordered (owner, 2026-12-25;
 * from 23 to 25 Dec these pieces were taken off sale).
 *
 * products.held is a stored sum, counted again from the orders every time an order is placed or changes its status, and once a minute by
 * DiscountsService.refresh. Everything that counts it runs in withHold, one at a time.
 */
import type { DataSource, EntityManager } from 'typeorm';

type Q = { query: (sql: string, args?: unknown[]) => Promise<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** SQL: order `o` is open */
export const HOLDS = `(o.source = 'site' AND o.status IN ('new', 'confirmed'))`;

/** A transaction that no other order / status change runs next to. Tried again when the Access sync was writing the same products (deadlock). */
export async function withHold<T>(ds: DataSource, fn: (m: EntityManager) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await ds.transaction(async (m) => { await m.query('SELECT pg_advisory_xact_lock(744, 1)'); return fn(m); });
    } catch (e) {
      if ((e as { code?: string }).code !== '40P01' || i >= 2) throw e;
    }
  }
}

/** Counts products.held again; returns how many products changed. Only inside withHold. */
export async function countHeld(m: Q): Promise<number> {
  const r = await m.query(`
    WITH h AS (SELECT i.product_external_id AS code, CEIL(SUM(i.qty))::int AS n FROM customer_order_items i JOIN customer_orders o ON o.id = i.order_id
      WHERE ${HOLDS} AND i.product_external_id IS NOT NULL GROUP BY 1),
    v AS (SELECT p.id, COALESCE(h.n, 0) AS n FROM products p LEFT JOIN h ON h.code = p.external_id WHERE p.held <> COALESCE(h.n, 0))
    UPDATE products p SET held = v.n FROM v WHERE v.id = p.id RETURNING p.id`);
  return Array.isArray(r[0]) ? r[0].length : r.length;
}

/** The same on its own (the one-minute timer). */
export async function refreshHeld(ds: DataSource) {
  await withHold(ds, (m) => countHeld(m));
}
