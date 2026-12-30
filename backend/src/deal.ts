/**
 * "Товар дня" — products of the day (owner, 2026-12-23): every Armenian day N products (1 by default) are sold at Access «Диллерская цена2»
 * until midnight, with a countdown and a hot frame, first in their site categories. Admin "Товар дня" (deal-admin.ts, super admin).
 * The owner wants only these settings: on / off, how many a day, minimum stock, and where from — all categories, chosen categories, or one product.
 *
 * - Price = «Диллерская цена2» (mirror_rows `Товары`; in the product's Access currency: dollars × latest `Курсы` rate), rounded UP to 100 ֏.
 *   Taken once, when the day starts, so it doesn't move during the day.
 * - It is put into products.special_now by DiscountsService.refresh (every minute and on every change), so the cart, orders, payment,
 *   the crossed-out price and "no status discount on sale items" work as for any special price. After midnight it goes back by itself.
 * - The dealer price itself is never sent to the site: only the resulting ֏ price of these products.
 * - Random choice, built-in rules (not settings): on sale on the site, with a photo, no other discount, 5–40 % below the normal price (a bigger
 *   gap is usually a typing error in Access); catalog sections take turns; first products not used in the last 30 days and from
 *   10 000 ֏, then cheaper ones, then repeats. Minimum stock counts when a product is chosen (and when the settings are saved); a deal that sells
 *   below it during the day stays. Another discount or out of the chosen categories during the day → another one.
 * - Sold out in Access (or taken off sale) during the day → the deal is over: no other product until midnight (owner, 2026-12-25). Its row stays
 *   active, so its categories show "next deal in …" (dealOver) and the deal goes on if the product comes back the same day.
 * - One product: the same one every day while it is in stock and dealer price 2 is below its price; no 40 % limit (chosen by a person).
 * Table `deals`: today's active rows = what is on now; the rest is history. Settings: app_settings 'deal'. Off by default.
 */
import { DataSource } from 'typeorm';
import { BASE_PRICE, SELLABLE, SPECIAL_ON, STOCK } from './price';

export const TODAY = `(now() AT TIME ZONE 'Asia/Yerevan')::date`;
export const MAX_COUNT = 50;
const MIN_PCT = 5, MAX_PCT = 40, GOOD_PRICE = 10_000, REPEAT_DAYS = 30;

export type DealMode = 'all' | 'cats' | 'item';
export interface DealSettings { on: boolean; /** products a day (mode 'item' = always 1) */ count: number; /** random choice: at least so many in stock */ minQty: number; mode: DealMode; categoryIds: number[]; /** Access code, mode 'item' */ code: number | null }
export function cleanDeal(b: Record<string, unknown> | null | undefined): DealSettings {
  const o = b || {};
  const int = (v: unknown) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x > 0 && x < 2 ** 31 ? x : 0; };
  return {
    on: o.on === true, count: Math.min(MAX_COUNT, int(o.count) || 1), minQty: Math.min(1000, int(o.minQty) || 1), mode: o.mode === 'cats' || o.mode === 'item' ? o.mode : 'all',
    categoryIds: [...new Set((Array.isArray(o.categoryIds) ? o.categoryIds : []).map(int).filter(Boolean))].slice(0, 300), code: int(o.code) || null,
  };
}
export const settingsOf = async (ds: DataSource) => cleanDeal((await ds.query(`SELECT data FROM app_settings WHERE key = 'deal'`))[0]?.data);

/** The product's price without the deal: base, its own / a rule's discount or its own special price — whichever is lowest (LEAST skips nulls). */
const OTHER_PRICE = `LEAST(${BASE_PRICE}, CASE WHEN p.discount_pct > 0 THEN ROUND(${BASE_PRICE} * (100 - p.discount_pct) / 10000) * 100 END,
  CASE WHEN p.special_price > 0 AND (p.promo_from IS NULL OR p.promo_from <= ${TODAY}) AND (p.promo_to IS NULL OR p.promo_to >= ${TODAY}) THEN p.special_price END)`;
/** products p + d.price = dealer price 2 in ֏. */
const FROM = `products p
  JOIN mirror_rows m ON m.tbl = 'Товары' AND m.key = p.external_id::text AND m.deleted_at IS NULL
  CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(m.data->'Диллерская цена2') = 'number' THEN (m.data->>'Диллерская цена2')::numeric END AS d2) x
  CROSS JOIN LATERAL (SELECT CEIL(x.d2 * CASE p.currency_external_id WHEN 2 THEN 1 WHEN 1 THEN (
      SELECT (k.data->>'Курс')::numeric FROM mirror_rows k WHERE k.tbl = 'Курсы' AND k.deleted_at IS NULL AND k.data->>'КодВалюты' = '1' AND (k.data->>'Курс')::numeric > 0
      ORDER BY (k.data->>'Дата')::timestamp DESC, k.key::int DESC LIMIT 1) END / 100) * 100 AS price) d`;
/** Product p is in one of the categories $n (subcategories included); empty list = all. */
const IN_CATS = (n: number) => `(cardinality($${n}::int[]) = 0 OR EXISTS (SELECT 1 FROM product_site_categories y WHERE y.product_id = p.id AND y.site_category_id IN (
  WITH RECURSIVE t(id) AS (SELECT unnest($${n}::int[]) UNION SELECT c.id FROM site_categories c JOIN t ON c.parent_id = t.id) SELECT id FROM t)))`;
const catsOf = (s: DealSettings) => (s.mode === 'cats' ? s.categoryIds : []);

type Cand = { id: number; code: number; name: string; image: string | null; was: number; price: number; pct: number; quantity: number };
const CAND = `p.id, p.external_id AS code, p.name, p.images->>0 AS image, ${BASE_PRICE}::float AS was, d.price::float AS price,
  ROUND(100 * (1 - d.price / NULLIF(${BASE_PRICE}, 0)))::int AS pct, ${STOCK}::float AS quantity`;

/** Products the random choice may take now; `tier` 0 = first choice, 1 = cheap ones, 2 = had their day lately. */
export async function candidates(ds: DataSource, s: DealSettings): Promise<(Cand & { tier: number })[]> {
  return ds.query(`
    SELECT ${CAND}, CASE WHEN EXISTS (SELECT 1 FROM deals h WHERE h.product_id = p.id AND h.day > ${TODAY} - ${REPEAT_DAYS}) THEN 2 WHEN ${BASE_PRICE} < ${GOOD_PRICE} THEN 1 ELSE 0 END AS tier
    FROM ${FROM}
    WHERE ${SELLABLE} AND d.price > 0 AND 100 * (1 - d.price / ${BASE_PRICE}) BETWEEN ${MIN_PCT} AND ${MAX_PCT}
      AND ${OTHER_PRICE} = ${BASE_PRICE} AND COALESCE(p.old_price, 0) <= ${BASE_PRICE}
      AND jsonb_array_length(p.images) > 0 AND ${STOCK} >= $2 AND ${IN_CATS(1)}
    ORDER BY p.external_id DESC`, [catsOf(s), s.minQty]);
}

/** Up to n random products; the catalog section that hasn't had a deal for the longest time goes first. */
async function choose(ds: DataSource, s: DealSettings, n: number, skip: number[]): Promise<Cand[]> {
  let list = (await candidates(ds, s)).filter((x) => !skip.includes(x.id));
  if (!list.length) return [];
  const secs: { product_id: number; root: number; last: string | null }[] = await ds.query(`
    WITH RECURSIVE r(id, root) AS (SELECT id, id FROM site_categories WHERE parent_id IS NULL AND is_visible
      UNION ALL SELECT c.id, r.root FROM site_categories c JOIN r ON c.parent_id = r.id WHERE c.is_visible),
    pr AS (SELECT DISTINCT y.product_id, r.root FROM product_site_categories y JOIN r ON r.id = y.site_category_id),
    l AS (SELECT pr.root, MAX(d.day)::text AS last FROM deals d JOIN pr ON pr.product_id = d.product_id GROUP BY pr.root)
    SELECT pr.product_id, pr.root, l.last FROM pr LEFT JOIN l ON l.root = pr.root WHERE pr.product_id = ANY($1::int[])`, [list.map((x) => x.id)]);
  const root = new Map(secs.map((x) => [x.product_id, x.root])), used = new Map<number, string>();
  for (const x of secs) used.set(x.root, x.last || '');
  list = list.filter((x) => root.has(x.id)); // not only in hidden categories
  const rnd = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
  const out: Cand[] = [];
  while (out.length < n && list.length) {
    const tier = Math.min(...list.map((x) => x.tier)), pool = list.filter((x) => x.tier === tier);
    const roots = [...new Set(pool.map((x) => root.get(x.id)!))], oldest = roots.map((r) => used.get(r)!).sort()[0];
    const r = rnd(roots.filter((x) => used.get(x) === oldest)), c = rnd(pool.filter((x) => root.get(x.id) === r));
    out.push(c); list = list.filter((x) => x.id !== c.id); used.set(r, `9999-${String(out.length).padStart(3, '0')}`);
  }
  return out;
}

/** One product as the deal: price and why it can't be one. */
export async function check(ds: DataSource, code: number): Promise<(Cand & { other: number; sellable: boolean }) | null> {
  const [r] = await ds.query(`SELECT ${CAND}, (${OTHER_PRICE})::float AS other, (${SELLABLE}) AS sellable FROM ${FROM} WHERE p.external_id = $1 AND p.deleted_at IS NULL`, [code]);
  return r || null;
}
/** «Диллерская цена2» in ֏ by product id: a hint in the admin form for auctions (onlineajurd-auctions.ts), it never leaves the admin. */
export async function dealerPrices(ds: DataSource, ids: number[]): Promise<Map<number, number>> {
  const r: { id: number; price: number | null }[] = ids.length ? await ds.query(`SELECT p.id, d.price::float AS price FROM ${FROM} WHERE p.id = ANY($1::int[])`, [ids]) : [];
  return new Map(r.filter((x) => Number(x.price) > 0).map((x) => [x.id, Number(x.price)]));
}
export const problem = (c: Awaited<ReturnType<typeof check>>) => (!c ? 'Товар с таким кодом не найден' : !c.sellable ? 'Товара сейчас нет на сайте (нет в наличии, скрыт или не в прайс-листе)'
  : !(c.price > 0) ? 'В Access нет «Диллерская цена 2» для этого товара' : c.price >= c.other ? 'Диллерская цена 2 не ниже текущей цены на сайте' : null);

/** Today's deals, choosing new ones where needed. Called by DiscountsService.refresh (every minute and on every save); one run at a time. */
let queue: Promise<unknown> = Promise.resolve();
export function ensureDeals(ds: DataSource): Promise<{ id: number; price: number }[]> {
  const run = queue.then(() => ensure(ds));
  queue = run.catch(() => undefined);
  return run;
}
async function ensure(ds: DataSource): Promise<{ id: number; price: number }[]> {
  const s = await settingsOf(ds);
  if (!s.on) { await ds.query(`UPDATE deals SET active = false WHERE active AND day = ${TODAY}`); return []; } // on again → new random ones
  const cur: { row: number; id: number; code: number; price: number; sellable: boolean; ok: boolean }[] = await ds.query(`
    SELECT x.id AS row, p.id, p.external_id AS code, x.price::float AS price, (${SELLABLE}) AS sellable, (${IN_CATS(1)} AND (NOT (${SELLABLE}) OR x.price < ${OTHER_PRICE})) AS ok
    FROM deals x JOIN products p ON p.id = x.product_id WHERE x.active AND x.day = ${TODAY} ORDER BY (${SELLABLE}) DESC, x.id`, [catsOf(s)]);
  const count = s.mode === 'item' ? 1 : s.count;
  const keep = cur.filter((x) => x.ok && (s.mode !== 'item' || x.code === s.code)).slice(0, count);
  const drop = cur.filter((x) => !keep.includes(x)).map((x) => x.row);
  if (drop.length) await ds.query(`UPDATE deals SET active = false WHERE id = ANY($1::int[])`, [drop]);
  let add: Cand[] = [];
  if (keep.length < count) {
    if (s.mode === 'item') { const c = s.code ? await check(ds, s.code) : null; if (c && !problem(c)) add = [c]; }
    else add = await choose(ds, s, count - keep.length, cur.map((x) => x.id));
  }
  for (const c of add) {
    await ds.query(`INSERT INTO deals (day, product_id, price, was, source) VALUES (${TODAY}, $1, $2, $3, $4) ON CONFLICT (day, product_id) WHERE active DO NOTHING`,
      [c.id, c.price, c.was, s.mode === 'item' ? 'manual' : 'auto']);
  }
  return [...keep.filter((x) => x.sellable), ...add].map((x) => ({ id: x.id, price: x.price }));
}

/** For the storefront: the deals really in force now (their price is on the product) and their end. */
export async function dealsNow(ds: DataSource): Promise<{ ids: Set<number>; until: string } | null> {
  const r: { id: number; until: string }[] = await ds.query(`SELECT x.product_id AS id, ((x.day + 1)::timestamp AT TIME ZONE 'Asia/Yerevan') AS until
    FROM deals x JOIN products p ON p.id = x.product_id WHERE x.active AND x.day = ${TODAY} AND ${SPECIAL_ON} AND p.special_now = x.price AND ${SELLABLE} ORDER BY x.id`);
  return r.length ? { ids: new Set(r.map((x) => x.id)), until: new Date(r[0].until).toISOString() } : null;
}

/** A random deal of these categories (null = any) that is over for today (sold out in Access) → when the next one starts; else null. */
export async function dealOver(ds: DataSource, catIds: number[] | null): Promise<string | null> {
  const s = await settingsOf(ds);
  if (!s.on || s.mode === 'item') return null; // one fixed product: nothing else comes at midnight
  const [r] = await ds.query(`SELECT ((x.day + 1)::timestamp AT TIME ZONE 'Asia/Yerevan') AS until FROM deals x JOIN products p ON p.id = x.product_id
    WHERE x.active AND x.day = ${TODAY} AND NOT (${SELLABLE})
      AND ($1::int[] IS NULL OR EXISTS (SELECT 1 FROM product_site_categories y WHERE y.product_id = p.id AND y.site_category_id = ANY($1::int[]))) LIMIT 1`, [catIds]);
  return r ? new Date(r.until).toISOString() : null;
}
