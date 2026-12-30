import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Mini PCs (Intel / ASUS NUC, Gigabyte BRIX) are called "Моноблок" in Access, so their ready-made texts said "computer and monitor in one body". Takes these
 * texts away; seo-texts.ts writes the right ones 90 seconds after the start. A text that somebody wrote by hand doesn't have these words and stays.
 * [Мм]: a database with the locale "C" doesn't know that м and М are one letter.
 */
const WRONG: [kind: string, lang: string, like: string][] = [
  ['desc', 'ru', '%Компьютер и монитор в одном корпусе%'], ['desc', 'hy', '%Համակարգիչն ու մոնիտորը մեկ իրանում են%'], ['desc', 'en', '%Computer and screen in one body%'],
  ['title', 'ru', 'Моноблок %'], ['title', 'hy', 'Մոնոբլոկ %'], ['title', 'en', 'All-in-one PC %'],
  ['meta', 'ru', 'Купить моноблок %'], ['meta', 'hy', 'Գնեք % մոնոբլոկ %'], ['meta', 'en', 'Buy the % all-in-one PC %'],
];
export class MiniPcTexts1767500000000 implements MigrationInterface {
  name = 'MiniPcTexts1767500000000';
  async up(q: QueryRunner) {
    for (const [kind, lang, like] of WRONG) await q.query(`UPDATE products SET web = web #- $1::text[] WHERE name ~* '^[Мм]оноблок.*\\m(nuc|brix)\\M' AND web #>> $1::text[] LIKE $2`, [[kind, lang], like]);
  }
  async down() { /* only wrong words, nothing to undo */ }
}
