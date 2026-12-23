/**
 * Phone numbers of any country (libphonenumber-js, "min" metadata + mobile examples, loaded on demand — ~45 KB, not in the first
 * page load). The field shows only the national part ("91 123456"); the country sits on the button in front of it ("AM +374"),
 * kept in the input's data-cc / data-code. Values sent to the API are international: "+374 91 123456" (telFull()).
 * Armenia is the default country, so a local "091 123456" also works. The backend checks the same way (backend/src/phone.ts), stores E.164.
 */
type Lib = typeof import('libphonenumber-js/min');
type Examples = typeof import('libphonenumber-js/mobile/examples').default;
let lib: Lib | null = null;
let examples: Examples | null = null;
let hyNames: Record<string, string> = {};
let loading: Promise<Lib> | null = null;
export const loadPhoneLib = () => (lib ? Promise.resolve(lib) : (loading ??= Promise.all([import('libphonenumber-js/min'), import('libphonenumber-js/mobile/examples'), import('./countries-hy')])
  .then(([m, e, h]) => { examples = e.default; hyNames = h.default; return (lib = m); })));
export const phoneLib = () => lib;

export const DEFAULT_CC = 'AM';
/** a stored number as text, without the library: "+37491123456" → "+374 91 123456"; other countries as stored */
export const phoneText = (v: string | null | undefined) => (v || '').replace(/^\+374(\d{2})(\d{6})$/, '+374 $1 $2');
const DEFAULT_CODE = '374';
/** shown first in the country list */
export const TOP = ['AM', 'RU', 'GE', 'US', 'FR', 'DE', 'UA', 'IR', 'AE', 'GB'];

const digits = (s: string) => s.replace(/\D/g, '');

/** where the national number itself may start with 0 (Italy, San Marino, Vatican, Côte d'Ivoire): keep the 0 */
const ZERO_OK = ['IT', 'SM', 'VA', 'CI'];

/**
 * Formats what the person typed / pasted: an international number ("+7…", "00 33…" — the country follows it) or a national one
 * for the chosen country (trunk "0" / Russian "8" dropped). Returns the international value, its national part and the country.
 */
export function formatPhone(raw: string, cc: string): { value: string; national: string; cc: string } {
  const s = raw.trim();
  if (!s) return { value: '', national: '', cc };
  let d = digits(s);
  const intl = s.startsWith('+') || d.startsWith('00');
  if (d.startsWith('00')) d = d.slice(2);
  if (!d) return { value: '', national: intl ? '+' : '', cc }; // "+" typed: wait for the country code
  if (!lib) return { value: (intl ? '+' : '') + d, national: intl ? '' : d, cc };
  if (!intl) {
    // national input for the chosen country ("091 123456" → +374 91 123456)
    const code = lib.getCountryCallingCode(cc as never);
    if (d.startsWith(code) && d.length > code.length + 5) d = d.slice(code.length); // the code typed without "+"
    if (!ZERO_OK.includes(cc)) d = d.replace(/^0+/, '');
    if ((cc === 'RU' || cc === 'KZ') && d.length === 11 && d.startsWith('8')) d = d.slice(1); // 8 912 345-67-89
    d = code + d;
  }
  // US / Canada (+1): area codes never start with 0 or 1 ("+1 1 515…" is the trunk "1" typed again)
  if (d.startsWith('1')) d = '1' + d.slice(1).replace(/^[01]+/, '');
  d = d.slice(0, 15);
  let t = new lib.AsYouType();
  let value = t.input('+' + d);
  // no more digits than the longest number of that country ("+374 15151515…" stops at 8 national digits)
  for (;;) {
    const c = t.getCountry() || (t.getCallingCode() === lib.getCountryCallingCode(cc as never) ? cc : ccOfCode(t.getCallingCode() || ''));
    const nn = d.slice((t.getCallingCode() || '').length);
    const st = c && nn ? lib.validatePhoneNumberLength(nn, c as never) : undefined;
    // too long, or a length the country never has while a shorter number would fit (RU 11 digits → 10)
    if (!(st === 'TOO_LONG' || (st === 'INVALID_LENGTH' && lib.validatePhoneNumberLength(nn.slice(0, -1), c as never) !== 'TOO_SHORT'))) break;
    d = d.slice(0, -1);
    t = new lib.AsYouType(); value = t.input('+' + d);
  }
  // extra digits after a complete number ("+7 912 345 67 89 99…"): cut back to the longest valid start
  if (!lib.isValidPhoneNumber('+' + d)) {
    const code = t.getCallingCode() || '';
    for (let k = d.length - 1; code && k >= code.length + 4; k--) {
      if (lib.isValidPhoneNumber('+' + d.slice(0, k))) { d = d.slice(0, k); t = new lib.AsYouType(); value = t.input('+' + d); break; }
    }
  }
  const found = t.getCountry() || (t.getCallingCode() === lib.getCountryCallingCode(cc as never) ? cc : '') || ccOfCode(t.getCallingCode() || '') || cc;
  const code = t.getCallingCode() || '';
  // "+3", "+37": no country code yet → keep what was typed; "+374" → AM on the button, the field empties for the number
  return { value, national: code ? nationalOf(value, d, code) : intl ? '+' + d : '', cc: found };
}

/** "+374 91 123456" → "91 123456" (the formatter always starts with "+<code>") */
const nationalOf = (value: string, d: string, code: string) =>
  !code ? '' : value.startsWith('+' + code) ? value.slice(code.length + 1).trim() : d.slice(code.length);

/** What a field shows for a stored international value ("+374 91 123456" → "91 123456"). Before the library has loaded,
 *  or for a value without "+", the value itself (the mask reads the country from it once loaded). */
export function telShow(v: string) {
  const s = (v || '').trim();
  if (!s.startsWith('+') || !lib) return s;
  const d = digits(s);
  const t = new lib.AsYouType();
  const f = t.input('+' + d);
  const code = t.getCallingCode() || '';
  return code ? nationalOf(f, d, code) : s;
}

/** The international number of a phone field: its country code + what it shows ("" when no digits). */
export function telFull(el: HTMLInputElement) {
  const s = el.value.trim();
  if (!/\d/.test(s)) return s.startsWith('+') ? '+' : ''; // a lone "+" stays while the country code is typed
  if (/^(\+|00)/.test(s)) return s; // "+3…" (code not complete yet) or pasted international, the mask reformats it
  return `+${el.dataset.code || DEFAULT_CODE} ${s}`;
}

/** Placeholder in the country's format: "XX XXXXXX" (AM), "XXX XXX XX XX" (RU) */
export function telPlaceholder(cc: string) {
  if (!lib || !examples) return '';
  const n = lib.getExampleNumber(cc as never, examples);
  if (!n) return '';
  const t = new lib.AsYouType();
  return nationalOf(t.input(n.number), digits(n.number), t.getCallingCode() || '').replace(/\d/g, 'X');
}

/** first country with this calling code (prefers the TOP list: 7 → RU, 1 → US) */
function ccOfCode(code: string) {
  if (!lib || !code) return '';
  const all = lib.getCountries().filter((c) => lib!.getCountryCallingCode(c) === code);
  return all.find((c) => TOP.includes(c)) || all[0] || '';
}

/** Is it a real number for its country? Before the library has loaded: 8–15 digits. */
export function phoneValid(v: string) {
  const s = (v || '').trim();
  if (!s) return false;
  if (!lib) return /^\+?\d{8,15}$/.test(s.replace(/[\s()\-.]/g, ''));
  const val = s.startsWith('+') || s.startsWith('00') ? '+' + digits(s).replace(/^00/, '') : s;
  return lib.isValidPhoneNumber(val, DEFAULT_CC as never);
}

/** extra search words: what people type besides the official name */
const ALIAS: Record<string, string> = {
  US: 'ԱՄՆ Ամերիկա USA America США Америка', GB: 'Անգլիա Մեծ Բրիտանիա UK England Britain Англия Великобритания',
  AE: 'ԱՄԷ Էմիրություններ Դուբայ UAE Emirates Dubai ОАЭ Эмираты Дубай', RU: 'ՌԴ РФ', KR: 'Կորեա Korea Корея', CZ: 'Czech Чехия',
  NL: 'Հոլանդիա Holland Голландия', TR: 'Turkey Турция',
};
const nameIn = (lang: string) => { try { return new Intl.DisplayNames([lang], { type: 'region' }); } catch { return null; } }; // old browser

/** Country list for the picker: [code, name in the page language, dial, search text], TOP first.
 *  Armenian names come from countries-hy.ts (browsers lack them); search also matches English and Russian names. */
export function countryList(lang: string): [string, string, string, string][] {
  if (!lib) return [];
  const own = lang === 'hy' ? null : nameIn(lang), en = nameIn('en'), ru = nameIn('ru');
  const rows = lib.getCountries().map((c) => {
    const n = (lang === 'hy' ? hyNames[c] : own?.of(c)) || en?.of(c) || c;
    const k = [n, hyNames[c], en?.of(c), ru?.of(c), ALIAS[c]].filter(Boolean).join(' ').toLowerCase();
    return [c, n, '+' + lib!.getCountryCallingCode(c), k] as [string, string, string, string];
  });
  const top = TOP.map((c) => rows.find((r) => r[0] === c)!).filter(Boolean);
  const rest = rows.filter((r) => !TOP.includes(r[0])).sort((a, b) => a[1].localeCompare(b[1], lang));
  return [...top, ...rest];
}

