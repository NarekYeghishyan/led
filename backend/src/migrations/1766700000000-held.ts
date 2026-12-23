import { MigrationInterface, QueryRunner } from 'typeorm';

/** Pieces held for "new" and "confirmed" site orders (held.ts); filled from the open orders at once. */
export class Held1766700000000 implements MigrationInterface {
  name = 'Held1766700000000';
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE products ADD COLUMN held integer NOT NULL DEFAULT 0`);
    await q.query(`UPDATE products p SET held = h.n FROM (SELECT i.product_external_id AS code, CEIL(SUM(i.qty))::int AS n FROM customer_order_items i
      JOIN customer_orders o ON o.id = i.order_id WHERE o.source = 'site' AND o.status IN ('new', 'confirmed') AND i.product_external_id IS NOT NULL GROUP BY 1) h
      WHERE h.code = p.external_id`);
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE products DROP COLUMN held`);
  }
}
