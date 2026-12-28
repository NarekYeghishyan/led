// Compares the partner API of this site with the old program (api.led.am), answer by answer: status, content type, body byte for byte.
//   node compare.mjs <old base> <new base> <login:password> [pages of each long list, default 40] [part, e.g. 2/4]
// Both must have the same data: import the same dump with `node dist/partner-cli.js … --no-sync` and keep the sync away while it runs
// (psql: SELECT pg_advisory_lock(74401); SELECT pg_sleep(600)). Never against the live api.led.am.
const [OLD, NEW, AUTH, MAX = '40', PART = '1/1'] = process.argv.slice(2);
if (!AUTH) { console.error('node compare.mjs <old base> <new base> <login:password> [pages]'); process.exit(1); }
const basic = 'Basic ' + Buffer.from(AUTH).toString('base64');
const RES = ['s1_brand', 's1_brand_ml', 's1_category', 's1_category_ml', 's1_datasource', 's1_datasource_ml', 's1_options', 's1_options_ml', 's1_options_usage', 's1_product', 's1_product_ml', 's1_product_options_rel', 's1_product_gallery_rel'];
const esc = (s) => s.replaceAll('/', '\\/');
const get = async (base, path, o = {}) => {
  const r = await fetch(base + path, { redirect: 'manual', method: o.method, headers: { accept: 'application/json', ...(o.anon ? {} : { authorization: basic }), ...o.headers }, body: o.body });
  const text = (await r.text()).replaceAll(esc(base), '{B}').replaceAll(base, '{B}');
  return { status: r.status, type: (r.headers.get('content-type') || '').toLowerCase().replace(/;.*/, ''), auth: r.headers.get('www-authenticate'), allow: r.headers.get('allow'), text };
};
let ok = 0, bad = 0;
const check = async (path, o) => {
  const [a, b] = await Promise.all([get(OLD, path, o), get(NEW, path, o)]);
  if (a.type === 'text/html') a.text = b.text = ''; // error pages for people
  if (a.status === 404 && a.type.includes('problem')) a.text = a.text.replace(/^\{"trace":\[.*\],(?="type")/s, '{'); // the local copy shows its code trace
  const diff = ['status', 'type', 'auth', 'allow', 'text'].filter((k) => a[k] !== b[k]);
  if (!diff.length) { ok++; return a; }
  bad++;
  if (bad <= 15) { console.log('DIFF', o?.method || 'GET', path, JSON.stringify(o?.headers || {})); for (const k of diff) { let i = 0; if (k === 'text') while (a.text[i] === b.text[i] && i < a.text.length) i++; const f = Math.max(0, i - 60); console.log(`  ${k}\n    old ${String(a[k]).slice(f, i + 160)}\n    new ${String(b[k]).slice(f, i + 160)}`); } }
  return a;
};
const t0 = Date.now(), jobs = [];
for (const r of RES) {
  const first = JSON.parse((await check(`/${r}`)).text), pages = first.page_count, n = Math.min(pages, Number(MAX));
  const list = new Set([1, 2, pages - 1, pages].filter((p) => p >= 1 && p <= pages));
  for (let i = 0; i < n; i++) list.add(1 + Math.floor((i * (pages - 1)) / Math.max(1, n - 1)));
  for (const p of list) jobs.push([`/${r}?page=${p}`]);
  for (const x of first._embedded[r].filter((_, i) => i % 9 === 0)) jobs.push([`/${r}/${x.id}`]);
  jobs.push([`/v1/${r}?page=2`], [`/${r}?page=${pages + 1}`], [`/${r}/99999999`]);
  console.log(r, `${list.size} of ${pages} pages`);
}
const A = (accept) => ({ headers: { accept } });
jobs.push(['/s1_brand', { anon: true }], ['/s1_brand', { anon: true, method: 'POST' }], ['/s1_brand', { anon: true, method: 'OPTIONS' }], ['/s1_brand/2', { anon: true }], ['/zzz', { anon: true }], ['/zzz'],
  ['/s1_brand', { headers: { authorization: 'Basic ' + btoa('nobody:x') } }], ['/s1_brand', { method: 'POST', headers: { authorization: 'Basic ' + btoa('nobody:x') } }], ['/s1_brand', { headers: { authorization: 'Bearer abc' } }], ['/s1_brand', { headers: { authorization: 'Basic ' + btoa(AUTH + 'x') } }],
  ...['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'].flatMap((method) => [['/s1_brand', { method }], ['/s1_brand/2', { method }]]), ['/s1_brand', { method: 'POST', body: '{bad', headers: { 'content-type': 'application/json' } }],
  ...['text/html', 'application/xml', '*/*', 'application/*', 'application/hal+json', 'application/vnd.led.v1+json', 'application/vnd.led.v2+json', 'text/html,application/xhtml+xml,*/*;q=0.8', 'application/xml, application/json;q=0.5', 'text/*', 'application/problem+json'].map((a) => ['/s1_brand/2', A(a)]),
  ...['', '0', '-1', 'abc', '1.5', '02', '%202', '1e1', '2abc', '+2', '2&page=3', '99999999999999999999'].map((p) => [`/s1_brand?page=${p}`]), ['/s1_brand?page%5B%5D=2'], ['/s1_brand?page=2&limit=5&x=1'], ['/s1_brand?limit=5'], ['/s1_brand?'], ['/s1_brand/2?page=3'],
  ['/s1_brand/2abc'], ['/s1_brand/abc'], ['/s1_brand/%202'], ['/s1_brand/'], ['/s1_brand/2/'], ['/s1_brand/2/3'], ['/s1_category/-10'], ['/v2/s1_brand'], ['/v1/s1_brand/2'], ['/S1_brand'], ['/v1'], ['//s1_brand']);
const [part, parts] = PART.split('/').map(Number), mine = jobs.filter((_, i) => i % parts === part - 1);
await Promise.all([0, 1].map(async () => { for (let j; (j = mine.shift());) await check(...j); }));
console.log(`${ok} equal, ${bad} different, ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(bad ? 1 : 0);
