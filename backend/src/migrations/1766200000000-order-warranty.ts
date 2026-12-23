import { MigrationInterface, QueryRunner } from 'typeorm';

/** Warranty months saved on the bought item, so a later change of the product's / category's term doesn't touch it. null = no term known yet. */
export class OrderWarranty1766200000000 implements MigrationInterface {
  name = 'OrderWarranty1766200000000';
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE customer_order_items ADD COLUMN warranty int`);
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE customer_order_items DROP COLUMN warranty`);
  }
}
