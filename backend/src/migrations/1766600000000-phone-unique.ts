import { MigrationInterface, QueryRunner } from 'typeorm';
import { markSharedPhones, PHONE_UNIQUE, phoneKeySql } from '../phone';

/**
 * One phone = one customer: customers log in with the phone, so it must be as unique as the e-mail. Old led.am allowed repeats (277 phones on
 * 600 profiles on 2026-12-23); in each such group one profile owns the phone and the others are marked phone_dup, which the index leaves out.
 */
export class PhoneUnique1766600000000 implements MigrationInterface {
  name = 'PhoneUnique1766600000000';
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE customers ADD COLUMN phone_dup boolean NOT NULL DEFAULT false`);
    await markSharedPhones(q);
    await q.query(`CREATE UNIQUE INDEX ${PHONE_UNIQUE} ON customers (${phoneKeySql('phone')}) WHERE NOT phone_dup AND length(${phoneKeySql('phone')}) >= 8`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP INDEX ${PHONE_UNIQUE}`);
    await q.query(`ALTER TABLE customers DROP COLUMN phone_dup`);
  }
}
