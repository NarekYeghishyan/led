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

/** Unique index over the matching key of customers.phone (migration PhoneUnique1766600000000). */
export const PHONE_UNIQUE = 'customers_phone_unique';
/** The database refused a phone another customer has (two requests at the same moment: the check before the save sees neither). */
export const isPhoneTaken = (e: unknown) => {
  const x = e as { code?: string; constraint?: string };
  return x?.code === '23505' && x.constraint === PHONE_UNIQUE;
};

/**
 * Old led.am allowed one phone on several profiles. In each such group one profile owns the phone (last login on the site, then has orders,
 * then last visit); the others get phone_dup = true and stay as they are: they can still log in. Run after every import of old customers.
 */
export async function markSharedPhones(db: { query: (sql: string) => Promise<unknown> }) {
  const ranked = `WITH r AS (SELECT c.id, row_number() OVER (PARTITION BY ${phoneKeySql('c.phone')} ORDER BY c.last_login_at DESC NULLS LAST,
      EXISTS (SELECT 1 FROM customer_orders o WHERE o.customer_id = c.id) DESC, c.last_visit_at DESC NULLS LAST, c.id DESC) AS n
    FROM customers c WHERE length(${phoneKeySql('c.phone')}) >= 8)`;
  // the extra ones first, so the unique index never sees two owners
  await db.query(`${ranked} UPDATE customers c SET phone_dup = true FROM r WHERE r.id = c.id AND r.n > 1 AND NOT c.phone_dup`);
  await db.query(`${ranked} UPDATE customers c SET phone_dup = false FROM r WHERE r.id = c.id AND r.n = 1 AND c.phone_dup`);
}
