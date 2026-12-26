// Backup / restore checks with the real API on a real PostgreSQL 17 (never the live one). See README.md here.
// usage: node drive.mjs <postgres url of a site database = template> <folder with pg_dump, pg_restore> <empty work folder>
// The template is only read: the test works on its own copy of it. Runs backend/dist (npm run build first).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createWriteStream, mkdirSync } from 'node:fs';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [,, TPL, BIN, WORK] = process.argv, BACK = fileURLToPath(new URL('../../backend/', import.meta.url));
const req = createRequire(join(BACK, 'package.json')), { Pool } = req('pg'), bcrypt = req('bcryptjs'), sharp = req('sharp'), jwt = req('jsonwebtoken');
const PORT = 3900 + (process.pid % 90), API = `http://127.0.0.1:${PORT}`, u = new URL(TPL), DB = `led_bt_${process.pid}`;
const at = (db) => { const x = new URL(TPL); x.pathname = `/${db}`; return x.href; };
const root = new Pool({ connectionString: at('postgres'), max: 1 });
let good = 0, bad = 0; const t0 = Date.now();
const is = (name, got, want = true) => {
  const a = JSON.stringify(got), b = JSON.stringify(want), ok = a === b; ok ? good++ : bad++;
  console.log(ok ? 'ok  ' : 'FAIL', `${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s`, name, ok ? '' : `\n     got  ${a?.slice(0, 700)}\n     want ${b?.slice(0, 700)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- the site: own database, own folders, an API that starts again after it ends (as Docker does)
mkdirSync(join(WORK, 'backups'), { recursive: true }); mkdirSync(join(WORK, 'media'), { recursive: true });
await root.query(`CREATE DATABASE ${DB} TEMPLATE "${u.pathname.slice(1)}"`);
const db = new Pool({ connectionString: at(DB), max: 4 }); db.on('error', () => {});
await db.query(`UPDATE app_settings SET data = data || '{"token":"","enabled":false}' WHERE key IN ('telegram', 'admin_alerts')`); // a copy of the live database knows the real bots
const q = async (s, a = []) => (await db.query(s, a)).rows;
const one = async (s, a) => (await q(s, a))[0];
let child, starts = 0, stopping = false;
const log = createWriteStream(join(WORK, 'api.log'));
const env = { ...process.env, DATABASE_URL: at(DB), JWT_SECRET: 'test-secret', SYNC_API_KEY: 'k'.repeat(40), PORT: String(PORT), MEDIA_DIR: join(WORK, 'media'), BACKUP_DIR: join(WORK, 'backups'), PG_BIN: BIN,
  AI_PHOTOS: 'off', AI_CATEGORIES: 'off', AI_COMPAT: 'off', AI_NAMES: 'off', NODE_ENV: 'test', ADMIN_EMAIL: '', ADMIN_PASSWORD: '' };
function run() {
  starts++;
  child = spawn(process.execPath, ['dist/main.js'], { cwd: BACK, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  child.on('exit', (code) => { log.write(`\n--- exit ${code}\n`); if (!stopping) setTimeout(run, 300); });
}
const up = async () => { for (let i = 0; i < 300; i++) { if (await fetch(`${API}/api/health`).then((r) => r.ok, () => false)) return; await sleep(100); } throw new Error('API does not start, see api.log'); };
async function end() {
  stopping = true; child?.kill(); await sleep(300); await db.end();
  for (const d of [DB, `${DB}_check`, `${DB}_restore`]) await root.query(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`);
  await root.end(); log.end();
  console.log(`\n${good} ok, ${bad} failed, ${Math.round((Date.now() - t0) / 1000)} s`); process.exit(bad ? 1 : 0);
}

let TOKEN = '';
const call = async (method, path, body, headers = { authorization: `Bearer ${TOKEN}` }) => {
  const form = body instanceof FormData;
  const r = await fetch(API + path, { method, headers: { ...headers, ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? body : body && JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* text */ }
  return { s: r.status, j };
};
const get = (p) => call('GET', p), post = (p, b) => call('POST', p, b ?? {}), put = (p, b) => call('PUT', p, b), patch = (p, b) => call('PATCH', p, b), del = (p) => call('DELETE', p);
const must = async (p) => { const r = await p; if (r.s >= 300) throw new Error(`HTTP ${r.s} ${JSON.stringify(r.j)}`); return r.j; };
const page = async () => (await get('/api/admin/backups')).j;
/** waits for the running job, over a restart too */
async function done() {
  for (let i = 0; i < 1200; i++) { const p = await page().catch(() => null); if (p?.job?.doneAt) return p; await sleep(100); }
  throw new Error('the job does not end');
}
const sync = (what, b) => call('POST', `/api/sync/${what}`, b, { 'x-api-key': 'k'.repeat(40) });
const PASS = 'Right-Password-1';

async function people() { await q(`INSERT INTO admin_users (email, password_hash, role, name) VALUES ('boss@test', $1, 'admin', 'Boss'), ('worker@test', $1, 'orders', 'Worker')`, [await bcrypt.hash(PASS, 4)]); }
async function main() {
run(); await up(); await people();
TOKEN = (await call('POST', '/api/auth/login', { email: 'boss@test', password: PASS }, {})).j.token;

// ---------------------------------------------------------------- what the site looks like: one JSON text per thing
const WEB = 'images, web_description, seo_title, seo_description, web, spec_edit, is_visible, slug, warranty, old_price, special_price, own_discount, promo_from, promo_to, site_cats_manual';
const rows = async (s) => Object.fromEntries((await q(s)).map((r) => [r.k, JSON.stringify(r.v)]));
const snap = async () => ({
  cats: await rows(`SELECT id AS k, to_jsonb(t) - 'created_at' - 'updated_at' AS v FROM site_categories t ORDER BY id`),
  icons: await rows(`SELECT key AS k, to_jsonb(t) - 'id' - 'created_at' - 'updated_at' AS v FROM site_icons t ORDER BY key`),
  placed: await rows(`SELECT product_id AS k, jsonb_agg(jsonb_build_array(site_category_id, source) ORDER BY site_category_id) AS v FROM product_site_categories GROUP BY 1 ORDER BY 1`),
  products: await rows(`SELECT id AS k, to_jsonb(t) - 'id' AS v FROM (SELECT id, ${WEB} FROM products) t ORDER BY id`),
  names: await rows(`SELECT product_id AS k, name AS v FROM (SELECT product_id, to_jsonb(name) AS name FROM product_names_en WHERE by = 'admin') t ORDER BY 1`),
  discounts: await rows(`SELECT id AS k, to_jsonb(t) - 'created_at' - 'updated_at' - 'updated_by' AS v FROM discounts t ORDER BY id`),
  blocks: await rows(`SELECT key AS k, data AS v FROM site_blocks ORDER BY key`),
  settings: await rows(`SELECT key AS k, data AS v FROM app_settings WHERE key IN ('placement', 'photo_auto', 'photo_shops', 'deal', 'compat_auto', 'specs') ORDER BY key`),
});
/** everything the restore must not touch */
const untouched = async () => (await one(`SELECT
  (SELECT md5(string_agg(md5(to_jsonb(t)::text), '' ORDER BY id)) FROM (SELECT id, external_id, barcode, category_external_id, name, brand, unit, price, currency_external_id, quantity, in_price_list, discontinued, note, weight, raw, deleted_at, synced_at, held, created_at FROM products) t) AS access,
  (SELECT md5(string_agg(md5(to_jsonb(t)::text), '' ORDER BY id)) FROM customers t) AS customers, (SELECT md5(string_agg(md5(to_jsonb(t)::text), '' ORDER BY id)) FROM customer_orders t) AS orders,
  (SELECT md5(string_agg(md5(to_jsonb(t)::text), '' ORDER BY id)) FROM customer_order_items t) AS items, (SELECT md5(string_agg(md5(to_jsonb(t)::text), '' ORDER BY id)) FROM admin_users t) AS staff,
  (SELECT md5(data::text) FROM app_settings WHERE key = 'telegram') AS telegram, (SELECT count(*) FROM mirror_rows) AS mirror`));
const diff = (a, b) => Object.fromEntries(Object.keys(a).map((t) => [t, [...new Set([...Object.keys(a[t]), ...Object.keys(b[t])])].filter((k) => a[t][k] !== b[t][k])]).filter(([, v]) => v.length));
const counts = (p) => Object.fromEntries(p.preview.areas.flatMap((a) => a.parts.filter((x) => x.n || x.added).map((x) => [`${a.key}.${x.key}`, [x.n, x.added]])));
const photo = async (seed) => { // a picture nobody else has
  const px = Buffer.alloc(400 * 400 * 3, 255); for (let y = 120; y < 280; y++) for (let x = 100; x < 300; x++) for (let c = 0; c < 3; c++) px[(y * 400 + x) * 3 + c] = (x * (seed + 3) + y * (c + 5) * seed) & 200;
  return sharp(px, { raw: { width: 400, height: 400, channels: 3 } }).png().toBuffer();
};
const upload = async (id, seed) => { const f = new FormData(); f.append('file', new Blob([await photo(seed)], { type: 'image/png' }), `${seed}.png`); return (await must(post(`/api/admin/products/${id}/images/upload`, f))).images; };
const file = (url) => join(WORK, 'media', url.replace('/api/media/', ''));
const there = (f) => stat(f).then(() => true, () => false);

// ---------------------------------------------------------------- who may
is('no token', (await call('GET', '/api/admin/backups', null, {})).s, 401);
const worker = (await call('POST', '/api/auth/login', { email: 'worker@test', password: PASS }, {})).j.token;
is('store worker', [(await call('GET', '/api/admin/backups', null, { authorization: `Bearer ${worker}` })).s, (await call('POST', '/api/admin/backups', {}, { authorization: `Bearer ${worker}` })).s], [403, 403]);
const customer = jwt.sign({ sub: 1, kind: 'customer', tv: 0 }, 'test-secret'); is('customer token', (await call('GET', '/api/admin/backups', null, { authorization: `Bearer ${customer}` })).s, 401);
let p = await page(); is('empty list', [p.items.length, p.job, p.problem], [0, null, null]); is('every table, column and setting is decided about', p.notCovered, []);

// ---------------------------------------------------------------- the site before the copy
const T = await q(`SELECT id, external_id AS code, name, price::float AS price, quantity::float AS qty, raw, category_external_id AS cat, currency_external_id AS cur FROM products p
  WHERE deleted_at IS NULL AND quantity > 2 AND in_price_list AND NOT discontinued AND is_visible ORDER BY id DESC LIMIT 14`);
if (T.length < 14) throw new Error('the template needs 14 products in stock');
const full = Object.fromEntries(['desc', 'title', 'meta'].map((x) => [x, { hy: 'h', ru: 'r', en: 'e' }])); // nothing left for the SEO text timer to fill in while the test runs
await q(`UPDATE products SET images = '[]', web = $2, spec_edit = '{}', web_description = NULL, seo_title = NULL, seo_description = NULL, slug = NULL, warranty = NULL, old_price = NULL, special_price = NULL,
  own_discount = NULL, promo_from = NULL, promo_to = NULL WHERE id = ANY($1)`, [T.map((x) => x.id), full]);
const [a, b, c, d, e, f, g, h, i, j, k, l, m, n] = T;
await q(`UPDATE products SET web = '{}', quantity = 0 WHERE id = ANY($1)`, [[d.id, j.id]]); // the texts of these two are compared: out of stock, so the timer leaves them empty
await must(post('/api/admin/discounts', { name: 'one', brands: ['Logitech'], pct: 5, active: true })); await must(post('/api/admin/discounts', { name: 'two', codes: [a.code], pct: 7, active: true }));
const [R1, R2] = (await q('SELECT id FROM discounts ORDER BY id')).map((x) => x.id);
const [a1] = await upload(a.id, 1), a2 = (await upload(a.id, 2))[1], [b1] = await upload(b.id, 3), [c1] = await upload(c.id, 4);
await must(patch(`/api/admin/products/${d.id}/web`, { web: { desc: { ru: 'Описание D', hy: 'Նկարագրություն' }, title: { ru: 'Титул' } }, specEdit: { ram: '16 GB', screen: '' }, slug: 'slug-d', warranty: 12 }));
await must(patch(`/api/admin/products/${e.id}/web`, { specialPrice: 5000, promoFrom: '2026-01-01', promoTo: '2099-01-01', oldPrice: 9000, nameEn: 'Hand made name' }));
await must(patch(`/api/admin/products/${f.id}/web`, { isVisible: false, slug: 'slug-f' })); await must(patch(`/api/admin/products/${m.id}/web`, { slug: 'slug-m' }));
// a section with groups and items, one group to rename, one leaf to move
const secs = await q(`SELECT s.id, s.slug, (SELECT count(*)::int FROM site_categories g WHERE g.parent_id = s.id) AS n FROM site_categories s WHERE parent_id IS NULL ORDER BY n DESC, id`);
const S = secs[0], S2 = secs[1], [G] = await q('SELECT id, slug, name_ru FROM site_categories WHERE parent_id = $1 ORDER BY sort LIMIT 1', [S2.id]);
const [Gx] = await q('SELECT id FROM site_categories WHERE parent_id = $1 ORDER BY sort LIMIT 1', [S.id]);
await must(post('/api/admin/product-categories/assign', { ids: [g.id], cats: [Gx.id] }));
await must(put('/api/admin/site-blocks/credit', { on: true, rate: 1.25, months: 36, min: 30000 }));
await sleep(6500); // the placement rules run a few seconds after a change of the catalog

// ---------------------------------------------------------------- the copy
is('the button', (await post('/api/admin/backups')).s, 201); is('a second job at the same time', (await post('/api/admin/backups')).s, 409);
p = await done(); const C1 = p.items[0], before = await snap();
is('copy made', [p.job.error ?? null, p.items.length, C1.kind, C1.by, C1.photos], [null, 1, 'manual', 'boss@test', { files: 4, missing: C1.photos.missing }]);
is('no personal data and no hash of the file in the answer', Object.keys(C1).sort(), ['at', 'by', 'bytes', 'id', 'info', 'kind', 'photos', 'sec']);
is('the temporary database is gone', (await q(`SELECT datname FROM pg_database WHERE datname LIKE $1`, [`${DB}\\_%`])).length, 0);
is('nothing left over in the folder', (await readdir(join(WORK, 'backups'))).sort(), [`${C1.id}.dump`, `${C1.id}.json`, 'photos']);
await must(post(`/api/admin/backups/${C1.id}/preview`)); p = await done();
is('nothing has changed yet: the comparison is empty', [p.job.error ?? null, counts(p), p.preview.kept.orders], [null, {}, { newer: 0, gone: 0 }]);
await must(del('/api/admin/backups/preview')); is('closed: database gone', [(await page()).preview, (await q(`SELECT 1 FROM pg_database WHERE datname = $1`, [`${DB}_restore`])).length], [null, 0]);

// ---------------------------------------------------------------- a bad day: things are deleted and changed, new ones are made, the shop goes on
const paths = async () => Object.fromEntries((await q(`WITH RECURSIVE t AS (SELECT id, '/' || slug AS p FROM site_categories WHERE parent_id IS NULL UNION ALL SELECT s.id, t.p || '/' || s.slug FROM site_categories s JOIN t ON s.parent_id = t.id) SELECT * FROM t`)).map((x) => [x.id, x.p]));
const P0 = await paths();
await must(patch(`/api/admin/site-categories/${G.id}`, { nameRu: 'Переименована', name_ru: 'Переименована', slug: 'renamed-group' }));
const NEW1 = (await must(post('/api/admin/site-categories', { parentId: null, name_ru: 'Новый раздел', nameRu: 'Новый раздел', slug: 'new-section' }))).id;
const NEW2 = (await must(post('/api/admin/site-categories', { parentId: S2.id, name_ru: 'Новая группа', nameRu: 'Новая группа', slug: G.slug }))).id; // takes the address the renamed group had
await must(del(`/api/admin/site-categories/${S.id}`)); // the biggest section with everything inside
await must(post('/api/admin/product-categories/assign', { ids: [h.id], cats: [NEW1, NEW2] }));
await must(put(`/api/admin/products/${a.id}/images`, { images: [a2] })); await must(del(`/api/admin/products/${b.id}/images`)); // the files are deleted at once
const c2 = (await upload(c.id, 5))[1], [i1] = await upload(i.id, 6);
is('deleted photo is gone from the disk', [await there(file(a1)), await there(file(b1)), await there(file(a2))], [false, false, true]);
await must(patch(`/api/admin/products/${d.id}/web`, { web: { desc: { ru: 'Испорчено' }, meta: { ru: 'Новое мета' } }, specEdit: { ram: '8 GB', color: 'Black' }, slug: '', warranty: null }));
await must(patch(`/api/admin/products/${e.id}/web`, { specialPrice: null, promoFrom: '2026-12-01', promoTo: '2026-12-31', oldPrice: null, nameEn: '' }));
await must(patch(`/api/admin/products/${f.id}/web`, { isVisible: true, slug: '' })); await must(patch(`/api/admin/products/${j.id}/web`, { slug: 'slug-f', web: { desc: { ru: 'Новый текст J' } } })); // J took the address of F
await must(del(`/api/admin/discounts/${R1}`)); await must(patch(`/api/admin/discounts/${R2}`, { pct: 50 })); await must(post('/api/admin/discounts', { name: 'three', codes: [k.code], pct: 3 }));
await must(put('/api/admin/site-blocks/credit', { on: false, rate: 9, months: 3, min: 1 })); await must(post('/api/admin/product-categories/switches', { ai: false }));
const row = (x, o) => ({ externalId: x.code, name: x.name, price: x.price, quantity: x.qty, raw: x.raw, categoryExternalId: x.cat, currencyExternalId: x.cur, inPriceList: true, ...o });
is('Access: new stock and price, a new product, a deleted one', (await sync('products', { upserts: [row(k, { quantity: 77, price: 1.5 }), row(l, { name: `${l.name} v2` }), { ...row(k), externalId: 990001, name: 'Новый товар' }], deletes: [n.code] })).s, 201);
const ord = await call('POST', '/api/shop/orders', { kind: 'checkout', lang: 'ru', items: [{ code: m.code, q: 1 }], name: 'Test Person', phone: '+37491123456', ship: 'pick', pay: 'card' }, { 'x-forwarded-for': '10.0.0.1' }); is('an order after the copy', ord.s, 201);
is('a customer after the copy', (await call('POST', '/api/shop/register', { phone: '+37491765432', password: 'secret-1' }, { 'x-forwarded-for': '10.0.0.2' })).s, 201);
await sleep(6500);
const damaged = await snap(), keepNow = await untouched();

// ---------------------------------------------------------------- the preview
await must(post(`/api/admin/backups/${C1.id}/preview`)); p = await done(); const n1 = counts(p), part = (x) => p.preview.areas.flatMap((y) => y.parts.map((z) => [`${y.key}.${z.key}`, z])).find(([y]) => y === x)[1];
const lostCats = Object.keys(before.cats).filter((x) => !damaged.cats[x]).length;
is('preview: categories', n1['catalog.cats'], [lostCats + 1, 2]); is('preview: photos', n1['products.photos'], [2, 2]);
is('preview: the rest', [n1['products.texts'], n1['products.features'], n1['products.other'], n1['products.names'], n1['prices.discounts'], n1['prices.promo'], n1['pages.credit'], n1['settings.placement']], [[1, 2], [1, 1], [2, 1], [1, 0], [2, 1], [1, 0], [1, 0], [1, 0]]);
is('preview: photos come from the archive', p.preview.photos.back, 2);
is('preview: orders and customers made since', p.preview.kept, { orders: { newer: 1, gone: 0 }, customers: { newer: 1, gone: 0 } });
is('preview: a renamed category', part('catalog.cats').items.find((x) => x.id === G.id), { name: G.name_ru, id: G.id, fields: ['slug', 'name_ru'], what: 'change' });
is('looking changes nothing', [diff(damaged, await snap()), JSON.stringify(await untouched()) === JSON.stringify(keepNow)], [{}, true]);

// ---------------------------------------------------------------- the password
const all = ['catalog', 'products', 'prices', 'pages', 'settings'], R = `/api/admin/backups/${C1.id}/restore`;
is('nothing ticked', (await post(R, { areas: [], password: PASS })).s, 400); is('wrong password', (await post(R, { areas: all, password: 'x' })).s, 403); is('no password', (await post(R, { areas: all })).s, 403);
is('unknown copy', (await post('/api/admin/backups/led-20200101-000000-manual/restore', { areas: all, password: PASS })).s, 404); is('path tricks', (await post('/api/admin/backups/..%2f..%2fetc/restore', { areas: all, password: PASS })).s, 404);
is('a token without a person (maintenance) cannot restore', (await call('POST', R, { areas: all, password: '' }, { authorization: `Bearer ${jwt.sign({ sub: 0, email: 'x', role: 'admin' }, 'test-secret')}` })).s, 403);

// ---------------------------------------------------------------- restore, added things stay; Access keeps sending meanwhile
let sent = 0, refused = 0, lastQty = 0, go = true;
const agent = (async () => { while (go) { const quantity = ++lastQty; const r = await sync('products', { upserts: [row(k, { quantity, price: 1.5 })] }).catch(() => null); if (r?.s === 201) sent++; else { refused++; if (r) is('sync answer', r.s, 201); lastQty--; } await sleep(30); } })();
const s0 = starts; is('restore starts', (await post(R, { areas: all, password: PASS })).s, 201); is('nothing else meanwhile', [(await post('/api/admin/backups')).s, (await post(R, { areas: all, password: PASS })).s], [409, 409]);
p = await done(); go = false; await agent;
is('restored', [p.job.error ?? null, p.job.type, p.job.result?.photosBack, p.job.result?.photosLost, p.job.result?.slugs], [null, 'restore', 2, 0, 1]); is('the API has started again', starts - s0, 1);
is('Access went on during the restore', [sent > 20, (await one('SELECT quantity::int AS q FROM products WHERE id = $1', [k.id])).q], [true, lastQty]); console.log(`     sync batches: ${sent}, refused during the restart: ${refused}`);
let now = await snap(), x = diff(before, now);
is('categories as in the copy + the two new ones', x.cats, [String(NEW1), String(NEW2)].sort((y, z) => y - z)); is('the new group got a free address', JSON.parse(now.cats[NEW2]).slug, `${G.slug}-2`);
is('placement: only the products put into the new categories differ', x.placed, [String(h.id)]); is('… they are in both', JSON.parse(now.placed[h.id]).map((y) => y[0]).filter((y) => y === NEW1 || y === NEW2).length, 2);
is('products that differ from the copy', x.products?.map(Number).sort((y, z) => y - z), [c, d, f, h, i, j].map((y) => y.id).concat((await one('SELECT id FROM products WHERE external_id = 990001')).id).sort((y, z) => y - z));
const P = (y) => JSON.parse(now.products[y.id]);
is('photos: both back in order; the added one stays', [P(a).images, P(b).images, P(c).images, P(i).images], [[a1, a2], [b1], [c1, c2], [i1]]);
is('photo files open on the site', await Promise.all([a1, b1, c1, c2, i1].map(async (y) => (await fetch(API + y)).status)), [200, 200, 200, 200, 200]);
is('texts: the copy wins, what was empty in it stays', P(d).web, { desc: { hy: 'Նկարագրություն', ru: 'Описание D' }, meta: { ru: 'Новое мета' }, title: { ru: 'Титул' } });
is('specs, address, warranty', [P(d).spec_edit, P(d).slug, P(d).warranty], [{ ram: '16 GB', color: 'Black', screen: '' }, 'slug-d', 12]);
is('hidden again, its address belongs to another product now', [P(f).is_visible, P(f).slug, P(j).slug], [false, null, 'slug-f']);
is('special price with its own dates', [P(e).special_price, P(e).promo_from, P(e).promo_to, P(e).old_price], [5000, '2026-01-01', '2099-01-01', 9000]); is('hand-made English name', now.names[e.id], '"Hand made name"');
is('… and it is the price in force', (await one('SELECT special_now::int AS s FROM products WHERE id = $1', [e.id])).s, 5000);
is('discount rules', [x.discounts.length, JSON.parse(now.discounts[R2]).pct, !!now.discounts[R1]], [1, 7, true]); is('pages, settings', [x.blocks ?? null, x.settings ?? null], [null, null]);
const after = await untouched(); is('orders, customers, staff, Telegram are not touched', [after.orders, after.customers, after.items, after.staff, after.telegram, after.mirror], [keepNow.orders, keepNow.customers, keepNow.items, keepNow.staff, keepNow.telegram, keepNow.mirror]);
is('Access data are of today', await one('SELECT name, price::float AS price FROM products WHERE id = $1', [l.id]), { name: `${l.name} v2`, price: l.price }); is('… a product deleted in Access stays deleted', (await one('SELECT deleted_at IS NOT NULL AS x FROM products WHERE id = $1', [n.id])).x);
const go2 = async (y) => (await fetch(`${API}/api/shop/resolve?path=${encodeURIComponent(y)}`).then((r) => r.json())).to ?? null;
is('addresses: used in between → the restored ones', [await go2(`/${S2.slug}/renamed-group`), await go2(`/${S2.slug}/${G.slug}`), (await q('SELECT 1 FROM url_redirects WHERE from_path = ANY($1)', [Object.values(await paths())])).length], [P0[G.id], null, 0]);
is('a new category can be made (free number)', (await post('/api/admin/site-categories', { parentId: null, name_ru: 'Ещё', nameRu: 'Ещё', slug: 'one-more' })).s, 201); await must(del(`/api/admin/site-categories/${(await one(`SELECT id FROM site_categories WHERE slug = 'one-more'`)).id}`));
is('journal: the restore and every product', [(await q(`SELECT name FROM change_log WHERE entity = 'backup'`)).map((y) => y.name), (await q(`SELECT DISTINCT external_id FROM change_log WHERE entity = 'product_web' AND action = 'restored'`)).length], [[C1.id], 5]);
is('list: the copy made just before', [p.items.length, p.items[0].kind, p.events[0].type, p.events[0].undo], [2, 'before', 'restored', p.items[0].id]); const U = p.items[0].id;

// ---------------------------------------------------------------- undo = back to exactly the moment before
await must(post(`/api/admin/backups/${U}/preview`)); await done();
is('undo starts', (await post(`/api/admin/backups/${U}/restore`, { areas: all, exact: true, password: PASS })).s, 201); p = await done(); is('undo', [p.job.error ?? null, p.job.result?.exact], [null, true]);
await sleep(200); now = await snap(); x = diff(damaged, now); is('everything is as it was before the restore', x, {}); is('photos of that moment', (await fetch(API + i1)).status, 200);

// ---------------------------------------------------------------- only one area
await must(post(R, { areas: ['prices'], password: PASS })); p = await done(); now = await snap(); is('only prices', [p.job.error ?? null, Object.keys(diff(damaged, now))], [null, ['products', 'discounts']]);
is('… of one product', diff(damaged, now).products, [String(e.id)]);

// ---------------------------------------------------------------- broken things
const D = join(WORK, 'backups', `${C1.id}.dump`), whole = await readFile(D), cut = Buffer.from(whole); cut[cut.length >> 1] ^= 255; await writeFile(D, cut); const s1 = await snap();
await must(post(`/api/admin/backups/${C1.id}/preview`)); p = await done(); is('damaged file: refused', [/damaged/.test(p.job.error), p.preview], [true, null]);
await must(post(R, { areas: all, password: PASS })); p = await done(); is('… also at restore, nothing changed', [/damaged/.test(p.job.error), diff(s1, await snap()), p.events[0].what], [true, {}, 'restore']);
await writeFile(D, whole.subarray(0, 1000)); is('cut file: not in the list', (await page()).items.some((y) => y.id === C1.id), false); await writeFile(D, whole);
await rm(join(WORK, 'backups', 'photos'), { recursive: true }); await rm(file(a1), { force: true }); await rm(file(b1), { force: true });
await must(post(R, { areas: ['products'], password: PASS })); p = await done(); is('photos lost everywhere: left out, said so', [p.job.error ?? null, p.job.result?.photosLost, JSON.parse((await snap()).products[b.id]).images, JSON.parse((await snap()).products[a.id]).images], [null, 2, [], [a2]]);
await q(`INSERT INTO migrations (timestamp, name) VALUES (9999999999999, 'Future9999999999999')`); await must(post('/api/admin/backups')); p = await done(); const F = p.items[0].id; await q(`DELETE FROM migrations WHERE timestamp = 9999999999999`);
await must(post(`/api/admin/backups/${F}/preview`)); p = await done(); is('copy of a newer version: refused', /newer version/.test(p.job.error), true);
for (let y = 0; y < 5; y++) await post(R, { areas: all, password: 'x' }); is('5 wrong passwords: wait', (await post(R, { areas: all, password: PASS })).s, 429);
}
try { await main(); } catch (err) { bad++; console.log('FAIL', err); } finally { await end(); }
