import { MigrationInterface, QueryRunner } from 'typeorm';

/** Warranty in months of a product and of a site category: null = not set (product → nearest category → parent), 0 = without warranty. */
export class Warranty1765700000000 implements MigrationInterface {
  name = 'Warranty1765700000000';

  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE products ADD COLUMN warranty int`);
    await q.query(`ALTER TABLE site_categories ADD COLUMN warranty int`);
  }

  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE products DROP COLUMN warranty`);
    await q.query(`ALTER TABLE site_categories DROP COLUMN warranty`);
  }
}
