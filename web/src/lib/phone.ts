/**
 * Phone numbers of any country (libphonenumber-js, "min" metadata, loaded on demand — ~40 KB, not in the first page load).
 * Values are kept in international form "+374 91 123456"; Armenia is the default country, so a local "091 123456" also works.
 * The backend checks the same way (backend/src/phone.ts) and stores E.164.
 */
type Lib = typeof import('libphonenumber-js/min');
let lib: Lib | null = null;
let loading: Promise<Lib> | null = null;
export const loadPhoneLib = () => (lib ? Promise.resolve(lib) : (loading ??= import('libphonenumber-js/min').then((m) => (lib = m))));
export const phoneLib = () => lib;

export const DEFAULT_CC = 'AM';
/** shown first in the country list */
export const TOP = ['AM', 'RU', 'GE', 'US', 'FR', 'DE', 'UA', 'IR', 'AE', 'GB'];

const digits = (s: string) => s.replace(/\D/g, '');

/** Formats what the person typed / pasted. Returns the new value and the detected country. */
export function formatPhone(raw: string, cc: string): { value: string; cc: string } {
  const s = raw.trim();
  if (!s) return { value: '', cc };
  let d = digits(s);
  const intl = s.startsWith('+') || d.startsWith('00');
  if (d.startsWith('00')) d = d.slice(2);
  if (!lib) return { value: (intl ? '+' : '') + d, cc };
  if (!intl) {
    // national input for the chosen country ("091 123456" → +374 91 123456)
    const code = lib.getCountryCallingCode(cc as never);
    if (d.startsWith(code) && d.length > code.length + 5) d = d.slice(code.length);
    d = code + d.replace(/^0+/, '');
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
  return { value, cc: found };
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

/** Country list for the picker: [code, name, dial] in the page language, TOP first. */
export function countryList(lang: string): [string, string, string][] {
  if (!lib) return [];
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames([lang === 'hy' ? 'hy' : lang], { type: 'region' }); } catch { /* old browser */ }
  const rows = lib.getCountries().map((c) => [c, names?.of(c) || c, '+' + lib!.getCountryCallingCode(c)] as [string, string, string]);
  const top = TOP.map((c) => rows.find((r) => r[0] === c)!).filter(Boolean);
  const rest = rows.filter((r) => !TOP.includes(r[0])).sort((a, b) => a[1].localeCompare(b[1], lang));
  return [...top, ...rest];
}

