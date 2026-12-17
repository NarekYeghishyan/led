import { MigrationInterface, QueryRunner } from 'typeorm';

/** Special price / own discount of a product with a period, and discount rules by brand or product list with a period.
 *  `special_now` and `discount_pct` hold what is in force today; discounts.ts recomputes them every minute. */
export class Promos1765600000000 implements MigrationInterface {
  name = 'Promos1765600000000';

  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE products
        ADD COLUMN special_price numeric(14,2),
        ADD COLUMN own_discount numeric(5,2),
        ADD COLUMN promo_from date,
        ADD COLUMN promo_to date,
        ADD COLUMN special_now numeric(14,2);
      ALTER TABLE discounts
        ADD COLUMN brands text[] NOT NULL DEFAULT '{}',
        ADD COLUMN product_codes int[] NOT NULL DEFAULT '{}',
        ADD COLUMN date_from date,
        ADD COLUMN date_to date;
    `);
  }

  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE products DROP COLUMN special_price, DROP COLUMN own_discount, DROP COLUMN promo_from, DROP COLUMN promo_to, DROP COLUMN special_now`);
    await q.query(`ALTER TABLE discounts DROP COLUMN brands, DROP COLUMN product_codes, DROP COLUMN date_from, DROP COLUMN date_to`);
  }
}
