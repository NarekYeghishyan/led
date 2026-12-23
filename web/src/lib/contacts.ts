/**
 * Store contacts — one record for the whole site, edited in the admin "Контакты" page
 * (site_blocks 'contacts', backend site-blocks.ts cleanContacts). Defaults = what the site showed before.
 *
 * Server: `getContacts()` (lib/api.ts) + `setContacts()`; browser: <ContactsProvider> in the layout sets it.
 * Texts that name the main phone / address / hours (i18n `t()`, order and login messages, print sheet) are
 * patched by `cText()` and the `t()` override below, so they follow the admin values.
 */
import { setTextOverride, type Lang } from './i18n';

type L3 = Partial<Record<Lang, string>>;
export interface Phone { num: string; main?: boolean }
export interface Contacts {
  phones: Phone[];          // [0] = main number (cart, orders, messages); main = also in footer + "Have a question?" box
  wa: string; vb: string;   // phone numbers, '' = hidden
  tg: string;               // Telegram username without @, '' = hidden
  email: string; service: string;
  address: L3; hours: L3;
  fb: string; ig: string; yt: string;
}

export const CONTACTS_DEFAULT: Contacts = {
  phones: [{ num: '010 502-802', main: true }, { num: '011 502-802' }, { num: '099 502-802', main: true }, { num: '095 502-802' }],
  wa: '099 502-802', vb: '099 502-802', tg: '',
  email: 'led@led.am', service: 'service@led.am',
  address: { hy: 'Երևան, Կիևյան փ. 11‑34', ru: 'Ереван, ул. Киевяна 11‑34', en: '11‑34 Kievyan St, Yerevan' },
  hours: { hy: 'Երկ–Ուրբ 10:30–19:30, Շբթ 11:00–16:00', ru: 'Пн–Пт 10:30–19:30, Сб 11:00–16:00', en: 'Mon–Fri 10:30–19:30, Sat 11:00–16:00' },
  fb: 'https://www.facebook.com/ledcomputersarm', ig: 'https://www.instagram.com/led_computers/',
  yt: 'https://www.youtube.com/channel/UCQOZDs72m_aFVqAXcYahdag',
};

let C: Contacts = CONTACTS_DEFAULT;
export const contacts = () => C;

/** international digits: "010 502-802" → "37410502802"; "+7 900…" kept */
export function intl(num: string) {
  const plus = num.trim().startsWith('+');
  let d = num.replace(/\D/g, '');
  if (!plus && d.startsWith('00')) d = d.slice(2);
  else if (!plus && d.startsWith('0') && d.length === 9) d = '374' + d.slice(1);
  else if (!plus && d.length === 8) d = '374' + d;
  return d;
}
export const tel = (num: string) => `tel:+${intl(num)}`;
export const waUrl = (num: string) => `https://wa.me/${intl(num)}`;
export const vbUrl = (num: string) => `viber://chat?number=%2B${intl(num)}`;
export const tgUrl = (name: string) => `https://t.me/${name.replace(/^@/, '')}`;
/** shown text: hyphens that never break the line */
export const show = (num: string) => num.trim().replace(/-/g, '‑');
export const mainPhone = () => C.phones[0]?.num || CONTACTS_DEFAULT.phones[0].num;
export const mainPhones = () => { const m = C.phones.filter((p) => p.main); return m.length ? m : C.phones.slice(0, 1); };
export const addr = (lang: Lang) => C.address[lang] || C.address.ru || '';
export const hours = (lang: Lang) => C.hours[lang] || C.hours.ru || '';

const D = CONTACTS_DEFAULT;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-‑]/g, '[-‑]');
/** The built-in opening hours inside a text → the current ones; also for the page texts edited in the admin. */
export function hoursText(s: string): string {
  if (C === D || !s) return s;
  for (const l of ['hy', 'ru', 'en'] as Lang[]) if (D.hours[l] && C.hours[l] && C.hours[l] !== D.hours[l]) s = s.split(D.hours[l]!).join(C.hours[l]!);
  return s;
}
/** Replace the old built-in main phone / hours / address / e-mail inside a fixed text by the current ones. */
export function cText(s: string): string {
  if (C === D || !s) return s;
  let r = hoursText(s).replace(new RegExp(esc(D.phones[0].num), 'g'), mainPhone());
  for (const l of ['hy', 'ru', 'en'] as Lang[]) {
    if (D.address[l] && C.address[l] && C.address[l] !== D.address[l]) r = r.split(D.address[l]!).join(C.address[l]!);
  }
  if (C.email && C.email !== D.email) r = r.split(D.email).join(C.email);
  return r;
}

// i18n keys built from the contacts (pick-up lines, showroom tile, footer address / hours)
const SHOW = { hy: 'Ցուցասրահ՝ ', ru: 'Шоурум: ', en: 'Showroom: ' };
setTextOverride((lang, key, s) => {
  if (C === D) return s;
  switch (key) {
    case 'address': return addr(lang);
    case 'hours': return hours(lang);
    case 'pkPickupT': case 'shipPickS': return `${addr(lang)}, ${hours(lang)}`;
    case 'tShow': return SHOW[lang] + addr(lang);
    default: return cText(s);
  }
});

const norm = (c: Contacts) => JSON.stringify([c.phones.map((p) => [p.num, !!p.main]), c.wa, c.vb, c.tg, c.email, c.service,
  (['hy', 'ru', 'en'] as Lang[]).map((l) => [c.address[l] || '', c.hours[l] || '']), c.fb, c.ig, c.yt]);
export function setContacts(c: Contacts | null | undefined) {
  if (!c || !Array.isArray(c.phones)) return;
  const n: Contacts = { ...D, ...c, phones: c.phones.length ? c.phones : D.phones };
  C = norm(n) === norm(D) ? D : n;
}
