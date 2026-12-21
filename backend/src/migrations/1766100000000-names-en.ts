import { MigrationInterface, QueryRunner } from 'typeorm';

/** English product names (names-en.ts): AI translation of the Access (Russian) name, shown on /en pages. */
export class NamesEn1766100000000 implements MigrationInterface {
  name = 'NamesEn1766100000000';
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE product_names_en (
        product_id int PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
        src text NOT NULL,          -- the Access name that was translated (renamed in Access → translated again)
        name text NOT NULL,
        by text NOT NULL DEFAULT 'ai',
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP TABLE product_names_en`);
  }
}
