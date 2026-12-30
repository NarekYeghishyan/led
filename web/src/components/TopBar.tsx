'use client';
/** Top bar: tagline, Installments · About · Help ▾ · Contacts , phone list, language, currency. */
import { contacts, show, tel, tgUrl, vbUrl, waUrl } from '@/lib/contacts';
import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { Currency } from './Currency';
import { LANGS, t, type Lang } from '@/lib/i18n';
import { Icon } from './Icon';
import { pageUrl } from '@/lib/pages';

const HELP = [['buy', 'cart'], ['order', 'ix-box'], ['track', 'truck'], ['pay', 'ix-wallet'], ['delivery', 'truck'], ['warranty', 'shield'], ['exchange', 'ix-ref']] as const;

export function TopBar({ lang }: { lang: Lang }) {
  const [ph, setPh] = useState(false);
  const [help, setHelp] = useState(false);
  const phRef = useRef<HTMLDivElement>(null);
  const helpRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const c = (e: MouseEvent) => {
      if (!phRef.current?.contains(e.target as Node)) setPh(false);
      if (!helpRef.current?.contains(e.target as Node)) setHelp(false);
    };
    document.addEventListener('click', c);
    return () => document.removeEventListener('click', c);
  }, []);
  return (
    <div className="top"><div className="wrap">
      <span className="hide">{t(lang, 'store')}</span>
      <span className="sp" />
      <span style={{ display: 'contents' }}>
        <a className="tl cr" href={pageUrl(lang, 'credit')}>{t(lang, 'credit')}</a>
        <a className="tl" href={pageUrl(lang, 'about')}>{t(lang, 'about')}</a>
        <div className={`hlp${help ? ' open' : ''}`} ref={helpRef}>
          <button type="button" className="tl tl-btn" aria-haspopup="true" aria-expanded={help} onClick={() => setHelp(!help)}>
            {t(lang, 'help')}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <div className="hlp-m">
            {HELP.map(([k, ic]) => <a key={k} href={pageUrl(lang, k)}><Icon name={ic} /><span>{t(lang, k)}</span></a>)}
          </div>
        </div>
        <a className="tl" href={pageUrl(lang, 'contacts')}>{t(lang, 'contacts')}</a>
      </span>
      <div className={`ph${ph ? ' open' : ''}`} ref={phRef} tabIndex={0} aria-haspopup="true" aria-expanded={ph}
        onClick={(e) => { if (!(e.target as Element).closest('a')) setPh(!ph); }}>
        <Icon name="call" style={{ width: 15, height: 15 }} />
        {(() => { const PHONES = contacts().phones.map((p) => [show(p.num), tel(p.num)]); const c = contacts(); return <>
        <span className="tick"><span className="track">{[...PHONES, PHONES[0]].map(([n], i) => <span key={i}>{n}</span>)}</span></span>
        <svg className="i chev" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg>
        <div className="ph-menu" role="menu">
          {PHONES.map(([n, tel]) => <a key={tel} href={tel}><Icon name="call" /><b>{n}</b></a>)}
          {c.wa && <a href={waUrl(c.wa)} target="_blank" rel="noopener" className="wa"><Icon name="wa" /><b>WhatsApp</b></a>}
          {c.vb && <a href={vbUrl(c.vb)} className="vb"><Icon name="vb" /><b>Viber</b></a>}
          {c.tg && <a href={tgUrl(c.tg)} target="_blank" rel="noopener" className="tg"><Icon name="tg" /><b>Telegram</b></a>}
        </div></>; })()}
      </div>
      <LangSwitch lang={lang} />
      <Currency />{/* ֏ / $ by the Access Курсы rate (Currency.tsx) */}
    </div></div>
  );
}

/** Same page in another language (/x → /ru/x → /en/x). Also saves `led-lang` so the static pages follow. */
function LangSwitch({ lang }: { lang: Lang }) {
  const path = usePathname() || '/';
  const qs = useSearchParams()?.toString();
  const bare = path.replace(/^\/(ru|en)(?=\/|$)/, '') || '/';
  const to = (l: Lang) => (l === 'hy' ? bare : `/${l}${bare === '/' ? '' : bare}`) + (qs ? `?${qs}` : '');
  const title = { hy: 'Հայերեն', ru: 'Русский', en: 'English' };
  return (
    <div className="pill lang" role="group" aria-label={t(lang, 'language')}>
      {LANGS.map((l) => (
        <a key={l} href={to(l)} hrefLang={l} title={title[l]} className={l === lang ? 'on' : undefined} data-lang={l}
          onClick={() => { try { localStorage.setItem('led-lang', l); } catch { /* private mode */ } }}>
          {l === 'hy' ? 'AM' : l.toUpperCase()}
        </a>
      ))}
    </div>
  );
}
