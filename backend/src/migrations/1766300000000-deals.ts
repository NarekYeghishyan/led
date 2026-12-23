import { MigrationInterface, QueryRunner } from 'typeorm';

/** Product of the day (deal.ts): one active row per Armenian day; price null = planned, filled when the day starts. */
export class Deals1766300000000 implements MigrationInterface {
  name = 'Deals1766300000000';
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE deals (
      id serial PRIMARY KEY, day date NOT NULL, product_id int NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      price numeric(14,2), was numeric(14,2), source text NOT NULL DEFAULT 'auto', by text, active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE UNIQUE INDEX deals_day_active ON deals (day) WHERE active`);
    await q.query(`CREATE INDEX deals_product ON deals (product_id)`);
  }
  async down(q: QueryRunner) { await q.query(`DROP TABLE deals`); }
}
