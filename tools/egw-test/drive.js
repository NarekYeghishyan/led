// End-to-end test of payments.ts against mock.js through a private API instance on 127.0.0.1:3001.
const assert = require('assert');
const jwt = require('/app/node_modules/jsonwebtoken');
const { Client } = require('/app/node_modules/pg');
const API = 'http://127.0.0.1:3001/api', GW = 'http://127.0.0.1:3999';
const admin = jwt.sign({ sub: 0, email: 'pay-test@claude', role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '30m' });
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` };
const numbers = [];
const started = new Date();
const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const get = async (p, h = {}) => { const r = await fetch(API + p, { headers: h }); return { s: r.status, b: await j(r) }; };
const post = async (p, body, h = { 'Content-Type': 'application/json' }) => { const r = await fetch(API + p, { method: 'POST', headers: h, body: JSON.stringify(body) }); return { s: r.status, b: await j(r) }; };
const patch = async (p, body) => { const r = await fetch(API + p, { method: 'PATCH', headers: H, body: JSON.stringify(body) }); return { s: r.status, b: await j(r) }; };
const form = (u, f) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f), redirect: 'manual' });
const mode = (m) => fetch(`${GW}/mode/${m}`);
const ok = (name) => console.log('  ✓', name);

/** browser: post the signed form to the gateway, then post the gateway's result form to BACKREF → the 303 */
async function pay(payment) {
  const html = await (await form(payment.url, payment.fields)).text();
  const action = /<form[^>]*action="([^"]+)"/.exec(html)?.[1];
  assert(action, 'gateway answered with a result form: ' + html.slice(0, 200));
  const fields = {};
  for (const m of html.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)) fields[m[1]] = m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const r = await form(action.replace(/&amp;/g, '&'), fields);
  return { r, fields, loc: r.headers.get('location') };
}
const order = async (code) => post('/shop/orders', { kind: 'checkout', lang: 'ru', items: [{ code, q: 1 }], name: 'Pay Test', phone: '+374 99 000 000',
  email: '', who: 'person', ship: 'cour', address: 'Test 1', day: '', slot: '10:00–13:00', pay: 'online', call: false,
  browser: { lang: 'ru-RU', sw: 1920, sh: 1080, cd: 24, tz: -240 } }, { 'Content-Type': 'application/json', 'User-Agent': 'egw-test' });
const status = async (n, k) => (await get(`/shop/pay/status?n=${n}&k=${k}`)).b;
const card = async (id) => (await get(`/admin/orders/${id}`, H)).b;

(async () => {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(API + '/health')).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 1000)); }
  assert.deepStrictEqual((await get('/shop/pay/config')).b, { online: true }); ok('config: online on');
  const p = await get('/shop/products?limit=3');
  const code = (p.b.items || p.b.products)[0].code;

  // 1. two-stage: authorize → status shipped charges → refund
  await mode('approve');
  let o = await order(code);
  assert.strictEqual(o.s, 201, JSON.stringify(o.b)); numbers.push(o.b.number);
  const { number, k, payment } = o.b;
  assert(payment && payment.url.startsWith(GW) && payment.fields.P_SIGN && payment.fields.TRTYPE === '0' && payment.fields.M_INFO, 'payment form');
  assert(!('COUNTRY' in payment.fields) && !('EMAIL' in payment.fields), 'absent fields not posted');
  assert.strictEqual(payment.fields.ORDER, number.replace(/\D/g, '') + '01');
  ok(`order ${number} created, signed form for ${payment.fields.AMOUNT} ${payment.fields.CURRENCY}, ORDER ${payment.fields.ORDER}`);
  let b = await pay(payment);
  const glog = await (await fetch(`${GW}/log`)).json();
  assert(glog[0].ok, 'mock gateway accepted our P_SIGN'); ok('mock gateway (own MAC code) accepted our P_SIGN');
  assert(glog[0].minfo.browserScreenWidth === '1920' && glog[0].minfo.mobilePhone.cc === '374' && glog[0].minfo.shipAddrCountry === '051', JSON.stringify(glog[0].minfo));
  ok('M_INFO: ' + JSON.stringify(glog[0].minfo).slice(0, 160) + '…');
  assert.strictEqual(b.r.status, 303); assert(b.loc.startsWith(`/ru/checkout/result?n=${number}&k=${k}`), b.loc); ok('BACKREF → 303 ' + b.loc);
  let st = await status(number, k);
  assert.strictEqual(st.payStatus, 'authorized'); assert.strictEqual(st.canPay, false); ok('status: authorized, no second payment offered');
  assert.strictEqual((await get(`/shop/pay/status?n=${number}&k=wrong`)).s, 404); ok('wrong key → 404');
  assert.strictEqual((await post('/shop/pay/start', { n: number, k })).b.code, 'paid'); ok('start again → refused (already paid)');
  // replayed / forged results change nothing
  assert.strictEqual((await form(`${API}/shop/pay/egw/back`, { ...b.fields, ACTION: '2', RC: '05' })).status, 303);
  assert.strictEqual((await status(number, k)).payStatus, 'authorized'); ok('forged decline (bad P_SIGN) ignored');
  const n1 = await form(`${API}/shop/pay/egw/notify`, b.fields);
  assert.strictEqual(n1.status, 200); assert.strictEqual(await n1.text(), 'OK'); ok('server notification → 200 OK, idempotent');
  let c = await card(o.b.orderId ?? (await get(`/admin/orders?q=${number}`, H)).b.items[0].id);
  const id = c.id;
  assert.strictEqual(c.payments[0].card, '411111******1111'); assert.strictEqual(c.payments[0].rrn, '612345678901');
  assert(!JSON.stringify(c.payments[0].events).includes('4111111111111111'), 'full card number never stored'); ok('admin card: masked card, RRN, events; full PAN not stored');
  assert.strictEqual((await get(`/shop/orders/track?n=${number}&phone=099000000`)).b.payStatus, 'authorized'); ok('tracking shows payStatus');
  let u = await patch(`/admin/orders/${id}`, { status: 'confirmed' }); assert.strictEqual(u.b.payments[0].status, 'authorized');
  u = await patch(`/admin/orders/${id}`, { status: 'shipped' });
  assert.strictEqual(u.b.payments[0].status, 'paid', JSON.stringify(u.b.payMsg)); assert.strictEqual(u.b.payStatus, 'paid'); ok('status → shipped charged the block: ' + u.b.payMsg);
  let r = await post(`/admin/orders/${id}/payments/${u.b.payments[0].id}/reverse`, {}, H);
  assert.strictEqual(r.b.status, 'reversed', JSON.stringify(r.b)); c = await card(id);
  assert.strictEqual(c.payStatus, 'reversed'); assert.strictEqual(c.paid, false); ok('admin refund → reversed, paid=false');
  const gl = await (await fetch(`${GW}/log`)).json();
  assert(gl.filter((x) => x.t === '21' || x.t === '24').every((x) => x.ok)); ok('completion (21) + reversal (24) P_SIGN accepted by the mock');

  // 2. decline → retry (attempt 02) with the gateway's numeric currency → cancel releases the block
  await mode('decline');
  o = await order(code); numbers.push(o.b.number);
  b = await pay(o.b.payment);
  st = await status(o.b.number, o.b.k);
  assert.strictEqual(st.payStatus, 'failed'); assert.strictEqual(st.canPay, true); ok('declined → failed, retry offered');
  await mode('numcur');
  const again = await post('/shop/pay/start', { n: o.b.number, k: o.b.k, browser: {} });
  assert.strictEqual(again.b.fields.ORDER, o.b.number.replace(/\D/g, '') + '02'); ok('retry → attempt 02');
  await pay(again.b);
  assert.strictEqual((await status(o.b.number, o.b.k)).payStatus, 'authorized'); ok('approved with CURRENCY 051 for AMD → authorized');
  const id2 = (await get(`/admin/orders?q=${o.b.number}`, H)).b.items[0].id;
  u = await patch(`/admin/orders/${id2}`, { status: 'cancelled' });
  assert.strictEqual(u.b.payStatus, 'reversed', JSON.stringify(u.b.payMsg)); ok('status → cancelled released the block: ' + u.b.payMsg);
  assert.strictEqual((await post('/shop/pay/start', { n: o.b.number, phone: '099000000' })).b.code, 'closed'); ok('cancelled order cannot be paid');

  // 3. less money than the order → review; bad signature → stays pending; other response MAC layout accepted
  await mode('less');
  o = await order(code); numbers.push(o.b.number);
  await pay(o.b.payment);
  st = await status(o.b.number, o.b.k);
  assert.strictEqual(st.payStatus, 'review'); assert.strictEqual(st.canPay, false); ok('approved but amount short → review, no retry');
  await mode('badsig');
  o = await order(code); numbers.push(o.b.number);
  await pay(o.b.payment);
  assert.strictEqual((await status(o.b.number, o.b.k)).payStatus, 'pending'); ok('result with a bad P_SIGN → stays pending');
  await mode('alt');
  const st2 = await post('/shop/pay/start', { n: o.b.number, phone: '+37499000000' });
  await pay(st2.b);
  assert.strictEqual((await status(o.b.number, o.b.k)).payStatus, 'authorized'); ok('alternative response MAC layout accepted');
  await mode('opfail');
  const id4 = (await get(`/admin/orders?q=${o.b.number}`, H)).b.items[0].id;
  const pid4 = (await card(id4)).payments.find((x) => x.status === 'authorized').id;
  r = await post(`/admin/orders/${id4}/payments/${pid4}/complete`, {}, H);
  assert.strictEqual(r.s, 400); assert(/ACTION 3 RC 96/.test(r.b.message), r.b.message); ok('bank refuses the charge → 400: ' + r.b.message);
  assert.strictEqual((await card(id4)).payments.find((x) => x.id === pid4).status, 'authorized'); ok('…payment stays blocked, error shown');
  // unknown ORDER → logged, redirected
  const x = await form(`${API}/shop/pay/egw/back`, { ORDER: '99999999', ACTION: '0' });
  assert.strictEqual(x.status, 303); assert.strictEqual(x.headers.get('location'), '/track-order'); ok('unknown ORDER → /track-order');
  console.log('ALL E2E CHECKS PASSED');
})().catch((e) => { console.error('FAILED:', e.message); process.exitCode = 1; }).finally(async () => {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const d1 = await db.query(`DELETE FROM customer_orders WHERE number = ANY($1) AND contact_person = 'Pay Test'`, [numbers]);
  const d2 = await db.query(`DELETE FROM order_payment_events WHERE payment_id IS NULL AND at >= $1`, [started]);
  const d3 = await db.query(`DELETE FROM change_log WHERE entity = 'order' AND name = ANY($1)`, [numbers]);
  console.log(`cleanup: ${d1.rowCount} orders (${numbers.join(', ')}), ${d2.rowCount} orphan events, ${d3.rowCount} journal rows`);
  await db.end();
});
