'use client';
/**
 * Customer status on the site: the virtual card (same look as the admin's, CSS .lc in app.css), the account block
 * (card + progress + ladder) and the checkout line / guest teaser. Data: lib/loyalty.ts.
 */
import { useEffect, useRef, useState } from 'react';
import { href, money, type Lang } from '@/lib/i18n';
import { api } from '@/lib/auth';
import { l3, loyaltySettings, type LoyaltySettings, type MyStatus, type Quote, type Tier } from '@/lib/loyalty';

const LI: Record<Lang, number> = { hy: 0, ru: 1, en: 2 };
const T = {
  title: ['Իմ կարգավիճակը', 'Мой статус', 'My status'],
  none: ['Առանց կարգավիճակի', 'Без статуса', 'No status'],
  disc: ['զեղչ պատվերներին', 'скидка на заказы', 'off your orders'],
  auto: ['Զեղչը կիրառվում է ինքնաշխատ, երբ պատվիրում եք մուտք գործած։ Զեղչված և հատուկ գնով ապրանքների վրա չի գործում։',
    'Скидка применяется сама, когда вы заказываете, войдя в кабинет. На товары со скидкой и спецценой не действует.',
    'Applied automatically when you order while logged in. Does not apply to items on sale or with a special price.'],
  spent: ['Գնումներ վերջին', 'Покупки за последние', 'Purchases in the last'], mo: ['ամսում', 'мес.', 'months'],
  left: ['Մինչև', 'До статуса', 'To'], need: ['մնաց', 'осталось', 'left'],
  top: ['Դուք ունեք ամենաբարձր կարգավիճակը 🎉', 'У вас максимальный статус 🎉', 'You have the top status 🎉'],
  hand: ['Կարգավիճակը շնորհված է խանութի կողմից', 'Статус присвоен магазином', 'Status given by the store'], until: ['մինչև', 'до', 'until'],
  how: ['Ինչպես է աշխատում', 'Как это работает', 'How it works'],
  from: ['գնումներ', 'покупки от', 'purchases from'],
  holder: ['ԱՆՈՒՆ', 'КЛИЕНТ', 'CUSTOMER'],
  sale: ['Կարգավիճակի զեղչը չի գործում զեղչված ապրանքների վրա', 'Скидка по статусу не действует на товары со скидкой', 'The status discount does not apply to items on sale'],
  line: ['Կարգավիճակ', 'Статус', 'Status'],
  teaser: ['Մուտք գործեք և ստացեք մինչև {p}% զեղչ՝ որպես մշտական հաճախորդ', 'Войдите — постоянным клиентам скидка до {p}%', 'Log in — regular customers get up to {p}% off'],
  login: ['Մուտք', 'Войти', 'Log in'],
} as const;
const tr = (lang: Lang) => (k: keyof typeof T) => T[k][LI[lang]];

export function LoyaltyCard({ tier, number, holder, lang }: { tier: Tier | null; number: string; holder: string; lang: Lang }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || !ref.current) return;
    const r = ref.current.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const s = ref.current.style;
    s.setProperty('--rx', `${(0.5 - y) * 10}deg`); s.setProperty('--ry', `${(x - 0.5) * 14}deg`); s.setProperty('--gx', `${x * 100}%`); s.setProperty('--gy', `${y * 100}%`);
  };
  const leave = () => { ref.current?.style.setProperty('--rx', '0deg'); ref.current?.style.setProperty('--ry', '0deg'); };
  return (
    <div ref={ref} className={`lc lc-${tier?.look || 'none'}`} onPointerMove={move} onPointerLeave={leave} aria-label={tier ? l3(tier.name, lang) : tr(lang)('none')}>
      <div className="lc-glare" />
      <div className="lc-top"><b className="lc-brand">LED<span>Computers</span></b><span className="lc-pct">{tier ? `−${tier.pct}%` : '0%'}</span></div>
      <svg className="lc-chip" viewBox="0 0 40 30" aria-hidden="true"><rect x="1" y="1" width="38" height="28" rx="6" /><path d="M1 10h12v10H1M39 10H27v10h12M13 1v28M27 1v28M13 15h14" /></svg>
      <div className="lc-tier">{tier ? l3(tier.name, lang) : tr(lang)('none')}</div>
      <div className="lc-bot"><span className="lc-num">{number}</span><span className="lc-holder">{holder}</span></div>
    </div>
  );
}

/** Account overview block. Hidden when the programme is off or has no tiers. */
export function AccountLoyalty({ lang, dfmt }: { lang: Lang; dfmt: (d: string | null) => string }) {
  const t = tr(lang);
  const [s, setS] = useState<MyStatus | null>(null);
  const [how, setHow] = useState(false);
  useEffect(() => { api<MyStatus>('/me/loyalty').then(setS).catch(() => {}); }, []);
  if (!s || !s.on || !s.tiers.length) return null;
  return (
    <div className="ip-card lyc" style={{ marginTop: 18 }}>
      <div className="lyc-in">
        <LoyaltyCard tier={s.tier} number={s.card} holder={(s.name || t('holder')).toUpperCase()} lang={lang} />
        <div className="lyc-txt">
          <small className="lyc-k">{t('title')}</small>
          <h2 className="lyc-h">{s.tier ? <>{l3(s.tier.name, lang)} <span>−{s.tier.pct}% {t('disc')}</span></> : t('none')}</h2>
          {s.tier && l3(s.tier.perk, lang) ? <p className="lyc-perk">★ {l3(s.tier.perk, lang)}</p> : null}
          {s.manual ? <p className="lyc-hand">{t('hand')}{s.manual.until ? ` · ${t('until')} ${dfmt(s.manual.until)}` : ''}</p> : null}
          <div className="lyc-spent">{t('spent')} {s.months} {t('mo')}: <b>{money(s.spent)}</b></div>
          <div className="lyc-bar" role="progressbar" aria-valuenow={Math.round(s.progress * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(3, s.progress * 100)}%` }} /></div>
          <div className="lyc-next">{s.next ? <>{t('left')} <b>{l3(s.next.name, lang)}</b> (−{s.next.pct}%) {t('need')} <b>{money(s.toNext)}</b></> : t('top')}</div>
        </div>
      </div>
      <div className="lyc-steps">
        {s.tiers.map((x) => {
          const got = !!s.tier && x.min <= s.tier.min;
          return (
            <div key={x.id} className={`lyc-step${got ? ' got' : ''}${s.tier?.id === x.id ? ' cur' : ''}`}>
              <i className={`lc-${x.look}`}>{got ? '✓' : ''}</i>
              <b>{l3(x.name, lang)} · −{x.pct}%</b><small>{t('from')} {money(x.min)}</small>
            </div>
          );
        })}
      </div>
      <button type="button" className="lyc-how" onClick={() => setHow(!how)} aria-expanded={how}>{t('how')} {how ? '▴' : '▾'}</button>
      {how ? <p className="lyc-note">{t('auto')}</p> : null}
    </div>
  );
}

/** Checkout / 1-click summary: status line with the saving (logged in) or a teaser (guest). */
export function StatusLine({ lang, quote, guest }: { lang: Lang; quote: Quote | null; guest: boolean }) {
  const t = tr(lang);
  const [set, setSet] = useState<LoyaltySettings | null>(null);
  useEffect(() => { if (guest) loyaltySettings().then(setSet); }, [guest]);
  if (quote?.status) {
    const sale = quote.lines.some((x) => x.sale) ? <p className="myp-n">{t('sale')}</p> : null;
    if (!(quote.saved > 0)) return sale;
    return <><div className="sp-ln lyl"><span><i className={`lc-${quote.status.look}`} />{t('line')} {l3(quote.status.name, lang)} −{quote.status.pct}%</span><b>−{money(quote.saved)}</b></div>{sale}</>;
  }
  if (guest && set?.on && set.tiers.length) {
    const p = Math.max(...set.tiers.map((x) => x.pct));
    return <a className="lyt" href={`${href(lang, '/login')}?next=${encodeURIComponent(typeof location !== 'undefined' ? location.pathname : '/')}`}>
      <i className="lc-gold" /><span>{t('teaser').replace('{p}', String(p))}</span><b>{t('login')} →</b></a>;
  }
  return null;
}
