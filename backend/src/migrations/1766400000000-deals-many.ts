import { MigrationInterface, QueryRunner } from 'typeorm';

/** Several products of the day (deal.ts): one active row per day AND product instead of one per day. */
export class DealsMany1766400000000 implements MigrationInterface {
  name = 'DealsMany1766400000000';
  async up(q: QueryRunner) {
    await q.query(`DROP INDEX deals_day_active`);
    await q.query(`CREATE UNIQUE INDEX deals_day_product ON deals (day, product_id) WHERE active`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP INDEX deals_day_product`);
    await q.query(`UPDATE deals SET active = false WHERE id NOT IN (SELECT MIN(id) FROM deals WHERE active GROUP BY day)`);
    await q.query(`CREATE UNIQUE INDEX deals_day_active ON deals (day) WHERE active`);
  }
}
