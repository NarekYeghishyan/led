'use client';
import { money, type Lang } from '@/lib/i18n';
import { dealerPrice, l3, myPrice, useMine, usualPrice } from '@/lib/loyalty';

const T = {
  your: { hy: 'Ձեր գինը', ru: 'Ваша цена', en: 'Your price' },
  sale: { hy: 'Կարգավիճակի զեղչը չի գործում զեղչված ապրանքների վրա', ru: 'Скидка по статусу не действует на товары со скидкой', en: 'The status discount does not apply to items on sale' },
};
export interface PriceRow { p: number; sale?: boolean; q?: number; code?: number | null }

/**
 * The logged-in customer's own price under the normal one ("Your price 95 000 ֏ · Silver −5%"). Pages are cached for everyone,
 * so it is added in the browser; the server prices the order itself (orders.ts, same rule). Products on sale (crossed-out price)
 * get no status discount; `note` says so. A dealer price is the usual price itself (Price.tsx), so it gets no line here. `rows` = sum of several products (ready builds).
 */
export function MyPrice({ lang, p = 0, sale, code, rows, note, big }: { lang: Lang; rows?: PriceRow[]; note?: boolean; big?: boolean } & Partial<PriceRow>) {
  const m = useMine(), tier = m?.tier;
  if (!tier) return null;
  const list = rows ?? [{ p, sale, code }];
  const sum = (f: (x: PriceRow) => number) => list.reduce((s, x) => s + f(x) * (x.q || 1), 0);
  const mine = sum((x) => myPrice(m, x));
  if (mine >= sum((x) => usualPrice(m, x))) return note && list.some((x) => x.sale && !dealerPrice(m, x)) ? <small className="myp-n">{T.sale[lang]}</small> : null;
  return <span className={`myp${big ? ' big' : ''}`}><span>{T.your[lang]}</span> <strong>{money(mine)}</strong> <em>{l3(tier.name, lang)} −{tier.pct}%</em></span>;
}
