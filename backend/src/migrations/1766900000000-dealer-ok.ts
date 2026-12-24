import { MigrationInterface, QueryRunner } from 'typeorm';

/** Dealer confirmation on the customer card and "at dealer prices" on orders (dealer.ts). Existing dealers start unconfirmed. */
export class DealerOk1766900000000 implements MigrationInterface {
  name = 'DealerOk1766900000000';
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE customers ADD COLUMN dealer_ok_at timestamptz, ADD COLUMN dealer_ok_by text`);
    await q.query(`ALTER TABLE customer_orders ADD COLUMN dealer boolean NOT NULL DEFAULT false`);
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE customer_orders DROP COLUMN dealer`);
    await q.query(`ALTER TABLE customers DROP COLUMN dealer_ok_at, DROP COLUMN dealer_ok_by`);
  }
}
