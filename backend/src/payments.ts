/**
 * Online card payment — the bank's e-Commerce Gateway, OpenWay Way4 "Merchant CGI" interface
 * (docs/e-Gateway_Merchant_CGI.pdf, v3.5.3; README "Online card payment").
 *
 * Flow (spec 2.1):
 *  1. Checkout with pay = 'online' creates the order (orders.ts); start() makes a signed authorization request. The site posts it
 *     from the visitor's browser to EGW_URL, so the card is typed on the bank's page, never on ours (no card data here at all).
 *  2. The gateway posts the result back through the browser to BACKREF = <SITE_URL>/api/shop/pay/egw/back and, if the bank sets
 *     it up, server-to-server to /api/shop/pay/egw/notify. Both go through result(): P_SIGN checked, ORDER / TERMINAL / TRTYPE /
 *     CURRENCY / AMOUNT compared with what we sent; only then the payment becomes authorized (TRTYPE 0) or paid (TRTYPE 1). A later
 *     result never undoes a successful one. The browser is then sent to /checkout/result?n=<order>&k=<key>.
 *  3. TRTYPE 0 (two-stage, the spec's recommended flow): the money is only blocked. complete() (TRTYPE 21) charges it — run by itself
 *     when staff move the order to "shipped" or "done", or with the button on the admin order card. reverse() (TRTYPE 24) releases a
 *     block (by itself when the order is cancelled) or refunds a completed payment (admin button, super admin only).
 *
 * MAC (spec 3.1): HMAC-SHA1 over the fields in the spec's order, each value prefixed with its byte length, absent = '-'; key = EGW_KEY
 * (hex, from the bank). Matches the spec's own example. Or RSA/SHA1 (spec 3.1 option; ACBA's choice): EGW_RSA_KEY = path of our private key
 * PEM (EGW_RSA_PASS = its password, default EGW_KEY_TEXT), EGW_RSA_BANK = path of the bank's public key PEM; P_SIGN = hex of the
 * PKCS#1 v1.5 SHA-1 signature of the same MAC source; answers verified with the bank's key. RSA set = HMAC key not needed.
 * EGW_REQ_MAC (comma list) overrides the request field order.
 *
 * Idram (idram.ts) is a second provider on the same tables: pay = 'idram', order_payments.provider = 'idram'. start() gives its form,
 * idramResult() answers Idram's server; one-stage, so onStatus() has nothing to charge or release there.
 *
 * Config (api env): EGW_URL, EGW_MERCHANT, EGW_TERMINAL, EGW_KEY — all four set = online payment is offered at checkout. Optional:
 * EGW_KEY_TEXT (instead of EGW_KEY: a text key, e.g. ACBA's "merchantpass"), EGW_TRTYPE (0 default | 1 = one-stage purchase), EGW_CURRENCY (AMD), EGW_MERCH_NAME, EGW_MERCH_URL, EGW_COUNTRY, EGW_MERCH_GMT,
 * EGW_EMAIL (bank e-mails results there too), EGW_RESP_MAC (comma list: response P_SIGN fields, if the bank uses another order),
 * EGW_MINFO=0 (don't send browser / contact data for 3-D Secure in M_INFO).
 */
import {
  All, BadRequestException, Body, Controller, Get, Header, HttpCode, HttpStatus, Injectable, Logger, NotFoundException, Param, Post, Query, Req, Res, UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { nameEn, nameHy } from './item-names';
import { DataSource } from 'typeorm';
import type { Request, Response } from 'express';
import { createHmac, createPrivateKey, createPublicKey, sign as rsaSign, verify as rsaVerify, randomBytes, timingSafeEqual, type KeyObject } from 'crypto';
import { readFileSync } from 'fs';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { fail, ip, limit, orderAccess } from './shop';
import { sendMail } from './mailer';
import { TelegramService } from './telegram';
import { idramAmount, idramCheck, idramConfig, idramFields, idramForm } from './idram';

type F = Record<string, string>;
export interface EgwConfig {
  url: string; merchant: string; terminal: string; key: Buffer; rsa?: { priv: KeyObject; bank: KeyObject }; reqMac: string[]; trtype: '0' | '1'; currency: string; merchName: string; merchUrl: string;
  country: string; gmt: string; email: string; site: string; respMac: string[]; minfo: boolean;
}

/** Field order of the MAC source string (spec tables 2–3, 6 and 5). */
const REQ_MAC = ['AMOUNT', 'CURRENCY', 'ORDER', 'DESC', 'MERCH_NAME', 'MERCH_URL', 'MERCHANT', 'TERMINAL', 'EMAIL', 'TRTYPE', 'COUNTRY', 'MERCH_GMT', 'TIMESTAMP', 'NONCE', 'BACKREF'];
const OP_MAC = ['ORDER', 'AMOUNT', 'CURRENCY', 'RRN', 'INT_REF', 'TRTYPE', 'TERMINAL', 'TIMESTAMP', 'NONCE'];
/** The spec doesn't spell out the response order: table 5 first, then the layout other Way4 banks use. Either needs our key. */
const RESP_MAC = [
  ['TERMINAL', 'TRTYPE', 'ORDER', 'AMOUNT', 'CURRENCY', 'ACTION', 'RC', 'APPROVAL', 'RRN', 'INT_REF', 'TIMESTAMP', 'NONCE'],
  ['AMOUNT', 'CURRENCY', 'ORDER', 'MERCH_NAME', 'MERCHANT', 'TERMINAL', 'EMAIL', 'TRTYPE', 'TIMESTAMP', 'NONCE', 'BACKREF', 'RESULT', 'RC', 'RCTEXT', 'AUTHCODE', 'RRN', 'INT_REF'],
  ['TERMINAL', 'TRTYPE', 'AMOUNT', 'CURRENCY', 'ORDER', 'BACKREF', 'TIMESTAMP', 'NONCE'], // the 8 fields ACBA listed (21 Dec)
];
/** ISO 4217 numeric codes — some gateways echo "051" for "AMD" */
const CUR_NUM: Record<string, string> = { AMD: '051', USD: '840', EUR: '978', RUB: '643', GEL: '981' };
const OK_ST = ['authorized', 'paid'];

const ascii = (s: string, max: number) => s.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').trim().slice(0, max);
const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14); // GMT YYYYMMDDHHMMSS
const nonce = () => randomBytes(16).toString('hex').toUpperCase();

let warned = false;
export function egwConfig(): EgwConfig | null {
  const e = process.env;
  const url = String(e.EGW_URL || '').trim(), merchant = String(e.EGW_MERCHANT || '').trim(), terminal = String(e.EGW_TERMINAL || '').trim();
  // EGW_KEY = hex key (spec); EGW_KEY_TEXT = key given by the bank as a text password (its UTF-8 bytes are the HMAC key)
  const keyText = String(e.EGW_KEY_TEXT || '');
  const keyHex = keyText ? Buffer.from(keyText, 'utf8').toString('hex') : String(e.EGW_KEY || '').replace(/\s/g, '');
  let rsa: EgwConfig['rsa'];
  if (e.EGW_RSA_KEY && e.EGW_RSA_BANK) {
    try {
      rsa = {
        priv: createPrivateKey({ key: readFileSync(String(e.EGW_RSA_KEY)), passphrase: String(e.EGW_RSA_PASS || e.EGW_KEY_TEXT || '') }),
        bank: createPublicKey(readFileSync(String(e.EGW_RSA_BANK))),
      };
    } catch (err) {
      if (!warned) { new Logger('Payments').error(`EGW RSA keys can't be read (${(err as Error).message}) — online payment is off`); warned = true; }
      return null;
    }
  }
  if (!url || !merchant || !terminal || (!keyHex && !rsa)) return null;
  // https only (http just for a local test gateway); key ≥ 112 bits (spec 3.1)
  const urlOk = /^https:\/\//i.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url);
  if (!urlOk || (!rsa && (!/^[0-9a-f]+$/i.test(keyHex) || keyHex.length % 2 || keyHex.length < 28))) {
    if (!warned) { new Logger('Payments').error('EGW_* config is invalid (EGW_URL must be https, EGW_KEY hex ≥ 28 digits) — online payment is off'); warned = true; }
    return null;
  }
  const site = String(e.SITE_URL || 'https://led.creativeweb.am').replace(/\/+$/, '');
  return {
    url, merchant, terminal, key: Buffer.from(keyHex, 'hex'), rsa, reqMac: String(e.EGW_REQ_MAC || '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean), trtype: e.EGW_TRTYPE === '1' ? '1' : '0', currency: String(e.EGW_CURRENCY || 'AMD').trim(),
    merchName: ascii(e.EGW_MERCH_NAME || 'LED Computers', 50), merchUrl: String(e.EGW_MERCH_URL || site).trim().slice(0, 250),
    country: String(e.EGW_COUNTRY || '').trim(), gmt: String(e.EGW_MERCH_GMT || '').trim(), email: String(e.EGW_EMAIL || '').trim(), site,
    respMac: String(e.EGW_RESP_MAC || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean), minfo: e.EGW_MINFO !== '0',
  };
}

export const macSource = (f: Partial<F>, keys: string[]) =>
  keys.map((k) => { const v = f[k]; return v == null || v === '' ? '-' : `${Buffer.byteLength(v, 'utf8')}${v}`; }).join('');
export const macOf = (key: Buffer, f: Partial<F>, keys: string[]) => createHmac('sha1', key).update(macSource(f, keys), 'utf8').digest('hex').toUpperCase();
/** P_SIGN of an outgoing message: RSA/SHA1 when RSA keys are set, else HMAC-SHA1. */
export const signOf = (c: EgwConfig, f: Partial<F>, keys: string[]) =>
  c.rsa ? rsaSign('sha1', Buffer.from(macSource(f, keys), 'utf8'), c.rsa.priv).toString('hex').toUpperCase() : macOf(c.key, f, keys);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Signature of a message from the gateway: ok | bad | none (no P_SIGN). */
export function macCheck(c: EgwConfig, f: F): 'ok' | 'bad' | 'none' {
  const got = String(f.P_SIGN || '').trim().toUpperCase();
  if (!got) return 'none';
  const lists = c.respMac.length ? [c.respMac] : RESP_MAC;
  if (c.rsa) {
    if (!/^[0-9A-F]+$/.test(got) || got.length % 2) return 'bad';
    const sig = Buffer.from(got, 'hex');
    return lists.some((keys) => rsaVerify('sha1', Buffer.from(macSource(f, keys), 'utf8'), c.rsa!.bank, sig)) ? 'ok' : 'bad';
  }
  return lists.some((keys) => same(macOf(c.key, f, keys), got)) ? 'ok' : 'bad';
}

/** Gateway answer: URL-encoded (spec 2.5) or an HTML page with a form (as the browser gets it). Keys upper-cased. */
export function parseAnswer(t: string): F {
  const out: F = {};
  if (/<input\b/i.test(t)) {
    const ent = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    for (const m of t.matchAll(/<input\b[^>]*>/gi)) {
      const name = /\bname\s*=\s*["']?([^"'\s>]+)/i.exec(m[0])?.[1];
      const v = /\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[0]);
      if (name) out[name.toUpperCase()] = ent(v?.[1] ?? v?.[2] ?? v?.[3] ?? '');
    }
    return out;
  }
  for (const [k, v] of new URLSearchParams(t.trim().replace(/\r?\n/g, '&'))) out[k.toUpperCase()] = v;
  return out;
}

/** Fields as they may be stored: card numbers masked, expiry / CVC never, M_INFO only its size. */
function clean(f: Record<string, unknown>) {
  const out: F = {};
  for (const [k, v] of Object.entries(f || {}).slice(0, 80)) {
    const s = String(v ?? '').slice(0, 500), K = k.toUpperCase();
    if (K === 'M_INFO') out[k] = `(${s.length} chars)`;
    else if (/^(EXP|EXP_YEAR|CVC2|CVC3)$/.test(K)) out[k] = '***';
    else if (/^(CARD|PAN)$/.test(K)) out[k] = maskCard(s);
    else out[k] = s.replace(/\b(\d{6})\d{3,9}(\d{4})\b/g, (_, a, b) => `${a}******${b}`); // a card number in any other field
  }
  return out;
}
const maskCard = (s: string) => { const d = s.replace(/[\s-]/g, ''); return /^\d{12,19}$/.test(d) ? `${d.slice(0, 6)}******${d.slice(-4)}` : s.slice(0, 32); };
const cardOf = (f: F) => { const s = f.CARD || f.PAN || ''; return s ? maskCard(s) : null; };

/** Common ISO 8583 response codes for the admin (the bank has the full list). */
const RC: Record<string, string> = {
  '00': 'approved', '01': 'refer to card issuer', '04': 'pick up card', '05': 'do not honour', '12': 'invalid transaction', '13': 'invalid amount',
  '14': 'invalid card number', '30': 'format error', '33': 'expired card', '41': 'lost card', '43': 'stolen card', '51': 'insufficient funds',
  '54': 'expired card', '55': 'wrong PIN', '57': 'not permitted to cardholder', '58': 'not permitted to terminal', '61': 'amount limit exceeded',
  '62': 'restricted card', '65': 'activity limit exceeded', '91': 'issuer unavailable', '94': 'duplicate transmission', '96': 'system malfunction',
};
const rcText = (rc?: string) => (rc ? `RC ${rc}${RC[rc] ? ` (${RC[rc]})` : ''}` : '');

/** EMV 3-D Secure extra data (spec 3.3): browser, e-mail, phone, delivery address — helps the issuer skip the SMS step. */
function mInfo(o: { email: string | null; phone: string | null; delivery: string | null; city: string | null; address: string | null }, req: Request, b?: unknown) {
  const j: Record<string, unknown> = {};
  const num = (v: unknown, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? String(n) : undefined; };
  if (b && typeof b === 'object') {
    const x = b as Record<string, unknown>;
    const lang = String(x.lang || '').slice(0, 16);
    if (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang)) j.browserLanguage = lang;
    j.browserColorDepth = num(x.cd, 1, 48); j.browserScreenHeight = num(x.sh, 100, 20000); j.browserScreenWidth = num(x.sw, 100, 20000);
    j.browserTZ = num(x.tz, -900, 900); j.browserJavaEnabled = false; j.browserJavascriptEnabled = true;
  }
  const ua = String(req.headers['user-agent'] || '').slice(0, 2048);
  if (ua) j.browserUserAgent = ua;
  const addr = ip(req).replace(/^::ffff:/, '');
  if (addr && addr !== 'unknown') j.browserIP = addr;
  if (o.email && o.email.length <= 254) j.email = o.email;
  const p = o.phone ? parsePhoneNumberFromString(o.phone) : undefined;
  if (p) j.mobilePhone = { cc: p.countryCallingCode, subscriber: p.nationalNumber };
  if (o.delivery && o.delivery !== 'pick' && o.address) {
    j.shipAddrCountry = '051';
    if (o.city) j.shipAddrCity = o.city.slice(0, 50);
    j.shipAddrLine1 = o.address.slice(0, 50);
  }
  for (const k of Object.keys(j)) if (j[k] === undefined) delete j[k];
  const s = Buffer.from(JSON.stringify(j), 'utf8').toString('base64');
  return s.length <= 35000 ? s : '';
}

/** Payment types paid on the site; the rest is paid on receipt / by invoice. */
export const NET_PAY = ['online', 'idram'];
/** Is this way of paying on the site switched on (its settings are in .env)? */
export const payReady = (pay: string | null | undefined) => (pay === 'online' ? !!egwConfig() : pay === 'idram' ? !!idramConfig() : false);
/** Can the visitor (still) pay this order on the site? */
export const payable = (o: { pay: string | null; payStatus: string | null; status: string }) =>
  payReady(o.pay) && ['pending', 'failed'].includes(o.payStatus || '') && ['new', 'confirmed'].includes(o.status);

type Pay = { id: number; order_id: number; provider: string; gw_order: string; trtype: string; amount: string; currency: string; status: string;
  rrn: string | null; int_ref: string | null; auth_amount: string | null };

@Injectable()
export class PaymentService {
  private log = new Logger('Payments');
  private busy = new Set<number>();
  constructor(@InjectDataSource() private ds: DataSource, private tg: TelegramService) {}

  /** Key in the result / retry links: shows the visitor got the link from us, without asking for the phone. */
  static key(number: string) { return createHmac('sha256', String(process.env.JWT_SECRET)).update(`pay:${number}`).digest('hex').slice(0, 24); }
  static keyOk(number: string, k: unknown) { return typeof k === 'string' && same(k, PaymentService.key(number)); }

  private async event(paymentId: number | null, kind: string, ok: boolean | null, mac: string | null, data: unknown, by: string | null) {
    await this.ds.query(`INSERT INTO order_payment_events (payment_id, kind, ok, mac, data, by) VALUES ($1, $2, $3, $4, $5, $6)`,
      [paymentId, kind, ok, mac, JSON.stringify(data ?? null), by]);
  }

  /** A new payment request (bank's card page or Idram) for an unpaid order → { url, fields } for the browser to post, k = result-page key. */
  async start(orderId: number, req: Request, browser?: unknown) {
    const [o] = await this.ds.query(`SELECT id, number, total::float AS total, lang, status, payment_type AS pay, contact_email AS email,
      contact_phone AS phone, delivery, city, address FROM customer_orders WHERE id = $1 AND source = 'site'`, [orderId]);
    if (!o) throw new NotFoundException();
    if (!NET_PAY.includes(o.pay)) throw fail(HttpStatus.BAD_REQUEST, 'not_online', 'This order is not paid online');
    const c = o.pay === 'online' ? egwConfig() : null, idram = o.pay === 'idram' ? idramConfig() : null;
    if (!c && !idram) throw fail(HttpStatus.SERVICE_UNAVAILABLE, 'pay_off', 'Online payment is not available');
    if (!['new', 'confirmed'].includes(o.status)) throw fail(HttpStatus.BAD_REQUEST, 'closed', 'This order can no longer be paid');
    if (!(o.total > 0)) throw fail(HttpStatus.BAD_REQUEST, 'closed', 'Nothing to pay');
    const ps: { status: string }[] = await this.ds.query(`SELECT status FROM order_payments WHERE order_id = $1`, [o.id]);
    if (ps.some((p) => OK_ST.includes(p.status))) throw fail(HttpStatus.BAD_REQUEST, 'paid', 'This order is already paid');
    const digits = String(o.number).replace(/\D/g, '');

    // ORDER = order number digits + 2-digit attempt (its last 6 digits must be unique within a day — spec table 2)
    let id = 0, f: F = {};
    for (let n = ps.length + 1; !id; n++) {
      if (n > 99) throw fail(HttpStatus.TOO_MANY_REQUESTS, 'too_many', 'Too many payment attempts for this order');
      const bill = `${digits}${String(n).padStart(2, '0')}`;
      f = idram ? idramForm(idram, { bill, amount: o.total, number: o.number, lang: o.lang }) : {
        AMOUNT: o.total.toFixed(2), CURRENCY: c!.currency, ORDER: bill, DESC: ascii(`Order ${o.number}`, 50),
        MERCH_NAME: c!.merchName, MERCH_URL: c!.merchUrl, MERCHANT: c!.merchant, TERMINAL: c!.terminal, EMAIL: c!.email, TRTYPE: c!.trtype,
        COUNTRY: c!.country, MERCH_GMT: c!.gmt, TIMESTAMP: stamp(), NONCE: nonce(), BACKREF: `${c!.site}/api/shop/pay/egw/back`,
      };
      const [p] = await this.ds.query(`INSERT INTO order_payments (order_id, gw_order, trtype, amount, currency, lang, provider) VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (gw_order) DO NOTHING RETURNING id`, [o.id, bill, c ? c.trtype : '1', o.total, c ? c.currency : 'AMD', o.lang, c ? 'egw' : 'idram']);
      id = p?.id || 0;
    }
    if (c) {
      f.P_SIGN = signOf(c, f, c.reqMac.length ? c.reqMac : REQ_MAC);
      for (const k of Object.keys(f)) if (f[k] === '') delete f[k]; // absent: '-' in the MAC, not posted
      if (c.minfo) { const m = mInfo(o, req, browser); if (m) f.M_INFO = m; }
    }
    await this.event(id, 'start', null, null, clean(f), ip(req));
    await this.refresh(o.id);
    return { url: (c || idram)!.url, fields: f, k: PaymentService.key(o.number) };
  }

  /** Result from the gateway (browser post to BACKREF, or server notification). → the order, for the redirect. */
  async result(raw: Record<string, unknown>, via: 'back' | 'notify', from: string) {
    const f: F = {};
    for (const [k, v] of Object.entries(raw || {}).slice(0, 80)) if (typeof v === 'string') f[k.toUpperCase()] = v;
    const c = egwConfig();
    const mac = c ? macCheck(c, f) : 'none';
    const gwOrder = String(f.ORDER || '').trim();
    const { pay, changed } = await this.ds.transaction(async (m): Promise<{ pay?: Pay; changed?: string }> => {
      const [pay]: Pay[] = /^\d{6,32}$/.test(gwOrder) ? await m.query(`SELECT * FROM order_payments WHERE gw_order = $1 AND provider = 'egw' FOR UPDATE`, [gwOrder]) : [];
      const action = String(f.ACTION ?? '').trim();
      await m.query(`INSERT INTO order_payment_events (payment_id, kind, ok, mac, data, by) VALUES ($1, $2, $3, $4, $5, $6)`,
        [pay?.id ?? null, via, action === '0', mac, JSON.stringify(clean(f)), from]);
      if (!pay || !c || mac !== 'ok') return { pay };
      if (['authorized', 'paid', 'reversed'].includes(pay.status)) return { pay }; // a result never undoes a successful payment
      if (action === '1') return { pay }; // duplicate: the first result stands
      const amt = parseFloat(String(f.AMOUNT ?? '').replace(',', '.'));
      const cur = String(f.CURRENCY || '').trim().toUpperCase();
      const mismatch = String(f.TERMINAL || '').trim() !== c.terminal ? 'terminal'
        : f.TRTYPE && Number(f.TRTYPE) !== Number(pay.trtype) ? 'trtype'
        : cur && cur !== pay.currency.toUpperCase() && cur !== CUR_NUM[pay.currency.toUpperCase()] ? 'currency'
        : !(amt >= Number(pay.amount) - 0.005) ? `amount ${f.AMOUNT || '—'} < ${Number(pay.amount)}` : '';
      let st: string, err: string | null = null;
      if (action === '0') { if (mismatch) { st = 'error'; err = `Approved, but ${mismatch} does not match the request — check with the bank`; } else st = pay.trtype === '1' ? 'paid' : 'authorized'; }
      else if (action === '2') { st = 'declined'; err = `Declined ${rcText(f.RC)}`.trim(); }
      else { st = 'error'; err = `ACTION ${action || '—'} ${rcText(f.RC)}`.trim(); }
      await m.query(`UPDATE order_payments SET status = $2, action = $3, rc = $4, approval = $5, rrn = $6, int_ref = $7, card = COALESCE($8, card),
        auth_amount = $9, error = $10, updated_at = now() WHERE id = $1`,
        [pay.id, st, action || null, f.RC || null, f.APPROVAL || null, f.RRN || null, f.INT_REF || null, cardOf(f), Number.isFinite(amt) ? amt : null, err]);
      return { pay, changed: st !== pay.status ? st : undefined };
    });
    if (mac !== 'ok') this.log.warn(`Gateway ${via}: P_SIGN ${mac} for ORDER ${gwOrder || '—'} from ${from}`);
    if (!pay) return null;
    await this.refresh(pay.order_id);
    if (changed) void this.notify(pay.order_id, changed);
    const [o] = await this.ds.query(`SELECT number, lang FROM customer_orders WHERE id = $1`, [pay.order_id]);
    return o as { number: string; lang: string | null } | undefined;
  }

  /**
   * Idram's server at RESULT_URL → true = answer "OK". Precheck (unsigned): may this bill be paid now? Confirmation: the money is taken —
   * only a right checksum counts; a repeated confirmation is "OK" again; whatever doesn't fit the order goes to staff ("review").
   */
  async idramResult(f: F, from: string): Promise<boolean> {
    const c = idramConfig();
    const pre = f.EDP_PRECHECK === 'YES', bill = String(f.EDP_BILL_NO || '').trim();
    const mac = c && !pre ? idramCheck(c, f) : 'none';
    if (!c || !/^\d{6,32}$/.test(bill) || (!pre && mac !== 'ok')) {
      this.log.warn(`Idram ${pre ? 'precheck' : `confirmation (checksum ${mac})`} refused for bill ${bill.slice(0, 32) || '—'} from ${from}`);
      return false;
    }
    const account = f.EDP_REC_ACCOUNT === c.account, amt = idramAmount(f.EDP_AMOUNT);
    const r = await this.ds.transaction(async (m): Promise<{ ok: boolean; pay?: Pay; changed?: string }> => {
      const [pay]: Pay[] = await m.query(`SELECT * FROM order_payments WHERE gw_order = $1 AND provider = 'idram' FOR UPDATE`, [bill]);
      if (!pay) return { ok: false };
      const same = account && Math.abs(amt - Number(pay.amount)) < 0.005;
      const { EDP_CHECKSUM: _sum, ...data } = f;
      const log = (ok: boolean) => m.query(`INSERT INTO order_payment_events (payment_id, kind, ok, mac, data, by) VALUES ($1, $2, $3, $4, $5, $6)`,
        [pay.id, pre ? 'precheck' : 'notify', ok, pre ? null : mac, JSON.stringify(data), from]);
      if (pre) {
        const [o] = await m.query(`SELECT status, payment_type AS pay, total::float AS total,
          EXISTS (SELECT 1 FROM order_payments p WHERE p.order_id = o.id AND (p.status IN ('authorized', 'paid') OR (p.status = 'error' AND p.action = '0'))) AS done
          FROM customer_orders o WHERE o.id = $1`, [pay.order_id]);
        const ok = same && pay.status === 'started' && o.pay === 'idram' && ['new', 'confirmed'].includes(o.status) && !o.done && Math.abs(o.total - amt) < 0.005;
        await log(ok);
        return { ok };
      }
      if (pay.rrn) { // already confirmed: the same transaction again is fine, another one means the bill was paid twice
        const again = pay.rrn === f.EDP_TRANS_ID;
        await log(again);
        if (!again) await m.query(`UPDATE order_payments SET error = $2, updated_at = now() WHERE id = $1`, [pay.id, `Paid twice? Second Idram transaction ${f.EDP_TRANS_ID} — check with Idram`]);
        return { ok: again };
      }
      const st = same ? 'paid' : 'error';
      const err = same ? null : `Idram took the money, but ${account ? `amount ${f.EDP_AMOUNT} is not ${Number(pay.amount)}` : 'the receiving account is another one'} — check with Idram`;
      await log(same);
      await m.query(`UPDATE order_payments SET status = $2, action = '0', rrn = $3, card = $4, auth_amount = $5, error = $6, updated_at = now() WHERE id = $1`,
        [pay.id, st, f.EDP_TRANS_ID, f.EDP_PAYER_ACCOUNT, Number.isFinite(amt) ? amt : null, err]);
      return { ok: true, pay, changed: st };
    });
    if (!r.ok) this.log.warn(`Idram ${pre ? 'precheck' : 'confirmation'} for bill ${bill} not accepted`);
    if (r.pay) { await this.refresh(r.pay.order_id); void this.notify(r.pay.order_id, r.changed!); }
    return r.ok;
  }

  /** Sales completion (TRTYPE 21) or reversal (TRTYPE 24), server to gateway. → new status; throws with the bank's answer. */
  async op(paymentId: number, kind: 'complete' | 'reverse', by: string) {
    const c = egwConfig();
    if (!c) throw new BadRequestException('Online payment is not configured (EGW_* in the server .env)');
    if (this.busy.has(paymentId)) throw new BadRequestException('This payment is being processed — try again in a minute');
    this.busy.add(paymentId);
    try {
      const [p]: Pay[] = await this.ds.query(`SELECT * FROM order_payments WHERE id = $1`, [paymentId]);
      if (!p) throw new NotFoundException();
      if (p.provider !== 'egw') throw new BadRequestException('Idram payments are refunded by hand in the Idram merchant account');
      const can = kind === 'complete' ? p.status === 'authorized' : OK_ST.includes(p.status) || (p.status === 'error' && !!p.int_ref);
      if (!can) throw new BadRequestException(`Not possible: the payment is ${p.status}`);
      if (!p.rrn || !p.int_ref) throw new BadRequestException('The bank sent no RRN / INT_REF for this payment');
      const f: F = {
        ORDER: p.gw_order, AMOUNT: Number(p.auth_amount ?? p.amount).toFixed(2), CURRENCY: p.currency, RRN: p.rrn, INT_REF: p.int_ref,
        TRTYPE: kind === 'complete' ? '21' : '24', TERMINAL: c.terminal, TIMESTAMP: stamp(), NONCE: nonce(),
      };
      f.P_SIGN = signOf(c, f, OP_MAC);
      let res: F = {}, http = 0, text = '';
      try {
        const r = await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(f).toString(), signal: AbortSignal.timeout(40_000) });
        http = r.status; text = await r.text(); res = parseAnswer(text);
      } catch (e) { text = String((e as Error).message); }
      const action = String(res.ACTION ?? '').trim();
      const ok = action === '0' || action === '1'; // 1 = duplicate: this completion / reversal was already done
      await this.event(p.id, kind, ok, Object.keys(res).length ? macCheck(c, res) : 'none',
        { request: clean(f), response: clean(res), http, ...(res.ACTION === undefined ? { body: text.slice(0, 500) } : {}) }, by);
      if (!ok) {
        const err = res.ACTION !== undefined ? `ACTION ${action || '—'} ${rcText(res.RC)}`.trim() : `no answer from the bank (HTTP ${http || '—'}${text ? `: ${text.slice(0, 120)}` : ''})`;
        await this.ds.query(`UPDATE order_payments SET error = $2, updated_at = now() WHERE id = $1`, [p.id, `${kind}: ${err}`]);
        throw new BadRequestException(`${kind === 'complete' ? 'Charge' : 'Reversal'} failed: ${err}`);
      }
      const st = kind === 'complete' ? 'paid' : 'reversed';
      await this.ds.query(`UPDATE order_payments SET status = $2, error = NULL, updated_at = now() WHERE id = $1`, [p.id, st]);
      await this.refresh(p.order_id);
      void this.notify(p.order_id, st, by);
      return st;
    } finally { this.busy.delete(paymentId); }
  }

  /** Order status change by staff: shipped / done → charge blocked money; cancelled → release the block. → message for the admin. */
  async onStatus(orderId: number, status: string, by: string) {
    const kind = status === 'shipped' || status === 'done' ? 'complete' : status === 'cancelled' ? 'reverse' : null;
    if (!kind) return '';
    const out: string[] = [];
    if (kind === 'reverse' && (await this.ds.query(`SELECT 1 FROM order_payments WHERE order_id = $1 AND provider = 'idram' AND status = 'paid'`, [orderId])).length) {
      out.push('Paid by Idram: return the money by hand in the Idram merchant account.');
    }
    if (!egwConfig()) return out.join(' ');
    const ps: { id: number }[] = await this.ds.query(`SELECT id FROM order_payments WHERE order_id = $1 AND status = 'authorized'`, [orderId]);
    for (const p of ps) {
      try { await this.op(p.id, kind, by); out.push(kind === 'complete' ? 'Charged: the blocked amount is taken.' : 'The blocked amount is released to the customer.'); }
      catch (e) { out.push(String((e as Error).message)); }
    }
    return out.join(' ');
  }

  /** customer_orders.pay_status / paid from its payments. review = the bank approved, but the answer didn't match (staff check). */
  async refresh(orderId: number) {
    const ps: { status: string; action: string | null }[] = await this.ds.query(`SELECT status, action FROM order_payments WHERE order_id = $1 ORDER BY id`, [orderId]);
    const has = (s: string) => ps.some((p) => p.status === s);
    const last = ps[ps.length - 1]?.status;
    const st = has('paid') ? 'paid' : has('authorized') ? 'authorized' : ps.some((p) => p.status === 'error' && p.action === '0') ? 'review'
      : !ps.length || last === 'started' ? 'pending' : has('reversed') ? 'reversed' : 'failed';
    await this.ds.query(`UPDATE customer_orders SET pay_status = $2, paid = $3, updated_at = now() WHERE id = $1`, [orderId, st, OK_ST.includes(st)]);
  }

  /** Staff Telegram line + (customer's own payment only) a confirmation e-mail. Never throws. */
  private async notify(orderId: number, st: string, by?: string) {
    try {
      await this.tg.paymentChanged(orderId, st, by);
      if (by || !OK_ST.includes(st)) return;
      const [o] = await this.ds.query(`SELECT number, total::float AS total, lang, contact_email AS email FROM customer_orders WHERE id = $1`, [orderId]);
      if (!o?.email) return;
      const sum = `${String(Math.round(o.total)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ֏`;
      const H = { hy: `Պատվեր ${o.number}․ վճարումը ստացված է (${sum})։ Շնորհակալություն։`, ru: `Заказ ${o.number}: оплата получена (${sum}). Спасибо!`,
        en: `Order ${o.number}: payment received (${sum}). Thank you!` }[o.lang as 'hy'] || `Order ${o.number}: payment received (${sum}).`;
      await sendMail(o.email, `LED Computers — ${o.number}`, `${H}\n\n+374 10 502802 · led.am`);
    } catch (e) { this.log.warn(`notify ${orderId}: ${(e as Error).message}`); }
  }
}

const prefix = (lang?: string | null) => (lang === 'ru' ? '/ru' : lang === 'en' ? '/en' : '');

@Controller('shop/pay')
export class PaymentsPublicController {
  constructor(@InjectDataSource() private ds: DataSource, private pay: PaymentService, private jwt: JwtService) {}

  @Get('config')
  @Header('Cache-Control', 'public, max-age=60')
  config() { return { online: payReady('online'), idram: payReady('idram') }; }

  /** POST { n, k } or { n, phone } (a logged-in customer's own order: { n }), + browser → { url, fields, k }: a new payment attempt for an unpaid online order. */
  @Post('start')
  @Header('Cache-Control', 'no-store')
  async start(@Body() b: { n?: string; k?: string; phone?: string; browser?: unknown }, @Req() req: Request) {
    limit(`paystart:${ip(req)}`, 20, 3600_000);
    const o = await this.find(b?.n, b?.k, { phone: b?.phone, req });
    return this.pay.start(o.id, req, b?.browser);
  }

  /** GET ?n=&k= → payment state of the order for the result page (no name / phone / address). */
  @Get('status')
  @Header('Cache-Control', 'no-store')
  async status(@Query('n') n: string, @Query('k') k: string, @Req() req: Request) {
    limit(`paystatus:${ip(req)}`, 120, 15 * 60_000);
    const o = await this.find(n, k);
    const items = await this.ds.query(`SELECT product_external_id AS code, name, ${nameHy('product_external_id')} AS "nameHy", ${nameEn('product_external_id')} AS "nameEn", price::float AS price, qty FROM customer_order_items WHERE order_id = $1 ORDER BY id`, [o.id]);
    const [{ n: tries }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM order_payments WHERE order_id = $1`, [o.id]);
    return { number: o.number, status: o.status, pay: o.pay, payStatus: o.payStatus, total: o.total, items, tried: tries > 0,
      canPay: payable(o) };
  }

  private async find(n: unknown, k: unknown, who?: { phone: unknown; req: Request }) {
    const num = String(n || '').trim().toUpperCase().replace(/^(LED-?)?/, 'LED-');
    if (!/^LED-\d{4,9}$/.test(num)) throw new NotFoundException({ statusCode: 404, code: 'not_found', message: 'Order not found' });
    const [o] = await this.ds.query(`SELECT o.id, o.number, o.status, o.payment_type AS pay, o.pay_status AS "payStatus", o.total::float AS total,
      o.contact_phone AS phone, o.customer_id AS "customerId", c.phone AS "accountPhone"
      FROM customer_orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.source = 'site' AND o.number = $1`, [num]);
    if (!o || !(PaymentService.keyOk(num, k) || (who && (await orderAccess(this.jwt, this.ds, who.req, o, who.phone))?.pay))) throw new NotFoundException({ statusCode: 404, code: 'not_found', message: 'Order not found' });
    return o as { id: number; number: string; status: string; pay: string; payStatus: string; total: number };
  }

  /** BACKREF: the gateway's result form, posted by the visitor's browser → result page. */
  @Post('egw/back')
  async back(@Body() b: Record<string, unknown>, @Req() req: Request, @Res() res: Response) { return this.backTo(b, req, res); }
  @Get('egw/back')
  async backGet(@Query() q: Record<string, unknown>, @Req() req: Request, @Res() res: Response) { return this.backTo(q, req, res); }

  private async backTo(f: Record<string, unknown>, req: Request, res: Response) {
    let o: { number: string; lang: string | null } | null | undefined = null;
    try { limit(`egw:${ip(req)}`, 120, 15 * 60_000); o = await this.pay.result(f, 'back', ip(req)); } catch { /* the visitor still lands on a page */ }
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, o ? `${prefix(o.lang)}/checkout/result?n=${encodeURIComponent(o.number)}&k=${PaymentService.key(o.number)}` : '/track-order');
  }

  /** Server-to-server notification from the gateway (the bank configures this URL). */
  @Post('egw/notify')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain')
  async notify(@Body() b: Record<string, unknown>, @Req() req: Request) {
    limit(`egw:${ip(req)}`, 300, 15 * 60_000);
    await this.pay.result(b, 'notify', ip(req));
    return 'OK';
  }

  /** Idram's RESULT_URL (its server, before and after taking the money). Old led.am's address /payment/index.php?method=idram leads here too (nginx). */
  @All('idram/result')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain')
  @Header('Cache-Control', 'no-store')
  async idramResult(@Query() q: Record<string, unknown>, @Body() b: Record<string, unknown>, @Req() req: Request) {
    limit(`idram:${ip(req)}`, 600, 15 * 60_000);
    return (await this.pay.idramResult(idramFields(q, b), ip(req))) ? 'OK' : 'FAIL';
  }

  /** Idram's SUCCESS_URL / FAIL_URL (the visitor's browser): the result page knows the order from the browser itself, nothing in the request is believed. */
  @All('idram/done')
  idramDone(@Res() res: Response) { res.setHeader('Cache-Control', 'no-store'); res.redirect(303, '/checkout/result'); }
  @All('idram/fail')
  idramFail(@Res() res: Response) { res.setHeader('Cache-Control', 'no-store'); res.redirect(303, '/checkout/result?fail=1'); }
}

@Controller('admin/orders')
@UseGuards(JwtGuard)
export class PaymentsAdminController {
  constructor(@InjectDataSource() private ds: DataSource, private pay: PaymentService) {}

  private async run(id: string, pid: string, kind: 'complete' | 'reverse', req: { user?: AdminClaims }) {
    const [p] = await this.ds.query(`SELECT p.id, o.number FROM order_payments p JOIN customer_orders o ON o.id = p.order_id
      WHERE p.id = $1 AND p.order_id = $2 AND o.source = 'site'`, [parseInt(pid, 10) || 0, parseInt(id, 10) || 0]);
    if (!p) throw new NotFoundException();
    const who = req.user?.name ? `${req.user.name} (${req.user.email})` : req.user?.email ?? 'admin';
    const st = await this.pay.op(p.id, kind, who);
    await this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('order', 'updated', $1, $2)`,
      [p.number, JSON.stringify({ payment: [null, `${kind} → ${st}`], by: [null, who] })]);
    return { status: st };
  }

  /** Charge a blocked payment now (store workers may too: it's what shipping the order does anyway). */
  @Post(':id/payments/:pid/complete')
  complete(@Param('id') id: string, @Param('pid') pid: string, @Req() req: { user?: AdminClaims }) { return this.run(id, pid, 'complete', req); }

  /** Release a block or refund a charged payment — super admin only. */
  @Post(':id/payments/:pid/reverse')
  reverse(@Param('id') id: string, @Param('pid') pid: string, @Req() req: { user?: AdminClaims }) { requireAdmin(req); return this.run(id, pid, 'reverse', req); }
}
