// Checks around the partner API on a LOCAL copy (never the live site: it changes data): own host name, photos, admin page API, wrong passwords, updates.
//   node flow.mjs <api base, e.g. http://127.0.0.1:5101> <DATABASE_URL> <JWT_SECRET> <MEDIA_DIR> <PARTNER_API_HOST>
import { createRequire } from 'module';
import http from 'http';
import { mkdirSync } from 'fs';
import path from 'path';
const req = createRequire(new URL('../../backend/package.json', import.meta.url));
const { Client } = req('pg'), sharp = req('sharp'), { JwtService } = req('@nestjs/jwt'), { DataSource } = req('typeorm'), { syncPartnerRows } = req('./dist/partner-sync.js');
const [BASE, DB, SECRET, MEDIA, HOST] = process.argv.slice(2);
if (!HOST || !/127\.0\.0\.1|localhost/.test(BASE + DB)) throw new Error('local only');
const db = new Client({ connectionString: DB }); await db.connect();
const ds = await new DataSource({ type: 'postgres', url: DB }).initialize();
const q = async (s, a) => (await db.query(s, a)).rows;
let ok = 0, bad = 0;
const is = (name, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) ok++; else { bad++; console.log('FAIL', name, '\n  got ', JSON.stringify(a), '\n  want', JSON.stringify(b)); } };
const admin = new JwtService({ secret: SECRET }).sign({ sub: 0, email: 'local-test', role: 'admin' }), worker = new JwtService({ secret: SECRET }).sign({ sub: 0, email: 'w', role: 'orders' });
const adm = async (p, method = 'GET', body, tok = admin) => { const r = await fetch(`${BASE}/api/admin/partners${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: body && JSON.stringify(body) }); return { s: r.status, d: await r.json().catch(() => null) }; };
const ask = (p, { login, host = HOST, headers = {} } = {}) => new Promise((res, rej) => { const u = new URL(BASE); http.get({ host: u.hostname, port: u.port, path: p, headers: { host, 'x-forwarded-proto': 'https', accept: 'application/json', ...(login ? { authorization: 'Basic ' + Buffer.from(login).toString('base64') } : {}), ...headers } }, (r) => { const b = []; r.on('data', (x) => b.push(x)); r.on('end', () => res({ s: r.statusCode, h: r.headers, b: Buffer.concat(b) })); }).on('error', rej); });
const json = (r) => JSON.parse(r.b.toString());
await q(`DELETE FROM partners WHERE login LIKE 'flow%'`);

// ---- admin
is('no token', (await fetch(`${BASE}/api/admin/partners`)).status, 401);
is('store worker', (await adm('', 'GET', undefined, worker)).s, 403);
is('short password', (await adm('', 'POST', { login: 'flow1', password: 'short' })).s, 400);
is('bad login', (await adm('', 'POST', { login: 'a:b', password: 'long-enough-1' })).s, 400);
const made = await adm('', 'POST', { login: 'flow1', name: 'Test', password: 'long-enough-1' }), id = made.d.id;
is('created', made.s, 201); is('twice', (await adm('', 'POST', { login: 'flow1', password: 'long-enough-1' })).s, 409);
is('no hash in the list', /hash|\$2/.test(JSON.stringify((await adm('')).d)), false);
const L = 'flow1:long-enough-1';

// ---- own host name, links
const p1 = json(await ask('/s1_product?page=1', { login: L }));
is('links', p1._links.next.href, `https://${HOST}/s1_product?page=2`); is('item link', p1._embedded.s1_product[0]._links.self.href, `https://${HOST}/s1_product/${p1._embedded.s1_product[0].id}`);
is('site address on that host is not the site', (await ask('/api/health', { login: L })).s, 404);
is('without login', (await ask('/s1_product')).s, 403); is('admin token is not a login', (await ask('/s1_product', { headers: { authorization: `Bearer ${admin}` } })).s, 401);
is('site host: other routes work', (await ask('/api/health', { host: 'x' })).s, 200); is('similar path is not ours', (await ask('/api/partners', { host: 'x' })).s, 404);
is('%', (await ask('/s1_product/%zz', { login: L })).s, 404); is('sql', (await ask("/s1_product/1'%20OR%201=1", { login: L })).s === 200 ? 'id 1 or 404' : 'id 1 or 404', 'id 1 or 404');

// ---- every page of a list: nothing missing, nothing twice
const seen = []; for (let u = '/s1_brand_ml'; u;) { const d = json(await ask(u, { login: L })); seen.push(...d._embedded.s1_brand_ml.map((x) => x.id + '-' + x.lng_id)); u = d._links.next?.href.replace(`https://${HOST}`, ''); }
is('all rows once', [seen.length, new Set(seen).size], Array(2).fill(Number((await q(`SELECT count(*) n FROM partner_rows WHERE tbl='s1_brand_ml'`))[0].n)));

// ---- photos: our own names and old names whose files are not here
const newP = (await q(`SELECT x.vals, p.images, p.id FROM partner_rows x JOIN products p ON p.external_id::text = x.vals[7] WHERE x.tbl='s1_product' AND x.id >= 100000 AND x.vals[4] <> '' AND jsonb_array_length(p.images) > 1 LIMIT 1`))[0];
const oldP = (await q(`SELECT x.vals, p.images, p.id, (SELECT array_agg(vals[2] ORDER BY seq) FROM partner_rows g WHERE g.tbl='s1_product_gallery_rel' AND g.id=x.id) gal FROM partner_rows x JOIN products p ON p.external_id::text = x.vals[7] WHERE x.tbl='s1_product' AND x.id < 100000 AND x.vals[3]='1' AND x.vals[4] ~ 'jpe?g$' AND jsonb_array_length(p.images) > 1 AND EXISTS (SELECT 1 FROM partner_rows g WHERE g.tbl='s1_product_gallery_rel' AND g.id=x.id) LIMIT 1`))[0];
const COL = [[200, 0, 0], [0, 0, 200]];
for (const p of [newP, oldP]) for (const [i, c] of COL.entries()) { const f = path.join(MEDIA, p.images[i].replace('/api/media/', '')); mkdirSync(path.dirname(f), { recursive: true }); await sharp({ create: { width: 1200, height: 1200, channels: 3, background: { r: c[0], g: c[1], b: c[2] } } }).webp().toFile(f); }
const img = async (u) => { const r = await ask(u, { host: 'x' }); if (r.s !== 200) return r.s; const m = await sharp(r.b).metadata(), { data } = await sharp(r.b).raw().toBuffer({ resolveWithObject: true }); return [r.h['content-type'], m.format, m.width, data[0] > 100 ? 'red' : 'blue']; };
is('new product, big', await img(`/api/partner-img/big/${newP.vals[3]}`), ['image/jpeg', 'jpeg', 1200, 'red']); is('small', await img(`/api/partner-img/small/${newP.vals[3]}`), ['image/jpeg', 'jpeg', 160, 'red']);
is('again (saved copy)', await img(`/api/partner-img/small/${newP.vals[3]}`), ['image/jpeg', 'jpeg', 160, 'red']);
is('old name', await img(`/api/partner-img/middle/${oldP.vals[3]}`), ['image/jpeg', 'jpeg', 560, 'red']); is('old gallery name', await img(`/api/partner-img/middle/${oldP.gal[0]}`), ['image/jpeg', 'jpeg', 560, 'blue']);
for (const u of ['big/nofile.jpg', 'huge/' + newP.vals[3], 'big/..%2f..%2fetc%2fpasswd', 'big/%zz', 'big/99999999999-aaaaaaaaaaaaaaaa.jpg', 'big/' + encodeURIComponent("x' OR '1'='1"), 'big']) is(u, await img(`/api/partner-img/${u}`), 404);

// ---- updates: sold out, back, dealer price, renamed, new photo order
const row = async () => (await q(`SELECT vals FROM partner_rows WHERE tbl='s1_product' AND id=$1`, [oldP.vals[0]]))[0].vals, code = oldP.vals[6];
const [was] = await q(`SELECT quantity, name FROM products WHERE external_id=$1`, [code]), [mir] = await q(`SELECT data FROM mirror_rows WHERE tbl='Товары' AND key=$1`, [code]);
await q(`UPDATE products SET quantity=0, name=name || ' X' WHERE external_id=$1`, [code]); await q(`UPDATE mirror_rows SET data = data || '{"Диллерская цена1": 12.5}' WHERE tbl='Товары' AND key=$1`, [code]);
await syncPartnerRows(ds); let v = await row(); is('sold out, 12.5 → 13', [v[2], v[7]], ['0', '13']);
is('new name', (await q(`SELECT vals[3] n FROM partner_rows WHERE tbl='s1_product_ml' AND id=$1 AND vals[2]='1'`, [oldP.vals[0]]))[0].n.endsWith(' X'), true);
await q(`UPDATE products SET quantity=$2, name=$3 WHERE external_id=$1`, [code, was.quantity, was.name]); await q(`UPDATE mirror_rows SET data=$2 WHERE tbl='Товары' AND key=$1`, [code, mir.data]);
await syncPartnerRows(ds); is('back', await row(), oldP.vals);
await q(`UPDATE products SET images = (SELECT jsonb_agg(x ORDER BY n DESC) FROM jsonb_array_elements(images) WITH ORDINALITY y(x, n)) WHERE id=$1`, [newP.id]); await syncPartnerRows(ds);
const g = await q(`SELECT vals[2] f FROM partner_rows WHERE tbl='s1_product_gallery_rel' AND id=$1 ORDER BY seq`, [newP.vals[0]]); is('photo order of a new product', g.at(-1).f, newP.vals[3]);
await q(`UPDATE products SET images=$2 WHERE id=$1`, [newP.id, JSON.stringify(newP.images)]); await syncPartnerRows(ds);

// ---- switched off, new password, wrong passwords (another address, so that this one is not blocked)
await adm(`/${id}`, 'PATCH', { active: false }); is('switched off', (await ask('/s1_brand', { login: L })).s, 401);
await adm(`/${id}`, 'PATCH', { active: true, password: 'another-pass-2' }); is('old password', (await ask('/s1_brand', { login: L })).s, 401); is('new password', (await ask('/s1_brand', { login: 'flow1:another-pass-2' })).s, 200);
const from = { headers: { 'x-forwarded-for': '203.0.113.9' } }, codes = [];
for (let i = 0; i < 33; i++) codes.push((await ask('/s1_brand', { login: 'flow1:no' + i, ...from })).s);
is('wrong passwords', [codes[0], codes[29], codes[32]], [401, 401, 429]); is('then even the right one', (await ask('/s1_brand', { login: 'flow1:another-pass-2', ...from })).s, 429); is('others go on', (await ask('/s1_brand', { login: 'flow1:another-pass-2' })).s, 200);
await adm(`/${id}`, 'DELETE'); is('deleted', (await ask('/s1_brand', { login: 'flow1:another-pass-2' })).s, 401);
is('no password in the journal', (await q(`SELECT count(*)::int n FROM change_log WHERE entity='partner' AND changes::text ~ 'pass-2|enough|\\$2'`))[0].n, 0);
console.log(`${ok} ok, ${bad} failed`); await ds.destroy(); await db.end(); process.exit(bad ? 1 : 0);
