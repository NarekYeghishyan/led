import { MigrationInterface, QueryRunner } from 'typeorm';

/** PC configurator data found by the AI (compat-ai.ts): data = { spec key: value }, src = { spec key: page URL }. `name` = the product name it was searched for. */
export class ProductCompat1765800000000 implements MigrationInterface {
  name = 'ProductCompat1765800000000';

  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE product_compat (
      product_id int PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
      name text NOT NULL,
      data jsonb NOT NULL DEFAULT '{}'::jsonb,
      src jsonb NOT NULL DEFAULT '{}'::jsonb,
      tries int NOT NULL DEFAULT 0,
      error text,
      checked_at timestamptz NOT NULL DEFAULT now()
    )`);
  }

  async down(q: QueryRunner) { await q.query(`DROP TABLE product_compat`); }
}
