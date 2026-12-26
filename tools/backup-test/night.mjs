// The night schedule, old copies, failures, the Telegram message: the real classes of backend/dist, with a clock that can be moved. See README.md here. Nothing is sent: Telegram is replaced.
// usage: node night.mjs <postgres url of a site database = template> <folder with pg_dump, pg_restore> <empty work folder>
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { copyFile, readdir, rename, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [,, TPL, BIN, WORK] = process.argv, BACK = fileURLToPath(new URL('../../backend/', import.meta.url)), req = createRequire(join(BACK, 'package.json')), { Pool } = req('pg');
const DB = `led_bn_${process.pid}`, at = (d) => { const u = new URL(TPL); u.pathname = `/${d}`; return u.href; }, FOLDER = join(WORK, 'backups'), D = 864e5;
mkdirSync(join(WORK, 'media'), { recursive: true }); mkdirSync(FOLDER, { recursive: true });
Object.assign(process.env, { DATABASE_URL: at(DB), BACKUP_DIR: FOLDER, MEDIA_DIR: join(WORK, 'media'), PG_BIN: BIN, NODE_ENV: 'test' });
let good = 0, bad = 0; const is = (n, a, b = true) => { const x = JSON.stringify(a), y = JSON.stringify(b), ok = x === y; ok ? good++ : bad++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : `\n     got  ${x}\n     want ${y}`); };
// the clock of this process: Date only, the timers stay real
const Real = Date; let shift = 0; globalThis.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(Real.now() + shift); } static now() { return Real.now() + shift; } };
const clock = (iso) => { shift = Real.parse(iso) - Real.now(); };

const root = new Pool({ connectionString: at('postgres'), max: 1 }); await root.query(`CREATE DATABASE ${DB} TEMPLATE "${new URL(TPL).pathname.slice(1)}"`);
const { DataSource } = req('typeorm'), ds = await new DataSource({ type: 'postgres', url: at(DB) }).initialize();
try {
  const { BackupService } = req('./dist/backup.js'), files = req('./dist/backup-files.js'), { AdminAlertsService } = req('./dist/admin-alerts.js');
  const make = () => { const s = new BackupService(ds, { refresh: async () => {} }, null); s.log = { log() {}, warn() {}, error() {} }; return s; };
  const kinds = async () => (await files.listCopies()).map((m) => `${m.kind} ${m.at.slice(0, 10)}`);
  await ds.query(`DELETE FROM mirror_rows`); // fast: the size is tested in drive.mjs

  clock('2026-12-26T12:00:00Z'); let s = make();
  await s.tick(); is('first start in the afternoon: the missed night is made up for', await kinds(), ['nightly 2026-12-26']);
  await s.tick(); clock('2026-12-26T23:29:00Z'); await s.tick(); is('nothing more until 03:30 Yerevan', (await kinds()).length, 1);
  clock('2026-12-26T23:30:30Z'); await s.tick(); is('03:30: the next one', await kinds(), ['nightly 2026-12-26', 'nightly 2026-12-26']);
  await s.tick(); is('one per night', (await kinds()).length, 2);
  s = make(); await s.tick(); is('the API started again: no extra copy', (await kinds()).length, 2);
  is('state is good', await s.state().then((x) => x.problem), null);

  // failures: tried again later and later, told only when there is no copy for more than a day
  clock('2026-12-27T23:31:00Z'); process.env.PG_BIN = join(WORK, 'nothing'); await s.tick();
  is('pg_dump missing: no copy, an entry in the journal', [(await kinds()).length, s.job.error?.startsWith('pg_dump:'), (await files.events())[0].type], [2, true, 'failed']);
  const tries = async (iso) => { clock(iso); const before = (await files.events()).length; await s.tick(); return (await files.events()).length - before; };
  is('again after 30 min, 1 h, 2 h, 4 h, 4 h', [await tries('2026-12-28T00:00:00Z'), await tries('2026-12-28T00:02:00Z'), await tries('2026-12-28T00:50:00Z'), await tries('2026-12-28T01:03:00Z'), await tries('2026-12-28T03:04:00Z'), await tries('2026-12-28T07:00:00Z'), await tries('2026-12-28T07:05:00Z')], [0, 1, 0, 1, 1, 0, 1]);
  is('no copy for more than 26 hours = trouble', (await s.state()).problem?.startsWith('pg_dump:'), true);
  s.started = Date.now(); is('… but not in the first hour after a start', (await s.state()).problem, null); s.started = 0;
  is('no half-made files', (await readdir(FOLDER)).filter((f) => !/\.(dump|json|jsonl)$/.test(f) && f !== 'photos'), []);
  process.env.PG_BIN = BIN; clock('2026-12-28T11:06:00Z'); await s.tick(); is('it works again: copy made, trouble over', [(await kinds())[0], (await s.state()).problem], ['nightly 2026-12-28', null]);
  is('the temporary databases are gone', (await root.query(`SELECT datname FROM pg_database WHERE datname LIKE '${DB}\\_%'`)).rowCount, 0);

  // Telegram: trouble once, "again fine" once, a restore once
  const a = Object.create(AdminAlertsService.prototype), sent = []; Object.assign(a, { backup: s, st: {}, fails: {}, ds, log: s.log, on: () => true, send: async (k, t) => { sent.push(t.replace(/<[^>]+>/g, '')); return true; } });
  const minute = async () => { const c = await s.state(); await a.component('backup', 'Резервное копирование базы', !c.problem, {}, `${c.problem}`); };
  await minute(); clock('2026-12-30T12:00:00Z'); for (let i = 0; i < 5; i++) await minute(); is('trouble is told once', sent.length, 1); clock('2026-12-28T12:00:00Z'); for (let i = 0; i < 3; i++) await minute(); is('… and once when it is fine again', sent.length, 2);
  await a.restores({}); await files.addEvent({ at: new Date().toISOString(), type: 'restored', copy: (await files.listCopies())[0].id, by: 'boss@test', areas: ['catalog', 'prices'], changed: 5, undo: 'x' });
  await a.restores({}); await a.restores({}); is('a restore is told once', [sent.length, sent[2]?.split('\n')], [3, ['♻️ Данные сайта восстановлены из копии от 28.12, 15:06', 'Что: каталог, скидки и цены · изменений: 5', 'Кто: boss@test', 'Отменить: Резервные копии']]);

  // old copies: 14 nights, 30 days by hand; the last good ones stay however old they are
  const [m0] = await files.listCopies(); const fake = async (kind, daysAgo) => { const t = new Date(Real.parse('2027-02-10T00:00:00Z') - daysAgo * D), id = `led-${t.toISOString().replace(/[-:]/g, '').slice(0, 15).replace('T', '-')}-${kind}`; await copyFile(join(WORK, `${m0.id}.dump`), join(FOLDER, `${id}.dump`)); await writeFile(join(FOLDER, `${id}.json`), JSON.stringify({ ...m0, id, kind, at: t.toISOString() })); };
  for (const m of await files.listCopies()) for (const x of ['dump', 'json']) await rename(join(FOLDER, `${m.id}.${x}`), join(WORK, `${m.id}.${x}`));
  for (const d of [1, 5, 13, 15, 20]) await fake('nightly', d); for (const d of [2, 29, 31]) await fake('manual', d); await fake('before', 40);
  is('deleted: older than their time', (await files.dropOld(Real.parse('2027-02-10T00:00:00Z'))).map((x) => x.replace(/^led-(\d{8}).*-(\w+)$/, '$1 $2')), ['20270126 nightly', '20270121 nightly', '20270110 manual']);
  is('the last copy before a restore stays', (await files.listCopies()).filter((m) => m.kind === 'before').length, 1);
  is('copying has stopped for months: the last three nights, the last one by hand and the last one before a restore stay', [await files.dropOld(Real.parse('2027-08-01T00:00:00Z')), (await files.listCopies()).map((m) => m.kind).sort()], [['led-20270112-000000-manual'], ['before', 'manual', 'nightly', 'nightly', 'nightly']]);

  // photos nobody needs
  const P = join(FOLDER, 'photos/products/7'); mkdirSync(P, { recursive: true }); await writeFile(join(P, '0123456789abcdef.webp'), 'x'); await writeFile(join(P, 'fedcba9876543210.webp'), 'y');
  const old = new Real(Real.parse('2027-02-10T00:00:00Z') - 46 * D); await utimes(join(P, '0123456789abcdef.webp'), old, old); await utimes(join(P, 'fedcba9876543210.webp'), new Real(old.getTime() + 2 * D), new Real(old.getTime() + 2 * D));
  is('photos: 45 days after the last copy that used them', [await files.dropOldPhotos(Real.parse('2027-02-10T00:00:00Z')), await readdir(P)], [1, ['fedcba9876543210.webp']]);

  // the folder is not there
  await rename(FOLDER, `${FOLDER}-away`); const t = make(); t.started = 0; is('folder missing: said so', /folder of the copies/.test((await t.state()).problem || ''), true); await t.tick(); is('… and nothing is tried', t.job, null); await rename(`${FOLDER}-away`, FOLDER);
} catch (e) { bad++; console.log('FAIL', e); } finally {
  await ds.destroy(); for (const d of [DB, `${DB}_check`, `${DB}_restore`]) await root.query(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await root.end();
  console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
}
