// End-to-end checks of the exchange with OnlineAjurd: the real LED API (led-server.mjs) against the real OnlineAjurd API (oa-server.mjs).
//   node test.mjs <suite> [led api 5320] [led db 5471] [oa api 5310] [oa db 5461]      suites in this order: trial load silent quiet pictures changes photos codes trouble hands pace day clear;
// auctions (auctions.mjs), after trial: auctions repeat winners store broken many desk
const [,, SUITE, LP = 5320, LD = 5471, OP = 5310, OD = 5461] = process.argv, led = `http://127.0.0.1:${LP}/api`, LDOOR = `http://127.0.0.1:${Number(LD) + 1}`, ODOOR = `http://127.0.0.1:${Number(OD) + 1}`, OAPI = `http://127.0.0.1:${OP}/api/v1/partner`;
const call = async (u, o) => { const r = await fetch(u, o === undefined ? {} : { method: 'POST', body: JSON.stringify(o) }), j = await r.json(); if (!r.ok) throw new Error(u + ' ' + JSON.stringify(j)); return j; };
const L = (q, a) => call(LDOOR + '/sql', { q, a }), O = (q, a) => call(ODOOR + '/sql', { q, a }), svc = (s, fn, ...args) => call(ODOOR + '/call', { svc: s, fn, args }), fail = (o) => call(ODOOR + '/fail', o), olog = () => call(ODOOR + '/log');
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), { token, workerToken } = await call(LDOOR + '/info'), info = await call(ODOOR + '/info');
const admin = async (m, u, body, t = token) => { const r = await fetch(led + '/admin/onlineajurd' + u, { method: m, headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { s: r.status, j: await r.json().catch(() => null) }; };
let good = 0, bad = 0; const ok = (name, x, more = '') => { if (x) good++; else bad++; console.log(`${x ? 'ok  ' : 'FAIL'} ${name}${x ? '' : ' ' + (typeof more === 'string' ? more : JSON.stringify(more))}`); };
/** until f() is true; its last value when the time is over */
const till = async (f, sec = 30) => { let v; for (const end = Date.now() + sec * 1000; Date.now() < end; await wait(150)) { v = await f(); if (v) return v; } return v; };
const start = (env = {}) => call(LDOOR + '/start', { OA_KEY: info.key, OA_URL: OAPI, OA_EVERY_MS: '1000', ...env });
const item = async (code) => (await L(`SELECT o.*, p.external_id AS code FROM oa_items o JOIN products p ON p.id = o.product_id WHERE p.external_id = $1`, [code]))[0];
const lot = async (code) => (await O(`SELECT l.*, (SELECT json_agg(json_build_object('id', p.id, 'pos', p.position) ORDER BY p.position) FROM lot_photos p WHERE p.lot_id = l.id) AS photos FROM lots l WHERE external_id = $1 ORDER BY (status <> 'withdrawn') DESC, id DESC LIMIT 1`, [String(code)]))[0];
const writes = (log) => log.filter((x) => x.m !== 'GET');
const near = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; }; // two pictures as small grey squares
/** products that are on sale there and have nothing special, spread over the catalog */
const plain = async (n) => { const l = await L(`SELECT p.id, p.external_id AS code, (p.raw->>'ЦенаПрайса')::int AS price, p.quantity::int AS qty, p.name, p.images, o.lot_id AS lot FROM products p JOIN oa_items o ON o.product_id = p.id WHERE o.status = 'on_sale' AND o.hold IS NULL AND o.error IS NULL
  AND p.old_price IS NULL AND p.special_now IS NULL AND COALESCE(p.discount_pct, 0) = 0 AND p.warranty IS NULL AND p.quantity BETWEEN 3 AND 60 AND jsonb_array_length(p.images) BETWEEN 2 AND 6 ORDER BY p.id`); return l.filter((_, i) => i % Math.max(1, Math.floor(l.length / n)) === 0).slice(0, n); };
/** all cases at once: the change here, then the wait until it is there */
const all = (l) => Promise.all(l.map(async ([name, q, a, f, sec = 40]) => { if (typeof q === 'function') await q(); else if (q) await L(q, a); const t = Date.now(), v = await till(f, sec); ok(`${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`, v, v); }));
const web = (id, b) => fetch(`${led}/admin/products/${id}/web`, { method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => { if (!r.ok) throw new Error('web ' + r.status + (await r.text())); });
const at = async (x) => (await item(x.code)) || {}, seen = async (x, f) => { const l = await lot(x.code); return l && f(l); };
const suites = {
  async trial() {
    await start({ OA_KEY: '' }); ok('without a key: nothing', (await admin('GET', '')).j.key === false);
    ok('without a login 401', (await fetch(led + '/admin/onlineajurd')).status === 401); ok('store worker 403', (await admin('GET', '', undefined, workerToken)).s === 403 && (await admin('POST', '/mode', { mode: 'all' }, workerToken)).s === 403);
    await O(`UPDATE shops SET api_rate_limit = 6000`); await start(); await olog();
    let v = (await admin('GET', '')).j; ok('switched off at first', v.mode === 'off' && v.key && v.loading, v);
    const t = Date.now(); v = await till(async () => { const x = (await admin('GET', '')).j; return !x.loading && x; }, 60); ok(`forms read in ${((Date.now() - t) / 1000).toFixed(1)} s`, v && !v.loading, v);
    console.log('   ', JSON.stringify(v.n), 'minutes', v.minutes, 'problems', v.problems); ok('nothing sent while off', !writes(await olog()).length);
    ok('five different products', v.first.length === 5 && new Set(v.first.map((x) => x.name.split(' ')[0])).size >= 4, v.first.map((x) => x.name)); console.log('   ', v.first.map((x) => `${x.code} ${x.name.slice(0, 50)}`).join(' | '));
    const pr = (await admin('GET', '/items?tab=problems')).j; console.log('    problems:', pr.items.map((x) => `${x.code} ${x.s} ${x.why?.map((w) => w.k + (w.ru ? ':' + w.ru : '')).join('+')}`).join(' | '));
    ok('bad mode 400', (await admin('POST', '/mode', { mode: 'x' })).s === 400 && (await admin('POST', '/mode', { mode: 'first' })).s === 400);
    const codes = v.first.map((x) => x.code); ok('mode first', (await admin('POST', '/mode', { mode: 'first', codes })).j.mode === 'first');
    await till(async () => (await O(`SELECT count(*)::int n FROM lots WHERE status = 'moderation'`))[0].n === 5);
    const lots = await O(`SELECT * FROM lots`); ok('five items wait for approval, nothing else', lots.length === 5 && lots.every((x) => x.status === 'moderation'), lots.map((x) => x.status));
    for (const c of codes) { const l = await lot(c), [p] = await L(`SELECT images, raw, quantity FROM products WHERE external_id = $1`, [c]); ok(`${c}: price, stock, photos`, l.start_price === p.raw['ЦенаПрайса'] && l.stock === Math.min(99, Number(p.quantity)) && l.photos.length === Math.min(10, p.images.length), [l.start_price, l.stock, l.photos?.length]); }
    await wait(2500); const lg = writes(await olog()); ok('3 requests for each', lg.length === 15, lg.map((x) => x.m + x.u + x.s));
    await L(`UPDATE products SET raw = raw || '{"ЦенаПрайса": 777000}' WHERE external_id = $1`, [codes[0]]); ok('price changes while waiting', await till(async () => (await lot(codes[0])).start_price === 777000));
    const a = { id: info.owner, role: 'admin' }, approve = async (c) => svc('admin', 'approveLot', a, (await lot(c)).id), noticed = async (c) => (await item(c)).status === 'on_sale'; let at0;
    await start({ OA_EVERY_MS: '3000' }); await till(async () => !(await admin('GET', '')).j.loading, 60); await wait(3500); await approve(codes[0]); at0 = Date.now();
    ok('an approval is noticed in the next round', await till(() => noticed(codes[0]), 5)); console.log(`    after ${((Date.now() - at0) / 1000).toFixed(1)} s, a round every 3 s`);
    await start({ OA_EVERY_MS: '60000' }); await till(async () => !(await admin('GET', '')).j.loading, 60); await approve(codes[1]); at0 = Date.now();
    ok('at once while the page is open (it asks every 3 s)', await till(async () => { await admin('GET', ''); await wait(2850); return noticed(codes[1]); }, 16)); console.log(`    after ${((Date.now() - at0) / 1000).toFixed(1)} s, a round every 60 s`);
    await start(); for (const c of codes.slice(2, 4)) await approve(c); await svc('admin', 'rejectLot', a, (await lot(codes[4])).id, 'test');
    v = await till(async () => { const x = (await admin('GET', '')).j; return x.n.on_sale === 4 && x.n.rejected === 1 && x; }); ok('4 on sale, 1 rejected', !!v, (await admin('GET', '')).j.n);
    await olog(); await wait(1500); ok('a rejected item is left alone', (await lot(codes[4])).status === 'draft' && !writes(await olog()).length);
    ok('send again', (await admin('POST', `/items/${v.first.find((x) => x.s === 'rejected').id}/again`)).s === 201); ok('waits again', await till(async () => (await lot(codes[4])).status === 'moderation'));
    await svc('admin', 'approveLot', a, (await lot(codes[4])).id); ok('all five on sale', await till(async () => (await admin('GET', '')).j.n.on_sale === 5)); ok('still only five', (await O(`SELECT count(*)::int n FROM lots`))[0].n === 5);
  },
  /** everything, with lost answers, errors and two hard stops of our program on the way */
  async load() {
    const t = Date.now(), n = async () => (await O(`SELECT count(*)::int n FROM lots WHERE status = 'on_sale'`))[0].n, sec = () => ((Date.now() - t) / 1000).toFixed(0);
    await O(`INSERT INTO saved_searches (user_id, name, filters, updated_at) VALUES ($1, 'everything of this shop', '{"shop": "led-test", "type": "both"}', now())`, [info.buyers[5]]);
    ok('mode all', (await admin('POST', '/mode', { mode: 'all' })).j.mode === 'all');
    const from = await n(), trouble = [[60, { n: 2, path: 'POST /sales$', after: true }], [120, { n: 2, path: 'photos$', after: true }], [180, { n: 2, path: 'publish$', after: true }], [240, 'kill'], [330, { n: 4, status: 502 }], [400, { n: 1, status: 429, retry: 3 }], [480, 'kill'], [560, { n: 2, path: 'photos$', drop: true }], [620, { n: 1, path: 'POST /sales$', status: 500 }]].filter(([at]) => at >= from); // a load that was begun before goes on
    for (let last = 0; last < 1133;) {
      const x = await n(); if (x !== last && Math.floor(x / 200) !== Math.floor(last / 200)) console.log(`    ${x} on sale after ${sec()} s`); last = x;
      if (trouble[0] && x >= trouble[0][0]) { const [at, f] = trouble.shift(); console.log(`    ${at}: ${JSON.stringify(f)}`); if (f === 'kill') { await call(LDOOR + '/kill'); await start(); } else await fail(f); }
      const v = (await admin('GET', '')).j; if (v && !v.loading && !v.n.waiting && x > 1000) break; if (Date.now() - t > 900e3) { ok('finished', false, v); break; } await wait(700);
    }
    console.log(`    ready after ${sec()} s`); const v = (await admin('GET', '')).j; console.log('   ', JSON.stringify(v.n), 'problems', v.problems);
    ok('nothing waits', !v.n.waiting && !v.n.refused, v.n);
  },
  /** buyers with a saved search: no flood of messages from the first load (needs POST /sales/{id}/publish {silent} over there), one for a new product */
  async silent() {
    const n = async () => (await O(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND type = 'search_new_sale' AND channel = 'site'`, [info.buyers[5]]))[0].n, was = await n(), items = (await O(`SELECT count(*)::int n FROM lots WHERE status = 'on_sale'`))[0].n;
    ok(`${was} messages for ${items} new items`, items > 1000 && was === 0);
    const [x] = await plain(1); await svc('lots', 'withdraw', { ...(await O(`SELECT * FROM shops WHERE id = $1`, [info.shop]))[0], ownerUserId: info.owner }, x.lot); await till(async () => (await at(x)).hold === 'removed');
    ok('one new product', (await admin('POST', `/items/${x.id}/again`)).s === 201 && await till(() => seen(x, (l) => l.status === 'on_sale' && l.id !== x.lot))); ok('is told to the buyer', await till(async () => (await n()) === was + 1, 10), await n());
  },
  /** every item compared with the product; then rounds with nothing to do send nothing */
  async quiet() {
    const rows = await L(`SELECT p.external_id AS code, p.name, p.raw, p.old_price, p.quantity::int AS qty, p.images, o.photos, o.there, o.lot_id, o.status, o.error, o.hold, o.pending FROM products p LEFT JOIN oa_items o ON o.product_id = p.id`);
    const lots = await O(`SELECT l.id, l.external_id, l.status, l.start_price, l.old_price, l.stock, l.title, l.description, l.category_id, l.payment_methods, (SELECT json_agg(p.id ORDER BY p.position) FROM lot_photos p WHERE p.lot_id = l.id) AS photos FROM lots l WHERE l.status <> 'withdrawn'`), by = new Map(lots.map((l) => [l.external_id, l]));
    ok('no product twice', by.size === lots.length, [by.size, lots.length]); const off = rows.filter((r) => !by.has(String(r.code))); ok('only the 4 without data are missing', off.length === 4, off.map((r) => r.code));
    const on = rows.filter((r) => by.has(String(r.code))), wrong = (f) => on.filter((r) => !f(r, by.get(String(r.code)))).map((r) => r.code);
    for (const [name, f] of Object.entries({ 'all on sale': (r, l) => l.status === 'on_sale', price: (r, l) => l.start_price === r.raw['ЦенаПрайса'], 'old price': (r, l) => (l.old_price || null) === (r.old_price ? Number(r.old_price) : null), stock: (r, l) => l.stock === Math.min(99, r.qty),
      photos: (r, l) => (l.photos || []).join() === r.images.map((s) => r.photos.find((p) => p.src === s)?.id).join() && l.photos.join() === r.there.join(), 'no trouble left': (r) => !r.error && !r.hold && !r.pending.length, 'title and text': (r, l) => l.title.length > 4 && l.description.length > 20 })) { const w = wrong(f); ok(`${name}: ${on.length - w.length} of ${on.length}`, !w.length, w.slice(0, 10)); }
    await wait(1500); await olog(); await wait(12_000); let lg = await olog(); ok(`12 rounds with nothing to do: ${lg.length} requests, no writes`, lg.length > 10 && !writes(lg).length, writes(lg).slice(0, 5));
    await L(`UPDATE oa_items SET checked_at = now() - interval '2 days'`); await wait(12_000); lg = await olog(); const seen = lg.filter((x) => /^\/sales\/\d+$/.test(x.u)).length; ok(`the daily look: ${seen} items read, no writes`, seen >= 8 && !writes(lg).length, writes(lg).slice(0, 5));
    await start(); await wait(9000); lg = await olog(); ok('after a restart: no writes', !writes(lg).length, writes(lg).slice(0, 5));
  },
  /** every photo there is the photo it should be (also the ones whose answer got lost) */
  async pictures() {
    const sharp = (await import('node:module')).createRequire(import.meta.dirname + '/../../backend/package.json')('sharp'), { MEDIA = 'D:/Temp/led-scratch/oa/media', UP = info.dir } = process.env;
    const small = (f) => sharp(f).flatten({ background: '#fff' }).resize(12, 12, { fit: 'contain', background: '#fff' }).greyscale().raw().toBuffer();
    const urls = new Map((await O(`SELECT id, url FROM lot_photos`)).map((x) => [x.id, x.url])), l = await L(`SELECT p.external_id AS code, o.photos FROM oa_items o JOIN products p ON p.id = o.product_id WHERE o.lot_id IS NOT NULL`), n = l.reduce((x, r) => x + r.photos.length, 0);
    let i = 0, worst = 0; const bad = []; await Promise.all(Array.from({ length: 6 }, async () => { while (i < l.length) {
      const r = l[i++], here = await Promise.all(r.photos.map((x) => small(MEDIA + x.src.replace('/api/media', '')))), there = await Promise.all(r.photos.map((x) => small(UP + urls.get(x.id))));
      there.forEach((t, k) => { const d = here.map((h) => near(h, t)); worst = Math.max(worst, d[k]); if (d[k] > 20 || d[k] > Math.min(...d) + 1) bad.push([r.code, r.photos[k].src, d.map(Math.round)]); });
    } }));
    ok(`${n} photos of ${l.length} items are the right ones: each is nearest to its own file (worst difference ${worst.toFixed(1)} of 255)`, n > 2500 && !bad.length, bad.slice(0, 5));
  },
  /** changes here arrive there */
  async changes() {
    const p = await plain(24), price = `UPDATE products SET raw = raw || jsonb_build_object('ЦенаПрайса', $2::int) WHERE id = $1`, cat = async (s) => (await L(`SELECT id FROM site_categories WHERE slug = $1 LIMIT 1`, [s]))[0].id, chairs = await cat('office-furniture');
    await wait(2500); await olog(); const text = (x, w) => () => seen(x, (l) => l.description.includes(w)), [bag] = await L(`SELECT p.id, p.external_id AS code FROM products p JOIN product_site_categories x ON x.product_id = p.id JOIN site_categories s ON s.id = x.site_category_id JOIN oa_items o ON o.product_id = p.id AND o.status = 'on_sale' WHERE s.slug = 'bags' LIMIT 1`), before = await lot(bag.code), [mouse] = await L(`SELECT p.id, p.external_id AS code FROM products p JOIN oa_items o ON o.product_id = p.id AND o.status = 'on_sale' WHERE p.name ILIKE 'Мышь%black%' ORDER BY p.id DESC LIMIT 1`);
    const specs = async (x) => JSON.stringify(await O(`SELECT s.* FROM lot_specs s JOIN lots l ON l.id = s.lot_id WHERE l.external_id = $1 ORDER BY s.id`, [String(x.code)])), was = await specs(mouse);
    await all([
      ['price up', price, [p[0].id, p[0].price + 5000], () => seen(p[0], (l) => l.start_price === p[0].price + 5000)],
      ['price down', price, [p[1].id, p[1].price - 100], () => seen(p[1], (l) => l.start_price === p[1].price - 100)],
      ['old price', `UPDATE products SET old_price = $2 WHERE id = $1`, [p[2].id, p[2].price + 7000], () => seen(p[2], (l) => l.old_price === p[2].price + 7000 && l.start_price === p[2].price)],
      ['fewer pieces', `UPDATE products SET quantity = 2 WHERE id = $1`, [p[3].id], () => seen(p[3], (l) => l.stock === 2)],
      ['250 pieces = 99', `UPDATE products SET quantity = 250 WHERE id = $1`, [p[4].id], () => seen(p[4], (l) => l.stock === 99)],
      ['sold out', `UPDATE products SET quantity = 0 WHERE id = $1`, [p[5].id], () => seen(p[5], (l) => l.stock === 0 && l.status === 'sold_out')],
      ['hidden here', `UPDATE products SET is_visible = false WHERE id = $1`, [p[6].id], () => seen(p[6], (l) => l.status === 'sold_out')],
      ['out of the price list', `UPDATE products SET in_price_list = false WHERE id = $1`, [p[7].id], () => seen(p[7], (l) => l.status === 'sold_out')],
      ['deleted in Access', `UPDATE products SET deleted_at = now() WHERE id = $1`, [p[8].id], () => seen(p[8], (l) => l.status === 'sold_out')],
      ['no price any more', price, [p[9].id, 0], () => seen(p[9], (l) => l.status === 'sold_out')],
      ['no photo any more', `UPDATE products SET images = '[]' WHERE id = $1`, [p[10].id], () => seen(p[10], (l) => l.status === 'sold_out')],
      ['warranty', `UPDATE products SET warranty = 37 WHERE id = $1`, [p[11].id], text(p[11], '37')],
      ['corrected spec', () => web(mouse.id, { specEdit: { color: 'Red' } }), 0, async () => (await specs(mouse)) !== was],
      ['Armenian name', `UPDATE mirror_rows SET data = data || '{"Марка2": "Փորձնական անուն XYZ-1"}' WHERE tbl = 'Товары' AND key = $1`, [String(p[13].code)], () => seen(p[13], (l) => /XYZ-1/.test(l.title))],
      ['another category', `UPDATE product_site_categories SET site_category_id = $2 WHERE product_id = $1`, [bag.id, chairs], () => seen(bag, (l) => l.category_id !== before.category_id)],
      ['a new product', `INSERT INTO products (external_id, name, quantity, in_price_list, raw, images) SELECT 990001, 'Чехол для ноутбука Test 15.6" (черный)', 3, true, '{"ЦенаПрайса": 9900}', images FROM products WHERE id = $1`, [p[14].id], async () => { await L(`INSERT INTO product_site_categories (product_id, site_category_id, source) SELECT p.id, s.id, 'manual' FROM products p, site_categories s WHERE p.external_id = 990001 AND s.slug = 'bags' ON CONFLICT DO NOTHING`); return seen({ code: 990001 }, (l) => l.status === 'on_sale' && l.stock === 3); }],
      ['missing specs filled in', async () => web((await L(`SELECT id FROM products WHERE external_id = 11468`))[0].id, { specEdit: { storage: '128GB', sims: '2' } }), 0, () => seen({ code: 11468 }, (l) => l.status === 'on_sale'), 90],
    ]);
    await wait(2000); const w = writes(await olog()); console.log(`    ${w.length} writes for 17 changes`, [...new Set(w.filter((x) => x.s >= 400).map((x) => x.m + ' ' + x.u + ' ' + x.s))].join(', '));
    ok('few requests', w.length <= 26, w.map((x) => x.m + x.u + x.s));
    await all([
      ['price above the old price', price, [p[2].id, p[2].price + 9000], () => seen(p[2], (l) => l.start_price === p[2].price + 9000 && l.old_price === null)],
      ['back in stock', `UPDATE products SET quantity = 4 WHERE id = $1`, [p[5].id], () => seen(p[5], (l) => l.stock === 4 && l.status === 'on_sale')],
      ['shown again', `UPDATE products SET is_visible = true WHERE id = $1`, [p[6].id], () => seen(p[6], (l) => l.stock === p[6].qty && l.status === 'on_sale')],
      ['removed after a day', `UPDATE oa_items SET gone_since = now() - interval '25 hours' WHERE product_id = $1`, [p[7].id], async () => (await seen(p[7], (l) => l.status === 'withdrawn')) && (await at(p[7])).lot_id === null],
      ['back with a photo', `UPDATE products SET images = $2::jsonb WHERE id = $1`, [p[10].id, JSON.stringify(p[10].images)], () => seen(p[10], (l) => l.status === 'on_sale' && l.photos.length === p[10].images.length)],
    ]);
    await all([['a removed one comes back as a new item', `UPDATE products SET in_price_list = true WHERE id = $1`, [p[7].id], () => seen(p[7], (l) => l.status === 'on_sale' && l.id !== p[7].lot)]]);
    const d = await fetch(led + '/admin/discounts', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'test', pct: 10, codes: [p[15].code, p[16].code], active: true }) }).then((r) => r.json()), cut = (x) => Math.round((x.price * 0.9) / 100) * 100;
    await all([['discount rule', '', [], async () => (await seen(p[15], (l) => l.start_price === cut(p[15]) && l.old_price === p[15].price)) && (await seen(p[16], (l) => l.start_price === cut(p[16])))]]);
    await fetch(`${led}/admin/discounts/${d.id}`, { method: 'DELETE', headers: { authorization: 'Bearer ' + token } }); await all([['discount over', '', [], () => seen(p[15], (l) => l.start_price === p[15].price && l.old_price === null)]]);
    const v = (await admin('GET', '')).j; console.log('   ', JSON.stringify(v.n)); ok('nothing refused', !v.n.refused, (await admin('GET', '/items?tab=problems')).j.items.filter((x) => x.s === 'refused'));
  },
  /** photos changed here */
  async photos() {
    const sharp = (await import('node:module')).createRequire(import.meta.dirname + '/../../backend/package.json')('sharp'), fs = await import('node:fs'), { MEDIA = 'D:/Temp/led-scratch/oa/media' } = process.env, dir = MEDIA + '/products/7777777'; fs.mkdirSync(dir, { recursive: true });
    const make = async (n) => { const f = `products/7777777/${(0xabc000000 + n).toString(16).padStart(12, '0')}.webp`; await sharp({ create: { width: 700, height: 700, channels: 3, background: { r: (n * 37) % 255, g: (n * 91) % 255, b: (n * 53) % 255 } } }).webp().toFile(MEDIA + '/' + f); return '/api/media/' + f; };
    const m = await Promise.all(Array.from({ length: 40 }, (_, i) => make(i + 1))), broken = '/api/media/products/7777777/00000000dead.webp', missing = '/api/media/products/7777777/00000000beef.webp'; fs.writeFileSync(MEDIA + broken.slice(10), 'this is not a picture'); fs.rmSync(MEDIA + missing.slice(10), { force: true });
    const p = (await plain(20)).reverse().slice(0, 9), set = `UPDATE products SET images = $2::jsonb WHERE id = $1`, is = (x, want) => async () => { const r = await item(x.code), l = await lot(x.code); return l.photos.length === want.length && l.photos.map((y) => y.id).join() === want.map((w) => r.photos.find((y) => y.src === w)?.id).join() && l.photos.length === r.there.length; };
    const go = (name, x, want, sent = want) => [name, set, [x.id, JSON.stringify(sent)], is(x, want)], I = p.map((x) => x.images); await wait(1500); await olog();
    await all([go('one added at the end', p[0], [...I[0], m[0]]), go('order changed', p[1], [...I[1]].reverse()), go('one replaced', p[2], [m[1], ...I[2].slice(1)]), go('one removed', p[3], I[3].slice(1)), go('all replaced', p[4], [m[2], m[3], m[4]]), go('14 photos = the first 10', p[5], m.slice(5, 15), m.slice(5, 19)),
      go('a broken picture is left out', p[6], [m[19], m[20], m[21]], [m[19], m[20], broken, m[21]]), go('a missing file is left out', p[7], [m[22], m[23]], [m[22], missing, m[23]])]);
    let w = writes(await olog()); const by = (x) => w.filter((y) => y.u.startsWith(`/sales/${x.lot}/`) || y.u === `/sales/${x.lot}`).map((y) => `${y.m} ${y.u.split('/').slice(3, 4)}`); console.log('   ', p.slice(0, 8).map((x) => by(x).join('+')).join(' | '));
    ok('requests: 1 for a new one, 1 for the order', by(p[0]).length === 1 && by(p[1]).length === 1, [by(p[0]), by(p[1])]);
    await all([go('10 photos, 9 of them new', p[5], [m[5], ...m.slice(25, 34)])]); let least = 99; const x = p[5]; const watch = (async () => { for (let i = 0; i < 60; i++) { least = Math.min(least, (await lot(x.code)).photos?.length || 0); await wait(50); } })();
    await all([go('10 photos, all new', x, m.slice(15, 25))]); await watch; ok(`never without a photo (at least ${least})`, least >= 1);
    await fail({ n: 1, path: `/sales/${p[8].lot}/photos$`, after: true }); await all([go('the answer to an upload got lost', p[8], [...I[8], m[34], m[35]])]);
    await wait(1500); await olog(); await wait(5000); w = writes(await olog()); ok('then silence', !w.length, w.slice(0, 6)); ok('bad picture remembered', (await at(p[6])).bad_photos.join() === broken);
  },
  /** purchases with pickup codes */
  async codes() {
    await L(`INSERT INTO app_settings (key, data) VALUES ('telegram', '{"enabled": true, "token": "123:test", "chats": [{"id": -100, "title": "t"}]}') ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data`);
    const p = (await plain(16)).slice(3, 8), buyer = async (i) => { const u = (await O(`SELECT * FROM users WHERE id = $1`, [info.buyers[i]]))[0]; return { id: u.id, status: u.status, phone: u.phone, phoneVerifiedAt: u.phone_verified_at, role: u.role }; };
    const [shop] = await O(`SELECT * FROM shops WHERE id = $1`, [info.shop]), S = { id: shop.id, ownerUserId: shop.owner_user_id }, flow = (code, ev) => svc('flow', 'apply', code, ev, 'test'), qty = (x, n) => L(`UPDATE products SET quantity = $2 WHERE id = $1`, [x.id, n]), stock = (x, n) => () => seen(x, (l) => l.stock === n);
    const known = async (c) => (await L(`SELECT * FROM oa_codes WHERE code = $1`, [c]))[0], tg = async () => (await call(LDOOR + '/tg')).filter((x) => x.method === 'sendMessage'), stays = async (x, n, ms = 3500) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if ((await lot(x.code)).stock !== n) return false; return true; };
    await tg(); await wait(1500); await olog(); const c0 = (await svc('sales', 'buy', await buyer(0), p[0].lot)).voucherCode; console.log('    code', c0, 'of', p[0].qty, 'pieces');
    ok('the purchase is known here', await till(async () => (await known(c0))?.status === 'active')); ok('one piece less there, and it stays so', await stays(p[0], p[0].qty - 1)); ok('nothing had to be sent', !writes(await olog()).length);
    const t = await tg(); ok('Telegram: one message', t.length === 1 && /Покупка на OnlineAjurd/.test(t[0].text) && t[0].text.includes(String(p[0].code)) && !/Buyer|\+374/.test(t[0].text), t); console.log('   ', t[0]?.text.replaceAll('\n', ' / '));
    // handed over, the sale is written in Access later
    await flow(c0, 'issue'); ok('handed over', await till(async () => (await known(c0)).status === 'issued')); ok('still one piece less', await stays(p[0], p[0].qty - 1)); await qty(p[0], p[0].qty - 1); ok('sale in Access: the same number', await stays(p[0], p[0].qty - 1));
    // the sale is in Access first
    const c1 = (await svc('sales', 'buy', await buyer(1), p[1].lot)).voucherCode; await till(async () => known(c1)); await qty(p[1], p[1].qty - 1); ok('sale first: for a moment one less', await till(stock(p[1], p[1].qty - 2))); await flow(c1, 'issue'); ok('then right', await till(stock(p[1], p[1].qty - 1)));
    // cancelled / ran out
    const c2 = (await svc('sales', 'buy', await buyer(2), p[2].lot)).voucherCode; await till(async () => known(c2)); await flow(c2, 'refuse'); ok('cancelled: the piece is back', (await till(async () => (await known(c2)).status === 'closed')) && (await till(stock(p[2], p[2].qty))));
    // the last piece
    await qty(p[3], 1); await till(stock(p[3], 1)); const c3 = (await svc('sales', 'buy', await buyer(3), p[3].lot)).voucherCode; ok('the last piece sold: out of stock there', (await till(async () => known(c3))) && (await stays(p[3], 0)) && (await lot(p[3].code)).status === 'sold_out');
    await qty(p[3], 3); ok('3 new pieces arrive: 2 to sell', await till(stock(p[3], 2))); await flow(c3, 'issue'); await till(async () => (await known(c3)).status === 'issued'); await qty(p[3], 2); ok('sale written down: 2 left', await till(stock(p[3], 2)));
    // a day after the handing over the code doesn't count any more
    await L(`UPDATE oa_codes SET closed_at = now() - interval '25 hours' WHERE code = $1`, [c0]); ok('the next day only Access counts', await stays(p[0], p[0].qty - 1, 2500));
    // Telegram is down
    await tg(); const fs = await import('node:fs'), { tg: F } = await call(LDOOR + '/info'); fs.writeFileSync(F + '.down', ''); const c4 = (await svc('sales', 'buy', await buyer(4), p[4].lot)).voucherCode; await till(async () => known(c4)); await wait(2500); ok('Telegram down: kept', !(await known(c4)).told && !(await tg()).length);
    fs.rmSync(F + '.down'); ok('delivered later, once', (await till(async () => (await known(c4)).told)) && (await wait(1500), (await tg()).length === 1)); const v = (await admin('GET', '/desk')).j; ok('codes on the pickup desk, the buyer only at the open one', v.items.length === 5 && v.items[0].code === c4 && /3749/.test(v.items[0].buyer?.phone) && v.items.slice(1).every((x) => !x.buyer), v.items.slice(0, 2));
    ok('no buyer data in the table', !/Buyer|3749100001/.test(JSON.stringify(await L(`SELECT * FROM oa_codes`))));
  },
  /** their failures, limits, a refused key, our lost table */
  async trouble() {
    const p = (await plain(14)).slice(2, 12), price = (x, n) => L(`UPDATE products SET raw = raw || jsonb_build_object('ЦенаПрайса', $2::int) WHERE id = $1`, [x.id, n]), is = (x, n) => () => seen(x, (l) => l.start_price === n), view = async () => (await admin('GET', '')).j, okAgain = (sec) => till(async () => (await view()).link.ok, sec);
    await wait(1500); await fail({ n: 9999, status: 503 }); await price(p[0], p[0].price + 1000); let v = await till(async () => { const x = await view(); return !x.link.ok && x; }); ok('they are down: said so', v && v.link.why === 'down', v?.link);
    await wait(3000); await fail({ n: 0 }); ok('then the price arrives', (await till(is(p[0], p[0].price + 1000))) && (await okAgain()));
    await fail({ n: 1, status: 429, retry: 5 }); v = await till(async () => { const x = await view(); return x.link.why === 'limit' && x; }); await olog(); await wait(3000); ok('limit: quiet for as long as they ask', v && !(await olog()).length, v?.link); ok('and goes on', await okAgain());
    // one item that always fails doesn't hold up the others
    await fail({ n: 9999, path: `^PATCH /sales/${p[1].lot}$`, status: 500 }); await price(p[1], p[1].price + 1000); await wait(1200); await price(p[2], p[2].price + 1000); ok('others go on', await till(is(p[2], p[2].price + 1000), 8));
    v = await till(async () => (await admin('GET', '/items?tab=problems')).j.items.find((x) => x.code === p[1].code), 25); ok('shown as a problem with the next try', v && v.s === 'refused' && v.trouble.retry > Date.now(), v); await fail({ n: 0 }); ok('sent later', await till(is(p[1], p[1].price + 1000), 40)); ok('no problem any more', await till(async () => !(await at(p[1])).error, 5));
    // a refusal isn't repeated until the data change; the price still goes
    await fail({ n: 1, path: `^PATCH /sales/${p[3].lot}$`, status: 400, body: { code: 'VALIDATION', fields: { title: 'TITLE_WORDS' } } }); await L(`UPDATE products SET warranty = 41 WHERE id = $1`, [p[3].id]); v = await till(async () => (await admin('GET', '/items?tab=problems')).j.items.find((x) => x.code === p[3].code)); ok('refused with the reason', v?.trouble?.fields?.title === 'TITLE_WORDS' && v.trouble.retry === null, v);
    await olog(); await wait(3000); ok('not repeated', !writes(await olog()).length); await price(p[3], p[3].price + 1000); ok('the price still goes', await till(is(p[3], p[3].price + 1000))); ok('text is still the old one', !(await lot(p[3].code)).description.includes('41'));
    ok('"send again" repeats it', (await admin('POST', `/items/${p[3].id}/again`)).s === 201 && (await till(() => seen(p[3], (l) => l.description.includes('41'))))); await L(`UPDATE products SET warranty = NULL WHERE id = $1`, [p[3].id]);
    // the key
    await O(`UPDATE api_keys SET scopes = array_remove(scopes, 'vouchers:read')`); v = await till(async () => { const x = await view(); return x.link.why === 'key' && x; }); ok('a permission is missing', v?.link.text === 'SCOPE_MISSING', v?.link); await O(`UPDATE api_keys SET scopes = array_append(scopes, 'vouchers:read')`); ok('works again by itself', await okAgain(20));
    await start({ OA_KEY: 'oa_live_' + 'x'.repeat(40) }); await olog(); v = await till(async () => { const x = await view(); return x.link.why === 'key' && x; }); await wait(7000); const n = (await olog()).length; ok(`wrong key: said so, only ${n} request(s) in 7 rounds`, v?.link.text === 'API_KEY_INVALID' && n <= 2, v?.link);
    // our table comes back from an older copy: three items are unknown, one is remembered as a draft
    const before = (await O(`SELECT count(*)::int n FROM lots`))[0].n; await call(LDOOR + '/kill'); await L(`DELETE FROM oa_items WHERE product_id = ANY($1::int[])`, [[p[4].id, p[5].id, p[6].id]]); await L(`UPDATE oa_items SET step = 'draft', status = 'draft', photos = '[]', there = '{}', sent = '{}', seen = '{}' WHERE product_id = $1`, [p[7].id]); await price(p[4], p[4].price + 3000); await start();
    ok('found again by their code', await till(async () => (await at(p[4])).lot_id === p[4].lot && (await at(p[5])).lot_id === p[5].lot && (await at(p[6])).lot_id === p[6].lot, 60)); ok('and up to date', await till(is(p[4], p[4].price + 3000), 60)); ok('the "draft" is on sale', await till(async () => (await at(p[7])).step === 'live', 60)); await wait(6000);
    ok('no item twice', (await O(`SELECT count(*)::int n FROM lots`))[0].n === before); const l = await lot(p[5].code); ok('photos as they were', l.photos.length === p[5].images.length, l.photos); for (const x of p) await price(x, x.price);
  },
  /** their usual limit, 60 requests and 20 changes a minute: we stay below it, prices go first */
  async pace() {
    // the limit is lowered while the program works with the old one: refused once, then it keeps to the new one
    await start({ OA_EVERY_MS: '1000' }); await wait(61_000); // over there the changes of the program before this one count for a minute
    await O(`UPDATE shops SET api_rate_limit = 60`); await till(async () => (await admin('GET', '')).j.link.why === 'limit', 70); let lg = await olog(); ok(`the lowered limit is noticed: refused ${lg.filter((x) => x.s === 429).length} time(s)`, lg.filter((x) => x.s === 429).length === 1, lg.filter((x) => x.s === 429));
    const p = await plain(30), t = Date.now(); await L(`UPDATE products SET raw = raw || jsonb_build_object('ЦенаПрайса', (raw->>'ЦенаПрайса')::int + 700) WHERE id = ANY($1::int[])`, [p.map((x) => x.id)]);
    const done = async () => (await O(`SELECT external_id, start_price FROM lots WHERE external_id = ANY($1) AND status = 'on_sale'`, [p.map((x) => String(x.code))])).filter((l) => l.start_price === p.find((x) => String(x.code) === l.external_id).price + 700).length;
    ok('30 prices arrive', await till(async () => (await done()) === 30, 240), await done()); console.log(`    after ${((Date.now() - t) / 1000).toFixed(0)} s`); await till(async () => !(await admin('GET', '')).j.loading, 60);
    const l = await olog(), most = (x) => Math.max(...x.map((a) => x.filter((b) => b.at >= a.at && b.at < a.at + 60_000).length)); console.log(`    ${l.length} requests, most in a minute ${most(l)}, changes ${most(writes(l))}`); ok('never refused for too many', !l.some((x) => x.s === 429) && most(l) <= 60 && most(writes(l)) <= 20, l.filter((x) => x.s === 429).length);
    await L(`UPDATE products SET raw = raw || jsonb_build_object('ЦенаПрайса', (raw->>'ЦенаПрайса')::int - 700) WHERE id = ANY($1::int[])`, [p.map((x) => x.id)]); await till(async () => (await done()) < 25, 60); await wait(6500); // the round waits for the limit now
    for (const mode of ['off', 'on']) { const t1 = Date.now(), r = await admin('POST', '/mode', { mode }); ok(`"${mode}" in the middle of a slow round: ${((Date.now() - t1) / 1000).toFixed(1)} s`, r.s === 201 && Date.now() - t1 < 5000, r); await wait(4000); }
    await O(`UPDATE shops SET api_rate_limit = 6000`); await start(); await till(async () => (await L(`SELECT count(*)::int n FROM oa_items o JOIN products p ON p.id = o.product_id WHERE p.id = ANY($1::int[]) AND (o.sent->>'startPrice')::int = (p.raw->>'ЦенаПрайса')::int`, [p.map((x) => x.id)]))[0].n === 30, 60);
  },
  /** their limit per day: with a fifth left only codes, prices and stock go out */
  async day() {
    const p = await plain(3), turn = (x) => L(`UPDATE products SET images = $2 WHERE id = $1`, [x.id, JSON.stringify([...x.images].reverse())]), first = async (x) => (await lot(x.code)).photos.map((y) => y.id).join(), was = await first(p[1]);
    await fail({ n: 1, path: 'GET /shop$', status: 200, body: { name: 'LED TEST', slug: 'led-test', status: 'active', limits: { perMinute: 6000, writesPerMinute: 2000, perDay: 110 } } }); await start();
    ok('the page says so', await till(async () => (await admin('GET', '')).j.scarce === true, 100)); await wait(1500); await olog();
    await turn(p[1]); await L(`UPDATE products SET warranty = 45 WHERE id = $1`, [p[2].id]); await wait(2500); await L(`UPDATE products SET raw = raw || jsonb_build_object('ЦенаПрайса', $2::int) WHERE id = $1`, [p[0].id, p[0].price + 500]);
    ok('a price still goes', await till(() => seen(p[0], (l) => l.start_price === p[0].price + 500))); await wait(2500); const lg = writes(await olog()); ok('photos and texts wait', lg.length === 1 && (await first(p[1])) === was, lg);
    await start(); ok('they go when there is room again', (await till(async () => (await first(p[1])) === was.split(',').reverse().join(), 60)) && (await till(async () => /45/.test((await lot(p[2].code)).description), 60)), [await first(p[1]), was]); ok('the page is quiet again', (await admin('GET', '')).j.scarce === false);
    await L(`UPDATE products SET images = $2 WHERE id = $1`, [p[1].id, JSON.stringify(p[1].images)]); await L(`UPDATE products SET warranty = NULL WHERE id = $1`, [p[2].id]); await L(`UPDATE products SET raw = raw || jsonb_build_object('ЦенаПрайса', $2::int) WHERE id = $1`, [p[0].id, p[0].price]); await wait(4000);
  },
  /** hands: somebody works in the shop's account there, or the administrator here */
  async hands() {
    const [shop] = await O(`SELECT * FROM shops WHERE id = $1`, [info.shop]), S = { ...shop, ownerUserId: shop.owner_user_id }, p = (await plain(18)).slice(4, 16), old = await Promise.all(p.map((x) => lot(x.code))), due = (x) => L(`UPDATE oa_items SET checked_at = now() - interval '30 days' WHERE product_id = $1`, [x.id]), back = (i, f) => () => seen(p[i], (l) => f(l, old[i]));
    const edit = (i, q) => () => O(`UPDATE lots SET ${q}, updated_at = now() WHERE id = $1`, [p[i].lot]); await wait(1500);
    await all([['title changed there', edit(0, `title = 'Changed'`), 0, back(0, (l, o) => l.title === o.title)], ['price changed there', edit(1, 'start_price = 111'), 0, back(1, (l, o) => l.start_price === o.start_price)], ['stock changed there', edit(2, 'stock = 77'), 0, back(2, (l, o) => l.stock === o.stock)],
      ['text changed there (found by the daily look)', async () => { await edit(3, `description = 'Something else'`)(); await due(p[3]); }, 0, back(3, (l, o) => l.description === o.description)],
      ['photo deleted there (daily look)', async () => { await svc('lots', 'deletePhoto', S, p[4].lot, old[4].photos[0].id); await due(p[4]); }, 0, back(4, (l, o) => l.photos.length === o.photos.length && l.photos[0].id !== o.photos[0].id)]]);
    // taken down there → not sent again until somebody says so
    await svc('lots', 'withdraw', S, p[5].lot); await O(`UPDATE lots SET status = 'suspended', updated_at = now() WHERE id = $1`, [p[6].lot]); const state = async (x) => (await admin('GET', `/items?tab=problems&q=${x.code}`)).j.items[0]?.s;
    ok('removed there', await till(async () => (await state(p[5])) === 'removed')); ok('blocked there', await till(async () => (await state(p[6])) === 'blocked')); await L(`UPDATE products SET quantity = 7 WHERE id = ANY($1::int[])`, [[p[5].id, p[6].id]]); await olog(); await wait(3000); ok('both are left alone', !writes(await olog()).length);
    ok('a blocked one can\'t be sent again', (await admin('POST', `/items/${p[6].id}/again`)).s === 400); ok('a removed one can', (await admin('POST', `/items/${p[5].id}/again`)).s === 201 && (await till(() => seen(p[5], (l) => l.status === 'on_sale' && l.id !== p[5].lot && l.stock === 7))));
    await O(`UPDATE lots SET status = 'on_sale', updated_at = now() WHERE id = $1`, [p[6].lot]); ok('unblocked: goes on by itself', await till(() => seen(p[6], (l) => l.stock === 7)));
    // pause
    ok('pause', (await admin('POST', '/mode', { mode: 'off' })).j.mode === 'off'); await olog(); await L(`UPDATE products SET quantity = 8 WHERE id = $1`, [p[7].id]); await wait(3500); ok('silence', !(await olog()).length); let v = (await admin('POST', '/mode', { mode: 'on' })).j; ok('continue', v.mode === 'all'); ok('caught up', await till(() => seen(p[7], (l) => l.stock === 8)));
    // a category is switched off for them
    const [c] = await L(`SELECT s.id, count(*)::int n FROM site_categories s JOIN product_site_categories x ON x.site_category_id = s.id JOIN oa_items o ON o.product_id = x.product_id AND o.status = 'on_sale' WHERE s.slug = 'mouse-pads' GROUP BY 1`), pads = async (st) => (await L(`SELECT count(*)::int n FROM product_site_categories x JOIN oa_items o ON o.product_id = x.product_id WHERE x.site_category_id = $1 AND o.status = $2`, [c.id, st]))[0].n;
    const put = (oaSlug) => fetch(`${led}/admin/site-categories/${c.id}`, { method: 'PATCH', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ oaSlug }) }).then(async (r) => [r.status, await r.json()]), [[was]] = [await L(`SELECT oa_slug FROM site_categories WHERE id = $1`, [c.id])];
    ok('bad category 400', (await put('Not A Slug!'))[0] === 400); ok('category switched off', (await put('-'))[1].oaSlug === '-' && (await till(async () => (await pads('sold_out')) === c.n))); ok('and on again', (await put(was.oa_slug))[1].oaSlug === was.oa_slug && (await till(async () => (await pads('on_sale')) === c.n)));
    const cats = (await admin('GET', '/categories')).j; ok(`${cats.length} categories for the form`, cats.length > 50 && cats.every((x) => x.ru && x.en) && cats.some((x) => x.slug === was.oa_slug), cats.slice(0, 2)); console.log('   ', cats.slice(0, 2).map((x) => x.ru).join(' | '));
    v = (await admin('GET', '')).j; console.log('   ', JSON.stringify(v.n)); const s1 = (await admin('GET', '/items?tab=live&page=2')).j; ok('pages of 50', s1.items.length === 50 && s1.total === v.n.on_sale + (v.n.sold_out || 0) + (v.n.gone || 0), [s1.total, v.n]);
    await L(`UPDATE products SET quantity = $2 WHERE id = $1`, [p[5].id, p[5].qty]); await L(`UPDATE products SET quantity = $2 WHERE id = $1`, [p[6].id, p[6].qty]);
  },
  /** everything off, then five again */
  async clear() {
    const [b] = await plain(1); await till(async () => !(await admin('GET', '')).j.loading, 60); const blocked = 1 + (await O(`SELECT count(*)::int n FROM lots WHERE status = 'suspended'`))[0].n, t = Date.now(); await O(`UPDATE lots SET status = 'suspended', updated_at = now() WHERE id = $1`, [b.lot]); await till(async () => (await at(b)).hold === 'blocked'); ok('take everything off', (await admin('POST', '/mode', { mode: 'clear' })).j.mode === 'clear');
    const v = await till(async () => { const x = (await admin('GET', '')).j; return x.mode === 'off' && x; }, 280); ok(`done after ${((Date.now() - t) / 1000).toFixed(0)} s, switched off by itself`, !!v); const n = Object.fromEntries((await O(`SELECT status, count(*)::int n FROM lots GROUP BY 1`)).map((x) => [x.status, x.n])); console.log('   ', JSON.stringify(n), JSON.stringify(v.n));
    ok('nothing is left there but the blocked one', Object.keys(n).every((k) => ['withdrawn', 'suspended'].includes(k)) && n.suspended === blocked, n); ok('codes stay', (await O(`SELECT count(*)::int n FROM vouchers`))[0].n >= 0); await olog(); await wait(2500); ok('silence', !(await olog()).length);
    const codes = v.first.map((x) => x.code); ok('five again', (await admin('POST', '/mode', { mode: 'first', codes })).s === 201 && (await till(async () => (await O(`SELECT count(*)::int n FROM lots WHERE status IN ('on_sale', 'moderation')`))[0].n === 5, 60))); await wait(2500); ok('only five', (await O(`SELECT count(*)::int n FROM lots WHERE status IN ('on_sale', 'moderation', 'draft')`))[0].n === 5);
  },
};
Object.assign(suites, (await import('./auctions.mjs')).default({ L, O, svc, fail, olog, call, LDOOR, info, OAPI, admin, led, token, workerToken, ok, till, wait, start, item, writes }));
if (!(await fetch(led + '/shop/categories').then((r) => r.ok, () => false))) await start(); // a suite before this one stopped in the middle
try { await suites[SUITE](); } catch (e) { bad++; console.log('ERROR', e.stack); }
console.log(`${SUITE}: ${good} ok, ${bad} failed`); const le = (await call(LDOOR + '/log')).filter((x) => /ERROR/.test(x)); if (le.length) console.log('LED errors:', le.slice(0, 5)); const i = await call(LDOOR + '/info'); if (i.blocked) console.log('blocked requests:', [...new Set(i.blocked.trim().split('\n'))]);
