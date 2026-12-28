import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Partner API (partner-api.ts): the tables of old led.am that api.led.am gives to partner sites, kept with their old ids.
 * partner_rows: vals = the row's fields in the order of RESOURCES, as text (the old API sent everything as strings); seq = the order of the list.
 */
export class PartnerApi1767200000000 implements MigrationInterface {
  name = 'PartnerApi1767200000000';
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE partner_rows (tbl text NOT NULL, seq integer NOT NULL, id integer NOT NULL, vals text[] NOT NULL, PRIMARY KEY (tbl, seq))`);
    await q.query(`CREATE INDEX partner_rows_id ON partner_rows (tbl, id, seq)`);
    await q.query(`CREATE INDEX partner_rows_image ON partner_rows ((vals[4])) WHERE tbl = 's1_product'`);
    await q.query(`CREATE INDEX partner_rows_gallery ON partner_rows ((vals[2])) WHERE tbl = 's1_product_gallery_rel'`);
    await q.query(`CREATE TABLE partners (id serial PRIMARY KEY, login text NOT NULL UNIQUE, name text, hash text NOT NULL, active boolean NOT NULL DEFAULT true,
      requests bigint NOT NULL DEFAULT 0, last_at timestamptz, last_ip text, created_at timestamptz NOT NULL DEFAULT now())`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP TABLE partners`);
    await q.query(`DROP TABLE partner_rows`);
  }
}
