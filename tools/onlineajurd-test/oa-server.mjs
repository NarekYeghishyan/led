// The real OnlineAjurd API (built code of its own project) on a throw-away PostgreSQL 17: the test stand for backend/src/onlineajurd.ts.
// Nothing reaches the live marketplace: own database and photo folder, every key of its .env that could send something is emptied.
//   node oa-server.mjs <work folder> <api port> <db port> <life seconds>      env: OA_DIR = the OnlineAjurd project, EPG = folder with embedded-postgres
// Control door on <db port + 1>: POST /sql {q, a} | /call {svc, fn, args} (a service of the app) | /fail {n, status, delay, path} (break the next n
// requests) | GET /log (requests to the Partner API since the last call) | /stop
import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process'; import crypto from 'node:crypto'; import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
const [,, WORK, PORT, DBP, LIFE] = process.argv, OA = process.env.OA_DIR || 'D:/Projects/735.onlineajurd', EPG = process.env.EPG || 'D:/Temp/led-scratch/epg';
const API = OA + '/apps/api', req = createRequire(API + '/package.json'), ereq = createRequire(EPG + '/package.json'), t0 = Date.now(), say = (...x) => console.log(((Date.now() - t0) / 1000).toFixed(1), ...x);
const url = `postgres://postgres:postgres@127.0.0.1:${DBP}/postgres`;
fs.mkdirSync(WORK + '/uploads', { recursive: true });
Object.assign(process.env, { NODE_ENV: 'production', DATABASE_URL: url, SHADOW_DATABASE_URL: url, REDIS_URL: 'redis://127.0.0.1:1', API_PORT: PORT, UPLOAD_DIR: WORK + '/uploads', SITE_URL: `http://127.0.0.1:${PORT}`, WEB_ORIGIN: `http://127.0.0.1:${PORT}`,
  SESSION_SECRET: 'test-session-secret-test-session-secret', AUTH_DEV_CONFIRM: '', SUPER_ADMIN_PHONE: '', SUPER_ADMIN_NAME: '', TELEGRAM_BOT_TOKEN: '', TELEGRAM_GATEWAY_TOKEN: '', WHATSAPP_TOKEN: '', WHATSAPP_NOTIFY: '', SMTP_HOST: '', PUSH_SEND: '',
  GEMINI_API_KEY: '', LLM_BASE_URL: '', LLM_API_KEY: '', PARTNER_SECRET_KEY: crypto.randomBytes(32).toString('hex'), PARTNER_API_ENABLED: 'true' });
const { default: EP } = await import('file:///' + path.dirname(ereq.resolve('embedded-postgres')).replaceAll('\\', '/') + '/index.js');
const pg = new EP({ databaseDir: `${WORK}/pg-${Date.now()}`, user: 'postgres', password: 'postgres', port: Number(DBP), persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'], onLog: () => {} });
await pg.initialise(); await pg.start();
const { Pool } = ereq('pg'), db = new Pool({ connectionString: url, max: 4 }); db.on('error', () => {});
let over = false; const stop = async () => { if (over) return; over = true; await pg.stop().catch(() => {}); process.exit(0); };
setTimeout(stop, Number(LIFE) * 1000); process.on('uncaughtException', (e) => { if (!over) console.log('ERROR uncaught', e.message); });
const M = API + '/prisma/migrations'; let n = 0;
for (const d of fs.readdirSync(M).sort()) if (fs.existsSync(`${M}/${d}/migration.sql`)) { await db.query(fs.readFileSync(`${M}/${d}/migration.sql`, 'utf8')).catch((e) => { console.log('ERROR migration', d, e.message); }); n++; }
say('migrations', n);
const seed = (...a) => execFileSync(process.execPath, [req.resolve('tsx/cli'), 'prisma/seed.ts', ...a], { cwd: API, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
seed(); seed('--specs'); seed('--phone-models'); say('seed');
const one = async (q, a) => (await db.query(q, a)).rows[0];
const owner = await one(`INSERT INTO users (first_name, last_name, phone, phone_verified_at, role, updated_at) VALUES ('Owner', 'Test', '+37491000001', now(), 'shop_owner', now()) RETURNING id`);
const buyers = []; for (let i = 0; i < 6; i++) buyers.push((await one(`INSERT INTO users (first_name, last_name, phone, phone_verified_at, updated_at) VALUES ('Buyer', $1, $2, now(), now()) RETURNING id`, [`N${i}`, `+3749100001${i}`])).id);
const shop = await one(`INSERT INTO shops (owner_user_id, name, slug, contact_name, city, address, region_id, area_id, status, api_enabled, created_at, updated_at) VALUES ($1, 'LED TEST', 'led-test', 'Test', 'Yerevan', 'Test street 11', 1, 3, 'active', true, now() - interval '60 days', now()) RETURNING id`, [owner.id]);
await db.query(`INSERT INTO shop_locations (shop_id, region_id, area_id, address, is_main, updated_at) VALUES ($1, 1, 3, 'Test street 11', true, now())`, [shop.id]);
const { generateApiKey } = req(API + '/dist/modules/partner/partner-crypto.js'), key = generateApiKey('live');
await db.query(`INSERT INTO api_keys (shop_id, name, prefix, last4, hash, scopes, created_by_id) VALUES ($1, 'test', $2, $3, $4, $5, $6)`, [shop.id, key.prefix, key.last4, key.hash, ['shop:read', 'lots:read', 'sales:read', 'sales:write', 'vouchers:read'], owner.id]);
// as src/main.ts, plus the door
req('reflect-metadata'); const { NestFactory } = req('@nestjs/core'), { AppModule } = req(API + '/dist/app.module.js'), { resizedPhotos } = req(API + '/dist/common/resized-photos.js');
const app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error', 'warn'] });
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
let log = [], fail = { n: 0 };
app.use((q, s, next) => { // the public address is /api/v1/partner (nginx passes it to /v1/partner)
  if (q.url.startsWith('/api/')) q.url = q.url.slice(4);
  if (!q.url.startsWith('/v1/partner')) return next();
  const e = { at: Date.now(), m: q.method, u: q.url.slice(11) }; log.push(e); s.on('finish', () => { e.s = s.statusCode; });
  if (fail.n > 0 && (!fail.path || new RegExp(fail.path).test(q.method + ' ' + e.u))) { fail.n--; const f = fail;
    if (f.after) { const end = s.end.bind(s); s.end = () => { s.socket.destroy(); return s; }; void end; return next(); } // done there, but the answer is lost
    if (f.drop) return s.socket.destroy(); s.statusCode = f.status || 500; if (f.retry) s.setHeader('Retry-After', String(f.retry)); s.setHeader('content-type', 'application/json'); return s.end(JSON.stringify(f.body || { code: 'TEST' })); }
  next();
});
app.use(req('cookie-parser')()); app.use('/uploads', resizedPhotos(WORK + '/uploads')); app.useStaticAssets(WORK + '/uploads', { prefix: '/uploads' });
await app.listen(Number(PORT)); say('api', PORT);
const svc = { admin: 'modules/admin/admin.service.js:AdminService', sales: 'modules/sales/sales.service.js:SalesService', flow: 'modules/vouchers/voucher-flow.service.js:VoucherFlowService', offers: 'modules/vouchers/offers.service.js:OffersService', lots: 'modules/shop/shop-lots.service.js:ShopLotsService',
  bids: 'modules/bids/bids.service.js:BidsService', closing: 'modules/closing/closing.service.js:ClosingService', keys: 'modules/partner/integrations.service.js:IntegrationsService' };
http.createServer((q, s) => { let b = ''; q.on('data', (x) => { b += x; }).on('end', async () => { const o = b ? JSON.parse(b) : {}, out = (x, c = 200) => { s.statusCode = c; s.end(JSON.stringify(x ?? null)); };
  try {
    if (q.url === '/stop') { out({}); return stop(); }
    if (q.url === '/log') { const l = log; log = []; return out(l); }
    if (q.url === '/info') return out({ key: key.key, shop: shop.id, owner: owner.id, buyers, dir: WORK });
    if (q.url === '/fail') { fail = o; return out(o); }
    if (q.url === '/sql') return out((await db.query(o.q, o.a || [])).rows);
    if (q.url === '/call') { const [f, c] = svc[o.svc].split(':'); const S = app.get(req(`${API}/dist/${f}`)[c], { strict: false }); return out(await S[o.fn](...o.args)); }
    out({}, 404);
  } catch (e) { out({ e: e.message, r: e.response }, 500); } }); }).listen(Number(DBP) + 1, '127.0.0.1', () => say('door', Number(DBP) + 1));
