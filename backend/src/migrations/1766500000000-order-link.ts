import { MigrationInterface, QueryRunner } from 'typeorm';

/** Guest order put into a customer's account by an admin: who and when. null = the customer was logged in when ordering (or still a guest order). */
export class OrderLink1766500000000 implements MigrationInterface {
  name = 'OrderLink1766500000000';
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE customer_orders ADD COLUMN linked_by text, ADD COLUMN linked_at timestamptz`);
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE customer_orders DROP COLUMN linked_by, DROP COLUMN linked_at`);
  }
}
