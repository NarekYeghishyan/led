/**
 * NestJS API client — server side only (pages and layouts). The browser never calls API_ORIGIN.
 * Cached with tags: NestJS can refresh them through /internal/revalidate (tags 'categories', 'products').
 */
import { CREDIT_DEFAULT, type Credit } from './credit';
import 'server-only';
import { headers } from 'next/headers';
import { swapName } from './i18n';
import { CONTACTS_DEFAULT, setContacts, type Contacts } from './contacts';

const API = process.env.API_ORIGIN ?? 'https://led.creativeweb.am';

/** Site catalog node from GET /api/shop/categories: s slug, n [ru, hy, en], i icon, g [viewBox, svg], k count, c children. */
export interface CatNode {
  s: string; n: string[]; i?: string; g?: [string, string]; k?: number; c?: CatNode[];
}

export type StockState = 'in' | 'low' | 'order';
export interface ProductCard {
  code: number; slug: string; name: string; brand: string | null; price: number; unit: string | null;
  stock: { qty: number; state: StockState }; image: string | null; section: string | null;
  specs?: { k: string; v: string; names: string[]; sure?: boolean }[];
  oldPrice?: number | null;
  /** the admin's special price is in force (API since 2026-12-17) */
  special?: boolean;
  /** product of the day: end of the deal, ISO time (only while it is in force) */
  deal?: string;
}
export interface Crumb { slug: string; path: string; name: string[] }
/** Spec filter from the API: key, label [ru, hy, en], values with counts (counts ignore the key's own selection). */
export interface SpecFacet { k: string; names: string[]; values: { v: string; n: number }[] }
export interface Spec { k: string; v: string; names: string[]; group: string }
export interface ProductList {
  items: ProductCard[]; total: number; page: number; pages: number; limit: number; sort: string;
  facets: { brands: { v: string; n: number }[]; price: { min: number; max: number }; specs: SpecFacet[]; sale?: number; /** biggest discount, % (only with ?sale=1) */ saleMax?: number;
    cats?: { path: string; name: string[]; n: number }[] };
  /** search: the corrected query when words were replaced (typos) */
  fix?: string | null;
  /** the category's product of the day is sold out: when the next one starts (ISO time) */
  dealNext?: string;
  category: { path: Crumb[]; children: { slug: string; path: string; name: string[] }[] } | null;
}

async function get<T>(path: string, tags: string[], revalidate: number): Promise<T> {
  const res = await fetch(`${API}/api${path}`, { next: { revalidate, tags }, headers: { accept: 'application/json' } });
  if (res.status === 404) throw new NotFound(path);
  if (!res.ok) throw new Error(`API ${path}: ${res.status}`);
  const d = (await res.json()) as T;
  // HY pages arrive through proxy.ts's internal rewrite, marked with x-led-lang-rewrite: 1 → Armenian product names
  // /en pages: proxy.ts marks them with x-led-en: 1 → English names
  let lang: 'hy' | 'en' | 'ru' = 'ru';
  try { const h = await headers(); lang = h.get('x-led-lang-rewrite') === '1' ? 'hy' : h.get('x-led-en') === '1' ? 'en' : 'ru'; } catch { /* outside a request */ }
  return swapName(d, lang);
}

export class NotFound extends Error {}

export const getCategories = () => get<CatNode[]>('/shop/categories', ['categories'], 60);

export function getProducts(params: Record<string, string | number | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  return get<ProductList>(`/shop/products?${q}`, ['products'], 60);
}

export interface SpecGroupDef { k: string; names: string[]; icon: string }

export interface ProductDetail {
  code: number; slug: string; name: string; brand: string | null; price: number; currency: string; unit: string | null;
  stock: { qty: number; state: StockState }; images: string[]; barcode: string | null; description: string | null;
  seoTitle: string | null; seoDescription: string | null; weight: number | string | null; section: string | null;
  /** "Feature" row: name parts no spec took, or the admin's text; null = no row (API since 2026-12-10) */
  other?: string | null;
  breadcrumb: Crumb[]; similar: ProductCard[]; specs: Spec[];
  /** product of the day: end of the deal, ISO time */
  deal?: string;
  /** spec groups in order, names [ru, hy, en] + icon (admin "Характеристики" → Группы; API since 2026-12-15) */
  groups?: SpecGroupDef[];
  /** admin web texts per language: desc, title (SEO), meta (SEO description) */
  web?: Partial<Record<'desc' | 'title' | 'meta', Partial<Record<'hy' | 'ru' | 'en', string>>>>;
  oldPrice?: number | null;
  special?: boolean;
  /** months; 0 = without warranty; null = not set in the admin (API since 2026-12-17) */
  warranty?: number | null;
}
/** admin text in the visitor's language, else hy → ru → en, else the old single-language field */
export const webText = (p: ProductDetail, k: 'desc' | 'title' | 'meta', lang: 'hy' | 'ru' | 'en', old: string | null) => {
  const w = p.web?.[k];
  return w?.[lang] || w?.hy || w?.ru || w?.en || old || null;
};
/** GET /api/shop/products/<slug>-<code>; NotFound when unknown or out of stock. */
export const getProduct = (slug: string) => get<ProductDetail>(`/shop/products/${encodeURIComponent(slug)}`, ['products'], 60);

/** Blue block of the popup per section (admin "Категории сайта" → section): a product, or an own text with a link. */
export interface MenuOffer { kind: 'pick' | 'deal' | 'sale' | 'new' | 'text'; item?: ProductCard; text?: string[]; url?: string }
export const getMenuOffers = () => get<Record<string, MenuOffer>>('/shop/menu-offers', ['products', 'categories'], 60).catch(() => ({}) as Record<string, MenuOffer>);

/** Popup data per section: 4 in-stock products (3 are shown, one is spare when the blue block has the same product) + top brands. One cached call per section. */
export async function getMegaExtras(sections: CatNode[]) {
  const out: Record<string, { hot: ProductCard[]; brands: string[] }> = {};
  await Promise.all(sections.map(async (s) => {
    try {
      const r = await getProducts({ cat: s.s, limit: 4 });
      out[s.s] = { hot: r.items, brands: r.facets.brands.slice(0, 6).map((b) => b.v) };
    } catch {
      out[s.s] = { hot: [], brands: [] };
    }
  }));
  return out;
}

/** Where an unknown / old URL should 301 to (old led.am pages, renamed categories), or null. Path may include ?query. */
export async function resolvePath(path: string): Promise<string | null> {
  const res = await fetch(`${API}/api/shop/resolve?path=${encodeURIComponent(path)}`, { next: { revalidate: 300, tags: ['categories'] } });
  if (!res.ok) return null;
  const j = (await res.json()) as { to?: string };
  return j.to && j.to.startsWith('/') && !j.to.startsWith('//') ? j.to : null;
}

/** Home page settings from the admin "Главная страница" (backend site-blocks.ts); empty = automatic defaults. */
export type L3 = Partial<Record<'hy' | 'ru' | 'en', string>>;
export interface HomeBlocks {
  slides: { mode: 'auto' | 'manual'; items: { code: number; tag?: L3 }[] };
  quick: { mode: 'auto' | 'manual'; items: { style: 'sale' | 'srv' | 'new'; title: L3; sub: L3; url: string }[] };
  tabs: string[]; hide: string[];
  catTops?: Record<string, number[]>;
  /** "Top ready builds": automatic (lib/builds.ts rules) or the admin's own builds (Access codes per part role) */
  builds?: { mode: 'auto' | 'manual'; items: BuildCfg[] };
}
export interface BuildCfg { k: 'office' | 'gamer' | 'pro'; title: L3; gone: 'hide' | 'auto'; parts: Partial<Record<string, number>> }
export const getHomeBlocks = () => get<HomeBlocks>('/shop/blocks/home', ['blocks'], 60);
/** Installment settings (admin "Рассрочка"); the API being unreachable must not break a page → defaults. */
export const getCredit = (): Promise<Credit> => get<Credit>('/shop/blocks/credit', ['blocks'], 60).catch(() => CREDIT_DEFAULT);
/** Products of the day for the home page; `next` = sold out for today, when the next one starts. */
export const getDeal = () => get<{ items: ProductCard[]; next?: string }>('/shop/deal', ['products'], 60);
export const getByCodes = (codes: number[], full = false) =>
  get<{ items: ProductCard[] }>(`/shop/products/by-ids?codes=${codes.join(',')}${full ? '&full=1' : ''}`, ['products'], 60);
/** Info page texts edited in the admin "Страницы сайта": { page: { hy|ru|en: { title?, h1?, lead?, html? } } } */
/** store contacts (admin "Контакты"); also sets them for server-side texts */
export const getContacts = (): Promise<Contacts> => get<Contacts>('/shop/blocks/contacts', ['blocks'], 60)
  .catch(() => CONTACTS_DEFAULT).then((c) => { setContacts(c); return c; });
export const getInfoBlocks = () => get<Record<string, Partial<Record<'hy' | 'ru' | 'en', { title?: string; h1?: string; lead?: string; html?: string }>>>>('/shop/blocks/info', ['blocks'], 60);
