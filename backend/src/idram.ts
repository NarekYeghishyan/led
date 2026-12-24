/**
 * Idram wallet payment, "merchant interface" (form posting) — the same account the old led.am used. Rules of the protocol only;
 * the orders / payments part is in payments.ts (PaymentService.start / idramResult), docs in README "Idram".
 *
 *  1. The visitor's browser posts EDP_REC_ACCOUNT, EDP_AMOUNT, EDP_BILL_NO… to IDRAM_URL and pays on Idram's page or in its app.
 *  2. Before taking the money Idram's server asks RESULT_URL: EDP_PRECHECK=YES + bill, account, amount → "OK" allows the payment,
 *     anything else refuses it. This request is not signed, so it never changes anything here.
 *  3. After taking it, RESULT_URL gets the payment with EDP_CHECKSUM = MD5(account:amount:SECRET_KEY:bill:payer:transaction:date),
 *     checked over the values exactly as received → the order is paid. The money is taken at once: no block, no charge step.
 *  4. The browser goes to SUCCESS_URL / FAIL_URL, which only choose the page to show — they never change a payment.
 * RESULT_URL, SUCCESS_URL, FAIL_URL and the secret key are set by Idram's staff on their side, one set per account.
 * Refunds: no request for it in this interface, done by hand in the Idram merchant account.
 *
 * Config (api env): IDRAM_ID (merchant IdramID) and IDRAM_KEY (secret key) — both set = Idram is offered at checkout.
 * IDRAM_URL only for tests with a local mock.
 */
import { createHash, timingSafeEqual } from 'crypto';

type F = Record<string, string>;
export interface IdramConfig { url: string; account: string; key: string }

export function idramConfig(): IdramConfig | null {
  const e = process.env;
  const url = String(e.IDRAM_URL || 'https://banking.idram.am/Payment/GetPayment').trim();
  const account = String(e.IDRAM_ID || '').trim(), key = String(e.IDRAM_KEY || '').trim();
  const urlOk = /^https:\/\//i.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url);
  return account && key && urlOk ? { url, account, key } : null;
}

const LANG: Record<string, string> = { hy: 'AM', ru: 'RU', en: 'EN' };
export const idramForm = (c: IdramConfig, o: { bill: string; amount: number; number: string; lang: string | null }): F => ({
  EDP_LANGUAGE: LANG[o.lang || 'hy'] || 'AM', EDP_REC_ACCOUNT: c.account, EDP_DESCRIPTION: `LED Computers, ${o.number}`,
  EDP_AMOUNT: Number.isInteger(o.amount) ? String(o.amount) : o.amount.toFixed(2), EDP_BILL_NO: o.bill,
});

/** Only the EDP_ fields that are plain text (a repeated field arrives as an array and is dropped). */
export function idramFields(...src: unknown[]): F {
  const f: F = {};
  for (const s of src) for (const [k, v] of Object.entries((s as object) || {}).slice(0, 60)) if (/^EDP_[A-Z_]{1,30}$/.test(k) && typeof v === 'string') f[k] = v.slice(0, 300);
  return f;
}

const SIGNED = ['EDP_BILL_NO', 'EDP_PAYER_ACCOUNT', 'EDP_TRANS_ID', 'EDP_TRANS_DATE'];
export const idramSum = (c: IdramConfig, f: F) =>
  createHash('md5').update([f.EDP_REC_ACCOUNT, f.EDP_AMOUNT, c.key, ...SIGNED.map((k) => f[k])].join(':'), 'utf8').digest('hex');

export function idramCheck(c: IdramConfig, f: F): 'ok' | 'bad' | 'none' {
  const got = String(f.EDP_CHECKSUM || '').trim().toLowerCase();
  if (!got) return 'none';
  if (!['EDP_REC_ACCOUNT', 'EDP_AMOUNT', ...SIGNED].every((k) => f[k])) return 'bad';
  const want = idramSum(c, f);
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want)) ? 'ok' : 'bad';
}

/** "1900" / "1900.00" → 1900; anything else → NaN */
export const idramAmount = (s: unknown) => (/^\d{1,12}(\.\d{1,2})?$/.test(String(s ?? '').trim()) ? Number(s) : NaN);
