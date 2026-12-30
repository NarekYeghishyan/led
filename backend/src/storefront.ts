/**
 * Public product catalog for the storefront (Next.js `web/`): /api/shop/products, /api/shop/products/by-ids,
 * /api/shop/products/:slug, and /api/shop/resolve (301 target for old / renamed URLs). Plan: docs/PROJECT_PLAN.md section 11.
 *
 * Rules:
 * - Only fields in PUBLIC_COLS leave this file. Never `raw`, cost/margin or dealer prices (they live in raw / mirror_rows).
 *   Product of the day (deal.ts): its ֏ price is made from dealer price 2, the dealer price field itself still never leaves.
 * - Prices are in ֏: Access `ЦенаПрайса` as it is, like the old led.am (price.ts); `Цена` and the `Курсы` rate are not used.
 * - A product is shown when it is not deleted, visible, in the Access price list, not discontinued, has a price AND is in stock (owner's decision
 *   2026-11-25: in-stock items only for now). Which out-of-stock items stay orderable is an open client question
 *   (docs/PROJECT_PLAN.md section 11 "Open questions") — when decided, change VISIBLE / add the rule here.
 * - Categories = site categories only (`site_categories` + `product_site_categories`), never the Access `Типы`.
 * - URL slug = transliterated name + "-" + Access code; the code finds the product, so renamed products keep working.
 */
import { BadRequestException, Controller, Get, Header, NotFoundException, Param, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { identify } from './photos';
import { autoOrder, autoShow } from './led-filters';
import { facetMatch, facetValues, FILTER_ONLY, isShown, kindOf, otherOf, SPEC_GROUPS, SPECS, SPEC_KEYS, specNum, specsOf } from './specs';
import { aiSpecsOf, loadSpecEdits, specEditsOf } from './spec-edits';
import { OLD_PRICE, ON_SALE, SELLABLE, SITE_PRICE, SPECIAL_ON, STOCK } from './price';
import { dealOver, dealsNow } from './deal';
import { norm, search } from './search';
import { categoryWarranty } from './warranty';

const LOW_STOCK = 3; // "last N" on the site
const MAX_LIMIT = 100; // configurator rows load a whole category
const VISIBLE = SELLABLE;
/** Orders re-price with SITE_PRICE too, so the cart, checkout and the bank charge all use the discounted price.
 *  With a discount, "oldPrice" = the base price (or a higher manual old price). */
const PUBLIC_COLS = `p.id, p.external_id AS "code", p.name, p.slug AS "customSlug", p.unit, ${STOCK} AS quantity, p.images, p.barcode,
  p.web_description AS "description", p.seo_title AS "seoTitle", p.seo_description AS "seoDescription", p.weight, p.web, p.warranty,
  ${OLD_PRICE} AS "oldPrice", ${SPECIAL_ON} AS "special"`;

// ---------------------------------------------------------------- slugs

const RU: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e',
  ю: 'yu', я: 'ya',
};
/** "Мышь Logitech M330 (USB, Black)" → "mysh-logitech-m330-usb-black" (max 80 chars, cut at a word). */
export function translit(s: string) {
  const t = s.toLowerCase().replace(/[а-яё]/g, (ch) => RU[ch] ?? '').replace(/\+/g, ' plus ').replace(/&/g, ' and ')
    .normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (t.length <= 80) return t;
  const cut = t.slice(0, 81);
  return cut.slice(0, cut.lastIndexOf('-') > 40 ? cut.lastIndexOf('-') : 80).replace(/-+$/, '');
}
const slugOf = (p: { code: number; name: string; customSlug?: string | null }) =>
  `${(p.customSlug && translit(p.customSlug)) || translit(p.name) || 'product'}-${p.code}`;

// ---------------------------------------------------------------- caches (one API instance)

/** Armenian product names: Access `Товары`.`Марка2` (mirror_rows), code → name; refreshed every 60 s. The site shows them on HY pages. */
let hyNames = new Map<number, string>(), hyAt = 0, hyLoading: Promise<void> | null = null;
async function loadHyNames(ds: DataSource) {
  if (Date.now() - hyAt < 60000) return;
  hyLoading ||= ds.query(`SELECT key, data->>'Марка2' AS n FROM mirror_rows WHERE tbl = 'Товары' AND deleted_at IS NULL AND COALESCE(data->>'Марка2', '') <> ''`)
    .then((rows: { key: string; n: string }[]) => { hyNames = new Map(rows.map((r) => [Number(r.key), r.n.trim()])); hyAt = Date.now(); })
    .catch(() => {}).finally(() => { hyLoading = null; });
  await hyLoading;
  await loadEnNames(ds);
}
const hyOf = (code: number) => hyNames.get(code) || null;
/** English names (names-en.ts, AI translation of the Access name), code → name; refreshed with the HY names. Shown on /en pages. */
let enNames = new Map<number, string>(), enAt = 0;
async function loadEnNames(ds: DataSource) {
  if (Date.now() - enAt < 60000) return;
  enAt = Date.now();
  await ds.query(`SELECT p.external_id AS code, e.name FROM product_names_en e JOIN products p ON p.id = e.product_id`)
    .then((rows: { code: number; name: string }[]) => { enNames = new Map(rows.map((r) => [Number(r.code), r.name])); }).catch(() => {});
}
const enOf = (code: number) => enNames.get(code) || null;

type Cat = { id: number; parentId: number | null; slug: string; names: [string, string, string]; visible: boolean; sort: number; filterKeys: string[] | null };
type Tree = { byId: Map<number, Cat>; kids: Map<number | null, Cat[]>; at: number };

const brandCache = new Map<string, string | null>();
/** Brand read from the name; an admin correction (spec_edit._brand, '' = none) wins — also in brand filters and pages. */
export const brandOf = (name: string) => {
  const e = specEditsOf(name)?._brand;
  if (e !== undefined) return e || null;
  let b = brandCache.get(name);
  if (b === undefined) {
    b = identify({ name, brand: null, barcode: null }).brand;
    if (brandCache.size > 50000) brandCache.clear();
    brandCache.set(name, b);
  }
  return b;
};

/** Up to 5 specs for the card's hover panel, in SPECS order (labels included so the site needs no copy of them). */
/** Not among the 5 specs on a computer's card (they would push memory and storage out); the product page has them. */
const PC_CARD_SKIP = new Set(['cores', 'cpu_ghz', 'socket', 'chipset', 'mem_type', 'mhz']);
const cardSpecs = (name: string, all = false) => Object.entries(specsOf(name))
  .filter(([k], _, l) => (all ? isShown(k, Object.fromEntries(l)) : !FILTER_ONLY.has(k)) && (all || ((k !== 'cpu' || !specsOf(name).cpu_model) && !(PC_CARD_SKIP.has(k) && ['laptop', 'pc'].includes(kindOf(name) || '')))))
  .sort(([a], [b]) => SPEC_KEYS.indexOf(a) - SPEC_KEYS.indexOf(b)).slice(0, all ? 99 : 5)
  .map(([k, v]) => ({ k, v: !all && k === 'cooler_socket' && v.length > 24 ? facetValues(k, v).filter((x) => /^(Intel|AMD)$/.test(x)).join(' / ') : v, names: SPECS[k].names, ...(all ? { group: SPECS[k].group, ...(k === 'cooler_socket' && (aiSpecsOf(name)?.[k] || specEditsOf(name)?.[k]) ? { sure: true } : {}) } : {}) })); // sure = the full socket list, for the configurator

/** admin old price (֏) — only when above the current price (else no crossed-out price) */
const oldOf = (v: unknown, price: number) => (Number(v) > price ? Math.round(Number(v)) : null);

export type StockState = 'in' | 'low' | 'order';
const stockOf = (qty: number): { qty: number; state: StockState } => {
  const q = Math.max(0, Math.floor(Number(qty) || 0));
  return { qty: q, state: q <= 0 ? 'order' : q <= LOW_STOCK ? 'low' : 'in' };
};

/** saving = most drams off first (not a choice in the site's sort menu: used by the special offers) */
const SORTS = ['default', 'cheap', 'expensive', 'new', 'name', 'saving'] as const;
type Sort = (typeof SORTS)[number];

type Row = { id: number; code: number; name: string; price: number; quantity: number; hasImg: boolean; sale: boolean; old: number | null };

@Controller('shop')
export class StorefrontController {
  private tree: Tree | null = null;

  constructor(@InjectDataSource() private ds: DataSource) {}

  /** Current ֏ price, name and stock of sellable products by Access code — the order endpoint re-prices the cart with it (never trusts the browser). */
  /** sale = already below its crossed-out price — such a product gets no customer-status discount (loyalty.ts). */
  async orderLines(codes: number[], db: { query: DataSource['query'] } = this.ds): Promise<{ code: number; name: string; quantity: number; price: number; sale: boolean }[]> {
    if (!codes.length) return [];
    const rows = await db.query(
      `SELECT p.external_id AS code, p.name, ${STOCK}::float AS quantity, ${SITE_PRICE}::float AS price, ${ON_SALE} AS sale
       FROM products p WHERE ${VISIBLE} AND p.external_id = ANY($1::int[])`, [codes]);
    return rows.filter((r: { price: number | null }) => r.price && r.price > 0);
  }

  private async getTree() {
    await loadSpecEdits(this.ds); // admin spec corrections (spec-edits.ts), cached 60 s
    if (this.tree && Date.now() - this.tree.at < 60_000) return this.tree;
    const rows: { id: number; parent_id: number | null; slug: string; name_ru: string; name_hy: string; name_en: string;
      is_visible: boolean; sort: number; filter_keys: string[] | null }[] = await this.ds.query(
      `SELECT id, parent_id, slug, name_ru, name_hy, name_en, is_visible, sort, filter_keys FROM site_categories ORDER BY sort, id`);
    const byId = new Map<number, Cat>();
    const kids = new Map<number | null, Cat[]>();
    const or = (...v: (string | null)[]) => v.find((x) => x) || '';
    for (const r of rows) {
      const c: Cat = { id: r.id, parentId: r.parent_id, slug: r.slug, visible: r.is_visible, sort: r.sort, filterKeys: r.filter_keys,
        names: [or(r.name_ru, r.name_en, r.name_hy), or(r.name_hy, r.name_ru), or(r.name_en, r.name_ru)] };
      byId.set(c.id, c);
      kids.set(c.parentId, [...(kids.get(c.parentId) || []), c]);
    }
    this.tree = { byId, kids, at: Date.now() };
    return this.tree;
  }

  /** Visible path root → category, or null when the category or one of its parents is hidden / missing. */
  private pathOf(t: Tree, id: number) {
    const out: Cat[] = [];
    for (let c = t.byId.get(id); c; c = c.parentId === null ? undefined : t.byId.get(c.parentId)) {
      if (!c.visible) return null;
      out.unshift(c);
    }
    return out.length ? out : null;
  }

  private subtree(t: Tree, id: number) {
    const ids: number[] = [];
    const walk = (c: Cat) => { if (!c.visible) return; ids.push(c.id); for (const k of t.kids.get(c.id) || []) walk(k); };
    const c = t.byId.get(id);
    if (c) walk(c);
    return ids;
  }

  /** Deepest visible site category of a product (manual > rule > AI on equal depth). */
  private bestPath(t: Tree, placed: { site_category_id: number; source: string }[]) {
    const rank: Record<string, number> = { manual: 3, rule: 2, ai: 1 };
    let best: Cat[] | null = null;
    let bestScore = -1;
    for (const x of placed) {
      const path = this.pathOf(t, x.site_category_id);
      const score = path ? path.length * 10 + (rank[x.source] || 0) : -1;
      if (path && score > bestScore) { best = path; bestScore = score; }
    }
    return best;
  }

  private crumbs(path: Cat[]) {
    return path.map((c, i) => ({ slug: c.slug, path: path.slice(0, i + 1).map((x) => x.slug).join('/'), name: c.names }));
  }

  // ---------------------------------------------------------------- list

  /**
   * GET /api/shop/products?cat=section/group/sub&q=words&brand=Lenovo,HP&min=&max=&sale=1&sort=&page=&limit=
   * → { items, total, page, pages, limit, facets: { brands, price, sale }, category: { path, children } | null }
   * Facets ignore their own filter (brand counts ignore the brand filter, the price range ignores min/max).
   */
  @Get('products')
  @Header('Cache-Control', 'public, max-age=30')
  async list(@Query() qs: Record<string, string>) {
    await loadSpecEdits(this.ds);
    const t = await this.getTree();
    const page = Math.max(1, Math.min(1000, parseInt(qs.page, 10) || 1));
    const limit = Math.max(1, Math.min(MAX_LIMIT, parseInt(qs.limit, 10) || 24));
    const sort: Sort = (SORTS as readonly string[]).includes(qs.sort) ? (qs.sort as Sort) : 'default';

    let category: { path: ReturnType<StorefrontController['crumbs']>; children: { slug: string; path: string; name: string[] }[] } | null = null;
    let catIds: number[] | null = null;
    let filterKeys: string[] | null = null; // admin's filter list of this category or its nearest parent (null = automatic)
    if (qs.cat) {
      const slugs = String(qs.cat).split('/').map((s) => s.trim()).filter(Boolean).slice(0, 3);
      let parent: number | null = null;
      let node: Cat | undefined;
      for (const s of slugs) {
        node = (t.kids.get(parent) || []).find((c) => c.slug === s && c.visible);
        if (!node) throw new NotFoundException('Category not found');
        parent = node.id;
      }
      const path = this.pathOf(t, node!.id)!;
      const base = path.map((c) => c.slug).join('/');
      category = {
        path: this.crumbs(path),
        children: (t.kids.get(node!.id) || []).filter((c) => c.visible).map((c) => ({ slug: c.slug, path: `${base}/${c.slug}`, name: c.names })),
      };
      catIds = this.subtree(t, node!.id);
      for (let c: Cat | undefined = node; c; c = c.parentId === null ? undefined : t.byId.get(c.parentId)) {
        if (c.filterKeys) { filterKeys = c.filterKeys; break; }
      }
    }

    const q = String(qs.q || '').slice(0, 200);
    const params: unknown[] = [];
    const where = [VISIBLE];
    if (catIds) {
      params.push(catIds);
      where.push(`EXISTS (SELECT 1 FROM product_site_categories x WHERE x.product_id = p.id AND x.site_category_id = ANY($${params.length}::int[]))`);
    }
    let rows: Row[] = (await this.ds.query(
      `SELECT p.id, p.external_id AS code, p.name, ${SITE_PRICE} AS price, ${STOCK}::float AS quantity,
         (jsonb_array_length(p.images) > 0) AS "hasImg", ${ON_SALE} AS sale, ${OLD_PRICE}::float AS old
       FROM products p WHERE ${where.join(' AND ')}`, params))
      .map((r: Row) => ({ ...r, price: Number(r.price) }))
      .filter((r: Row) => r.price > 0);

    // search (search.ts): every word must match name / brand / category names in RU-HY-EN; typos corrected → `fix`
    let score: Map<number, number> | null = null;
    let fix: string | null = null;
    if (q.trim()) {
      const idx = await this.searchIndex();
      await loadHyNames(this.ds);
      // + the Armenian name (Access Марка2) so HY words like «մոնոբլոկ» find products
      const r = search(rows.map((x) => ({ id: x.id, code: x.code, name: x.name, brand: brandOf(x.name), text: `${idx.text(x.id, x.name)} ${norm(hyOf(x.code) || '')} ${norm(enOf(x.code) || '')}` })), q);
      score = r.hits; fix = r.fix;
      rows = rows.filter((x) => r.hits.has(x.id));
    }
    // "discounts and special prices" filter: its count ignores the filter itself, every other count follows it
    const onlySale = qs.sale === '1';
    const beforeSale = rows;
    if (onlySale) rows = rows.filter((r) => r.sale);
    const words = q.trim() ? [q] : [];

    // brand / price filters + facets (brand comes from the name: the Access brand column is empty)
    const want = new Set(String(qs.brand || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    const min = Number(qs.min) || 0;
    const max = Number(qs.max) || Infinity;
    const inPrice = (r: Row) => r.price >= min && r.price <= max;
    const inBrand = (r: Row) => !want.size || want.has((brandOf(r.name) || '').toLowerCase());
    const brandCount = new Map<string, number>();
    let lo = Infinity, hi = 0;
    for (const r of rows) {
      if (inPrice(r)) { const b = brandOf(r.name); if (b) brandCount.set(b, (brandCount.get(b) || 0) + 1); }
      if (inBrand(r)) { lo = Math.min(lo, r.price); hi = Math.max(hi, r.price); }
    }
    // spec filters (?ram=16 GB,32 GB&cpu=Core i5): OR inside a key, AND between keys; values from the name (specs.ts)
    const specWant = new Map<string, Set<string>>();
    for (const k of SPEC_KEYS) {
      const v = String(qs[k] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      if (v.length) specWant.set(k, new Set(v));
    }
    const inSpecs = (r: Row, skip?: string) => {
      for (const [k, want] of specWant) if (k !== skip && !facetMatch(k, specsOf(r.name)[k], want)) return false;
      return true;
    };
    const hit = rows.filter((r) => inPrice(r) && inBrand(r) && inSpecs(r));
    if (specWant.size) {
      // brand counts and the price range follow the spec filters too
      brandCount.clear(); lo = Infinity; hi = 0;
      for (const r of rows) {
        if (!inSpecs(r)) continue;
        if (inPrice(r)) { const b = brandOf(r.name); if (b) brandCount.set(b, (brandCount.get(b) || 0) + 1); }
        if (inBrand(r)) { lo = Math.min(lo, r.price); hi = Math.max(hi, r.price); }
      }
    }
    const specFacets = (qs.cat || words.length) ? this.specFacets(rows.filter((r) => inPrice(r) && inBrand(r)), specWant, inSpecs, filterKeys, qs.cat ? String(qs.cat) : '') : [];

    const saved = (r: Row) => (r.sale ? Number(r.old) - r.price : 0);
    const cmp: Record<Sort, (a: Row, b: Row) => number> = {
      default: (a, b) => (score ? (score.get(b.id) || 0) - (score.get(a.id) || 0) : 0) || Number(b.hasImg) - Number(a.hasImg) || b.code - a.code,
      cheap: (a, b) => a.price - b.price || b.code - a.code,
      expensive: (a, b) => b.price - a.price || b.code - a.code,
      new: (a, b) => b.code - a.code,
      name: (a, b) => a.name.localeCompare(b.name, 'ru'),
      saving: (a, b) => Number(b.hasImg) - Number(a.hasImg) || saved(b) - saved(a) || b.code - a.code,
    };
    hit.sort(cmp[sort]);
    // products of the day go first in their categories (default order only; a search keeps its relevance order)
    const deal = (sort === 'default' || sort === 'saving') && !score ? await dealsNow(this.ds) : null;
    if (deal) hit.sort((a, b) => Number(deal.ids.has(b.id)) - Number(deal.ids.has(a.id)));
    // the category's deal is sold out for today → "next deal in …" above the products
    const dealNext = catIds && page === 1 && sort === 'default' && !score && !hit.some((r) => deal?.ids.has(r.id)) ? await dealOver(this.ds, catIds) : null;
    const pages = Math.max(1, Math.ceil(hit.length / limit));
    const slice = hit.slice((page - 1) * limit, page * limit);

    return {
      items: await this.cards(slice.map((r) => r.id)),
      total: hit.length, page, pages, limit, sort,
      facets: {
        brands: [...brandCount].map(([v, n]) => ({ v, n })).sort((a, b) => b.n - a.n || a.v.localeCompare(b.v)),
        price: { min: Number.isFinite(lo) ? lo : 0, max: hi },
        specs: specFacets,
        sale: beforeSale.filter((r) => r.sale && inPrice(r) && inBrand(r) && inSpecs(r)).length,
        ...(onlySale ? { saleMax: hit.reduce((m, r) => Math.max(m, Math.round((1 - r.price / Number(r.old)) * 100)), 0) } : {}), // biggest discount, %
        cats: score || want.size || onlySale ? await this.catFacet(hit.map((r) => r.id)) : [],
      },
      category, fix, ...(dealNext ? { dealNext } : {}),
    };
  }

  // ---------------------------------------------------------------- search helpers

  private index: { at: number; cats: Map<number, string>; leaf: Map<number, Cat[]> } | null = null;

  /** Per product: normalized names of its site-category paths (RU/HY/EN) + deepest path. Rebuilt every 60 s. */
  private async searchIndex() {
    if (!this.index || Date.now() - this.index.at > 60_000) {
      const t = await this.getTree();
      const placed: { product_id: number; site_category_id: number; source: string }[] = await this.ds.query(
        `SELECT product_id, site_category_id, source FROM product_site_categories`);
      const by = new Map<number, typeof placed>();
      for (const x of placed) by.set(x.product_id, [...(by.get(x.product_id) || []), x]);
      const cats = new Map<number, string>(), leaf = new Map<number, Cat[]>();
      for (const [id, list] of by) {
        const names = new Set<string>();
        for (const x of list) for (const c of this.pathOf(t, x.site_category_id) || []) c.names.forEach((n) => names.add(n));
        cats.set(id, norm([...names].join(' ')));
        const best = this.bestPath(t, list);
        if (best) leaf.set(id, best);
      }
      this.index = { at: Date.now(), cats, leaf };
    }
    const ix = this.index;
    return { ...ix, text: (id: number, name: string) => `${norm(name)} ${norm(brandOf(name) || '')} ${ix.cats.get(id) || ''}` };
  }

  /** Search results by category (deepest category of each product), most first: chips on the search page. */
  private async catFacet(ids: number[]) {
    const ix = await this.searchIndex();
    const n = new Map<string, { path: string; name: string[]; n: number }>();
    for (const id of ids) {
      const p = ix.leaf.get(id);
      if (!p) continue;
      const path = p.map((c) => c.slug).join('/');
      const cur = n.get(path) || { path, name: p[p.length - 1].names, n: 0 };
      cur.n++; n.set(path, cur);
    }
    return [...n.values()].sort((a, b) => b.n - a.n).slice(0, 12);
  }

  /** GET /api/shop/rate → latest USD rate in Access `Курсы` (КодВалюты 1 = USD, newest operation) for the header's ֏ / $ switch.
   *  Display only: prices, orders and payment stay in ֏. */
  @Get('rate')
  @Header('Cache-Control', 'public, max-age=300')
  async rate() {
    const [r] = await this.ds.query(
      `SELECT (data->>'Курс')::float AS usd, (data->>'Дата')::date::text AS date FROM mirror_rows
       WHERE tbl = 'Курсы' AND deleted_at IS NULL AND data->>'КодВалюты' = '1' AND (data->>'Курс')::float > 0
       ORDER BY (data->>'Дата')::timestamp DESC, key::int DESC LIMIT 1`);
    return { usd: r?.usd ?? null, date: r?.date ?? null };
  }

  /** GET /api/shop/suggest?q= → header dropdown: { total, fix, cats (top 4), items (top 5 cards) }. Same matching as the list. */
  @Get('suggest')
  @Header('Cache-Control', 'public, max-age=30')
  async suggest(@Query('q') q: string) {
    if (!String(q || '').trim()) return { total: 0, fix: null, cats: [], items: [] };
    const r = await this.list({ q: String(q), limit: '5' });
    return { total: r.total, fix: r.fix, cats: r.facets.cats.slice(0, 4), items: r.items };
  }

  /**
   * Spec filters worth showing for a product set (led-filters.ts): the led.am fields of the category, then any other spec on
   * ≥ 30 % of the products with ≥ 2 values (or already selected). A category with its own filter list in the admin (site_categories.filter_keys,
   * inherited from the nearest parent) shows exactly those keys, in that order, whenever they have a value. Counts ignore the key's own selection (so other values stay clickable).
   */
  private specFacets(rows: Row[], want: Map<string, Set<string>>, inSpecs: (r: Row, skip?: string) => boolean, keys: string[] | null = null, path = '') {
    const out: { k: string; names: string[]; values: { v: string; n: number }[] }[] = [];
    if (!rows.length) return out;
    // keys = the admin's list for this category (in that order, no coverage rule); null = automatic choice
    for (const k of keys ? keys.filter((x) => SPECS[x]) : autoOrder(path)) {
      const counts = new Map<string, number>();
      const any = new Set<string>(); // values before the other filters: a filter must not vanish while the visitor narrows the list
      let have = 0;
      for (const r of rows) {
        const v = specsOf(r.name)[k];
        if (!v) continue;
        have++;
        const vals = facetValues(k, v);
        for (const x of vals) any.add(x);
        if (inSpecs(r, k)) for (const x of vals) counts.set(x, (counts.get(x) || 0) + 1);
      }
      const sel = want.get(k);
      for (const v of sel || []) if (!counts.has(v)) counts.set(v, 0);
      if (!sel && (!counts.size || (!keys && !autoShow(path, k, have, rows.length, any.size)))) continue;
      const def = SPECS[k];
      const values = [...counts].map(([v, n]) => ({ v, n }));
      values.sort(def.num
        ? (a, b) => specNum(k, a.v) - specNum(k, b.v) || a.v.localeCompare(b.v)
        : (a, b) => (a.v === 'yes' ? -1 : b.v === 'yes' ? 1 : 0) || b.n - a.n || a.v.localeCompare(b.v));
      out.push({ k, names: def.names, values: values.slice(0, 40) });
    }
    return out;
  }

  /**
   * Card data for product ids, in the given order. `section` = slug of the product's catalog section (or null): the site
   * shows img/placeholder/<section>.svg when `image` is null.
   */
  private async cards(ids: number[], allSpecs = false) {
    if (!ids.length) return [];
    const t = await this.getTree();
    const placements: { product_id: number; site_category_id: number; source: string }[] = await this.ds.query(
      `SELECT product_id, site_category_id, source FROM product_site_categories WHERE product_id = ANY($1::int[])`, [ids]);
    const placedBy = new Map<number, typeof placements>();
    for (const x of placements) placedBy.set(x.product_id, [...(placedBy.get(x.product_id) || []), x]);
    const sectionOf = (id: number) => this.bestPath(t, placedBy.get(id) || [])?.[0]?.slug ?? null;
    const rows: (Record<string, unknown> & { id: number; code: number; name: string; customSlug: string | null; quantity: number;
      images: string[]; price: string; unit: string | null })[] = await this.ds.query(
      `SELECT ${PUBLIC_COLS}, ${SITE_PRICE} AS price FROM products p WHERE p.id = ANY($1::int[])`, [ids]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const deal = await dealsNow(this.ds);
    await loadHyNames(this.ds);
    return ids.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => !!r).map((r) => ({
      code: r.code, slug: slugOf(r), name: r.name, nameHy: hyOf(r.code), nameEn: enOf(r.code), brand: brandOf(r.name), price: Number(r.price), unit: r.unit,
      stock: stockOf(r.quantity), image: r.images?.[0] ?? null, images: (r.images || []).slice(0, 8), section: sectionOf(r.id), oldPrice: oldOf(r.oldPrice, Number(r.price)), special: !!r.special, ...(deal?.ids.has(r.id) ? { deal: deal.until } : {}),
      specs: cardSpecs(r.name, allSpecs),
    }));
  }

  /** GET /api/shop/deal → products of the day for the home page (max 10, each with `deal` = its end); sold out for today → { items: [], next };
   *  switched off → { items: [] }. */
  @Get('deal')
  @Header('Cache-Control', 'no-store')
  async deal() {
    const d = await dealsNow(this.ds);
    if (d) return { items: await this.cards([...d.ids].slice(0, 10)) };
    const next = await dealOver(this.ds, null);
    return { items: [], ...(next ? { next } : {}) };
  }

  /**
   * GET /api/shop/menu-offers → { <section slug>: { kind, item | text + url } }: the blue block of the "Catalog" popup (admin "Категории сайта" → section).
   * Own text; else the product chosen by hand; else (nothing chosen, or it is not on sale now) of the section's products: deal of the day →
   * biggest discount → newest (highest code), the last two with a photo. No product at all → the section is left out.
   */
  @Get('menu-offers')
  @Header('Cache-Control', 'no-store')
  async menuOffers() {
    const t = await this.getTree();
    const cfg: { id: number; slug: string; mode: string | null; code: number | null; url: string | null; ru: string | null; hy: string | null; en: string | null }[] = await this.ds.query(
      `SELECT id, slug, promo_mode AS mode, promo_code AS code, promo_url AS url, promo_ru AS ru, promo_hy AS hy, promo_en AS en FROM site_categories WHERE parent_id IS NULL AND is_visible`);
    const rows: { id: number; code: number; img: boolean; off: number; cats: number[] | null }[] = (await this.ds.query(
      `SELECT p.id, p.external_id AS code, (jsonb_array_length(p.images) > 0) AS img,
         CASE WHEN ${ON_SALE} THEN 1 - ${SITE_PRICE}::float / NULLIF(${OLD_PRICE}, 0)::float ELSE 0 END AS off,
         (SELECT array_agg(x.site_category_id) FROM product_site_categories x WHERE x.product_id = p.id) AS cats
       FROM products p WHERE ${VISIBLE} AND ${SITE_PRICE} > 0 ORDER BY p.external_id DESC`)); // newest first
    const deal = await dealsNow(this.ds);
    type Kind = 'pick' | 'deal' | 'sale' | 'new' | 'text';
    const chosen = new Map<string, { kind: Kind; id?: number; text?: string[]; url?: string }>();
    for (const c of cfg) {
      if (c.mode === 'text' && (c.ru || c.hy || c.en)) {
        const or = (...v: (string | null)[]) => v.find((x) => x) || '';
        chosen.set(c.slug, { kind: 'text', text: [or(c.ru, c.en, c.hy), or(c.hy, c.ru, c.en), or(c.en, c.ru, c.hy)], url: c.url || `/${c.slug}` });
        continue;
      }
      const pick = c.mode === 'product' ? rows.find((r) => r.code === c.code) : undefined;
      if (pick) { chosen.set(c.slug, { kind: 'pick', id: pick.id }); continue; }
      const sub = new Set(this.subtree(t, c.id)), own = rows.filter((r) => r.cats?.some((x) => sub.has(x)));
      const d = own.find((r) => deal?.ids.has(r.id));
      const s = own.filter((r) => r.off > 0 && r.img).reduce<(typeof own)[number] | undefined>((a, r) => (!a || r.off > a.off ? r : a), undefined);
      const n = own.find((r) => r.img) ?? own[0];
      const r = d ?? s ?? n;
      if (r) chosen.set(c.slug, { kind: d ? 'deal' : s ? 'sale' : 'new', id: r.id });
    }
    const cards = new Map((await this.cards([...new Set([...chosen.values()].flatMap((x) => x.id ?? []))])).map((x) => [x.code, x]));
    const codeOf = new Map(rows.map((r) => [r.id, r.code]));
    return Object.fromEntries([...chosen].map(([slug, { id, ...x }]) => [slug, { ...x, ...(id ? { item: cards.get(codeOf.get(id)!) } : {}) }]).filter(([, x]) => (x as { text?: unknown; item?: unknown }).text || (x as { item?: unknown }).item));
  }

  // ---------------------------------------------------------------- cart / favourites re-check

  /** GET /api/shop/products/by-ids?codes=17053,15221[&full=1] (Access codes, max 100) → current card data; sold-out/hidden ones listed in `gone`. */
  @Get('products/by-ids')
  @Header('Cache-Control', 'no-store')
  async byIds(@Query('codes') codes: string, @Query('full') full?: string) {
    const list = [...new Set(String(codes || '').split(',').map((s) => parseInt(s, 10)).filter((n) => n > 0))].slice(0, 100);
    if (!list.length) return { items: [], gone: [] };
    const rows: { id: number; code: number }[] = await this.ds.query(
      `SELECT p.id, p.external_id AS code FROM products p WHERE ${VISIBLE} AND p.external_id = ANY($1::int[])`, [list]);
    const items = await this.cards(rows.map((r) => r.id), full === '1'); // full=1: all specs with groups (compare page)
    const found = new Set(items.map((i) => i.code));
    return { items, gone: list.filter((c) => !found.has(c)), ...(full === '1' ? { groups: SPEC_GROUPS } : {}) };
  }

  // ---------------------------------------------------------------- sitemap

  /**
   * GET /api/shop/sitemap → every public URL path (without language prefix) + last change, for the storefront's
   * /sitemap.xml (plan step 9): visible in-stock products, visible site categories that have in-stock products, brands.
   */
  @Get('sitemap')
  @Header('Cache-Control', 'public, max-age=300')
  async sitemap() {
    const t = await this.getTree();
    const rows: { code: number; name: string; customSlug: string | null; at: Date }[] = await this.ds.query(
      `SELECT p.external_id AS code, p.name, p.slug AS "customSlug", GREATEST(p.updated_at, p.synced_at) AS at FROM products p WHERE ${VISIBLE}`);
    const counts: { site_category_id: number; n: number }[] = await this.ds.query(
      `SELECT x.site_category_id, COUNT(*)::int AS n FROM product_site_categories x JOIN products p ON p.id = x.product_id
       WHERE ${VISIBLE} GROUP BY x.site_category_id`);
    const has = new Set(counts.map((c) => c.site_category_id));
    const cats: string[] = [];
    for (const c of t.byId.values()) {
      const path = this.pathOf(t, c.id);
      if (!path) continue; // hidden itself or under a hidden parent
      if (!this.subtree(t, c.id).some((id) => has.has(id))) continue; // empty
      cats.push('/' + path.map((x) => x.slug).join('/'));
    }
    const brands = new Map<string, number>();
    for (const r of rows) { const b = brandOf(r.name); if (b) brands.set(b, (brands.get(b) || 0) + 1); }
    return {
      products: rows.map((r) => ({ path: `/product/${slugOf(r)}`, at: r.at })),
      categories: cats.sort(),
      brands: [...brands.keys()].map((b) => b.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).filter(Boolean).sort(),
    };
  }

  // ---------------------------------------------------------------- old / renamed URLs

  /**
   * GET /api/shop/resolve?path=/ru/products/category/genius-hs-04s_6801.html → { to: '/ru/product/…-6801' } or 404.
   * The storefront asks this for every URL it doesn't know and answers with a 301, so pages Google indexed on the old
   * led.am (languages /am, /ru, /en) and category URLs renamed in the admin keep their place. Order:
   *  1. url_redirects (renamed/moved/deleted site categories, old led.am categories)
   *  2. old product URL "…_<Access code>" → product page; not on sale → its site category; unknown → /catalog
   *  3. old info pages (about, contacts, help, cart…) → the new ones
   */
  @Get('resolve')
  @Header('Cache-Control', 'public, max-age=300')
  async resolve(@Query('path') raw: string) {
    const [pathPart, query = ''] = String(raw || '').split('?');
    let p = pathPart;
    try { p = decodeURIComponent(p); } catch { /* keep as is */ }
    p = p.toLowerCase().replace(/\/+$/, '').replace(/\.(html?|php)$/, '');
    const m = /^\/(am|hy|ru|en)(?=\/|$)/.exec(p);
    const lang = m && (m[1] === 'ru' || m[1] === 'en') ? m[1] : 'hy';
    const rest = (m ? p.slice(m[0].length) : p) || '/';
    const pre = lang === 'hy' ? '' : `/${lang}`;
    const app = (to: string) => ({ to: `${pre}${to === '/' ? '' : to}` || '/' });
    const page = (to: string) => ({ to: lang === 'hy' ? to : `${to}${to.includes('?') ? '&' : '?'}lang=${lang}` }); // static templates

    const [r] = await this.ds.query(`SELECT to_path FROM url_redirects WHERE from_path = $1`, [rest]);
    if (r) {
      await this.ds.query(`UPDATE url_redirects SET hits = hits + 1, last_hit_at = now() WHERE from_path = $1`, [rest]);
      return app(r.to_path);
    }
    const prod = /^\/products\/(?:category|item|product)\/.*_(\d{1,7})$/.exec(rest);
    if (prod) {
      const code = Number(prod[1]);
      const [x] = await this.ds.query(
        `SELECT p.id, p.external_id AS code, p.name, p.slug AS "customSlug", (${VISIBLE} AND ${SITE_PRICE} > 0) AS shown
         FROM products p WHERE p.external_id = $1 AND p.deleted_at IS NULL`, [code]);
      if (x?.shown) return app(`/product/${slugOf(x)}`);
      if (x) {
        const placed = await this.ds.query(`SELECT site_category_id, source FROM product_site_categories WHERE product_id = $1`, [x.id]);
        const best = this.bestPath(await this.getTree(), placed);
        if (best) return app('/' + best.map((c) => c.slug).join('/'));
      }
      return app('/catalog');
    }
    if (rest.startsWith('/products/category/')) return app('/catalog'); // old category without a mapping
    const term = /(?:^|&)term=([^&]*)/.exec(query)?.[1];
    if (rest === '/search') return app(term ? `/search?q=${term}` : '/search');
    const OLD: Record<string, string> = {
      '/': '/', '/home': '/', '/index': '/', '/about': '/about', '/jobs': '/about', '/comments': '/about',
      '/contacts': '/contacts', '/credit_sale': '/credit', '/assembly': '/assembly', '/products/cart': '/cart',
      '/products/compare': '/compare', '/users/registration': '/registration', '/users/login': '/login',
      '/users/forgot': '/forgot-password', '/users/profile': '/account', '/help_up_menu/change': '/exchange',
      '/help_up_menu/delivery': '/delivery', '/help_up_menu/how_order': '/how-to-buy',
      '/help_up_menu/how_order_2': '/how-to-order', '/help_up_menu/how_pay': '/how-to-pay', '/help_up_menu/warranty': '/warranty',
    };
    // targets with ".html" are static templates (language in ?lang=); the others are Next.js pages (language prefix)
    if (OLD[rest]) return /\.html$/.test(OLD[rest]) ? page(OLD[rest]) : app(OLD[rest]);
    throw new NotFoundException('No redirect');
  }

  // ---------------------------------------------------------------- product page

  /**
   * GET /api/shop/products/:slug — slug must end with "-<code>" (or be just the code). Returns `slug` = canonical slug:
   * the site 301s when the requested one differs. Includes breadcrumb (deepest site category, manual > rule > AI) and
   * similar products (same category, in stock, nearest price).
   */
  @Get('products/:slug')
  @Header('Cache-Control', 'public, max-age=30')
  async one(@Param('slug') slug: string) {
    const m = /(?:^|-)(\d{1,9})$/.exec(String(slug || ''));
    if (!m) throw new BadRequestException('Bad product address');
    const [p] = await this.ds.query(
      `SELECT ${PUBLIC_COLS}, ${SITE_PRICE} AS price FROM products p WHERE ${VISIBLE} AND p.external_id = $1`,
      [Number(m[1])]);
    if (!p || !(Number(p.price) > 0)) throw new NotFoundException('Product not found');

    const t = await this.getTree();
    const placed: { site_category_id: number; source: string }[] = await this.ds.query(
      `SELECT site_category_id, source FROM product_site_categories WHERE product_id = $1`, [p.id]);
    const best = this.bestPath(t, placed);

    let similar: Awaited<ReturnType<StorefrontController['cards']>> = [];
    if (best) {
      const leaf = best[best.length - 1];
      const ids: { id: number }[] = await this.ds.query(
        `SELECT p.id FROM products p JOIN product_site_categories x ON x.product_id = p.id AND x.site_category_id = ANY($1::int[])
         WHERE ${VISIBLE} AND p.id <> $2 AND ${SITE_PRICE} > 0
         GROUP BY p.id ORDER BY abs(${SITE_PRICE} - $3) LIMIT 12`,
        [this.subtree(t, leaf.id), p.id, Number(p.price)]);
      similar = await this.cards(ids.map((r) => r.id));
    }

    const deal = await dealsNow(this.ds);
    const edit = specEditsOf(p.name) || {};
    /** product page rows that are not name specs: admin value wins, '' hides the row */
    const fix = (k: string, v: unknown) => (edit[k] !== undefined ? edit[k] || null : v ? String(v) : null);
    await loadHyNames(this.ds);
    return {
      code: p.code, slug: slugOf(p), name: p.name, nameHy: hyOf(p.code), nameEn: enOf(p.code), brand: brandOf(p.name), price: Number(p.price), currency: 'AMD', unit: p.unit,
      stock: stockOf(p.quantity), images: p.images || [], barcode: fix('_barcode', p.barcode),
      other: fix('_other', otherOf(p.name, specsOf(p.name))),
      description: p.description || null, seoTitle: p.seoTitle || null, seoDescription: p.seoDescription || null,
      web: p.web || {}, oldPrice: oldOf(p.oldPrice, Number(p.price)), special: !!p.special, ...(deal?.ids.has(p.id) ? { deal: deal.until } : {}),
      warranty: p.warranty ?? (await categoryWarranty(this.ds, p.id))?.months ?? null, // months, 0 = without, null = not set
      weight: fix('_weight', p.weight), section: best?.[0]?.slug ?? null,
      specs: Object.entries(specsOf(p.name)).filter(([k], _, l) => isShown(k, Object.fromEntries(l))).sort(([a], [b]) => SPEC_KEYS.indexOf(a) - SPEC_KEYS.indexOf(b)).map(([k, v]) => ({ k, v, names: SPECS[k].names, group: SPECS[k].group })), groups: SPEC_GROUPS, breadcrumb: best ? this.crumbs(best) : [], similar,
    };
  }
}
