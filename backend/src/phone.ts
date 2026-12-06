/**
 * Phone numbers of any country (libphonenumber-js). Armenia is the default, so "091 123456", "91123456", "+374 91 123456",
 * "0037491123456" are all the same number. Stored as E.164 ("+37491123456", "+79123456789").
 *
 * Matching key (same as PHONE_KEY_SQL on stored values, so old led.am phones in any format still match):
 *   Armenian number → its 8 national digits ("91123456"); any other country → all digits with the country code ("79123456789").
 */
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

export interface Phone { e164: string; key: string; country: string }

export function parsePhone(v: unknown): Phone | null {
  const s = String(v ?? '').trim();
  if (!s || s.length > 40 || /[^\d\s+()\-.]/.test(s)) return null; // logins / e-mails are not phones
  const intl = s.startsWith('+') || s.replace(/\D/g, '').startsWith('00');
  const p = parsePhoneNumberFromString(intl ? '+' + s.replace(/\D/g, '').replace(/^00/, '') : s, 'AM');
  if (!p || !p.isValid()) {
    // old Armenian numbers the metadata doesn't know (new operator ranges): 8 national digits are enough
    const d = s.replace(/\D/g, '').replace(/^00/, '');
    const n = d.startsWith('374') && d.length === 11 ? d.slice(3) : d.startsWith('0') && d.length === 9 ? d.slice(1) : !intl && d.length === 8 ? d : '';
    return n.length === 8 ? { e164: `+374${n}`, key: n, country: 'AM' } : null;
  }
  const e164 = p.number;
  return { e164, key: p.countryCallingCode === '374' ? e164.slice(4) : e164.slice(1), country: p.country || '' };
}

/** the same key computed in SQL over a stored phone column */
export const phoneKeySql = (col: string) => {
  const d = `regexp_replace(regexp_replace(coalesce(${col}, ''), '\\D', '', 'g'), '^00', '')`;
  return `(CASE WHEN length(${d}) <= 9 OR (${d} LIKE '374%' AND length(${d}) = 11) THEN right(${d}, 8) ELSE ${d} END)`;
};
