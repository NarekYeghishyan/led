/**
 * "Restore from this copy" (admin «Резервные копии», backup.ts): what comes back, what never changes, the comparison and the writing.
 *
 * The copy is NOT put in place of the live database, because a shop goes on after the copy was made:
 *  - Access data (products, stock, prices, categories) stays as it is now. The agent on the store server remembers what it has already sent and
 *    does not send it again, so an old database would silently show old stock and prices.
 *  - Orders, customers and payments stay as they are now: orders placed after the copy must not disappear, sent ones must not become new again.
 *  - Staff logins, Telegram and journals stay as they are now (no old passwords, no dismissed worker back).
 * What comes back is the site's own content, in five areas the admin ticks: catalog, products (photos, texts, specs…), prices, pages, settings.
 *
 * Two ways: normally what was deleted or changed since the copy comes back and what was ADDED after it stays; `exact` also removes the
 * added things, so the area becomes exactly as in the copy (the default for undoing a restore).
 *
 * Everything is written in one transaction while nobody else can write these tables, then compared with the copy again before it is committed.
 */
import type { EntityManager } from 'typeorm';
import { categoryPaths, recordPathChanges } from './url-redirects';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
type Q = { query: (sql: string, args?: unknown[]) => Promise<any> };

export const AREAS = ['catalog', 'products', 'prices', 'pages', 'settings'] as const;
export type AreaKey = (typeof AREAS)[number];
export type What = 'back' | 'change' | 'added';
export interface Item { what: What; name: string; id?: number; code?: number; fields?: string[] }
/** n = things that come back or change; added = things made after the copy (they stay, `exact` removes them) */
export interface Part { key: string; n: number; added: number; items: Item[] }
export interface Area { key: AreaKey; parts: Part[] }

// ------------------------------------------------------------------ scope

/** What the button does with every table. A new table must be added here: until then notCovered() shows it on the admin page. */
const TABLES: Record<string, 'restored' | 'partly' | 'kept'> = {
  site_categories: 'restored', site_icons: 'restored', product_site_categories: 'restored', product_ai_categories: 'restored', url_redirects: 'restored',
  discounts: 'restored', site_blocks: 'restored',
  products: 'partly', app_settings: 'partly', product_names_en: 'partly',
  categories: 'kept', currencies: 'kept', mirror_rows: 'kept', mirror_tables: 'kept', sync_log: 'kept', // Access
  customers: 'kept', customer_orders: 'kept', customer_order_items: 'kept', customer_order_events: 'kept', order_payments: 'kept', order_payment_events: 'kept',
  order_telegram: 'kept', customer_wishlist: 'kept', customer_favorites: 'kept', customer_reset_codes: 'kept', customer_import_log: 'kept',
  admin_users: 'kept', login_log: 'kept', change_log: 'kept', migrations: 'kept',
  deals: 'kept', product_photo_jobs: 'kept', product_compat: 'kept', // today's deals, AI work
  oa_items: 'kept', oa_codes: 'kept', oa_auctions: 'kept', // what is on OnlineAjurd now
  partner_rows: 'kept', partners: 'kept', // partner API: ids the partner sites have stored, their logins
};
/** The site's own columns of `products`, by part of the preview. A new web column must be added here. */
const PRODUCT = {
  photos: ['images'],
  texts: ['web_description', 'seo_title', 'seo_description', 'web'],
  features: ['spec_edit'], // values corrected by hand; the list of all specs is the setting 'specs'
  other: ['is_visible', 'slug', 'warranty'],
  promo: ['old_price', 'special_price', 'own_discount', 'promo_from', 'promo_to'],
};
const WEB_COLUMNS = Object.values(PRODUCT).flat();
/** … and the ones that stay: from Access, or counted again by themselves */
const KEPT_COLUMNS = ['id', 'external_id', 'barcode', 'category_external_id', 'name', 'brand', 'unit', 'price', 'currency_external_id', 'quantity', 'in_price_list',
  'discontinued', 'note', 'weight', 'volume', 'raw', 'deleted_at', 'synced_at', 'held', 'discount_pct', 'special_now', 'created_at', 'updated_at'];
const SETTINGS = ['placement', 'photo_auto', 'photo_shops', 'deal', 'compat_auto'];
const KEPT_SETTINGS = ['telegram', 'admin_alerts', 'admin_alerts_state', 'photo_auto_stock', 'onlineajurd'];

/** Tables, product columns and settings nobody has decided about yet (added to the site later than this list). */
export async function notCovered(q: Q): Promise<string[]> {
  const t: { t: string }[] = await q.query(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
  const c: { c: string }[] = await q.query(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' ORDER BY 1`);
  const s: { key: string }[] = await q.query(`SELECT key FROM app_settings ORDER BY 1`);
  const cols = new Set([...WEB_COLUMNS, ...KEPT_COLUMNS, 'site_cats_manual']), sets = new Set([...SETTINGS, ...KEPT_SETTINGS, 'specs']);
  return [...t.filter((x) => !TABLES[x.t]).map((x) => x.t), ...c.filter((x) => !cols.has(x.c)).map((x) => `products.${x.c}`),
    ...s.filter((x) => !sets.has(x.key)).map((x) => `app_settings: ${x.key}`)];
}

// ------------------------------------------------------------------ reading

/** The site's own content, as plain JSON rows. */
export interface Site {
  cats: Row[]; icons: Row[]; placed: Row[]; ai: Row[]; redirects: Row[]; discounts: Row[]; blocks: Row[]; settings: Row[]; names: Row[];
  /** id, external_id, name, site_cats_manual + WEB_COLUMNS */ products: Row[];
}
const rows = async (q: Q, sql: string): Promise<Row[]> => (await q.query(`SELECT to_jsonb(t) AS r FROM (${sql}) t`)).map((x: { r: Row }) => x.r);

export async function readSite(q: Q): Promise<Site> {
  return {
    cats: await rows(q, 'SELECT * FROM site_categories ORDER BY id'),
    icons: await rows(q, 'SELECT * FROM site_icons ORDER BY id'),
    placed: await rows(q, 'SELECT * FROM product_site_categories ORDER BY product_id, site_category_id'),
    ai: await rows(q, 'SELECT * FROM product_ai_categories'),
    redirects: await rows(q, 'SELECT from_path, to_path, source, note FROM url_redirects'),
    discounts: await rows(q, 'SELECT * FROM discounts ORDER BY id'),
    blocks: await rows(q, 'SELECT * FROM site_blocks ORDER BY key'),
    settings: await rows(q, 'SELECT * FROM app_settings ORDER BY key'),
    names: await rows(q, 'SELECT * FROM product_names_en'),
    products: await rows(q, `SELECT id, external_id, name, site_cats_manual, ${WEB_COLUMNS.join(', ')} FROM products ORDER BY id`),
  };
}

// ------------------------------------------------------------------ comparing

const isObj = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
/** nothing written: null, '', [], {} or an object with nothing written inside */
const empty = (v: unknown): boolean => v === null || v === undefined || v === '' || (Array.isArray(v) ? !v.length : isObj(v) && Object.values(v).every(empty));
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v ?? null);
/** jsonb values come from PostgreSQL in a fixed order, so nearly always the first look is enough */
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const by = <K>(list: Row[], key: string) => new Map<K, Row>(list.map((r) => [r[key] as K, r]));

const MAX_PHOTOS = 12, MAX_DEPTH = 3; // as in photos.ts / site-categories.ts
/** Texts: what is written in the copy wins, what was empty in it stays as it is now. */
const mergeTexts = (c: any, l: any): any => (isObj(c) && isObj(l) ? Object.fromEntries([...new Set([...Object.keys(l), ...Object.keys(c)])].map((k) => [k, mergeTexts(c[k], l[k])])) : empty(c) ? l : c);
/** Photos: all photos of the copy in its order, then the ones added later. Nothing of the copy is missing → the list stays as it is. */
const mergePhotos = (c: string[], l: string[]) => {
  const left = l.filter((x) => c.includes(x));
  return same(left, c) ? l : [...c, ...l.filter((x) => !c.includes(x))].slice(0, MAX_PHOTOS);
};
/** The value of a product column when added things stay. */
function keep(col: string, c: any, l: any) {
  if (col === 'images') return mergePhotos(c || [], l || []);
  if (col === 'spec_edit') return { ...l, ...c }; // here '' is a decision ("hide this row"), not an empty value
  return mergeTexts(c, l);
}

const part = (key: string): Part => ({ key, n: 0, added: 0, items: [] });
function note(p: Part, changed: boolean, added: boolean, item: Omit<Item, 'what'>, back: boolean) {
  if (changed) p.n++;
  if (added) p.added++;
  if (changed || added) p.items.push({ ...item, what: changed ? (back ? 'back' : 'change') : 'added' });
}

/** Rows with their own key (categories, discounts, pages, settings): in the copy only → back, in both and different → change, now only → added. */
function compareRows(p: Part, live: Row[], copy: Row[], key: string, skip: string[], name: (r: Row) => string) {
  const L = by(live, key), C = by(copy, key);
  for (const [k, c] of C) {
    const l = L.get(k), fields = l ? Object.keys(c).filter((f) => !skip.includes(f) && !same(c[f], l[f])) : [];
    note(p, !l || fields.length > 0, false, { name: name(c), ...(typeof k === 'number' ? { id: k } : {}), ...(l ? { fields } : {}) }, !l);
  }
  for (const [k, l] of L) if (!C.has(k)) note(p, false, true, { name: name(l), ...(typeof k === 'number' ? { id: k } : {}) }, false);
  return p;
}
const TIMES = ['created_at', 'updated_at', 'updated_by'];

/** The tree of the copy plus, unless `exact`, the categories made after it: under their parent, never deeper than 3 levels, with a free address. */
function nextCats(live: Row[], copy: Row[], exact: boolean): Row[] {
  if (exact) return copy;
  const out = by<number>(copy.map((c) => ({ ...c })), 'id');
  const depth = (id: number | null): number => (id === null ? 0 : 1 + depth(out.get(id)!.parent_id));
  const added = live.filter((c) => !out.has(c.id));
  const L = by<number>(live, 'id'), level = (c: Row): number => (c.parent_id === null ? 0 : 1 + level(L.get(c.parent_id)!));
  for (const c of added.sort((a, b) => level(a) - level(b))) { // parents first
    let parent = c.parent_id as number | null;
    while (depth(parent) >= MAX_DEPTH) parent = out.get(parent!)!.parent_id;
    const taken = new Set([...out.values()].filter((x) => x.parent_id === parent).map((x) => x.slug));
    let slug = c.slug as string;
    for (let i = 2; taken.has(slug); i++) slug = `${c.slug}-${i}`;
    out.set(c.id, { ...c, parent_id: parent, slug });
  }
  return [...out.values()];
}

/** What the tables will hold after the restore. */
export interface Next {
  cats: Row[]; placed: Row[]; manual: { id: number; on: boolean }[]; ai: Row[]; discounts: Row[];
  /** id → the new values of the columns that change, by area */ products: Record<'products' | 'prices', Map<number, Row>>;
  names: { set: Row[]; drop: number[] };
  blocks: { set: Row[]; drop: string[] }; settings: { set: Row[]; drop: string[] }; specs: { set: Row[]; drop: string[] };
}

/** Compares the site with a copy: what the preview shows, and what the tables become (`exact`: see the top of the file). */
export function compare(live: Site, copy: Site, exact: boolean): { areas: Area[]; next: Next } {
  const L = by<number>(live.products, 'id');
  for (const c of copy.products) if (L.has(c.id) && L.get(c.id)!.external_id !== c.external_id) throw new Error('the copy is from another database (product numbers differ)');
  const goods = copy.products.filter((c) => L.has(c.id)), inCopy = new Set(goods.map((c) => c.id as number));
  const item = (l: Row): Omit<Item, 'what'> => ({ id: l.id, code: l.external_id, name: l.name });

  // ---- catalog
  const catName = (r: Row) => r.name_ru || r.name_hy || r.name_en || r.slug;
  const cats = compareRows(part('cats'), live.cats, copy.cats, 'id', TIMES, catName);
  const icons = compareRows(part('icons'), live.icons, copy.icons, 'key', [...TIMES, 'id'], (r) => r.name || r.key);
  icons.added = 0; icons.items = icons.items.filter((x) => x.what !== 'added'); // the icon library only grows
  const next = nextCats(live.cats, copy.cats, exact), catIds = new Set(next.map((c) => c.id)), copyCats = new Set(copy.cats.map((c) => c.id));
  const group = (list: Row[]) => { const m = new Map<number, Row[]>(); for (const r of list) { const g = m.get(r.product_id); if (g) g.push(r); else m.set(r.product_id, [r]); } return m; };
  const Lp = group(live.placed), Cp = group(copy.placed), placed: Row[] = [], manual: Next['manual'] = [], where = part('placed');
  const key = (list: Row[], flag: unknown) => `${flag ? 'manual' : ''}|${list.map((r) => `${r.site_category_id}:${r.source}`).sort().join()}`;
  for (const l of live.products) if (!inCopy.has(l.id)) placed.push(...(Lp.get(l.id) || []).filter((r) => catIds.has(r.site_category_id)));
  for (const c of goods) {
    const l = L.get(c.id)!, lr = Lp.get(c.id) || [], cr = Cp.get(c.id) || [];
    const extra = lr.filter((r) => !copyCats.has(r.site_category_id)); // put into a category that was made after the copy
    const kr = cr.length ? [...cr, ...extra] : lr, kf = cr.length ? c.site_cats_manual || (extra.some((r) => r.source === 'manual') && l.site_cats_manual) : l.site_cats_manual;
    note(where, key(kr, kf) !== key(lr, l.site_cats_manual), key(kr, kf) !== key(cr, c.site_cats_manual), item(l), !lr.length);
    placed.push(...(exact ? cr : kr).filter((r) => catIds.has(r.site_category_id)));
    const on = !!(exact ? c.site_cats_manual : kf);
    if (on !== !!l.site_cats_manual) manual.push({ id: c.id, on });
  }
  const La = by<number>(live.ai, 'product_id'), Ca = by<number>(copy.ai, 'product_id');
  const ai = live.products.map((l) => (inCopy.has(l.id) ? Ca.get(l.id) ?? (exact ? undefined : La.get(l.id)) : La.get(l.id))).filter((r): r is Row => !!r)
    .map((r) => (r.site_category_id === null || catIds.has(r.site_category_id) ? r : { ...r, site_category_id: null }));

  // ---- products and their own prices
  const P = Object.fromEntries(Object.keys(PRODUCT).map((k) => [k, part(k)])) as Record<keyof typeof PRODUCT, Part>;
  const products: Next['products'] = { products: new Map(), prices: new Map() };
  for (const c of goods) {
    const l = L.get(c.id)!;
    for (const [k, cols] of Object.entries(PRODUCT) as [keyof typeof PRODUCT, string[]][]) {
      if (cols.every((f) => same(c[f], l[f]))) continue;
      // the special price, the discount and their dates belong together: a period of the copy is never put on a price of today
      const offer = k === 'promo' ? cols.slice(1) : [], noOffer = offer.every((f) => empty(c[f]));
      const kept = Object.fromEntries(cols.map((f) => [f, offer.includes(f) ? (noOffer ? l[f] : c[f]) : keep(f, c[f], l[f])]));
      const changed = cols.filter((f) => !same(kept[f], l[f]));
      note(P[k], changed.length > 0, cols.some((f) => !same(kept[f], c[f])), item(l), changed.every((f) => empty(l[f])));
      const to = exact ? c : kept, diff = cols.filter((f) => !same(to[f], l[f]));
      if (diff.length) { const m = products[k === 'promo' ? 'prices' : 'products']; m.set(c.id, { ...m.get(c.id), ...Object.fromEntries(diff.map((f) => [f, to[f]])) }); }
    }
  }
  // English names written by hand (the AI makes the others again by itself)
  const Ln = by<number>(live.names, 'product_id'), Cn = by<number>(copy.names, 'product_id'), names: Next['names'] = { set: [], drop: [] }, en = part('names');
  for (const c of goods) {
    const cn = Cn.get(c.id), ln = Ln.get(c.id), hand = (r?: Row) => r?.by === 'admin';
    if (hand(cn) && !(hand(ln) && ln!.name === cn!.name)) { note(en, true, false, item(L.get(c.id)!), !ln); names.set.push(cn!); }
    else if (!hand(cn) && hand(ln)) { note(en, false, true, item(L.get(c.id)!), false); if (exact) { if (cn) names.set.push(cn); else names.drop.push(c.id); } }
  }

  // ---- whole documents: pages, settings
  const docs = (lr: Row[], cr: Row[]) => {
    const parts = [...new Set([...cr, ...lr].map((r) => r.key as string))].map((k) => {
      const l = lr.find((r) => r.key === k), c = cr.find((r) => r.key === k), p = part(k);
      const fields = isObj(c?.data) && isObj(l?.data) ? [...new Set([...Object.keys(c!.data), ...Object.keys(l!.data)])].filter((f) => !same(c!.data[f], l!.data[f])) : [];
      note(p, !!c && !same(c.data, l?.data), !c, { name: k, ...(fields.length ? { fields } : {}) }, !l);
      return p;
    });
    return { parts, set: cr.filter((c) => !same(c.data, lr.find((l) => l.key === c.key)?.data)), drop: exact ? lr.filter((l) => !cr.some((c) => c.key === l.key)).map((l) => l.key as string) : [] };
  };
  const pick = (s: Site, keys: string[]) => s.settings.filter((r) => keys.includes(r.key));
  const blocks = docs(live.blocks, copy.blocks), settings = docs(pick(live, SETTINGS), pick(copy, SETTINGS)), specs = docs(pick(live, ['specs']), pick(copy, ['specs']));

  // ---- discount rules
  const rules = compareRows(part('discounts'), live.discounts, copy.discounts, 'id', TIMES, (r) => `${r.name || '—'} · ${r.pct} %`);
  const C = by<number>(copy.discounts, 'id');

  return {
    areas: [
      { key: 'catalog', parts: [cats, where, icons] },
      { key: 'products', parts: [P.photos, P.texts, P.features, P.other, en, ...specs.parts] },
      { key: 'prices', parts: [rules, P.promo] },
      { key: 'pages', parts: blocks.parts },
      { key: 'settings', parts: settings.parts },
    ],
    next: { cats: next, placed, manual, ai, discounts: exact ? copy.discounts : [...copy.discounts, ...live.discounts.filter((l) => !C.has(l.id))], products, names, blocks, settings, specs },
  };
}

/** How many things the restore of this area changes. */
export const todo = (a: Area, exact: boolean) => a.parts.reduce((n, p) => n + (exact ? p.items.length : p.n), 0);

/** Photos of the copy that the site doesn't list now: before they come back their files have to be there. */
export function newPhotos(live: Site, copy: Site): string[] {
  const L = by<number>(live.products, 'id');
  return copy.products.flatMap((c) => (L.has(c.id) ? (c.images || []).filter((x: string) => !L.get(c.id)!.images?.includes(x)) : []));
}
/** The copy without photos whose files are nowhere: the site must not list a photo it can't show. */
export function withoutPhotos(copy: Site, lost: string[]): Site {
  if (!lost.length) return copy;
  const no = new Set(lost);
  return { ...copy, products: copy.products.map((p) => ((p.images || []).some((x: string) => no.has(x)) ? { ...p, images: p.images.filter((x: string) => !no.has(x)) } : p)) };
}
/** Addresses (slug) of the copy that another product has now stay with that product; ours keeps the one it has. */
function freeSlugs(live: Site, copy: Site, exact: boolean): { copy: Site; lost: number } {
  const L = by<number>(live.products, 'id'), lost = new Set<number>();
  for (;;) {
    const from = lost.size ? { ...copy, products: copy.products.map((c) => (lost.has(c.id) ? { ...c, slug: L.get(c.id)?.slug ?? null } : c)) } : copy;
    const set = compare(live, from, exact).next.products.products, owner = new Map<string, number>();
    for (const l of live.products) if (l.slug && !('slug' in (set.get(l.id) || {}))) owner.set(l.slug, l.id);
    const clash = [...set].filter(([id, v]) => v.slug && (owner.get(v.slug) ?? id) !== id);
    if (!clash.length) return { copy: from, lost: lost.size };
    clash.forEach(([id]) => lost.add(id)); // the address it keeps may be wanted by a third product: look again
  }
}

// ------------------------------------------------------------------ writing

const LOCKED = ['products', 'site_categories', 'site_icons', 'product_site_categories', 'product_ai_categories', 'url_redirects', 'discounts', 'site_blocks', 'app_settings', 'product_names_en'];

/** Inserts JSON rows as they are, ids included. One statement, so a category and its parent can come in any order. */
async function put(m: Q, table: string, list: Row[]) {
  if (list.length) await m.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [JSON.stringify(list)]);
}
/** The next new row must get a free number, whatever ids came from the copy. */
const bump = (m: Q, table: string) => m.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 1) FROM ${table}), (SELECT last_value FROM ${table}_id_seq)))`);

export interface Done { areas: AreaKey[]; changed: number; /** addresses that belong to another product now */ slugs: number }

/**
 * Writes the ticked areas. Runs inside the caller's transaction; throws (nothing is changed then) when the result is not what the copy says.
 * `photos` puts the files of these photos back on the site and returns the ones it can't find.
 */
export async function applyCopy(m: EntityManager, whole: Site, o: { areas: AreaKey[]; exact: boolean; copyId: string; by: string }, photos: (urls: string[]) => Promise<string[]>): Promise<Done> {
  await m.query(`SET LOCAL lock_timeout = '5s'`);
  await m.query(`LOCK TABLE ${LOCKED.join(', ')} IN SHARE ROW EXCLUSIVE MODE`); // others may read, nobody else writes
  const live = await readSite(m), on = (a: AreaKey) => o.areas.includes(a);
  const { copy, lost } = on('products') ? freeSlugs(live, withoutPhotos(whole, await photos(newPhotos(live, whole))), o.exact) : { copy: whole, lost: 0 };
  const { areas, next } = compare(live, copy, o.exact), L = by<number>(live.products, 'id');
  const changed = areas.filter((a) => on(a.key)).reduce((n, a) => n + todo(a, o.exact), 0);

  if (on('catalog')) {
    const before = await categoryPaths(m);
    await m.query('DELETE FROM site_categories'); // the placements go with them
    await put(m, 'site_categories', next.cats);
    await m.query('DELETE FROM product_site_categories'); await put(m, 'product_site_categories', next.placed);
    await m.query('DELETE FROM product_ai_categories'); await put(m, 'product_ai_categories', next.ai);
    await m.query(`UPDATE products p SET site_cats_manual = r."on" FROM jsonb_to_recordset($1::jsonb) AS r(id int, "on" boolean) WHERE r.id = p.id`, [JSON.stringify(next.manual)]);
    await m.query(`INSERT INTO site_icons (key, name, view_box, body, builtin) SELECT r.key, r.name, r.view_box, r.body, r.builtin FROM jsonb_populate_recordset(NULL::site_icons, $1::jsonb) r
      ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, view_box = EXCLUDED.view_box, body = EXCLUDED.body, builtin = EXCLUDED.builtin`, [JSON.stringify(copy.icons)]);
    await bump(m, 'site_categories');
    // addresses: the ones used until now lead to the restored ones; the redirects of the copy (old led.am pages…) point where they pointed then
    await recordPathChanges(m, before, `restored from ${o.copyId}`);
    await m.query(`INSERT INTO url_redirects (from_path, to_path, source, note) SELECT r.from_path, r.to_path, r.source, r.note FROM jsonb_populate_recordset(NULL::url_redirects, $1::jsonb) r
      ON CONFLICT (from_path) DO UPDATE SET to_path = EXCLUDED.to_path, source = EXCLUDED.source, note = EXCLUDED.note`, [JSON.stringify(copy.redirects)]);
    await m.query(`DELETE FROM url_redirects WHERE from_path = ANY($1::text[])`, [[...(await categoryPaths(m)).paths.values()]]);
  }
  for (const a of ['products', 'prices'] as const) {
    if (!on(a)) continue;
    const cols = a === 'prices' ? PRODUCT.promo : WEB_COLUMNS.filter((c) => !PRODUCT.promo.includes(c)), list = [...next.products[a]];
    await m.query('UPDATE products SET slug = NULL WHERE id = ANY($1::int[])', [list.filter(([, v]) => 'slug' in v).map(([id]) => id)]); // two products may have swapped theirs
    for (let i = 0; i < list.length; i += 500) {
      const now = list.slice(i, i + 500).map(([id, v]) => ({ id, ...Object.fromEntries(cols.map((c) => [c, L.get(id)![c]])), ...v }));
      await m.query(`UPDATE products p SET ${cols.map((c) => `${c} = r.${c}`).join(', ')}, updated_at = now() FROM jsonb_populate_recordset(NULL::products, $1::jsonb) r WHERE r.id = p.id`, [JSON.stringify(now)]);
      // the history on the product card
      await m.query(`INSERT INTO change_log (entity, action, external_id, name, changes) SELECT 'product_web', 'restored', r.code, r.name, r.changes FROM jsonb_to_recordset($1::jsonb) AS r(code int, name text, changes jsonb)`,
        [JSON.stringify(list.slice(i, i + 500).map(([id, v]) => ({ code: L.get(id)!.external_id, name: L.get(id)!.name, changes: { copy: [null, o.copyId], fields: [null, Object.keys(v).join(', ')], by: [null, o.by] } })))]);
    }
  }
  if (on('products')) {
    await m.query('DELETE FROM product_names_en WHERE product_id = ANY($1::int[])', [[...next.names.drop, ...next.names.set.map((r) => r.product_id)]]);
    await put(m, 'product_names_en', next.names.set);
    await docs(m, 'app_settings', next.specs, o.by);
  }
  if (on('prices')) { await m.query('DELETE FROM discounts'); await put(m, 'discounts', next.discounts); await bump(m, 'discounts'); }
  if (on('pages')) await docs(m, 'site_blocks', next.blocks, o.by);
  if (on('settings')) await docs(m, 'app_settings', next.settings, o.by);

  // the proof: compared with the copy again, nothing is left to restore
  const left = compare(await readSite(m), copy, o.exact).areas.filter((a) => on(a.key) && todo(a, o.exact) > 0);
  if (left.length) throw new Error(`the result is not the same as the copy: ${left.map((a) => `${a.key} (${a.parts.filter((p) => p.n || (o.exact && p.added)).map((p) => p.key).join(', ')})`).join('; ')}`);
  await m.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('backup', 'restored', $1, $2)`,
    [o.copyId, JSON.stringify({ areas: [null, o.areas.join(', ')], exact: [null, o.exact], changed: [null, changed], by: [null, o.by] })]);
  return { areas: o.areas, changed, slugs: lost };
}
async function docs(m: Q, table: 'site_blocks' | 'app_settings', d: { set: Row[]; drop: string[] }, who: string) {
  for (const r of d.set) {
    await m.query(`INSERT INTO ${table} (key, data, updated_at, updated_by) VALUES ($1, $2::jsonb, now(), $3) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [r.key, JSON.stringify(r.data), who]);
  }
  if (d.drop.length) await m.query(`DELETE FROM ${table} WHERE key = ANY($1::text[])`, [d.drop]);
}
