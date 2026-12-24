import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Idram wallet payments (idram.ts) live next to the bank's card payments: order_payments.provider = egw (bank gateway) | idram.
 * For idram: gw_order = EDP_BILL_NO, trtype = '1' (money taken at once), rrn = Idram transaction id, card = the payer's IdramID.
 */
export class Idram1766800000000 implements MigrationInterface {
  name = 'Idram1766800000000';
  async up(q: QueryRunner) { await q.query(`ALTER TABLE order_payments ADD COLUMN provider text NOT NULL DEFAULT 'egw'`); }
  async down(q: QueryRunner) { await q.query(`ALTER TABLE order_payments DROP COLUMN provider`); }
}
