// The real LED API (backend/dist, run "npm run build" first) on a throw-away PostgreSQL 17 with the whole catalog of the live site: the other half of
// oa-server.mjs. The catalog = answers of the public API saved as files: full.json {code: product}, prodcat.json {code: [category paths]}, cats.json (tree).
//   node led-server.mjs <work folder> <api port> <db port> <life seconds> <folder with the three files> <folder with products/<id>/<photo>>
// Control door on <db port + 1>: POST /sql {q, a} | /start {VARIABLE: value} (a new API process with these variables) | /kill (stops it the hard way,
// the database stays) | GET /info | /log (what the API printed since the last call) | /tg (messages to Telegram since the last call) | /stop
import { spawn } from 'node:child_process'; import { createRequire } from 'node:module'; import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
const [,, WORK, PORT, DBP, LIFE, DATA, MEDIA] = process.argv, EPG = process.env.EPG || 'D:/Temp/led-scratch/epg', BACK = path.resolve(import.meta.dirname, '../../backend');
const breq = createRequire(BACK + '/package.json'), ereq = createRequire(EPG + '/package.json'), t0 = Date.now(), say = (...x) => console.log(((Date.now() - t0) / 1000).toFixed(1), ...x);
const url = `postgres://postgres:postgres@127.0.0.1:${DBP}/postgres`, TG = `${WORK}/telegram-${DBP}.txt`, wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(WORK, { recursive: true }); for (const f of [TG, TG + '.down', TG + '.blocked']) fs.rmSync(f, { force: true });
const { default: EP } = await import('file:///' + path.dirname(ereq.resolve('embedded-postgres')).replaceAll('\\', '/') + '/index.js');
const pg = new EP({ databaseDir: `${WORK}/ledpg-${Date.now()}`, user: 'postgres', password: 'postgres', port: Number(DBP), persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'], onLog: () => {} });
await pg.initialise(); await pg.start(); say('database');
const { Pool } = breq('pg'), db = new Pool({ connectionString: url, max: 4 }); db.on('error', () => {});
let child = null, log = [], over = false;
const kill = async () => { if (!child) return; const c = child; child = null; await new Promise((r) => { c.once('exit', r); c.kill('SIGKILL'); }); };
const stop = async () => { if (over) return; over = true; await kill(); await pg.stop().catch(() => {}); process.exit(0); };
setTimeout(stop, Number(LIFE) * 1000); process.on('uncaughtException', (e) => { if (!over) console.log('ERROR uncaught', e.message); });
async function start(env = {}) {
  await kill();
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(OA_|OPENAI|GEMINI|SMTP|EGW|IDRAM|BRAVE)/.test(k)));
  child = spawn(process.execPath, ['-r', path.resolve(import.meta.dirname, 'guard.cjs'), BACK + '/dist/main.js'], { cwd: WORK, windowsHide: true, env: { ...clean, DATABASE_URL: url, JWT_SECRET: 'test-secret', SYNC_API_KEY: 'k'.repeat(40), PORT, MEDIA_DIR: MEDIA,
    WEB_ORIGIN: 'http://127.0.0.1:9', ADMIN_ORIGIN: 'http://127.0.0.1:9', BACKUP_DIR: WORK + '/backups', AI_PHOTOS: 'off', AI_CATEGORIES: 'off', AI_COMPAT: 'off', AI_NAMES: 'off', NODE_ENV: 'test', TG_FILE: TG, ...env } });
  for (const s of [child.stdout, child.stderr]) s.on('data', (x) => log.push(...String(x).split('\n').map((l) => l.replace(/\x1b\[\d+m/g, '').trim()).filter((l) => l && !/InstanceLoader|RoutesResolver|RouterExplorer/.test(l))));
  for (let i = 0; i < 600; i++) { if (!child || child.exitCode !== null) throw new Error('the API ended:\n' + log.slice(-15).join('\n')); if (await fetch(`http://127.0.0.1:${PORT}/api/shop/categories`).then((r) => r.ok, () => false)) return; await wait(100); }
  throw new Error('no answer from the API');
}
await start(); say('api', PORT);
// ---- the catalog
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')), full = read('full.json'), paths = read('prodcat.json');
await db.query('TRUNCATE site_categories CASCADE');
const ids = new Map(), add = async (l, parent, prefix) => { let n = 0; for (const c of l) { const p = prefix + c.s, id = (await db.query(`INSERT INTO site_categories (parent_id, sort, slug, name_ru, name_hy, name_en) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [parent, n++, c.s, ...c.n])).rows[0].id; ids.set(p, id); await add(c.c || [], id, p + '/'); } };
await add(read('cats.json'), null, '');
const mig = Object.values(breq(BACK + '/dist/migrations/1767400000000-onlineajurd.js'))[0];
await new mig().up({ query: (q, a) => (/WITH RECURSIVE/.test(q) ? db.query(q, a) : undefined) });
await db.query(`UPDATE site_categories SET warranty = 12 WHERE parent_id IS NULL AND slug IN ('computers', 'laptops', 'components', 'peripherals')`);
const list = Object.entries(full).map(([code, p], i) => ({ id: Number(/products\/(\d+)\//.exec(p.images?.[0] || '')?.[1]) || 900000 + i, code: Number(code), name: p.name, hy: p.nameHy, qty: p.stock.qty, price: p.price, old: p.oldPrice || null, images: p.images || [] }));
await db.query(`INSERT INTO products (id, external_id, name, quantity, in_price_list, raw, images, old_price) SELECT x.id, x.code, x.name, x.qty, true, jsonb_build_object('ЦенаПрайса', x.price), x.images, x.old
  FROM jsonb_to_recordset($1) AS x(id int, code int, name text, qty int, price int, old int, images jsonb)`, [JSON.stringify(list)]);
await db.query(`INSERT INTO mirror_rows (tbl, key, data, synced_at) SELECT 'Товары', x.code::text, jsonb_build_object('Марка2', x.hy), now() FROM jsonb_to_recordset($1) AS x(code int, hy text)`, [JSON.stringify(list)]);
await db.query(`SELECT setval('products_id_seq', 1000000)`);
const placed = list.flatMap((p) => (paths[p.code] || []).filter((x, _, l) => !l.some((y) => y.startsWith(x + '/'))).map((x) => ({ p: p.id, c: ids.get(x) }))).filter((x) => x.c);
await db.query(`INSERT INTO product_site_categories (product_id, site_category_id, source) SELECT x.p, x.c, 'manual' FROM jsonb_to_recordset($1) AS x(p int, c int)`, [JSON.stringify(placed)]);
const admin = (await db.query(`INSERT INTO admin_users (email, password_hash, role, name) VALUES ('test@test', 'x', 'admin', 'Test') RETURNING id`)).rows[0].id, worker = (await db.query(`INSERT INTO admin_users (email, password_hash, role, name) VALUES ('w@test', 'x', 'orders', 'W') RETURNING id`)).rows[0].id;
const sign = (sub, email, role) => breq('jsonwebtoken').sign({ sub, email, role, name: 'Test', tv: 0 }, 'test-secret'), token = sign(admin, 'test@test', 'admin'), workerToken = sign(worker, 'w@test', 'orders');
say('catalog', list.length, 'placed', placed.length);
http.createServer((q, s) => { let b = ''; q.on('data', (x) => { b += x; }).on('end', async () => { const o = b ? JSON.parse(b) : {}, out = (x, c = 200) => { s.statusCode = c; s.end(JSON.stringify(x ?? null)); };
  try {
    if (q.url === '/stop') { out({}); return stop(); }
    if (q.url === '/log') { const l = log; log = []; return out(l); }
    if (q.url === '/tg') { const l = fs.existsSync(TG) ? fs.readFileSync(TG, 'utf8').trim().split('\n').filter(Boolean).map((x) => JSON.parse(x)) : []; fs.rmSync(TG, { force: true }); return out(l); }
    if (q.url === '/info') return out({ token, workerToken, tg: TG, blocked: fs.existsSync(TG + '.blocked') ? fs.readFileSync(TG + '.blocked', 'utf8') : '' });
    if (q.url === '/start') { await start(o); return out({}); }
    if (q.url === '/kill') { await kill(); return out({}); }
    if (q.url === '/sql') return out((await db.query(o.q, o.a || [])).rows);
    out({}, 404);
  } catch (e) { out({ e: e.message }, 500); } }); }).listen(Number(DBP) + 1, '127.0.0.1', () => say('door', Number(DBP) + 1));
