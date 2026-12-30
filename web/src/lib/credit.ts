/**
 * Monthly installment payment — settings from the admin "Рассрочка" page (site_blocks 'credit', backend site-blocks.ts).
 * Formula of old led.am (checked on 96 products): price × (1 + rate % × months) / months, rounded UP to 100 ֏.
 * The admin page (admin/src/credit.tsx) has the same formula for its preview — keep both in step.
 */
import type { L3 } from './api';

export interface Credit { on: boolean; rate: number; months: number; min: number; round: 'up' | 'near'; sum: number; tip: L3 }
export const CREDIT_DEFAULT: Credit = { on: true, rate: 1.25, months: 36, min: 30000, round: 'up', sum: 0, tip: {} };

/** Can this price be bought in installments? One rule for the monthly line, the payment list, the product texts and the checkout
 *  (there: the order total; the API checks it again, creditAllowed in backend/src/site-blocks.ts). */
export const creditOk = (price: number, c: Pick<Credit, 'on' | 'min'>) => c.on && price >= c.min;

/** Takes the installment promise out of the ready-made product texts (backend/src/seo-texts.ts, prodDesc in i18n.ts — same wording there). */
export function withoutCredit(s: string) {
  return s
    .replace(/ ?Доступна покупка в рассрочку\./g, '')
    .replace(/ ?Հնարավոր է գնել ապառիկով։/g, '')
    .replace(/Install?ment plans are available, and our consultants/g, 'Our consultants')
    .replace(/, (?:рассрочка|ապառիկ|install?ments)(?=\.|։| — LED Computers)/g, '');
}

export function monthly(price: number, c: Pick<Credit, 'rate' | 'round'>, months: number) {
  const x = Math.round((price * (1 + (c.rate / 100) * months)) / months * 1e4) / 1e6; // in hundreds of ֏, without float tails
  return (c.round === 'up' ? Math.ceil(x) : Math.round(x)) * 100;
}
