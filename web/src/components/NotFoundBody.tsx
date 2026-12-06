'use client';
import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { href, type Lang } from '@/lib/i18n';

/**
 * 404 in the page's language (not-found pages get no params, so the language comes from the URL).
 * "4 [monitor] 4": the monitor is unplugged — click the plug (or the screen) to connect it, the screen lights up with a "0".
 * Styles: .nf* in styles/app.css.
 */
const TX = {
  title: ['Էջը չի գտնվել', 'Страница не найдена', 'Page not found'],
  text: ['Կարծես այս էջի մալուխն անջատված է։ Գուցե հասցեն սխալ է, կամ էջը տեղափոխվել է։',
    'Похоже, у этой страницы выдернут кабель. Возможно, адрес набран с ошибкой или страница переехала.',
    'Looks like this page got unplugged. The address may be mistyped, or the page has moved.'],
  plug: ['Միացրեք մալուխը 🔌', 'Подключите кабель 🔌', 'Plug the cable in 🔌'],
  on: ['Միացված է, բայց էջն այստեղ չէ 🙂', 'Подключено — но страницы здесь всё равно нет 🙂', 'Connected — but the page still isn\'t here 🙂'],
  search: ['Որոնել ապրանքներ…', 'Искать товары…', 'Search products…'], find: ['Գտնել', 'Найти', 'Search'],
  home: ['Գլխավոր', 'Главная', 'Home'], catalog: ['Կատալոգ', 'Каталог', 'Catalog'],
  build: ['Հավաքել համակարգիչ', 'Собрать ПК', 'Build a PC'], contacts: ['Կոնտակտներ', 'Контакты', 'Contacts'],
} as const;

export function NotFoundBody() {
  const m = /^\/(ru|en)(\/|$)/.exec(usePathname() || '');
  const lang = (m ? m[1] : 'hy') as Lang;
  const i = lang === 'ru' ? 1 : lang === 'en' ? 2 : 0;
  const tx = (k: keyof typeof TX) => TX[k][i];
  const [on, setOn] = useState(false);

  return (
    <main className="wrap nf">
      <div className="nf-art" aria-hidden="true">
        <span className="nf-d">4</span>
        <button type="button" className={`nf-mon${on ? ' on' : ''}`} onClick={() => setOn(true)} tabIndex={-1}>
          <span className="nf-scr">
            <span className="nf-noise" />
            <b className="nf-zero">0</b>
            <span className="nf-scan" />
          </span>
          <span className="nf-stand" />
          <span className="nf-led" />
        </button>
        <span className="nf-d">4</span>
        <svg className={`nf-cable${on ? ' on' : ''}`} viewBox="0 0 300 70" onClick={() => setOn(true)}>
          <path className="nf-wire" d="M150 4 C150 40 90 30 70 52" />
          <path className="nf-wire2" d="M70 52 C60 60 30 62 8 62" />
          <g className="nf-plug"><rect x="58" y="44" width="22" height="14" rx="3" /><path d="M80 48h8M80 54h8" /></g>
          <g className="nf-spark"><path d="M95 40l6-6M98 52l9 0M95 62l6 6" /></g>
        </svg>
      </div>

      <h1>{tx('title')}</h1>
      <p className="nf-t">{tx('text')}</p>
      <button type="button" className={`nf-hint${on ? ' on' : ''}`} onClick={() => setOn(true)}>{on ? tx('on') : tx('plug')}</button>

      <form className="nf-s" action={href(lang, '/search')} role="search">
        <input name="q" placeholder={tx('search')} aria-label={tx('search')} />
        <button className="btn p">{tx('find')}</button>
      </form>

      <nav className="nf-links">
        <a href={href(lang, '/')}>{tx('home')}</a>
        <a href={href(lang, '/catalog')}>{tx('catalog')}</a>
        <a href={href(lang, '/assembly')}>{tx('build')}</a>
        <a href={href(lang, '/contacts')}>{tx('contacts')}</a>
      </nav>
    </main>
  );
}
