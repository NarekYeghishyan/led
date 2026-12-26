'use client';
/**
 * Configurator product picker (replaces the native <select>). Nothing chosen: a field "Select a product". Chosen: a card with the photo, the
 * WHOLE name, its specs and "Change" — never cut the name, it is what the visitor has chosen. A panel with search,
 * sort, product photos; compatible products on a green background with ✓, incompatible ones on a red-grey background
 * in their own group (hidden behind a "show" line unless the page's "show incompatible" box is on).
 * The panel is rendered into <body> (fixed, placed under / over the button) so row hover effects can't clip it;
 * bottom sheet on phones. Keyboard: ↑ ↓ Enter Esc, typing goes to the search box.
 */
import CloseIcon from '@/components/CloseIcon';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { money, type Lang } from '@/lib/i18n';
import type { Part } from '@/lib/compat';

const T: Record<string, [string, string, string]> = {
  find: ['Որոնել անունով կամ կոդով…', 'Поиск по названию или коду…', 'Search by name or code…'],
  ok: ['Համատեղելի', 'Совместимые', 'Compatible'], bad: ['Չեն համապատասխանում ձեր հավաքածուին', 'Не подходят к вашей сборке', 'Do not fit your build'],
  showBad: ['Ցույց տալ անհամատեղելիները', 'Показать несовместимые', 'Show incompatible'],
  nores: ['Ոչինչ չի գտնվել', 'Ничего не найдено', 'Nothing found'], none: ['Հեռացնել ընտրությունը', 'Убрать выбор', 'Clear choice'],
  s0: ['Ըստ կարգի', 'По порядку', 'Default'], s1: ['Էժան', 'Дешевле', 'Cheapest'], s2: ['Թանկ', 'Дороже', 'Priciest'],
  okTag: ['Համատեղելի', 'Подходит', 'Fits'], badTag: ['Չի համապատասխանում', 'Не подходит', "Doesn't fit"], cur: ['Ընտրված', 'Выбрано', 'Selected'],
  change: ['Փոխել', 'Изменить', 'Change'],
  n: ['ապրանք', 'товаров', 'products'],
};

/** "Процессор Intel Core i5 (LGA1700, 2.5GHz)" → the name and what stands in the brackets at its end */
export function splitName(name: string): [string, string] {
  const m = /^([^(]{6,}?)\s*\((.+)\)\s*$/.exec(name);
  return m ? [m[1], m[2].replace(/\)\s*\(/g, ', ')] : [name, ''];
}

type Props = {
  lang: Lang; label: string; /** marked with * */ must?: boolean; placeholder: string; value: Part | undefined;
  good: Part[]; rest: Part[]; showAll: boolean; disabled?: boolean;
  /** compatibility of the chosen part with the rest of the build: true = no conflicts */
  valueOk: boolean;
  onPick: (p: Part | null) => void;
};

const img = (p: Part) => p.image || `/img/placeholder/${p.section || 'default'}.svg`;

export function PartPicker({ lang, label, must, placeholder, value, good, rest, showAll, disabled, valueOk, onPick }: Props) {
  const L = { hy: 0, ru: 1, en: 2 }[lang];
  const tx = (k: string) => (T[k] ?? [k, k, k])[L];
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(0);
  const [bad, setBad] = useState(false);
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; max: number }>({ left: 0, width: 0, max: 400 });
  const btn = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), inp = useRef<HTMLInputElement>(null), listEl = useRef<HTMLDivElement>(null);

  const filt = (a: Part[]) => {
    const w = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let r = w.length ? a.filter((p) => { const s = `${p.name} ${p.code}`.toLowerCase(); return w.every((x) => s.includes(x)); }) : a.slice();
    if (sort === 1) r.sort((a, b) => a.price - b.price); else if (sort === 2) r.sort((a, b) => b.price - a.price);
    return r;
  };
  const g = useMemo(() => filt(good), [good, q, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const r = useMemo(() => filt(rest), [rest, q, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const showR = showAll || bad;
  const flat = useMemo(() => [...g, ...(showR ? r : [])], [g, r, showR]);

  const place = () => {
    const b = btn.current?.getBoundingClientRect(); if (!b) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    if (vw <= 600) { setPos({ left: 0, width: vw, bottom: 0, max: Math.round(vh * 0.85) }); return; }
    const width = Math.min(Math.max(b.width, 520), vw - 24), left = Math.max(12, Math.min(b.left, vw - width - 12));
    const below = vh - b.bottom - 12, above = b.top - 12;
    if (below >= 360 || below >= above) setPos({ left, width, top: b.bottom + 6, max: Math.min(520, below) });
    else setPos({ left, width, bottom: vh - b.top + 6, max: Math.min(520, above) });
  };
  const show = () => { if (disabled) return; place(); setQ(''); setBad(false); setHi(value && !q && !sort ? Math.max(0, good.indexOf(value)) : 0); setOpen(true); };

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inp.current?.focus({ preventScroll: true }), 30);
    const out = (e: PointerEvent) => { const n = e.target as Node; if (!panel.current?.contains(n) && !btn.current?.contains(n)) setOpen(false); };
    const re = () => place();
    document.addEventListener('pointerdown', out); window.addEventListener('resize', re); window.addEventListener('scroll', re, true);
    if (window.innerWidth <= 600) document.body.classList.add('pp-lock');
    return () => { clearTimeout(t); document.removeEventListener('pointerdown', out); window.removeEventListener('resize', re); window.removeEventListener('scroll', re, true); document.body.classList.remove('pp-lock'); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setHi(0); }, [q, sort]);
  useEffect(() => { listEl.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }); }, [hi, open]);

  const pick = (p: Part | null) => { onPick(p); setOpen(false); btn.current?.focus({ preventScroll: true }); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(flat.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (flat[hi]) pick(flat[hi]); }
  };

  const item = (p: Part, i: number, ok: boolean) => (
    <button type="button" key={p.code} data-i={i} className={`pp-it ${ok ? 'ok' : 'no'}${p === value ? ' cur' : ''}${i === hi ? ' hi' : ''}`}
      onMouseEnter={() => setHi(i)} onClick={() => pick(p)}>
      <span className="pp-im"><img src={img(p)} alt="" loading="lazy" /></span>
      <span className="pp-tx"><span className="pp-nm">{p.name}</span>
        <span className="pp-mt"><i className={`pp-tag ${ok ? 'ok' : 'no'}`}>{ok ? '✓' : '×'} {tx(ok ? 'okTag' : 'badTag')}</i>{p === value ? <i className="pp-tag cur">{tx('cur')}</i> : null}<small>#{p.code}</small></span></span>
      <b className="pp-pr">{money(p.price)}</b>
    </button>
  );

  const [title, specs] = value ? splitName(value.name) : ['', ''];
  return (
    <>
      <button type="button" ref={btn} className={`${value ? `pp-card${valueOk ? '' : ' no'}` : 'pp-btn'}${open ? ' open' : ''}`} disabled={disabled}
        aria-label={value ? `${label}: ${value.name}. ${tx('change')}` : label} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); show(); } }}>
        {value ? <>
          <span className="pp-im"><img src={img(value)} alt="" /></span>
          <span className="pp-ct">
            <span className="pp-cl1"><span>{label}{must ? <em>{"\u00a0"}*</em> : null}</span><i className={`pp-tag ${valueOk ? 'ok' : 'no'}`}>{valueOk ? '✓' : '×'} {tx(valueOk ? 'okTag' : 'badTag')}</i></span>
            <span className="pp-ttl">{title}</span>
            {specs ? <span className="pp-sp">{specs}</span> : null}
            <span className="pp-chg">{tx('change')}</span>
          </span>
        </> : <>
        <span className="pp-v">{placeholder}</span>
        {good.length ? <span className="pp-cnt">{good.length}</span> : null}
        <svg className="pp-ch" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></>}
      </button>
      {open ? createPortal(<>
        <div className="pp-bg" onClick={() => setOpen(false)} />
        <div ref={panel} className="pp-pan" role="listbox" aria-label={label} onKeyDown={key}
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }}>
          <div className="pp-hd">
            <b>{label}</b>
            <button type="button" className="pp-cl" aria-label="close" onClick={() => setOpen(false)}><CloseIcon /></button>
          </div>
          <div className="pp-sr">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input ref={inp} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('find')} />
          </div>
          <div className="pp-so">{[0, 1, 2].map((s) => <button type="button" key={s} className={sort === s ? 'on' : ''} onClick={() => setSort(s)}>{tx(`s${s}`)}</button>)}</div>
          <div className="pp-ls" ref={listEl}>
            {value ? <button type="button" className="pp-none" onClick={() => pick(null)}>× {tx('none')}</button> : null}
            {g.length ? <div className="pp-gh ok">✓ {tx('ok')} <span>{g.length}</span></div> : null}
            {g.map((p, i) => item(p, i, true))}
            {r.length ? (showR
              ? <><div className="pp-gh no">× {tx('bad')} <span>{r.length}</span></div>{r.map((p, i) => item(p, g.length + i, false))}</>
              : <button type="button" className="pp-more" onClick={() => setBad(true)}>{tx('showBad')} ({r.length})</button>) : null}
            {!g.length && !r.length ? <p className="pp-emp">{tx('nores')}</p> : null}
          </div>
        </div>
      </>, document.body) : null}
    </>
  );
}
