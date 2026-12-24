import { MigrationInterface, QueryRunner } from 'typeorm';

/** The admin's confirmation is for dealers and companies alike and gives no dealer price (owner, 24 Dec) → neutral names, order mark gone (never used). */
export class OrgOk1767000000000 implements MigrationInterface {
  name = 'OrgOk1767000000000';
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE customers RENAME COLUMN dealer_ok_at TO org_ok_at`);
    await q.query(`ALTER TABLE customers RENAME COLUMN dealer_ok_by TO org_ok_by`);
    await q.query(`ALTER TABLE customer_orders DROP COLUMN dealer`);
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE customer_orders ADD COLUMN dealer boolean NOT NULL DEFAULT false`);
    await q.query(`ALTER TABLE customers RENAME COLUMN org_ok_by TO dealer_ok_by`);
    await q.query(`ALTER TABLE customers RENAME COLUMN org_ok_at TO dealer_ok_at`);
  }
}
