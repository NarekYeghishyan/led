/**
 * Keeps the partner tables (partner_rows) up to date from our own data, every 5 minutes. It does what the CSV import of old led.am did:
 *  - product known by its Access code (`articule`): active, dealer_price, Russian name (a renamed product gets all three names), warranty;
 *  - product new on the site: a new row with a NEW id (from FIRST_NEW_ID, so it can't meet an id of old led.am), names, brand, category, photos.
 * Old ids, categories, photo file names and specs (options) never change: partner sites have stored them.
 */
import type { DataSource, EntityManager } from 'typeorm';
import { SELLABLE } from './price';
import { brandOf } from './storefront';
import { categoryWarranties } from './warranty';

type Q = Pick<EntityManager, 'query'>;
export const FIRST_NEW_ID = 100_000;
export const LOCK = 74_401; // advisory lock: the sync and the import (partner-cli.ts) never run at the same time
/** positions in vals of s1_product */
export const P = { id: 0, category: 1, active: 2, image: 3, warranty: 4, brand: 5, code: 6, dealer: 7 } as const;
const UNSORTED = '-10';

/** Warranty was a list on old led.am: id → months. */
const WARRANTY: Record<string, number> = { 1: 0, 11: 1, 10: 3, 12: 6, 13: 12, 14: 24, 15: 36 };
/** our months → old id; a term the old list doesn't have = the next shorter one */
export const warrantyId = (m: number | null): string => m === null ? '0'
  : Object.entries(WARRANTY).filter(([, x]) => x <= m).sort((a, b) => b[1] - a[1])[0][0];

/** /api/media/products/<id>/<hash>.webp → the file name partners get (partner-api.ts serves it from /img/product/<size>/) */
export const photoName = (path: string) => { const m = /\/products\/(\d+)\/([0-9a-f]+)\.\w+$/.exec(path || ''); return m ? `${m[1]}-${m[2]}.jpg` : null; };
export const OWN_PHOTO = /^(\d+)-([0-9a-f]{8,40})\.jpg$/;

const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-|-$/g, '');

interface Ours { id: number; code: number; name: string; images: string[] | null; warranty: number | null; on: boolean; dealer: string | null; hy: string | null; en: string | null }
interface Row { seq: number; id: number; vals: (string | null)[] }
export interface SyncResult { changed: number; renamed: number; added: number; active: number }

export async function syncPartnerRows(ds: DataSource): Promise<SyncResult | null> {
  return ds.transaction(async (q) => {
    const [{ ok }] = await q.query(`SELECT pg_try_advisory_xact_lock(${LOCK}) AS ok`);
    if (!ok) return null;
    const rows: Row[] = await q.query(`SELECT seq, id, vals FROM partner_rows WHERE tbl = 's1_product' ORDER BY seq`);
    if (!rows.length) return null; // nothing imported yet
    const ours: Ours[] = await q.query(`
      SELECT p.id, p.external_id AS code, p.name, p.images, p.warranty, (${SELLABLE}) AS on, e.name AS en, NULLIF(TRIM(m.data->>'Марка2'), '') AS hy,
        CASE WHEN p.deleted_at IS NULL AND jsonb_typeof(m.data->'Диллерская цена1') = 'number' THEN ROUND((m.data->>'Диллерская цена1')::numeric)::text END AS dealer
        FROM products p LEFT JOIN mirror_rows m ON m.tbl = 'Товары' AND m.key = p.external_id::text LEFT JOIN product_names_en e ON e.product_id = p.id
       ORDER BY p.id`);
    const byCode = new Map(ours.map((o) => [String(o.code), o]));
    const known = new Set(rows.map((r) => r.vals[P.code]));
    const tree = await categoryVotes(q, rows, byCode);
    const res: SyncResult = { changed: 0, renamed: 0, added: 0, active: 0 };

    // ---- products partners already know
    const upd: Row[] = [], withOurs: { r: Row; o: Ours }[] = [];
    for (const r of rows) {
      const o = byCode.get(r.vals[P.code] || ''), v = [...r.vals];
      v[P.active] = o?.on ? '1' : '0';
      if (o) {
        withOurs.push({ r, o });
        if (o.dealer !== null) v[P.dealer] = o.dealer;
        // only a term of the product itself: without one the category's term counts, and partners had their "0" for that
        if (o.warranty !== null && (WARRANTY[v[P.warranty] || ''] ?? 0) !== o.warranty) v[P.warranty] = warrantyId(o.warranty);
        if (o.on && v[P.category] === UNSORTED) v[P.category] = tree(o.id);
        const main = photoName(o.images?.[0] || '');
        if (main && (!v[P.image] || OWN_PHOTO.test(v[P.image]!))) v[P.image] = main; // photos of old led.am keep their names
      }
      if (v[P.active] === '1') res.active++;
      if (v.some((x, i) => x !== r.vals[i])) upd.push({ ...r, vals: v });
    }
    await write(q, 's1_product', upd);
    res.changed = upd.length;

    // ---- renamed in Access: old led.am changed only the Russian name, the other two then described another product
    const ml: Row[] = await q.query(`SELECT seq, id, vals FROM partner_rows WHERE tbl = 's1_product_ml' AND id = ANY($1::int[]) ORDER BY seq`, [withOurs.map((x) => x.r.id)]);
    const mlOf = new Map<number, Row[]>();
    for (const m of ml) mlOf.set(m.id, [...(mlOf.get(m.id) || []), m]);
    const names: Row[] = [];
    for (const { r, o } of withOurs) {
      const list = mlOf.get(r.id) || [], ru = list.find((m) => m.vals[1] === '1');
      if (!clean(o.name) || !ru) continue;
      const own = r.id >= FIRST_NEW_ID; // our own rows also get a better translation later
      if (clean(ru.vals[2]) === clean(o.name) && !own) continue;
      for (const m of list) {
        const name = nameIn(o, m.vals[1]);
        if (m.vals[2] !== name) names.push({ ...m, vals: [m.vals[0], m.vals[1], name] });
      }
    }
    await write(q, 's1_product_ml', names);
    res.renamed = new Set(names.map((n) => n.id)).size;

    // ---- our photos of our own rows changed in the admin
    const own = withOurs.filter(({ r }) => r.id >= FIRST_NEW_ID);
    if (own.length) {
      const g: Row[] = await q.query(`SELECT seq, id, vals FROM partner_rows WHERE tbl = 's1_product_gallery_rel' AND id = ANY($1::int[]) ORDER BY seq`, [own.map((x) => x.r.id)]);
      for (const { r, o } of own) {
        const now = g.filter((x) => x.id === r.id).map((x) => x.vals[1]), want = gallery(o);
        if (now.join() === want.join()) continue;
        await q.query(`DELETE FROM partner_rows WHERE tbl = 's1_product_gallery_rel' AND id = $1`, [r.id]);
        await append(q, 's1_product_gallery_rel', want.map((f) => ({ id: r.id, vals: [String(r.id), f] })));
      }
    }

    // ---- new products
    const fresh = ours.filter((o) => o.on && clean(o.name) && !known.has(String(o.code)));
    if (fresh.length) {
      const terms = await categoryWarranties(q, fresh.map((o) => o.id));
      const brands = await brandIds(q, fresh.map((o) => brandOf(o.name)));
      let id = Math.max(FIRST_NEW_ID - 1, ...rows.map((r) => r.id));
      const add = fresh.map((o) => ({ o, id: ++id }));
      await append(q, 's1_product', add.map(({ o, id: n }) => ({ id: n, vals: [String(n), tree(o.id), '1', photoName(o.images?.[0] || '') ?? '', warrantyId(o.warranty ?? terms.get(Number(o.id))?.months ?? null),
        brands.get(brandOf(o.name)?.toLowerCase() || '') || '0', String(o.code), o.dealer ?? '0'] })));
      await append(q, 's1_product_ml', add.flatMap(({ o, id: n }) => ['1', '2', '3'].map((l) => ({ id: n, vals: [String(n), l, nameIn(o, l)] }))));
      await append(q, 's1_product_gallery_rel', add.flatMap(({ o, id: n }) => gallery(o).map((f) => ({ id: n, vals: [String(n), f] }))));
      res.added = fresh.length; res.active += fresh.length;
    }
    return res;
  });
}

const nameIn = (o: Ours, lng: string | null) => clean(lng === '3' ? o.hy || o.name : lng === '2' ? o.en || o.name : o.name);
const gallery = (o: Ours) => (o.images || []).slice(1).map(photoName).filter((x): x is string => !!x);

async function write(q: Q, tbl: string, list: Row[]) {
  for (let i = 0; i < list.length; i += 2000) {
    await q.query(`UPDATE partner_rows t SET vals = ARRAY(SELECT v FROM jsonb_array_elements_text(x->'vals') WITH ORDINALITY y(v, k) ORDER BY k) FROM jsonb_array_elements($2::jsonb) x WHERE t.tbl = $1 AND t.seq = (x->>'seq')::int`,
      [tbl, JSON.stringify(list.slice(i, i + 2000).map(({ seq, vals }) => ({ seq, vals })))]);
  }
}

/** Adds rows at the end of a list. */
export async function append(q: Q, tbl: string, list: { id: number; vals: (string | null)[] }[]) {
  for (let i = 0; i < list.length; i += 5000) {
    await q.query(`INSERT INTO partner_rows (tbl, seq, id, vals)
      SELECT $1, (SELECT COALESCE(MAX(seq), 0) FROM partner_rows WHERE tbl = $1) + x.n::int, (x.r->>'id')::int, ARRAY(SELECT v FROM jsonb_array_elements_text(x.r->'vals') WITH ORDINALITY y(v, k) ORDER BY k)
        FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY x(r, n)`, [tbl, JSON.stringify(list.slice(i, i + 5000))]);
  }
}

/** Old category for a product of ours: where most products of the same site category (else its parent) are in the old catalog. */
async function categoryVotes(q: Q, rows: Row[], byCode: Map<string, Ours>): Promise<(productId: number) => string> {
  const cats: { id: number; parent_id: number | null }[] = await q.query(`SELECT id, parent_id FROM site_categories`);
  const placed: { p: number; c: number }[] = await q.query(`SELECT product_id AS p, site_category_id AS c FROM product_site_categories
    ORDER BY CASE source WHEN 'manual' THEN 0 WHEN 'rule' THEN 1 ELSE 2 END, site_category_id`);
  const live = new Set((await q.query(`SELECT vals[1] AS id FROM partner_rows WHERE tbl = 's1_category' AND vals[2] = '1'`)).map((x: { id: string }) => x.id));
  const parent = new Map(cats.map((c) => [c.id, c.parent_id])), of = new Map<number, number[]>();
  for (const x of placed) of.set(x.p, [...(of.get(x.p) || []), x.c]);
  const up = (c: number) => { const out: number[] = []; for (let x: number | null | undefined = c; x && !out.includes(x); x = parent.get(x)) out.push(x); return out; };
  const votes = new Map<number, Map<string, number>>();
  for (const r of rows) {
    const o = byCode.get(r.vals[P.code] || ''), old = r.vals[P.category] || '';
    if (!o || old === UNSORTED || !live.has(old)) continue;
    for (const c of new Set((of.get(o.id) || []).flatMap(up))) {
      const m = votes.get(c) || new Map<string, number>(); m.set(old, (m.get(old) || 0) + 1); votes.set(c, m);
    }
  }
  return (productId) => {
    const chains = (of.get(productId) || []).map(up).sort((a, b) => b.length - a.length); // the deepest placement first
    for (const chain of chains) for (const c of chain) {
      const m = votes.get(c);
      if (m) return [...m].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0][0];
    }
    return UNSORTED;
  };
}

/** Old brand ids by name (lower case); a brand the old catalog doesn't have is added, as the old import did. */
async function brandIds(q: Q, wanted: (string | null)[]): Promise<Map<string, string>> {
  const list: { id: string; name: string | null }[] = await q.query(`
    SELECT b.vals[1] AS id, m.vals[3] AS name FROM partner_rows b JOIN partner_rows m ON m.tbl = 's1_brand_ml' AND m.id = b.id WHERE b.tbl = 's1_brand'
    UNION ALL SELECT vals[1], vals[3] FROM partner_rows WHERE tbl = 's1_brand'`);
  const out = new Map<string, string>();
  let max = FIRST_NEW_ID - 1;
  for (const b of list) { const k = clean(b.name).toLowerCase(); if (k && !out.has(k)) out.set(k, b.id); max = Math.max(max, Number(b.id)); }
  for (const w of wanted) {
    const name = clean(w), k = name.toLowerCase();
    if (!k) continue;
    if (!out.has(k) && out.has(slug(name))) out.set(k, out.get(slug(name))!);
    if (out.has(k)) continue;
    const id = String(++max);
    await append(q, 's1_brand', [{ id: max, vals: [id, '1', slug(name)] }]);
    await append(q, 's1_brand_ml', ['1', '2', '3'].map((l) => ({ id: max, vals: [id, l, name] })));
    out.set(k, id);
  }
  return out;
}
