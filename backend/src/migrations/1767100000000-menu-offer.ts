import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Blue block of the "Catalog" popup per section: promo_mode null = automatic, 'product' = promo_code (Access code), 'text' = promo_ru/hy/en + promo_url.
 * Nullable on purpose: copies made before this have no such columns and the restore button writes NULL for them (backup-restore.ts put()).
 */
export class MenuOffer1767100000000 implements MigrationInterface {
  name = 'MenuOffer1767100000000';
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE site_categories ADD COLUMN promo_mode text, ADD COLUMN promo_code integer, ADD COLUMN promo_url text`);
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE site_categories DROP COLUMN promo_mode, DROP COLUMN promo_code, DROP COLUMN promo_url`);
  }
}
