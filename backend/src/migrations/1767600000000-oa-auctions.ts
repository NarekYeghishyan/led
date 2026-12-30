import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Auctions on the marketplace OnlineAjurd (onlineajurd-auctions.ts). One row = one auction; a repeat of an auction nobody bid on is a new row (prev_id).
 * step = planned (not published yet) | live (runs, or its buyer hasn't got it yet) | over, result = how it ended; terms = {start, step, buyNow, days, hour,
 * codeHours}, again = {times, drop %}; holding = one piece is kept aside for it (it comes off the item for sale there); own = false: made by hand in the
 * shop's pages over there, only shown. status … offer_since = as over there; sent … error = as in oa_items; short_since = its piece is gone in Access.
 * oa_codes: codes of auctions too (place 1 = the winner). No data of a buyer is stored.
 */
export class OaAuctions1767600000000 implements MigrationInterface {
  name = 'OaAuctions1767600000000';
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE oa_auctions (id serial PRIMARY KEY, product_id integer REFERENCES products(id) ON DELETE SET NULL, prev_id integer REFERENCES oa_auctions(id) ON DELETE SET NULL,
      run integer NOT NULL DEFAULT 1, own boolean NOT NULL DEFAULT true, title text NOT NULL, terms jsonb NOT NULL, again jsonb, tell boolean NOT NULL DEFAULT true, start_at timestamptz NOT NULL,
      step text NOT NULL DEFAULT 'planned', result text, holding boolean NOT NULL DEFAULT false,
      lot_id integer UNIQUE, gen integer NOT NULL DEFAULT 1, status text, url text, photo text, price integer, bids integer NOT NULL DEFAULT 0, bidders integer NOT NULL DEFAULT 0, hearts integer NOT NULL DEFAULT 0,
      starts_at timestamptz, ends_at timestamptz, closed_at timestamptz, offer_since timestamptz,
      sent jsonb NOT NULL DEFAULT '{}', photos jsonb NOT NULL DEFAULT '[]', there integer[] NOT NULL DEFAULT '{}', pending text[] NOT NULL DEFAULT '{}', bad_photos text[] NOT NULL DEFAULT '{}',
      hold text, error jsonb, short_since timestamptz, site_price integer, told text[] NOT NULL DEFAULT '{}',
      checked_at timestamptz, sent_at timestamptz, over_at timestamptz, created_by text, created_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX oa_auctions_product ON oa_auctions (product_id)`);
    await q.query(`CREATE INDEX oa_auctions_step ON oa_auctions (step)`);
    await q.query(`ALTER TABLE oa_codes ADD COLUMN auction boolean NOT NULL DEFAULT false, ADD COLUMN place integer`);
    await q.query(`CREATE INDEX oa_codes_lot ON oa_codes (lot_id)`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP INDEX oa_codes_lot`);
    await q.query(`ALTER TABLE oa_codes DROP COLUMN auction, DROP COLUMN place`);
    await q.query(`DROP TABLE oa_auctions`);
  }
}
