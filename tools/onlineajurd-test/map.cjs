// How every product on the site would look on OnlineAjurd (backend/src/onlineajurd-map.ts), without sending anything: what is missing, which values fall
// into "other", texts that are too long. The catalog comes from two files made of the public API of the site, the forms from the test stand (oa-server.mjs).
//   node map.cjs <dist folder> <full.json> <prodcat.json> <door, e.g. http://127.0.0.1:5462> <api, e.g. http://127.0.0.1:5310/api/v1/partner> [code …]
const fs = require('fs'), path = require('path');
const [,, DIST, FULL, CATS, DOOR, API, ...show] = process.argv;
const { itemOf, placeOf } = require(path.resolve(DIST, 'onlineajurd-map.js')), mig = fs.readFileSync(path.resolve(DIST, 'migrations/1767400000000-onlineajurd.js'), 'utf8');
const MAP = eval('({' + /const CATEGORIES = \{([\s\S]*?)\n\};/.exec(mig)[1] + '})');
(async () => {
  const { key } = await (await fetch(DOOR + '/info')).json(), get = async (u) => (await fetch(API + u, { headers: { authorization: 'Bearer ' + key } })).json();
  const cats = await get('/categories'), bySlug = new Map(cats.map((c) => [c.slug, c])), defs = {}, parents = new Set(cats.map((c) => c.parentId));
  const full = JSON.parse(fs.readFileSync(FULL, 'utf8')), paths = JSON.parse(fs.readFileSync(CATS, 'utf8'));
  const slugOf = (p) => { for (let x = p; x; x = x.includes('/') ? x.slice(0, x.lastIndexOf('/')) : '') if (MAP[x]) return MAP[x]; return null; };
  for (const [p, s] of Object.entries(MAP)) if (!bySlug.has(s) || parents.has(bySlug.get(s).id)) console.log('BAD CATEGORY', p, s);
  let ok = 0; const miss = [], other = {}, count = {}, bad = [], free = {};
  for (const [code, i] of Object.entries(full)) {
    const l = (paths[code] || []).sort((a, b) => b.split('/').length - a.split('/').length), path = l.find(slugOf); if (!path) { miss.push([code, 'no category', i.name]); continue; }
    const src = { code: Number(code), name: i.name, nameHy: i.nameHy, brand: i.brand, specs: Object.fromEntries(i.specs.map((s) => [s.k, s.v])), path, price: i.price, old: i.oldPrice, stock: i.stock?.qty ?? 1, warranty: 12, credit: i.price >= 50000, cash: i.price <= 300000 };
    const slug = placeOf(slugOf(path), src), c = bySlug.get(slug), d = (defs[slug] ||= await get(`/categories/${c.id}/specs`)), o = itemOf(src, c.id, d), b = o.body;
    count[slug] = (count[slug] || 0) + 1;
    if (o.missing.length) miss.push([code, slug + ': ' + o.missing.map((m) => m.key).join(', '), i.name]); else ok++;
    for (const [k, v] of Object.entries(b.specValues)) { if (v === 'other') { const x = `${slug}.${k}`; (other[x] ||= []).push(k === 'brand' ? i.brand : i.name.slice(0, 70)); }
      const s = d.find((y) => y.key === k); if (s.type === 'select' && !s.options.some((y) => y.key === v)) bad.push([code, k, v]); if (s.type === 'text' && v.length > 60) bad.push([code, k, v]); if (s.type === 'number' && !(v > 0)) bad.push([code, k, v]); }
    for (const s of d) if (b.specValues[s.key] === undefined) { const x = `${slug}.${s.key}`; free[x] = (free[x] || 0) + 1; }
    if (b.title.length > 120 || b.title.length < 5 || !b.description || b.specs.length > 30 || b.specs.some((s) => !s.k || !s.v || s.k.length > 60)) bad.push([code, b.title]);
    if (show.includes(code)) console.log(JSON.stringify(b, null, 1));
  }
  console.log('products', Object.keys(full).length, 'ready', ok); console.log(count);
  console.log('MISSING'); miss.forEach((m) => console.log('  ', m.join(' | ')));
  console.log('OTHER'); for (const [k, v] of Object.entries(other)) console.log('  ', k, v.length, [...new Set(v)].join('; ').slice(0, 400));
  console.log('NOT FILLED IN'); console.log(Object.entries(free).filter(([k]) => !/monitor$/.test(k)).map(([k, n]) => `${k} ${n}/${count[k.split('.')[0]]}`).join(', '));
  console.log('BAD', bad.length, JSON.stringify(bad.slice(0, 20)));
})();
