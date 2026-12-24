// Idram payment checks against a running test API (never the live one). Own MD5 code, written from the old led.am PHP class.
// usage: node drive.mjs <api url> <sql door url> ; the API runs with IDRAM_ID=100000114 IDRAM_KEY=FakeKey and the EGW_* of tools/egw-test/mock.js
import { createHash } from 'node:crypto';
const [,, API, SQL] = process.argv, ME = '100000114', KEY = 'FakeKey';
let good = 0, bad = 0, ipn = 1;
const is = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? good++ : bad++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };
const q = async (s, a) => (await (await fetch(SQL, { method: 'POST', body: JSON.stringify({ q: s, a }) })).json());
const call = async (path, o = {}) => { const r = await fetch(API + path, { redirect: 'manual', ...o, headers: { 'x-forwarded-for': `10.1.${ipn >> 8}.${ipn++ & 255}`, ...(o.headers || {}) } }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { /* text */ } return { s: r.status, t, j, l: r.headers.get('location'), c: r.headers.get('content-type') }; };
const json = (path, body, method = 'POST', headers = {}) => call(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
const RES = '/api/shop/pay/idram/result';
const post = async (f, path = RES) => (await call(path, { method: 'POST', body: new URLSearchParams(f) })).t;
const pre = (f, o = {}) => post({ EDP_PRECHECK: 'YES', EDP_BILL_NO: f.EDP_BILL_NO, EDP_REC_ACCOUNT: ME, EDP_AMOUNT: f.EDP_AMOUNT, ...o });
const paidF = (f, o = {}, key = KEY) => {
  const p = { EDP_REC_ACCOUNT: ME, EDP_AMOUNT: Number(f.EDP_AMOUNT).toFixed(2), EDP_BILL_NO: f.EDP_BILL_NO, EDP_PAYER_ACCOUNT: '200000999', EDP_TRANS_ID: `T${String(ipn).padStart(13, '0')}`, EDP_TRANS_DATE: '24/12/2026', ...o };
  p.EDP_CHECKSUM = createHash('md5').update([p.EDP_REC_ACCOUNT, p.EDP_AMOUNT, key, p.EDP_BILL_NO, p.EDP_PAYER_ACCOUNT, p.EDP_TRANS_ID, p.EDP_TRANS_DATE].join(':')).digest('hex').toUpperCase();
  return p;
};
const order = (pay = 'idram', lang = 'ru') => json('/api/shop/orders', { kind: 'checkout', lang, items: [{ code: 900001, q: 1 }], name: 'Test Person', phone: '+37491123456', ship: 'pick', pay });
const st = async (n) => (await q(`SELECT pay_status, paid, status, id FROM customer_orders WHERE number=$1`, [n]))[0];
const pays = (n) => q(`SELECT p.status, p.provider, p.rrn, p.card, p.error, p.id FROM order_payments p JOIN customer_orders o ON o.id=p.order_id WHERE o.number=$1 ORDER BY p.id`, [n]);

is('config', (await call('/api/shop/pay/config')).j, { online: true, idram: true });
let r = await order(); let o = r.j, f = o.payment.fields;
is('form fields', f, { EDP_LANGUAGE: 'RU', EDP_REC_ACCOUNT: ME, EDP_DESCRIPTION: `LED Computers, ${o.number}`, EDP_AMOUNT: String(o.total), EDP_BILL_NO: `${o.number.replace(/\D/g, '')}01` });
is('secret key is nowhere in the answer', r.t.includes(KEY), false);
is('order waits for the payment', (await st(o.number)).pay_status, 'pending');
is('precheck OK', await pre(f), 'OK');
is('precheck as GET, like the old site allowed', (await call(`${RES}?method=idram&${new URLSearchParams({ EDP_PRECHECK: 'YES', EDP_BILL_NO: f.EDP_BILL_NO, EDP_REC_ACCOUNT: ME, EDP_AMOUNT: f.EDP_AMOUNT })}`)).t, 'OK');
is('precheck: amount 1900.00 form', await pre(f, { EDP_AMOUNT: Number(f.EDP_AMOUNT).toFixed(2) }), 'OK');
is('precheck: less money', await pre(f, { EDP_AMOUNT: '100' }), 'FAIL');
is('precheck: other account', await pre(f, { EDP_REC_ACCOUNT: '1' }), 'FAIL');
is('precheck: unknown bill', await pre(f, { EDP_BILL_NO: '99999901' }), 'FAIL');
is('precheck: bill is SQL', await pre(f, { EDP_BILL_NO: "1' OR 1=1" }), 'FAIL');
is('precheck changes nothing', (await st(o.number)).pay_status, 'pending');
is('confirmation: wrong key', await post(paidF(f, {}, 'x')), 'FAIL');
const noSum = paidF(f); delete noSum.EDP_CHECKSUM; is('confirmation: no checksum', await post(noSum), 'FAIL');
is('confirmation: amount changed after signing', await post({ ...paidF(f), EDP_AMOUNT: '1.00' }), 'FAIL');
is('empty request', await post({}), 'FAIL');
is('still not paid', (await st(o.number)).paid, false);
const ok = paidF(f); const two = await Promise.all([post(ok), post(ok), post(ok)]);
is('confirmation ×3 at once', two, ['OK', 'OK', 'OK']);
let s = await st(o.number); is('paid', [s.pay_status, s.paid], ['paid', true]);
let p = await pays(o.number); is('payment row', [p.length, p[0].status, p[0].provider, p[0].rrn, p[0].card], [1, 'paid', 'idram', ok.EDP_TRANS_ID, '200000999']);
is('second transaction for a paid bill', await post(paidF(f, { EDP_TRANS_ID: 'T9999999999999' })), 'FAIL');
p = await pays(o.number); is('… is written for staff, first one kept', [p[0].rrn === ok.EDP_TRANS_ID, /Paid twice/.test(p[0].error)], [true, true]);
is('precheck of a paid bill', await pre(f), 'FAIL');
is('pay again refused', (await json('/api/shop/pay/start', { n: o.number, k: o.k })).j.code, 'paid');
is('answer type', (await call(RES, { method: 'POST' })).c, 'text/plain; charset=utf-8');
is('events hold no checksum', (await q(`SELECT count(*)::int n FROM order_payment_events WHERE data::text LIKE '%CHECKSUM%'`))[0].n, 0);

r = await order('idram', 'hy'); const o2 = r.j, f2 = o2.payment.fields; is('Armenian = AM', f2.EDP_LANGUAGE, 'AM');
let ps = (await call(`/api/shop/pay/status?n=${o2.number}&k=${o2.k}`)).j; is('result page state', [ps.pay, ps.payStatus, ps.canPay, ps.tried], ['idram', 'pending', true, true]);
r = await json('/api/shop/pay/start', { n: o2.number, k: o2.k }); is('second try = bill 02', [r.j.fields.EDP_BILL_NO.slice(-2), r.j.k], ['02', o2.k]);
is('no key, no phone', (await json('/api/shop/pay/start', { n: o2.number })).s, 404);
is('tracking: phone gives the form', !!(await json('/api/shop/pay/start', { n: o2.number, phone: '091 123456' })).j.fields, true);
is('tracking says can pay', (await call(`/api/shop/orders/track?n=${o2.number}&phone=091123456`)).j.canPay, true);
is('other amount with a good checksum → staff check', await post(paidF(f2, { EDP_AMOUNT: '500.00' })), 'OK');
is('review', (await st(o2.number)).pay_status, 'review');
is('no more payments on it', await pre(r.j.fields), 'FAIL');

const jwt = process.env.TOKEN, H = { authorization: `Bearer ${jwt}` };
const o3 = (await order()).j; const id3 = (await st(o3.number)).id;
is('admin cancels an unpaid order', (await json(`/api/admin/orders/${id3}`, { status: 'cancelled' }, 'PATCH', H)).s, 200);
is('precheck of a cancelled order', await pre(o3.payment.fields), 'FAIL');
const id1 = (await st(o.number)).id; const card = (await call(`/api/admin/orders/${id1}`, { headers: H })).j;
is('admin card', [card.pay, card.payOn, card.payments[0].provider], ['idram', true, 'idram']);
is('site cannot refund Idram', /by hand/.test((await json(`/api/admin/orders/${id1}/payments/${p[0].id}/reverse`, {}, 'POST', H)).t));
is('shipped: nothing to charge', (await json(`/api/admin/orders/${id1}`, { status: 'shipped' }, 'PATCH', H)).j.payMsg || '', '');
is('cancel of a paid one reminds of the refund', /return the money/.test((await json(`/api/admin/orders/${id1}`, { status: 'cancelled' }, 'PATCH', H)).j.payMsg));

is('return pages', [(await call('/api/shop/pay/idram/done', { method: 'POST' })).l, (await call('/api/shop/pay/idram/fail?EDP_BILL_NO=1')).l], ['/checkout/result', '/checkout/result?fail=1']);

// card payment (bank gateway) still works, and the two providers can't confirm each other's payments
const c = (await order('online')).j; is('card form', [c.payment.url.endsWith('/cgi'), !!c.payment.fields.P_SIGN], [true, true]);
is('Idram cannot pay a card attempt', await post(paidF({ EDP_BILL_NO: c.payment.fields.ORDER, EDP_AMOUNT: String(c.total) })), 'FAIL');
const html = await (await fetch(c.payment.url, { method: 'POST', body: new URLSearchParams(c.payment.fields) })).text();
const back = Object.fromEntries([...html.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
r = await call('/api/shop/pay/egw/back', { method: 'POST', body: new URLSearchParams(back) });
is('card blocked', [r.s, (await st(c.number)).pay_status], [303, 'authorized']);
is('card charged on shipped', /Charged/.test((await json(`/api/admin/orders/${(await st(c.number)).id}`, { status: 'shipped' }, 'PATCH', H)).j.payMsg));
is('cash order has no payment state', (await st((await order('cash')).j.number)).pay_status, null);
console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
