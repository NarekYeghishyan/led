import type { MigrationInterface, QueryRunner } from 'typeorm';

/** English spelling "installment" (owner, 2026-12-30): the ready-made product texts were saved with one "l". Only the spelling changes. */
export class InstallmentSpelling1767300000000 implements MigrationInterface {
  name = 'InstallmentSpelling1767300000000';
  async up(q: QueryRunner) {
    await q.query(`UPDATE products SET web = replace(replace(web::text, 'instalment', 'installment'), 'Instalment', 'Installment')::jsonb WHERE web::text ~ '[Ii]nstalment'`);
  }
  async down() { /* spelling only, nothing to undo */ }
}
