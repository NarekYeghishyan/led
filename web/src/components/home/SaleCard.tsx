/**
 * "Special offers" (owner, 2026-12-30): the quick-link card on the home page while something is on sale (→ /sale) and the head of that page.
 * Yellow = the site's discount colour (deal of the day label, stickers in the slider). Real data only: photos, number of products, biggest discount.
 */
import { href, productsWord, t, type Lang } from '@/lib/i18n';
import type { ProductList } from '@/lib/api';
import { salePct } from '@/lib/sale';
import { Icon } from '../Icon';

const UP_TO = { hy: 'մինչև', ru: 'до', en: 'up to' };
/** 16-point star, radius 50 / 42 */
const STAR = Array.from({ length: 32 }, (_, i) => { const r = i % 2 ? 42 : 50, a = (i * Math.PI) / 16; return `${(50 + r * Math.sin(a)).toFixed(1)},${(50 - r * Math.cos(a)).toFixed(1)}`; }).join(' ');

export function SaleSeal({ lang, list }: { lang: Lang; list: ProductList }) {
  const { max, upTo } = salePct(list);
  if (max <= 0) return null;
  return (
    <span className="slc-seal">
      <svg viewBox="0 0 100 100" aria-hidden="true"><polygon points={STAR} /></svg>
      <span>{upTo ? <small>{UP_TO[lang]}</small> : null}<b>−{max}%</b></span>
    </span>
  );
}

export function SaleCard({ lang, list }: { lang: Lang; list: ProductList }) {
  const total = list.total, pics = [...list.items].sort((a, b) => Number(!!a.deal) - Number(!!b.deal)).filter((p) => p.image).slice(0, 3);
  return (
    <a className="slc" href={href(lang, '/sale')}>
      {pics.length ? <span className={`slc-pics n${pics.length}`} aria-hidden="true">{pics.map((p) => <img key={p.code} src={p.image!} alt="" />)}</span> : null}
      <span className="slc-x"><b>{t(lang, 'saleH')} <Icon name="arrow" /></b><span>{t(lang, 'saleN', { n: total, w: productsWord(lang, total) })}</span></span>
      <SaleSeal lang={lang} list={list} />
    </a>
  );
}
