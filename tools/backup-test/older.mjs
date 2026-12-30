// A copy made BEFORE an update, restored after it: the older program makes the copy, the present one (backend/dist) updates the database and restores the copy.
// The copy gets the update too before it is compared (backup-db.ts openCopy), so new columns come back as they were right after the update.
// usage: node older.mjs <postgres url of an EMPTY database> <folder with pg_dump, pg_restore> <backend folder of the older program, built> <empty work folder>
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createWriteStream, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [,, URL_DB, BIN, OLD, WORK] = process.argv, NEW = fileURLToPath(new URL('../../backend/', import.meta.url)), req = createRequire(join(NEW, 'package.json'));
const { Pool } = req('pg'), bcrypt = req('bcryptjs'), PORT = 3900 + (process.pid % 90), API = `http://127.0.0.1:${PORT}`, PASS = 'Right-Password-1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let good = 0, bad = 0;
const is = (name, got, want = true) => { const a = JSON.stringify(got), b = JSON.stringify(want), ok = a === b; ok ? good++ : bad++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `\n     got  ${a}\n     want ${b}`); };

mkdirSync(join(WORK, 'backups'), { recursive: true }); mkdirSync(join(WORK, 'media'), { recursive: true });
const db = new Pool({ connectionString: URL_DB, max: 3 }); db.on('error', () => {});
const q = async (s, a = []) => (await db.query(s, a)).rows;
if ((await q(`SELECT 1 FROM information_schema.tables WHERE table_schema = 'public'`)).length) throw new Error('the database is not empty');
const log = createWriteStream(join(WORK, 'api.log'));
const env = { ...process.env, DATABASE_URL: URL_DB, JWT_SECRET: 'test-secret', SYNC_API_KEY: 'k'.repeat(40), PORT: String(PORT), MEDIA_DIR: join(WORK, 'media'), BACKUP_DIR: join(WORK, 'backups'), PG_BIN: BIN,
  AI_PHOTOS: 'off', AI_CATEGORIES: 'off', AI_COMPAT: 'off', AI_NAMES: 'off', NODE_ENV: 'test', ADMIN_EMAIL: '', ADMIN_PASSWORD: '' };
for (const k of Object.keys(env)) if (/^(OA_|OPENAI|GEMINI|SMTP|EGW|IDRAM|BRAVE)/.test(k)) delete env[k];
let child, run = true, from = '';
function start(folder) {
  from = folder;
  child = spawn(process.execPath, ['dist/main.js'], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  child.on('exit', () => { if (run) setTimeout(() => start(from), 300); }); // as Docker does: the API ends itself after a restore
}
const stop = async () => { run = false; const c = child; await new Promise((r) => { c.once('exit', r); c.kill(); }); run = true; };
const up = async () => { for (let i = 0; i < 300; i++) { if (await fetch(`${API}/api/health`).then((r) => r.ok, () => false)) return; await sleep(100); } throw new Error('API does not start, see api.log'); };
let TOKEN = '';
const call = async (method, path, body) => {
  const r = await fetch(API + path, { method, headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }), t = await r.text();
  if (r.status >= 300) throw new Error(`${method} ${path}: HTTP ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
};
/** waits for the running job, over a restart too */
const done = async () => { for (let i = 0; i < 1200; i++) { const p = await call('GET', '/api/admin/backups').catch(() => null); if (p?.job?.doneAt) return p; await sleep(100); } throw new Error('the job does not end'); };
const restore = async (id, exact) => {
  await call('POST', `/api/admin/backups/${id}/preview`); const p = await done();
  await call('POST', `/api/admin/backups/${id}/restore`, { areas: ['catalog', 'products', 'prices', 'pages', 'settings'], exact, password: PASS }); const r = await done(); await sleep(1500); await up();
  return { preview: p.job.error || p.preview, error: r.job.error ?? null };
};
const cats = async () => new Map((await q('SELECT * FROM site_categories ORDER BY id')).map((c) => [c.id, c]));
const columns = async (t) => (await q(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY 1`, [t])).map((x) => x.c);

try {
  // ---- the older program: a site with a few products, a customer and an order, and its copy
  start(resolve(OLD)); await up();
  await q(`INSERT INTO admin_users (email, password_hash, role, name) VALUES ('boss@test', $1, 'admin', 'Boss')`, [await bcrypt.hash(PASS, 4)]);
  TOKEN = (await call('POST', '/api/auth/login', { email: 'boss@test', password: PASS })).token;
  await q(`INSERT INTO products (external_id, name, quantity, in_price_list, raw) SELECT 100 + n, 'Мышь Logitech M' || n, 5, true, '{"ЦенаПрайса": 9000}' FROM generate_series(1, 20) n`);
  const all = [...(await cats()).values()], leaf = all.filter((c) => c.parent_id && !all.some((x) => x.parent_id === c.id)), [A, B, C] = leaf;
  await q(`INSERT INTO product_site_categories (product_id, site_category_id, source) SELECT id, $1, 'manual' FROM products ON CONFLICT DO NOTHING`, [A.id]);
  const was = Object.fromEntries(await Promise.all(['site_categories', 'products'].map(async (t) => [t, await columns(t)])));
  const tables = async () => (await q(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`)).map((x) => x.t), tWas = await tables();
  await call('POST', '/api/admin/backups'); const p0 = await done(), copy = p0.items[0].id;
  is('the older program made a copy', p0.job.error ?? null, null);
  const rowsOf = async () => Object.fromEntries(await Promise.all(tWas.filter((t) => t !== 'migrations').map(async (t) => [t, (await q(`SELECT count(*)::int AS n, md5(string_agg(md5((SELECT string_agg(k || '=' || COALESCE(v, ''), '|' ORDER BY k)
    FROM jsonb_each_text(to_jsonb(x)) e(k, v) WHERE k = ANY($1))), '' ORDER BY to_jsonb(x)::text COLLATE "C")) AS h FROM "${t}" x`, [was[t] || await columns(t)]))[0]])));
  const names = async () => (await q('SELECT id, parent_id, slug, name_ru, sort FROM site_categories ORDER BY id')).map((x) => JSON.stringify(x)).join('\n');
  await stop(); const before = await rowsOf(), nBefore = await names();

  // ---- the update
  start(NEW); await up();
  const added = (await columns('site_categories')).filter((c) => !was.site_categories.includes(c)), tNew = (await tables()).filter((t) => !tWas.includes(t));
  console.log('     new with the update: tables', tNew.join(', ') || '-', '| columns of site_categories', added.join(', ') || '-', '| of products', (await columns('products')).filter((c) => !was.products.includes(c)).join(', ') || '-');
  const after = await rowsOf(), other = Object.keys(before).filter((t) => !['site_categories', 'login_log', 'app_settings'].includes(t) && JSON.stringify(before[t]) !== JSON.stringify(after[t]));
  is('the update leaves the other tables alone', other, []); is('and the categories as they were', await names() === nBefore);
  is('every table, column and setting is decided about', (await call('GET', '/api/admin/backups')).notCovered, []);
  if (!added.length) console.log('     (no new column of the categories: nothing more to check)');

  // ---- changes after the update
  if (tNew.includes('oa_items')) {
    await q(`INSERT INTO oa_items (product_id, lot_id, step) SELECT id, id, 'live' FROM products`);
    await q(`INSERT INTO app_settings (key, data) VALUES ('onlineajurd', '{"mode": "off", "was": "all"}')`);
  }
  const kept = async () => JSON.stringify([await q(`SELECT data FROM app_settings WHERE key = 'onlineajurd'`), ...(await Promise.all(tNew.map((t) => q(`SELECT to_jsonb(x) AS r FROM "${t}" x ORDER BY 1`))))]);
  const mark = async () => Object.fromEntries([...(await cats())].map(([id, c]) => [id, added.map((k) => c[k])])), text = (c) => (/^(text|character varying)$/.test(types[c]) ? 'made-by-hand' : null);
  const types = Object.fromEntries((await q(`SELECT column_name AS c, data_type AS t FROM information_schema.columns WHERE table_name = 'site_categories'`)).map((x) => [x.c, x.t]));
  const m0 = await mark();
  for (const k of added) if (text(k)) await q(`UPDATE site_categories SET ${k} = 'made-by-hand' WHERE id = $1`, [B.id]);
  await call('PATCH', `/api/admin/site-categories/${A.id}`, { nameRu: 'Переименована' });
  await call('DELETE', `/api/admin/site-categories/${C.id}`);
  const D = (await call('POST', '/api/admin/site-categories', { parentId: null, nameRu: 'Новый раздел', slug: 'new-section' })).id;
  for (const k of added) if (text(k)) await q(`UPDATE site_categories SET ${k} = 'made-by-hand' WHERE id = $1`, [D]);
  await sleep(6500); // the placement rules run a few seconds after a change of the catalog
  const k1 = await kept();

  // ---- the older copy comes back
  const r1 = await restore(copy, false), items = r1.preview.areas?.flatMap((a) => a.parts).find((x) => x.key === 'cats')?.items || r1.preview;
  is('the preview names the real changes and nothing else', items.map?.((x) => [x.what, x.id, x.fields]).sort((a, b) => a[1] - b[1]),
    [['change', A.id, ['name_ru']], ...(added.some(text) ? [['change', B.id, added.filter(text)]] : []), ['back', C.id, undefined], ['added', D, undefined]].sort((a, b) => a[1] - b[1]));
  is('restored', r1.error, null); const now = await cats(), m2 = await mark();
  is('the old name and the deleted category are back, the new one stays', [now.get(A.id).name_ru, now.get(C.id)?.slug, now.get(D)?.slug], [A.name_ru, C.slug, 'new-section']);
  is('the new columns are as right after the update, the deleted category included', Object.keys(m0).filter((id) => JSON.stringify(m0[id]) !== JSON.stringify(m2[id])), []);
  is('the category made later keeps its own', m2[D], added.map(text));
  is('the new tables and their setting are not touched', await kept() === k1);
  const r2 = await restore(copy, true); is('restored exactly', r2.error, null); const m3 = await mark();
  is('the new category is gone', D in m3, false); is('everything else keeps its value', Object.keys(m3).filter((id) => JSON.stringify(m3[id]) !== JSON.stringify(m2[id])), []);
  is('the products are in their category', (await q('SELECT count(*)::int AS n FROM product_site_categories WHERE site_category_id = $1', [A.id]))[0].n, 20);
  is('the API works', (await call('GET', '/api/shop/categories')).length > 0);
} catch (e) { bad++; console.log('FAIL', e.stack || e); } finally {
  await stop().catch(() => {}); await db.end(); log.end();
}
console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
