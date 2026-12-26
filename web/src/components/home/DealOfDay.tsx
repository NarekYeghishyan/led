'use client';
/**
 * "Product of the day" on the home page (owner, 2026-12-26): a hot card with the photo in a ring of fire, the price and a countdown; the fuse at the
 * bottom burns down to midnight. Several products a day take turns. Sold out for today → only "next deal in …"; at midnight → "being chosen",
 * the page loads the new one by itself (useCountdown). Backend: deal.ts, GET /api/shop/deal.
 */
import { useEffect, useState } from 'react';
import { money, t, type Lang } from '@/lib/i18n';
import { TimerBoxes, useCountdown } from '../DealTimer';
import { UsdNote } from '../UsdNote';
import { Icon } from '../Icon';

export type DealItem = { code: number; title: string; spec: string; img: string; url: string; price: number; old: number | null; qty: number; until: string };
const T = {
  save: { hy: 'Խնայում եք', ru: 'Выгода', en: 'You save' },
  left: { hy: 'Մնացել է', ru: 'До конца', en: 'Ends in' },
  next: { hy: 'Հաջորդ օրվա ապրանքը՝', ru: 'Следующий товар дня через', en: 'Next deal of the day in' },
  soon: { hy: 'Ընտրում ենք օրվա նոր ապրանքը…', ru: 'Выбираем новый товар дня…', en: 'Choosing the new deal of the day…' },
  show: { hy: 'Ցույց տալ ապրանքը', ru: 'Показать товар', en: 'Show product' },
};
const Flame = () => (
  <svg className="ddy-fl" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M13.2 1.8c.5 3.4-1 5-2.6 6.8C8.8 10.6 7 12.4 7 15.3a5.3 5.3 0 0 0 2.3 4.3c-.4-2 .4-3.5 1.7-4.9.9-1 1.5-2 1.5-3.4 2 1.3 3.2 3.3 3.2 5.4 0 1.1-.3 2.1-.8 3a6.4 6.4 0 0 0 3.8-5.9c0-5.3-3.7-7.6-5.5-12z" /></svg>
);

export function DealOfDay({ lang, items, next }: { lang: Lang; items: DealItem[]; next?: string }) {
  const [i, setI] = useState(0);
  const [hold, setHold] = useState(false);
  const cur = items[i % (items.length || 1)] as DealItem | undefined;
  const { left, over } = useCountdown(cur?.until ?? next ?? '');
  useEffect(() => { // several products a day: 7 s each, stops under the mouse / keyboard focus
    if (items.length < 2 || hold || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const h = setTimeout(() => setI((x) => (x + 1) % items.length), 7000);
    return () => clearTimeout(h);
  }, [i, hold, items.length]);

  const label = <span className="ddy-l"><Flame />{t(lang, 'dealDay')}</span>;
  const fx = <span className="ddy-em" aria-hidden="true">{Array.from({ length: 12 }, (_, n) => <i key={n} />)}</span>;
  const fuse = <span className="ddy-fu" aria-hidden="true"><i style={{ width: `${left === null ? 100 : Math.min(100, (left / 86400) * 100)}%` }} /></span>;
  if (!cur || over) return (
    <div className="ddy nx">{fx}
      <span className="ddy-ph" aria-hidden="true"><b>?</b></span>
      <div className="ddy-top">{label}</div>
      <div className="ddy-x">{over ? <p className="ddy-nx">{T.soon[lang]}</p> : <><p className="ddy-nx">{T.next[lang]}</p><span className="ddy-t"><TimerBoxes lang={lang} left={left} /></span></>}</div>
      {over ? null : fuse}
    </div>
  );
  const pct = cur.old ? Math.round((1 - cur.price / cur.old) * 100) : 0;
  return (
    <div className="ddy" onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHold(true); }} onPointerLeave={() => setHold(false)}
      onFocus={() => setHold(true)} onBlur={() => setHold(false)}>{fx}
      <span className="ddy-ph" key={`p${cur.code}`}><img src={cur.img} alt={cur.title} />{pct > 0 ? <em>−{pct}%</em> : null}</span>
      <div className="ddy-top">{label}<span className="ddy-t"><small>{T.left[lang]}</small><TimerBoxes lang={lang} left={left} /></span></div>
      <div className="ddy-x" key={`x${cur.code}`}>
        <h2><a href={cur.url}>{cur.title}</a></h2>
        {cur.spec ? <p className="ddy-sp">{cur.spec}</p> : null}
        <div className="ddy-p">
          <b>{money(cur.price)}</b>{cur.old ? <s>{money(cur.old)}</s> : null}
          {cur.old ? <span className="ddy-sv">{T.save[lang]} {money(cur.old - cur.price)}</span> : null}
          {cur.qty <= 5 ? <span className="ddy-sv lo">{t(lang, 'lastN', { n: cur.qty })}</span> : null}
        </div>
        <UsdNote lang={lang} />
      </div>
      <span className="ddy-go" aria-hidden="true"><Icon name="arrow" /></span>
      {items.length > 1 ? <span className="ddy-d">{items.map((x, n) => <button key={x.code} type="button" className={x === cur ? 'on' : undefined} aria-label={`${T.show[lang]} ${n + 1}`} onClick={() => setI(n)} />)}</span> : null}
      {fuse}
    </div>
  );
}
