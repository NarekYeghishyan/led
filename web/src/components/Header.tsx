'use client';
/**
 * Header: logo, "Catalog" button + popup (mega menu), search, account/compare/favourites/cart, top menu (6 sections).
 * Same markup and classes as the templates (Design/site/category.html), so site.css styles it. Rendered on the server
 * too, so every catalog link is in the HTML. Behaviour ported from the template scripts:
 * - catalog button: click toggles; hover opens after 120 ms; a hover-opened popup closes 250 ms after the mouse leaves
 *   the top menu / button / visible panel (.mega-in)
 * - hovering a top-menu tile opens the popup on that section; the tile of the shown section is active
 * - popup section buttons: hover/focus shows the section, a mouse click opens it; on touch a tap only switches
 * - on a category page the popup opens on that section with its group marked; phones scroll to it
 * - Esc, × and the backdrop close it; on phones it is full screen and the page does not scroll (body.mega-open)
 */
import CloseIcon from '@/components/CloseIcon';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import type { CatNode, MenuOffer, ProductCard } from '@/lib/api';
import { href, money, pick, t, type Lang } from '@/lib/i18n';
import { SearchBox } from './SearchBox';
import { Icon } from './Icon';
import { splitName } from './ProductCard';

export interface MegaExtras { [section: string]: { hot: ProductCard[]; brands: string[] } }

export function Header({ lang, cats, extras, offers }: { lang: Lang; cats: CatNode[]; extras: MegaExtras; offers: Record<string, MenuOffer> }) {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(0);
  const hovered = useRef(false); // opened by hover (closes when the mouse leaves) vs by click (stays)
  const openT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closeT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const megaIn = useRef<HTMLDivElement>(null);

  const show = useCallback((v: boolean) => { setOpen(v); if (!v) hovered.current = false; }, []);

  // category page → its section (popup starts there) and group (marked). After mount: cached HTML is the same for all pages
  const path = usePathname();
  const [here, setHere] = useState<{ sec: string; group?: string } | null>(null);
  const goHere = useCallback(() => {
    const [s, g] = location.pathname.replace(/^\/(hy|ru|en)(?=\/|$)/, '').split('/').filter(Boolean);
    const i = cats.findIndex((c) => c.s === s);
    setHere(i < 0 ? null : { sec: s, group: g });
    if (i >= 0) setCur(i);
  }, [cats]);
  useEffect(goHere, [goHere, path]);
  // phones: the section tab and the group's row are scrolled into view when the popup opens
  useEffect(() => {
    if (!open || !matchMedia('(max-width:760px)').matches) return;
    const box = megaIn.current?.parentElement;
    if (!box) return;
    const mid = (el: Element | null, par: Element, k: 'x' | 'y') => {
      if (!el) return;
      const a = el.getBoundingClientRect(), b = par.getBoundingClientRect();
      if (k === 'x') par.scrollLeft += a.left + a.width / 2 - b.left - b.width / 2;
      else par.scrollTop += a.top + a.height / 2 - b.top - b.height / 2;
    };
    const tabs = box.querySelector('.mega-l');
    if (tabs) mid(tabs.querySelector('.on'), tabs, 'x');
    box.scrollTop = 0;
    mid(box.querySelector('.mega-g .here'), box, 'y');
  }, [open]);

  // Esc closes; phones: lock page scroll while the full-screen popup is open
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') show(false); };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [show]);
  useEffect(() => {
    const mq = matchMedia('(max-width:760px)');
    document.body.classList.toggle('mega-open', open && mq.matches);
    return () => document.body.classList.remove('mega-open');
  }, [open]);

  // hover-opened popup: close 250 ms after the mouse is outside the menu row, the button and the visible panel
  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (!hovered.current) return;
      const el = e.target as Element | null;
      if (el?.closest?.('.mega-in,nav.cats,#catBtn')) { clearTimeout(closeT.current); closeT.current = undefined; return; }
      if (closeT.current) return;
      closeT.current = setTimeout(() => { closeT.current = undefined; if (hovered.current) { clearTimeout(openT.current); show(false); } }, 250);
    };
    document.addEventListener('mousemove', move);
    return () => document.removeEventListener('mousemove', move);
  }, [show]);

  // --mtop: the popup fits the screen (only the group list scrolls) — the template's "mega-fit" script
  useEffect(() => {
    if (!open) return;
    const u = () => { const r = megaIn.current; if (r) document.documentElement.style.setProperty('--mtop', `${Math.max(0, r.getBoundingClientRect().top)}px`); };
    u();
    const f = () => requestAnimationFrame(u);
    addEventListener('scroll', f, { passive: true });
    addEventListener('resize', f);
    return () => { removeEventListener('scroll', f); removeEventListener('resize', f); };
  }, [open]);

  const hoverOpen = (i?: number) => {
    clearTimeout(openT.current);
    openT.current = setTimeout(() => {
      if (!open) { hovered.current = true; setOpen(true); }
      if (i !== undefined) setCur(i);
    }, 120);
  };

  const sec = cats[cur] ?? cats[0];
  const secPath = (s: CatNode) => href(lang, `/${s.s}`);
  const ex = sec ? extras[sec.s] : undefined;
  const offer = sec ? offers[sec.s] : undefined;
  // the blue block (desktop only) must not repeat a product of "Popular": there the 4th one takes its place
  const dup = (ex?.hot ?? []).findIndex((p) => p.code === offer?.item?.code);

  return (
    <header className="h">
      <div className="wrap">
        <div className="row">
          <a className="logo" href={href(lang, "/")}><img src="/img/logo.png" alt="LED Computers" width={94} height={48} /></a>
          <a className="catbtn" href={href(lang, '/catalog')} id="catBtn" aria-expanded={open} aria-controls="mega"
            onClick={(e) => { e.preventDefault(); clearTimeout(openT.current); if (hovered.current) { hovered.current = false; return; } if (!open) goHere(); show(!open); }}
            onMouseEnter={() => hoverOpen()} onMouseLeave={() => { if (!hovered.current) clearTimeout(openT.current); }}>
            <span className="bars" aria-hidden="true"><i /><i /><i /></span><span>{t(lang, 'catalog')}</span>
          </a>
          <SearchBox lang={lang} />
          <Acts lang={lang} />
        </div>
        <nav className="cats" style={{ ['--cats' as string]: Math.min(cats.length, 8) }}
          onMouseLeave={() => clearTimeout(openT.current)}>
          {cats.map((c, i) => (
            <a key={c.s} href={secPath(c)} data-m={i} aria-label={pick(c.n, lang)} className={open && i === cur ? 'act' : undefined}
              onMouseEnter={() => hoverOpen(i)}>
              <Icon name={c.i || 'pc'} /><span>{pick(c.n, lang)}</span>
            </a>
          ))}
        </nav>
      </div>

      <div className="mega" id="mega" hidden={!open}>
        <div className="wrap mega-in" ref={megaIn}>
          <div className="mega-l" role="tablist">
            {cats.map((c, i) => (
              <button key={c.s} role="tab" aria-selected={i === cur} className={i === cur ? 'on' : undefined}
                onMouseEnter={() => setCur(i)} onFocus={() => setCur(i)}
                onClick={() => { if (matchMedia('(hover:hover)').matches) location.href = secPath(c); else setCur(i); }}>
                <span className="mi"><Icon name={c.i || 'pc'} /></span>{pick(c.n, lang)}
              </button>
            ))}
          </div>
          {sec && (
            <div className="mega-r">
              <div className="mega-h">
                <div><small id="megaCount">{(sec.c?.length ?? 0)} {t(lang, 'subcats')}</small><h3 id="megaTitle">{pick(sec.n, lang)}</h3></div>
                <a href={secPath(sec)} id="megaAll">{t(lang, 'allProducts')}</a>
                <button className="mx" id="megaX" aria-label={t(lang, 'close')} onClick={() => show(false)}><CloseIcon /></button>
              </div>
              <div className="mega-g" id="megaGrid" key={sec.s}>
                {(sec.c ?? []).map((g, k) => (
                  <a key={g.s} href={href(lang, `/${sec.s}/${g.s}`)} {...(here?.sec === sec.s && here.group === g.s ? { className: 'here', 'aria-current': 'true' as const } : {})} style={{ animationDelay: `${k * 25}ms` }}><i />{pick(g.n, lang)}</a>
                ))}
              </div>
              <div className="mega-x">
                <div className="mega-hot">
                  <small id="megaHotT">{t(lang, 'popular')}</small>
                  <div id="megaHot">
                    {(ex?.hot ?? []).map((p, k) => (
                      <a key={p.code} className={`mh${k === dup ? ' mh-dup' : k === 3 ? (dup >= 0 ? ' mh-sp' : ' mh-no') : ''}`} href={href(lang, `/product/${p.slug}`)} style={{ animationDelay: `${k * 50}ms` }}>
                        <div className="im">{p.image ? <img src={p.image} alt={p.name} loading="lazy" /> : <Icon name={sec.i || 'pc'} />}</div>
                        <span>{p.name}</span><b>{money(p.price)}</b>
                      </a>
                    ))}
                  </div>
                </div>
                <div className="mega-br">
                  <small id="megaBrT">{t(lang, 'brands')}</small>
                  <div id="megaBr">
                    {(ex?.brands ?? []).map((b) => (
                      <a key={b} href={`${href(lang, `/${sec.s}`)}?brand=${encodeURIComponent(b)}`} title={b} className="mbr">{b}</a>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
          {sec && (
            <Offer lang={lang} o={offer} icon={sec.i || 'pc'} name={pick(sec.n, lang)} path={secPath(sec)} />
          )}
        </div>
      </div>
      <div className="mega-bg" id="megaBg" hidden={!open} onClick={() => show(false)} />
    </header>
  );
}

/** Blue block of the popup: a product of the section (chosen in the admin or automatic), an own text, or just the section when the API gave nothing. */
function Offer({ lang, o, icon, name, path }: { lang: Lang; o?: MenuOffer; icon: string; name: string; path: string }) {
  const p = o?.item;
  if (!p) {
    const url = o?.url ?? '';
    return (
      <div className="mega-p" id="megaPromo">
        <div className="big"><Icon name={icon} /></div>
        <small>{t(lang, 'offer')}</small><b>{o?.text ? pick(o.text, lang) : name}</b>
        <a href={!url ? path : url.startsWith('/') ? href(lang, url) : url}>{t(lang, 'view')} →</a>
      </div>
    );
  }
  const url = href(lang, `/product/${p.slug}`), off = p.oldPrice ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;
  return (
    <div className="mega-p mpo" id="megaPromo">
      <a className="mpo-im" href={url} tabIndex={-1} aria-hidden="true"><img src={p.image || `/img/placeholder/${p.section || 'default'}.svg`} alt="" loading="lazy" />{off > 0 ? <em>−{off}%</em> : null}</a>
      <small>{t(lang, p.deal ? 'dealDay' : p.special ? 'specialPrice' : off > 0 ? 'mpoSale' : o.kind === 'new' ? 'mpoNew' : 'offer')}</small>
      <a className="mpo-n" href={url} title={p.name}>{splitName(p.name).title}</a>
      <div className="mpo-p"><strong>{money(p.price)}</strong>{off > 0 ? <s>{money(p.oldPrice!)}</s> : null}</div>
      <a className="mpo-b" href={url}>{t(lang, 'view')} →</a>
    </div>
  );
}

/** Account / compare / favourites / cart with live counts from the shared localStorage store (same keys as the templates). */
function Acts({ lang }: { lang: Lang }) {
  const [n, setN] = useState({ cart: 0, fav: 0, cmp: 0, user: false, who: '' });
  useEffect(() => {
    const read = () => {
      const arr = (k: string) => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
      let who = '';
      try { const u = JSON.parse(localStorage.getItem('led-user') || 'null'); who = u ? String(u.name || u.fname || u.login || '').trim().split(/\s+/)[0] || '' : ''; } catch { /* */ }
      setN({
        who,
        cart: arr('led-cart').reduce((s: number, x: { q?: number }) => s + (x.q || 1), 0),
        fav: arr('led-fav').length, cmp: arr('led-cmp').length, user: !!localStorage.getItem('led-user'),
      });
    };
    read();
    addEventListener('storage', read);
    addEventListener('led:store', read);
    addEventListener('led:user', read);
    return () => { removeEventListener('storage', read); removeEventListener('led:store', read); removeEventListener('led:user', read); };
  }, []);
  const A = ({ to, icon, label, count }: { to: string; icon: string; label: string; count?: number }) => (
    <a className="act" href={to} data-lk="1"><Icon name={icon} /><span>{label}</span>{count ? <em>{count}</em> : null}</a>
  );
  return (
    <div className="acts">
      {n.user
        ? <a className="act act-in" href={href(lang, '/account')} data-lk="1" title={t(lang, 'account')}><Icon name="user" /><i className="act-dot" aria-hidden="true" /><span>{n.who || t(lang, 'account')}</span></a>
        : <A to={href(lang, '/login')} icon="user" label={t(lang, 'account')} />}
      <A to={href(lang, '/compare')} icon="cmp" label={t(lang, 'compare')} count={n.cmp} />
      <A to={href(lang, '/favorites')} icon="heart" label={t(lang, 'favorites')} count={n.fav} />
      <A to={href(lang, '/cart')} icon="cart" label={t(lang, 'cart')} count={n.cart} />
    </div>
  );
}
