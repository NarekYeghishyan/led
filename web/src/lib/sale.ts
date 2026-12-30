import { getProducts, type ProductList } from './api';

/** The products on sale: product of the day, then most drams saved (per cent alone would put 500 ֏ cables first). One call = one cache entry for the home page and /sale. */
export const getSale = () => getProducts({ sale: 1, sort: 'saving', limit: 60 });
/** Biggest discount of all of them; `upTo` = the others are smaller. */
export const salePct = (d: ProductList) => { const p = d.items.map(offPct), max = d.facets.saleMax ?? Math.max(0, ...p); return { max, upTo: p.some((x) => x !== max) }; };
/** Per cent off the crossed-out price, as on the product cards. */
export const offPct = (p: { price: number; oldPrice?: number | null }) => (p.oldPrice ? Math.round((1 - p.price / p.oldPrice) * 100) : 0);
