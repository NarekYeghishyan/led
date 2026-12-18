import { MigrationInterface, QueryRunner } from 'typeorm';

/** Login journal of site customers and admin staff (login-log.ts). */
export class LoginLog1766000000000 implements MigrationInterface {
  name = 'LoginLog1766000000000';
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE login_log (
        id bigserial PRIMARY KEY,
        kind text NOT NULL CHECK (kind IN ('customer', 'admin')),
        subject_id int NOT NULL,
        at timestamptz NOT NULL DEFAULT now(),
        ok boolean NOT NULL,
        method text,          -- password | register | reset
        ip text,
        country text,
        ua text,
        remember boolean
      );
      CREATE INDEX login_log_subject_idx ON login_log (kind, subject_id, at DESC);
      CREATE INDEX login_log_at_idx ON login_log (at);
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP TABLE login_log`);
  }
}
