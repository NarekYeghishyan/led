'use client';
/**
 * International phone fields — every input[type=tel] / [inputmode=tel] on the page, also ones added later.
 *  - a country button sits inside the field ("AM +374 ▾"); it opens a searchable list of all countries (names in the page language);
 *  - typing / pasting is formatted as you type for that country ("+374 91 123456", "+7 912 345-67-89", "+1 212-555-0123");
 *    a pasted "+7…", "00 33…" switches the country by itself; a local "091 123456" is read for the chosen country;
 *  - a form with an invalid number does not submit (field marked .tel-bad), except forms with data-own-check
 *    (they call phoneValid() themselves and show all errors).
 * Markup: React-rendered inputs sit in <span className="tel-f"> (the button is added inside it, React never re-orders that span);
 * inputs from content HTML are wrapped into such a span here. Logic: lib/phone.ts; backend checks the same (backend/src/phone.ts).
 */
import { useEffect } from 'react';
import { countryList, DEFAULT_CC, TOP, formatPhone, loadPhoneLib, phoneLib, phoneValid } from '@/lib/phone';

const SEL = 'input[inputmode="tel"],input[type="tel"]';
const isTel = (t: EventTarget | null): t is HTMLInputElement => t instanceof HTMLInputElement && t.matches(SEL);
const SEARCH = { hy: 'Որոնել երկիր…', ru: 'Поиск страны…', en: 'Search country…' } as Record<string, string>;
const NONE = { hy: 'Ոչինչ չի գտնվել', ru: 'Ничего не найдено', en: 'Nothing found' } as Record<string, string>;
const lang = () => document.documentElement.lang || 'hy';

/** set the value so React's onChange sees it too */
const setterOf = (el: HTMLInputElement) => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.bind(el); // browser only
let writing = false;
function write(el: HTMLInputElement, v: string) {
  if (el.value === v) return;
  writing = true;
  setterOf(el)(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  writing = false;
}

const ccOf = (el: HTMLInputElement) => el.dataset.cc || DEFAULT_CC;
function setCc(el: HTMLInputElement, cc: string) {
  el.dataset.cc = cc;
  const b = el.parentElement?.querySelector<HTMLButtonElement>(':scope>.tel-cc');
  const lib = phoneLib();
  if (b && lib) b.innerHTML = `<b>${cc}</b><span>+${lib.getCountryCallingCode(cc as never)}</span><i></i>`;
}

function attach(el: HTMLInputElement) {
  if (el.dataset.ph) return;
  el.dataset.ph = '1';
  let host = el.parentElement!;
  if (!host.classList.contains('tel-f')) { // content HTML (not React): wrap it
    host = document.createElement('span'); host.className = 'tel-f';
    el.replaceWith(host); host.appendChild(el);
  }
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'tel-cc'; b.tabIndex = -1;
  b.setAttribute('aria-label', 'Country code');
  host.insertBefore(b, el);
  el.autocomplete = 'tel'; el.maxLength = 22;
  if (!el.placeholder || el.placeholder.startsWith('+374')) el.placeholder = '+374 XX XXX XXX';
  const lib = phoneLib();
  if (lib && el.value) { const r = formatPhone(el.value, DEFAULT_CC); setCc(el, r.cc); write(el, r.value); } else setCc(el, DEFAULT_CC);
}

// ---------------------------------------------------------------- country list (one for the page)
let menu: HTMLDivElement | null = null;
let menuFor: HTMLInputElement | null = null;
function closeMenu() { menu?.remove(); menu = null; menuFor = null; }
function openMenu(el: HTMLInputElement) {
  closeMenu();
  const host = el.parentElement!;
  const r = host.getBoundingClientRect();
  const m = document.createElement('div');
  m.className = 'tel-menu'; menu = m; menuFor = el;
  const up = window.innerHeight - r.bottom < 320 && r.top > 320;
  Object.assign(m.style, { left: `${Math.max(8, Math.min(r.left, window.innerWidth - 328))}px`, width: `${Math.min(320, window.innerWidth - 16)}px`,
    ...(up ? { bottom: `${window.innerHeight - r.top + 6}px` } : { top: `${r.bottom + 6}px` }) });
  const l = lang();
  m.innerHTML = `<input type="search" placeholder="${SEARCH[l] || SEARCH.en}" autocomplete="off"><ul role="listbox"></ul>`;
  const q = m.querySelector('input')!, ul = m.querySelector('ul')!;
  const all = countryList(l);
  let act = 0, rows: typeof all = [];
  const paint = () => {
    const s = q.value.trim().toLowerCase().replace(/^\+/, '');
    rows = !s ? all : all.filter(([c, n, d]) => n.toLowerCase().includes(s) || c.toLowerCase() === s || d.slice(1).startsWith(s));
    act = Math.min(act, Math.max(0, rows.length - 1));
    ul.innerHTML = rows.length ? rows.map(([c, n, d], i) =>
      `<li role="option" data-c="${c}" class="${i === act ? 'act' : ''}${c === ccOf(el) ? ' sel' : ''}${!s && i === TOP.length - 1 ? ' tl' : ''}"><b>${c}</b><span>${n.replace(/</g, '&lt;')}</span><em>${d}</em></li>`).join('')
      : `<li class="none">${NONE[l] || NONE.en}</li>`;
  };
  const pick = (c: string) => {
    const lib = phoneLib(); if (!lib) return;
    const national = el.value.replace(/\D/g, '').slice(lib.getCountryCallingCode(ccOf(el) as never).length);
    const code = lib.getCountryCallingCode(c as never);
    setCc(el, c);
    write(el, national ? formatPhone(`+${code}${national}`, c).value : `+${code} `);
    closeMenu(); el.focus(); el.setSelectionRange(el.value.length, el.value.length);
  };
  q.addEventListener('input', () => { act = 0; paint(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); act = (act + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(rows.length, 1); paint();
      const a = ul.querySelector<HTMLElement>('.act');
      if (a) { if (a.offsetTop < ul.scrollTop) ul.scrollTop = a.offsetTop; else if (a.offsetTop + a.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = a.offsetTop + a.offsetHeight - ul.clientHeight; }
    } else if (e.key === 'Enter') { e.preventDefault(); if (rows[act]) pick(rows[act][0]); } else if (e.key === 'Escape') { closeMenu(); el.focus(); }
  });
  ul.addEventListener('mousedown', (e) => e.preventDefault());
  ul.addEventListener('click', (e) => { const c = (e.target as HTMLElement).closest('li')?.dataset.c; if (c) pick(c); });
  paint();
  document.body.appendChild(m);
  const sel = ul.querySelector<HTMLElement>('.sel'); if (sel) ul.scrollTop = sel.offsetTop - ul.clientHeight / 2; // not scrollIntoView: it scrolls the page
  if (window.matchMedia('(hover:hover)').matches) q.focus({ preventScroll: true });
}

export function PhoneMask() {
  useEffect(() => {
    let alive = true;
    const scan = () => document.querySelectorAll<HTMLInputElement>(SEL).forEach(attach);
    const ready = loadPhoneLib().then(() => { if (alive) scan(); });
    const mo = new MutationObserver(() => { if (phoneLib()) scan(); });
    ready.then(() => alive && mo.observe(document.body, { childList: true, subtree: true }));

    const focusin = (e: Event) => {
      const el = e.target; if (!isTel(el)) return;
      if (!el.value && phoneLib()) write(el, `+${phoneLib()!.getCountryCallingCode(ccOf(el) as never)} `);
      setTimeout(() => el.setSelectionRange(el.value.length, el.value.length));
    };
    const focusout = (e: Event) => {
      const el = e.target; if (!isTel(el)) return;
      const lib = phoneLib();
      if (lib && el.value.replace(/\D/g, '') === lib.getCountryCallingCode(ccOf(el) as never)) write(el, ''); // only the code left
    };
    const input = (e: Event) => {
      const el = e.target; if (writing || !isTel(el) || !phoneLib()) return;
      const atEnd = (el.selectionStart ?? 0) >= el.value.length;
      const r = formatPhone(el.value, ccOf(el));
      if (r.cc !== ccOf(el)) setCc(el, r.cc);
      write(el, r.value);
      if (atEnd) el.setSelectionRange(el.value.length, el.value.length);
      if (el.classList.contains('tel-bad') && phoneValid(el.value)) el.classList.remove('tel-bad');
    };
    const click = (e: MouseEvent) => {
      const b = (e.target as HTMLElement).closest?.('.tel-cc');
      if (b) { const el = b.parentElement!.querySelector<HTMLInputElement>(SEL); if (el) (menuFor === el ? closeMenu() : openMenu(el)); return; }
      if (menu && !menu.contains(e.target as Node)) closeMenu();
    };
    const away = (e: Event) => { if (menu && !(e.target instanceof Node && menu.contains(e.target))) closeMenu(); };
    const submit = (e: Event) => {
      const f = e.target as HTMLFormElement;
      if (f.hasAttribute('data-own-check')) return; // the form validates the phone itself (order forms) and shows all errors
      const bad = [...f.querySelectorAll<HTMLInputElement>(SEL)].filter((el) => !el.disabled && (el.required || el.value.trim()) && !phoneValid(el.value));
      if (bad.length) { e.preventDefault(); e.stopImmediatePropagation(); bad.forEach((el) => el.classList.add('tel-bad')); bad[0].focus(); }
    };
    document.addEventListener('focusin', focusin);
    document.addEventListener('focusout', focusout);
    document.addEventListener('input', input);
    document.addEventListener('click', click);
    document.addEventListener('submit', submit, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', away, true);
    return () => {
      alive = false; mo.disconnect(); closeMenu();
      document.removeEventListener('focusin', focusin); document.removeEventListener('focusout', focusout);
      document.removeEventListener('input', input); document.removeEventListener('click', click);
      document.removeEventListener('submit', submit, true);
      window.removeEventListener('resize', closeMenu); window.removeEventListener('scroll', away, true);
    };
  }, []);
  return null;
}
