import { MigrationInterface, QueryRunner } from 'typeorm';

/** Category discounts (admin "Скидки"): a rule = site categories + percent; products.discount_pct = the biggest active
 *  rule covering the product (its site categories or their parents), kept up to date by discounts.ts. */
export class Discounts1765500000000 implements MigrationInterface {
  name = 'Discounts1765500000000';

  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE discounts (
        id serial PRIMARY KEY,
        name text NOT NULL DEFAULT '',
        site_category_ids int[] NOT NULL DEFAULT '{}',
        pct numeric(5,2) NOT NULL CHECK (pct > 0 AND pct <= 90),
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        updated_by text
      );
      ALTER TABLE products ADD COLUMN discount_pct numeric(5,2) NOT NULL DEFAULT 0;
    `);
  }

  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE products DROP COLUMN discount_pct`);
    await q.query(`DROP TABLE discounts`);
  }
}
