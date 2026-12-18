import { MigrationInterface, QueryRunner } from 'typeorm';

/** Customer status (loyalty.ts): hand tier of a customer (a floor, optional end date) and the tier / percent / saving stored on each order. */
export class Loyalty1765900000000 implements MigrationInterface {
  name = 'Loyalty1765900000000';

  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE customers ADD COLUMN loyalty_tier text, ADD COLUMN loyalty_until date, ADD COLUMN loyalty_note text`);
    await q.query(`ALTER TABLE customer_orders ADD COLUMN loyalty_tier text, ADD COLUMN loyalty_pct numeric(5,1), ADD COLUMN loyalty_saved numeric(14,2)`);
    await q.query(`CREATE INDEX IF NOT EXISTS customer_orders_customer_at ON customer_orders (customer_id, ordered_at)`);
  }

  async down(q: QueryRunner) {
    await q.query(`DROP INDEX IF EXISTS customer_orders_customer_at`);
    await q.query(`ALTER TABLE customer_orders DROP COLUMN loyalty_tier, DROP COLUMN loyalty_pct, DROP COLUMN loyalty_saved`);
    await q.query(`ALTER TABLE customers DROP COLUMN loyalty_tier, DROP COLUMN loyalty_until, DROP COLUMN loyalty_note`);
  }
}
