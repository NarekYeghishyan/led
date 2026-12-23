/**
 * "Товар дня" — product of the day (owner, 2026-12-23): every Armenian day one product is sold at Access «Диллерская цена2»
 * until midnight, with a countdown and a hot frame, first in its site categories. Admin "Товар дня" (deal-admin.ts, super admin).
 *
 * - Price = «Диллерская цена2» (mirror_rows `Товары`; in the product's Access currency: dollars × latest `Курсы` rate) + `extra` %,
 *   rounded UP to 100 ֏. Taken once, when the day starts, so it doesn't move during the day.
 * - It is put into products.special_now by DiscountsService.refresh (every minute and on every change), so the cart, orders, payment,
 *   the crossed-out price and "no status discount on sale items" work as for any special price. After midnight it goes back by itself.
 * - The dealer price itself is never sent to the site: only the resulting ֏ price of that one product.
 * - Choice: a product planned by hand for the day, else (auto on) a random one by the settings; catalog sections take turns.
 *   Sold out / hidden during the day → another one is chosen (auto on) or the deal ends.
 * Table `deals`: one active row per day; price null = planned for later. Settings: app_settings 'deal'. Off by default.
 */
import { DataSource } from 'typeorm';
import { BASE_PRICE, ON_SALE, SELLABLE, SITE_PRICE, SPECIAL_ON } from './price';

export const TODAY = `(now() AT TIME ZONE 'Asia/Yerevan')::date`;
export interface DealSettings {
  on: boolean; auto: boolean; first: boolean; photo: boolean;
  /** % added to dealer price 2 */ extra: number;
  /** the discount an automatic choice may have, % — `maxPct` keeps typing errors of the dealer price away */ minPct: number; maxPct: number;
  /** site price limits ֏, 0 = none */ minPrice: number; maxPrice: number;
  minQty: number; /** don't repeat a product within N days */ repeat: number; /** site categories, empty = all */ categoryIds: number[];
}
export function cleanDeal(b: Record<string, unknown> | null | undefined): DealSettings {
  const o = b || {};
  const n = (v: unknown, def: number, lo: number, hi: number) => { const x = v === null || v === undefined || v === '' ? NaN : Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def; };
  const minPct = Math.round(n(o.minPct, 10, 1, 90));
  return {
    on: o.on === true, auto: o.auto !== false, first: o.first !== false, photo: o.photo !== false,
    extra: Math.round(n(o.extra, 0, 0, 50) * 10) / 10, minPct, maxPct: Math.max(minPct, Math.round(n(o.maxPct, 40, 1, 90))),
    minPrice: Math.round(n(o.minPrice, 10_000, 0, 1e9)), maxPrice: Math.round(n(o.maxPrice, 0, 0, 1e9)),
    minQty: Math.round(n(o.minQty, 1, 1, 1000)), repeat: Math.round(n(o.repeat, 30, 0, 365)),
    categoryIds: [...new Set((Array.isArray(o.categoryIds) ? o.categoryIds : []).map(Number).filter((x) => Number.isInteger(x) && x > 0 && x < 2 ** 31))].slice(0, 200),
  };
}
export const settingsOf = async (ds: DataSource) => cleanDeal((await ds.query(`SELECT data FROM app_settings WHERE key = 'deal'`))[0]?.data);

/** FROM products p + dealer price 2 (d.usd = as in Access, d.price = ֏ deal price). $1 = extra %. */
const FROM = `products p
  JOIN mirror_rows m ON m.tbl = 'Товары' AND m.key = p.external_id::text AND m.deleted_at IS NULL
  CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(m.data->'Диллерская цена2') = 'number' THEN (m.data->>'Диллерская цена2')::numeric END AS d2) x
  CROSS JOIN LATERAL (SELECT CEIL(x.d2 * CASE p.currency_external_id WHEN 2 THEN 1 WHEN 1 THEN (
      SELECT (k.data->>'Курс')::numeric FROM mirror_rows k WHERE k.tbl = 'Курсы' AND k.deleted_at IS NULL AND k.data->>'КодВалюты' = '1' AND (k.data->>'Курс')::numeric > 0
      ORDER BY (k.data->>'Дата')::timestamp DESC, k.key::int DESC LIMIT 1) END * (100 + $1::numeric) / 10000) * 100 AS price) d`;

type Cand = { id: number; code: number; name: string; image: string | null; was: number; price: number; pct: number; quantity: number };
const CAND = `p.id, p.external_id AS code, p.name, p.images->>0 AS image, ${BASE_PRICE}::float AS was, d.price::float AS price,
  ROUND(100 * (1 - d.price / ${BASE_PRICE}))::int AS pct, p.quantity::float AS quantity`;

/** Products the automatic choice may take now. */
export async function candidates(ds: DataSource, s: DealSettings): Promise<Cand[]> {
  return ds.query(`
    WITH RECURSIVE t(id) AS (SELECT unnest($2::int[]) UNION SELECT c.id FROM site_categories c JOIN t ON c.parent_id = t.id)
    SELECT ${CAND} FROM ${FROM}
    WHERE ${SELLABLE} AND d.price > 0 AND NOT ${ON_SALE}
      AND 100 * (1 - d.price / ${BASE_PRICE}) BETWEEN $3 AND $4
      AND ${BASE_PRICE} >= $5 AND ($6 = 0 OR ${BASE_PRICE} <= $6) AND p.quantity >= $7
      AND (NOT $8::boolean OR jsonb_array_length(p.images) > 0)
      AND EXISTS (SELECT 1 FROM product_site_categories y WHERE y.product_id = p.id AND (cardinality($2::int[]) = 0 OR y.site_category_id IN (SELECT id FROM t)))
      AND NOT EXISTS (SELECT 1 FROM deals h WHERE h.product_id = p.id AND (h.day >= ${TODAY} OR h.day > ${TODAY} - $9::int))
    ORDER BY p.external_id DESC`, [s.extra, s.categoryIds, s.minPct, s.maxPct, s.minPrice, s.maxPrice, s.minQty, s.photo, s.repeat]);
}

/** Random product; the catalog section that hasn't had a deal for the longest time goes first. */
export async function choose(ds: DataSource, s: DealSettings): Promise<Cand | null> {
  const list = await candidates(ds, s);
  if (!list.length) return null;
  const secs: { product_id: number; root: number; last: string | null }[] = await ds.query(`
    WITH RECURSIVE r(id, root) AS (SELECT id, id FROM site_categories WHERE parent_id IS NULL AND is_visible
      UNION ALL SELECT c.id, r.root FROM site_categories c JOIN r ON c.parent_id = r.id WHERE c.is_visible),
    pr AS (SELECT DISTINCT y.product_id, r.root FROM product_site_categories y JOIN r ON r.id = y.site_category_id),
    l AS (SELECT pr.root, MAX(d.day)::text AS last FROM deals d JOIN pr ON pr.product_id = d.product_id WHERE d.price IS NOT NULL GROUP BY pr.root)
    SELECT pr.product_id, pr.root, l.last FROM pr LEFT JOIN l ON l.root = pr.root WHERE pr.product_id = ANY($1::int[])`, [list.map((x) => x.id)]);
  if (!secs.length) return null; // only in hidden categories
  const oldest = secs.map((x) => x.last || '').sort()[0];
  const roots = [...new Set(secs.filter((x) => (x.last || '') === oldest).map((x) => x.root))];
  const root = roots[Math.floor(Math.random() * roots.length)];
  const ids = new Set(secs.filter((x) => x.root === root).map((x) => x.product_id));
  const pool = list.filter((x) => ids.has(x.id));
  return pool[Math.floor(Math.random() * pool.length)];
}

/** One product as a hand-picked deal: price and why it can't be one. */
export async function check(ds: DataSource, s: DealSettings, code: number): Promise<(Cand & { site: number; sellable: boolean }) | null> {
  const [r] = await ds.query(`SELECT ${CAND.replace(`d.price / ${BASE_PRICE}`, `d.price / NULLIF(${BASE_PRICE}, 0)`)}, 
      (CASE WHEN p.id IN (SELECT product_id FROM deals WHERE active AND day = ${TODAY}) THEN ${BASE_PRICE} ELSE ${SITE_PRICE} END)::float AS site, (${SELLABLE}) AS sellable
    FROM ${FROM} WHERE p.external_id = $2 AND p.deleted_at IS NULL`, [s.extra, code]);
  return r || null;
}
export const problem = (c: Awaited<ReturnType<typeof check>>) => (!c ? 'Товар с таким кодом не найден' : !c.sellable ? 'Товара сейчас нет на сайте (нет в наличии, скрыт или не в прайс-листе)'
  : !(c.price > 0) ? 'В Access нет «Диллерская цена 2» для этого товара' : c.price >= c.site ? 'Диллерская цена 2 не ниже текущей цены на сайте' : null);

/**
 * Today's deal, choosing / starting it when needed. null = no deal now. Called by DiscountsService.refresh every minute.
 * Safe to run twice at once: one active row per day (unique index).
 */
export async function ensureDeal(ds: DataSource): Promise<{ productId: number; price: number } | null> {
  const s = await settingsOf(ds);
  if (!s.on) return null;
  const [cur] = await ds.query(`SELECT d.id, d.product_id, d.price::float AS price, p.external_id AS code, (${SELLABLE} AND (d.price IS NULL OR d.price < ${BASE_PRICE})) AS ok
    FROM deals d JOIN products p ON p.id = d.product_id WHERE d.active AND d.day = ${TODAY}`);
  if (cur?.ok) {
    if (cur.price) return { productId: cur.product_id, price: cur.price };
    const c = await check(ds, s, cur.code); // planned by hand: its day has come
    if (!problem(c)) {
      await ds.query(`UPDATE deals SET price = $2, was = $3 WHERE id = $1 AND price IS NULL`, [cur.id, c!.price, c!.was]);
      return { productId: c!.id, price: c!.price };
    }
  }
  if (cur) await ds.query(`UPDATE deals SET active = false WHERE id = $1`, [cur.id]); // sold out, hidden or no longer cheaper
  if (!s.auto) return null;
  return start(ds, await choose(ds, s), 'auto', null);
}
export async function start(ds: DataSource, c: Cand | null, source: 'auto' | 'manual', by: string | null) {
  if (!c) return null;
  const [r] = await ds.query(`INSERT INTO deals (day, product_id, price, was, source, by) VALUES (${TODAY}, $1, $2, $3, $4, $5)
    ON CONFLICT (day) WHERE active DO NOTHING RETURNING id`, [c.id, c.price, c.was, source, by]);
  if (r) return { productId: c.id, price: c.price };
  const [x] = await ds.query(`SELECT product_id, price::float AS price FROM deals WHERE active AND day = ${TODAY} AND price IS NOT NULL`);
  return x ? { productId: x.product_id, price: x.price } : null;
}

/** For the storefront: the deal really in force now (its price is on the product), its end, and whether it goes first in lists. */
export async function dealNow(ds: DataSource): Promise<{ id: number; until: string; first: boolean } | null> {
  const [r] = await ds.query(`SELECT d.product_id AS id, ((d.day + 1)::timestamp AT TIME ZONE 'Asia/Yerevan') AS until,
      COALESCE((SELECT data->>'first' FROM app_settings WHERE key = 'deal'), 'true') <> 'false' AS first
    FROM deals d JOIN products p ON p.id = d.product_id
    WHERE d.active AND d.day = ${TODAY} AND d.price IS NOT NULL AND ${SPECIAL_ON} AND p.special_now = d.price`);
  return r ? { id: r.id, until: new Date(r.until).toISOString(), first: r.first } : null;
}
