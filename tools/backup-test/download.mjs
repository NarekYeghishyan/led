// Download of a copy with the real API (backend/dist) on an EMPTY local PostgreSQL 17 database. The copy itself is made up: nothing here needs pg_dump.
// usage: node download.mjs <postgres url of an empty database> <empty work folder>
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [,, URL_DB, WORK] = process.argv, BACK = fileURLToPath(new URL('../../backend/', import.meta.url)), req = createRequire(join(BACK, 'package.json'));
const { Pool } = req('pg'), bcrypt = req('bcryptjs'), PORT = 3900 + (process.pid % 90), API = `http://127.0.0.1:${PORT}`, PASS = 'Right-Password-1';
let good = 0, bad = 0;
const is = (name, got, want = true) => { const a = JSON.stringify(got), b = JSON.stringify(want), ok = a === b; ok ? good++ : bad++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `\n     got  ${a}\n     want ${b}`); };

const ID = 'led-20261226-033000-nightly', bk = join(WORK, 'backups'), dump = randomBytes(5_000_123), at = new Date().toISOString();
mkdirSync(join(bk, 'photos', 'products'), { recursive: true });
writeFileSync(join(bk, `${ID}.dump`), dump);
const meta = { v: 1, id: ID, kind: 'nightly', at, by: null, sec: 1, bytes: dump.length, sha256: createHash('sha256').update(dump).digest('hex'), rows: {}, info: { onSite: 1, categories: 1, orders: 1, lastOrder: 'LED-1', customers: 1 }, photos: { files: 60, missing: 0 } };
writeFileSync(join(bk, `${ID}.json`), JSON.stringify(meta));
for (let i = 1; i <= 60; i++) { // also sizes that end exactly on a block of the tar, and an empty file
  mkdirSync(join(bk, 'photos', 'products', String(i)));
  writeFileSync(join(bk, 'photos', 'products', String(i), `${randomBytes(8).toString('hex')}.webp`), randomBytes(i === 1 ? 0 : i < 5 ? 512 * i : 1000 * i + 7));
}
const env = { ...process.env, DATABASE_URL: URL_DB, JWT_SECRET: 'test-secret', SYNC_API_KEY: 'k'.repeat(40), PORT: String(PORT), MEDIA_DIR: join(WORK, 'media'), BACKUP_DIR: bk, AI_PHOTOS: 'off', AI_CATEGORIES: 'off', AI_COMPAT: 'off', AI_NAMES: 'off', NODE_ENV: 'test', ADMIN_EMAIL: '', ADMIN_PASSWORD: '' };
const child = spawn(process.execPath, ['dist/main.js'], { cwd: BACK, env, stdio: 'ignore' });
const call = async (method, path, body, token) => { const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }); return { s: r.status, j: await r.json().catch(() => null) }; };
const db = new Pool({ connectionString: URL_DB, max: 1 });
try {
  for (let i = 0; !(await fetch(`${API}/api/health`).then((r) => r.ok, () => false)); i++) { if (i > 300) throw new Error('the API does not start'); await new Promise((r) => setTimeout(r, 100)); }
  await db.query(`INSERT INTO admin_users (email, password_hash, role, name) VALUES ('boss@test', $1, 'admin', 'Boss'), ('worker@test', $1, 'orders', 'Worker')`, [await bcrypt.hash(PASS, 4)]);
  const login = async (email) => (await call('POST', '/api/auth/login', { email, password: PASS })).j.token, boss = await login('boss@test'), worker = await login('worker@test');
  const D = `/api/admin/backups/${ID}/download`, F = '/api/admin/backup-file/', dir = join(WORK, 'unpacked');
  is('no token', (await call('POST', D, { password: PASS })).s, 401); is('store worker', (await call('POST', D, { password: PASS }, worker)).s, 403);
  is('wrong password', (await call('POST', D, { password: 'x' }, boss)).s, 403); is('no password', (await call('POST', D, {}, boss)).s, 403);
  is('no such copy', (await call('POST', '/api/admin/backups/led-20200101-000000-manual/download', { password: PASS }, boss)).s, 404);
  is('not a name of a copy', (await call('POST', `/api/admin/backups/${encodeURIComponent('../../etc/passwd')}/download`, { password: PASS }, boss)).s, 404);
  is('made-up address', (await call('GET', F + '0'.repeat(64))).s, 404);
  const files = async (d) => (await readdir(join(d, 'photos', 'products'), { recursive: true }).catch(() => [])).filter((f) => f.endsWith('.webp')).sort(), want = await files(bk);
  for (const photos of [true, false]) {
    const t = (await call('POST', D, { password: PASS, photos }, boss)).j, r = await fetch(API + F + t.key), b = Buffer.from(await r.arrayBuffer());
    is(`photos ${photos}: size and name`, [b.length, Number(r.headers.get('content-length')), r.headers.get('content-disposition')], [t.bytes, t.bytes, `attachment; filename="${ID}${photos ? '' : '-db'}.tar"`]);
    is('… never kept by a cache', r.headers.get('cache-control'), 'private, no-store');
    await rm(dir, { recursive: true, force: true }); mkdirSync(dir); await writeFile(join(dir, 'x.tar'), b);
    is('… tar unpacks it without a word', await new Promise((ok) => { const k = spawn('tar', ['-xf', 'x.tar'], { cwd: dir }); let e = ''; k.stderr.on('data', (y) => { e += y; }); k.on('close', (c) => ok([c, e])); }), [0, '']);
    for (const f of [`${ID}.dump`, `${ID}.json`]) is(`… ${f.slice(-5)} is the same`, (await readFile(join(dir, f))).equals(await readFile(join(bk, f))));
    is('… photos', (await files(dir)).length, photos ? 60 : 0);
    if (photos) { let same = 0; for (const f of want) if ((await readFile(join(dir, 'photos', 'products', f))).equals(await readFile(join(bk, 'photos', 'products', f)))) same++; is('… all photos are the same', same, 60); }
  }
  is('history', (await call('GET', '/api/admin/backups', null, boss)).j.events.slice(0, 2).map((e) => [e.type, e.copy, e.by, e.photos]), [['downloaded', ID, 'boss@test', false], ['downloaded', ID, 'boss@test', true]]);
  await writeFile(join(bk, `${ID}.dump`), Buffer.concat([dump.subarray(1), Buffer.from('x')])); is('a damaged copy is not given out', (await call('POST', D, { password: PASS }, boss)).s, 422);
  for (let i = 0; i < 5; i++) await call('POST', D, { password: 'x' }, boss); is('5 wrong passwords: wait', (await call('POST', D, { password: PASS }, boss)).s, 429);
} catch (e) { bad++; console.log('FAIL', e); }
child.kill(); await db.end(); console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
