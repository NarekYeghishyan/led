'use client';
import { href, swapPage, t, type Lang } from './i18n';
/**
 * Cart / favourites / compare in localStorage — same keys and item shape as the static templates (shop_shared.html:
 * { id, t, img, spec, p, q? }), so the static cart.html / favorites.html / compare.html pages show what was added here.
 * Real ids: "p<Access code>". Step 6 moves this to real product ids + price/stock re-check from the API.
 */
export type StoreKey = 'cart' | 'fav' | 'cmp';
export interface StoreItem { id: string; t: string; img?: string; imgs?: string[]; spec?: string; p: number; q?: number; code?: number; url?: string; /** pieces in stock at the last check: the cart never holds more */ max?: number; /** on sale now: no customer-status discount; undefined = not re-checked yet */ sale?: boolean }
const K: Record<StoreKey, string> = { cart: 'led-cart', fav: 'led-fav', cmp: 'led-cmp' };

export function get(k: StoreKey): StoreItem[] {
  try { const v = JSON.parse(localStorage.getItem(K[k]) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function set(k: StoreKey, v: StoreItem[]) {
  try { localStorage.setItem(K[k], JSON.stringify(v)); } catch { /* private mode */ }
  dispatchEvent(new Event('led:store'));
}
export const has = (k: StoreKey, id: string) => get(k).some((x) => x.id === id);
/** Most pieces of an item one order can have: the stock, 99 when it is not known yet (the server checks every order again). */
export const maxOf = (x?: { max?: number }) => (x?.max === undefined ? 99 : Math.max(1, Math.min(99, x.max)));
/** Adds to a list; the cart takes at most the pieces in stock. Returns how many pieces did not fit (0 = all added). */
export function add(k: StoreKey, item: StoreItem, n = 1): number {
  const v = get(k), i = v.findIndex((x) => x.id === item.id);
  let short = 0;
  if (k === 'cart') {
    const max = maxOf(item.max === undefined ? v[i] : item), was = i >= 0 ? v[i].q || 1 : 0, q = Math.min(max, was + n);
    short = was + n - q;
    const x = { ...(i >= 0 ? v[i] : item), ...(item.max === undefined ? {} : { max: item.max }), q };
    if (i >= 0) v[i] = x; else v.push(x);
  } else if (i >= 0) return 0;
  else v.push(item);
  if (k === 'cmp' && v.length > 4) v.shift();
  set(k, v);
  return short;
}
/** "Add to cart" buttons: adds and says so, or says that all pieces in stock are already in the cart. */
export function addToCart(lang: Lang, item: StoreItem, n = 1) {
  const short = add('cart', item, n);
  const max = maxOf(get('cart').find((x) => x.id === item.id) ?? item);
  toast(short ? t(lang, 'allInCart', { n: max }) : t(lang, 'addedCart'), t(lang, 'go'), href(lang, '/cart'));
}
/** The server's answer to an order (codes `gone` / `stock`): sold-out products leave the list, the rest go down to what is left. */
export type StockAnswer = { gone?: number[]; low?: { code: number; have: number }[] };
export function applyStock<T extends { id: string; q?: number; max?: number }>(list: T[], a: StockAnswer): T[] {
  return list.filter((x) => !a.gone?.includes(codeOf(x.id) ?? -1)).map((x) => {
    const l = a.low?.find((y) => y.code === codeOf(x.id));
    return l ? { ...x, max: l.have, q: Math.min(x.q || 1, l.have) } : x;
  });
}
export function toggle(k: StoreKey, item: StoreItem) {
  const on = !has(k, item.id);
  if (on) add(k, item); else set(k, get(k).filter((x) => x.id !== item.id));
  if (k === 'fav' && item.code) saveWish(on ? { add: [item.code] } : { remove: [item.code] });
  return on;
}

/** Real site items have ids "p<Access code>"; anything else is template demo data. */
export const codeOf = (id: string) => (/^p\d+$/.test(id) ? Number(id.slice(1)) : null);

// ---------------------------------------------------------------- account wishlist (logged-in customers)

let loggedIn = false;
/** Send a favourites change to the account (only when the last sync found a session). */
export function saveWish(body: { add?: number[]; remove?: number[] }) {
  if (!loggedIn) return;
  fetch('/api/shop/me/wishlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' })
    .catch(() => {});
}

type Card = { code: number; slug: string; name: string; price: number; oldPrice?: number | null; image: string | null; images?: string[]; section: string | null; stock?: { qty: number } };

/**
 * Once per page load: re-check cart / favourites / compare against the API (current price, name, photo; sold-out or hidden
 * products removed, cart quantities not above the stock) and merge favourites with the account when logged in (both directions). Returns what changed.
 */
export async function syncStore(url: (slug: string) => string) {
  let server: number[] | null = null;
  try {
    const r = await fetch('/api/shop/me/wishlist', { credentials: 'same-origin', cache: 'no-store' });
    if (r.ok) { server = ((await r.json()) as { codes: number[] }).codes; loggedIn = true; }
  } catch { /* offline */ }

  const lists = { cart: get('cart'), fav: get('fav'), cmp: get('cmp') };
  const local = new Set<number>();
  for (const k of ['cart', 'fav', 'cmp'] as StoreKey[]) {
    lists[k] = lists[k].filter((x) => codeOf(x.id) !== null); // drop template demo items
    lists[k].forEach((x) => local.add(codeOf(x.id)!));
  }
  const favLocal = new Set(lists.fav.map((x) => codeOf(x.id)!));
  const fromServer = (server || []).filter((c) => !favLocal.has(c));
  const codes = [...new Set([...local, ...fromServer])].slice(0, 100);

  const res = { gone: 0, priced: 0, less: 0 };
  let cards = new Map<number, Card>(), gone = new Set<number>();
  if (codes.length) {
    try {
      const r = await fetch(`/api/shop/products/by-ids?codes=${codes.join(',')}`, { cache: 'no-store' });
      if (!r.ok) return res;
      let j = (await r.json()) as { items: Card[]; gone: number[] };
      j = swapPage(j);
      cards = new Map(j.items.map((c) => [c.code, c]));
      gone = new Set(j.gone);
    } catch { return res; }
  }
  const fresh = (x: StoreItem): StoreItem => {
    const c = cards.get(codeOf(x.id)!);
    if (!c) return x;
    return { ...x, code: c.code, t: c.name, p: c.price, sale: !!c.oldPrice, url: url(c.slug), img: c.image || x.img || `/img/placeholder/${c.section || 'default'}.svg`, imgs: c.images || x.imgs, ...(c.stock ? { max: c.stock.qty } : {}) };
  };
  for (const k of ['cart', 'fav', 'cmp'] as StoreKey[]) {
    const before = lists[k];
    const after = before.filter((x) => !gone.has(codeOf(x.id)!)).map(fresh);
    if (k !== 'cmp') res.gone += before.length - after.length;
    if (k === 'cart') {
      const old = new Map(before.map((x) => [x.id, x.p]));
      res.priced = after.filter((x) => old.get(x.id) !== x.p).length;
      for (const x of after) if ((x.q || 1) > maxOf(x)) { x.q = maxOf(x); res.less++; }
    }
    lists[k] = after;
  }
  // favourites only on the account → add here; only here → send to the account
  for (const c of fromServer) {
    const card = cards.get(c);
    if (card) lists.fav.push(fresh({ id: `p${c}`, code: c, t: card.name, p: card.price }));
  }
  if (loggedIn) {
    const up = lists.fav.map((x) => codeOf(x.id)!).filter((c) => !(server || []).includes(c));
    const down = (server || []).filter((c) => gone.has(c));
    if (up.length || down.length) saveWish({ add: up, remove: down });
  }
  for (const k of ['cart', 'fav', 'cmp'] as StoreKey[]) {
    try { localStorage.setItem(K[k], JSON.stringify(lists[k])); } catch { /* private mode */ }
  }
  dispatchEvent(new Event('led:store'));
  return res;
}

/** The templates' bottom toast (.sp-toast in site.css) with an optional button. */
let el: HTMLDivElement | null = null, timer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string, btn?: string, go?: string | (() => void)) {
  if (!el) { el = document.createElement('div'); el.className = 'sp-toast'; document.body.appendChild(el); }
  el.textContent = '';
  const s = document.createElement('span'); s.textContent = msg; el.appendChild(s);
  if (btn && go) { const b = document.createElement('button'); b.textContent = btn; b.onclick = () => { if (typeof go === 'function') { go(); el?.classList.remove('on'); } else location.href = go; }; el.appendChild(b); }
  const e = el;
  requestAnimationFrame(() => e.classList.add('on'));
  clearTimeout(timer); timer = setTimeout(() => e.classList.remove('on'), 4200);
}
