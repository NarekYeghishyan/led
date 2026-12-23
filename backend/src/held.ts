/**
 * Pieces held for orders (owner, 2026-12-23): an order that is "new" or "confirmed" keeps its pieces, the site sells only what is left
 * (STOCK in price.ts = Access stock − products.held). "Shipped", "done" and "cancelled" let them go: by then the sale is entered in Access
 * (the stock itself went down) or the pieces are free again.
 *
 * products.held is a stored sum, counted again from the orders every time an order is placed or changes its status, and once a minute by
 * DiscountsService.refresh (orders changed by hand in the database, products that came later). Everything that counts it runs in withHold:
 * one at a time, so orders are placed one after the other and two customers can't both get the last piece.
 */
import type { DataSource, EntityManager } from 'typeorm';
import { revalidateSite } from './revalidate';

type Q = { query: (sql: string, args?: unknown[]) => Promise<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** SQL: order `o` holds its pieces */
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

/** The same on its own (the one-minute timer); refreshes the site when something changed. */
export async function refreshHeld(ds: DataSource) {
  const n = await withHold(ds, (m) => countHeld(m));
  if (n) revalidateSite(['products']);
}
