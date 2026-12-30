/**
 * Editable site blocks (plan step 8). One JSON document per key in `site_blocks`; for now only 'home':
 *   slides: { mode: 'auto' | 'manual', items: [{ code, tag?: {hy,ru,en} }] }   hero slider (manual = these in-stock products)
 *   quick:  { mode: 'auto' | 'manual', items: [{ style: 'sale'|'srv'|'new', title, sub: {hy,ru,en}, url }] } (max 3)
 *   tabs:   string[]   "Best offers" tabs in order: 'new' and/or section slugs; empty = automatic (New + every section)
 *   hide:   string[]   home blocks not shown (ids in HOME_BLOCKS)
 *   builds: { mode, items: [{ k: office|gamer|pro, title: {hy,ru,en}, gone: hide|auto, parts: { cpu: code, … } }] } (max 4; AI draft: site-builds.ts)
 * Admin: GET/PUT /api/admin/site-blocks/:key (logged in change_log, entity 'site_block'); site: GET /api/shop/blocks/:key.
 * 'info': { [page]: { [hy|ru|en]: { title, h1, lead, html } } } — edited texts of the info pages (empty field = template
 *   text). html goes through html-clean.ts (formatting only).
 * 'credit': { on, rate, months, min, round, sum, tip } — installment settings (admin "Рассрочка", formula in web/src/lib/credit.ts).
 * 'contacts': { phones[{num, main}], wa, vb, tg, email, service, address, hours, fb, ig, yt } — store contacts used all over the site
 *   (admin "Контакты", web/src/lib/contacts.ts; empty record = the defaults below, same as CONTACTS_DEFAULT there).
 * 'loyalty': customer status tiers (admin "Статусы клиентов", loyalty.ts).
 * Data is cleaned against a whitelist — nothing but these fields is stored.
 */
import { BadRequestException, Body, Controller, Get, Header, Param, Put, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { revalidateSite } from './revalidate';
import { cleanHtml } from './html-clean';
import { cleanLoyalty } from './loyalty';

type Req = { user?: { email?: string } };
type L3 = Record<'hy' | 'ru' | 'en', string>;
export const HOME_BLOCKS = ['cfgPromo', 'gaming', 'deal', 'quick', 'stats', 'trust', 'best', 'build', 'credit', 'b2b', 'brands'] as const;
const KEYS = ['home', 'info', 'credit', 'loyalty', 'contacts'] as const;
/** info pages whose texts the admin can edit (the storefront InfoPage keys; login/account pages are forms, not texts) */
export const INFO_PAGES = ['credit', 'about', 'buy', 'order', 'pay', 'delivery', 'warranty', 'exchange', 'contacts'] as const;

const txt = (v: unknown, max = 120): L3 => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { hy: String(o.hy ?? '').trim().slice(0, max), ru: String(o.ru ?? '').trim().slice(0, max), en: String(o.en ?? '').trim().slice(0, max) };
};
const url = (v: unknown) => {
  const s = String(v ?? '').trim().slice(0, 300);
  if (s && !/^(\/(?!\/)|https:\/\/|#)/.test(s)) throw new BadRequestException(`Link must start with "/", "https://" or "#": ${s}`);
  return s;
};

function cleanHome(b: Record<string, unknown>) {
  const s = (b.slides || {}) as Record<string, unknown>, q = (b.quick || {}) as Record<string, unknown>;
  return {
    slides: {
      mode: s.mode === 'manual' ? 'manual' : 'auto',
      items: (Array.isArray(s.items) ? s.items : []).slice(0, 10).map((x: Record<string, unknown>) => ({ code: Math.trunc(Number(x?.code)), tag: txt(x?.tag, 40) }))
        .filter((x) => x.code > 0),
    },
    quick: {
      mode: q.mode === 'manual' ? 'manual' : 'auto',
      items: (Array.isArray(q.items) ? q.items : []).slice(0, 3).map((x: Record<string, unknown>) => ({
        style: ['sale', 'srv', 'new'].includes(String(x?.style)) ? String(x.style) : 'new', title: txt(x?.title, 60), sub: txt(x?.sub, 80), url: url(x?.url),
      })),
    },
    tabs: (Array.isArray(b.tabs) ? b.tabs : []).map((x) => String(x)).filter((x) => /^[a-z0-9-]{1,60}$/.test(x)).slice(0, 12),
    hide: (Array.isArray(b.hide) ? b.hide : []).map((x) => String(x)).filter((x) => (HOME_BLOCKS as readonly string[]).includes(x)),
    /** /catalog "Top picks": hand-picked Access codes per section slug (max 8); empty = automatic */
    catTops: Object.fromEntries(Object.entries((b.catTops && typeof b.catTops === 'object' ? b.catTops : {}) as Record<string, unknown>)
      .filter(([k, v]) => /^[a-z0-9-]{1,60}$/.test(k) && Array.isArray(v))
      .map(([k, v]) => [k, [...new Set((v as unknown[]).map((x) => Math.trunc(Number(x))).filter((x) => x > 0))].slice(0, 8)])
      .filter(([, v]) => (v as number[]).length)),
    /** home "Top ready builds": automatic (web lib/builds.ts) or own builds = Access code per part role (max 4) */
    builds: cleanBuilds(b.builds),
  };
}
const BUILD_ROLES = ['cpu', 'mb', 'ram', 'ssd', 'case', 'psu', 'gpu', 'cool'];
function cleanBuilds(v: unknown) {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    mode: o.mode === 'manual' ? 'manual' : 'auto',
    items: (Array.isArray(o.items) ? o.items : []).slice(0, 4).map((x: Record<string, unknown>) => {
      const parts = (x?.parts && typeof x.parts === 'object' ? x.parts : {}) as Record<string, unknown>;
      return {
        k: ['office', 'gamer', 'pro'].includes(String(x?.k)) ? String(x.k) : 'gamer',
        title: txt(x?.title, 40),
        gone: x?.gone === 'auto' ? 'auto' : 'hide',
        parts: Object.fromEntries(BUILD_ROLES.map((r) => [r, Math.trunc(Number(parts[r]))]).filter(([, n]) => (n as number) > 0)),
      };
    }),
  };
}

function cleanInfo(b: Record<string, unknown>) {
  const out: Record<string, Record<string, Record<string, string>>> = {};
  for (const pg of INFO_PAGES) {
    const p = (b?.[pg] || {}) as Record<string, Record<string, unknown>>;
    for (const l of ['hy', 'ru', 'en']) {
      const x = p?.[l] || {};
      const v = { title: String(x.title ?? '').trim().slice(0, 120), h1: String(x.h1 ?? '').trim().slice(0, 160),
        lead: String(x.lead ?? '').trim().slice(0, 400), html: cleanHtml(String(x.html ?? '')) };
      const kept = Object.fromEntries(Object.entries(v).filter(([, y]) => y));
      if (Object.keys(kept).length) ((out[pg] ||= {})[l] = kept);
    }
  }
  return out;
}
/** 'credit' (admin "Рассрочка"): monthly payment on the product page + home calculator; defaults = old led.am's formula. */
function cleanCredit(b: Record<string, unknown>) {
  const n = (v: unknown, def: number, lo: number, hi: number) => { const x = v == null || v === '' ? NaN : Number(v); return Number.isFinite(x) && x >= lo && x <= hi ? x : def; };
  return {
    on: b.on !== false, rate: Math.round(n(b.rate, 1.25, 0, 10) * 1000) / 1000, months: Math.round(n(b.months, 36, 3, 60)), min: Math.round(n(b.min, 30000, 0, 100_000_000)),
    round: b.round === 'near' ? 'near' : 'up',
    /** start sum of the home calculator, 0 = price of a slider product */
    sum: Math.round(n(b.sum, 0, 1000, 100_000_000)),
    tip: txt(b.tip, 300),
  };
}
/** Installments at checkout: switched on and the order total reaches the minimum (same rule as creditOk in web/src/lib/credit.ts). */
export async function creditAllowed(ds: DataSource, total: number) {
  return total >= await creditMin(ds);
}
/** The minimum price for installments; Infinity = switched off. */
export async function creditMin(ds: DataSource) {
  const [r] = await ds.query(`SELECT data FROM site_blocks WHERE key = 'credit'`);
  const c = cleanCredit(r?.data || {});
  return c.on ? c.min : Infinity;
}
const CONTACTS_DEFAULT = {
  phones: [{ num: '010 502-802', main: true }, { num: '011 502-802', main: false }, { num: '099 502-802', main: true }, { num: '095 502-802', main: false }],
  wa: '099 502-802', vb: '099 502-802', tg: '', email: 'led@led.am', service: 'service@led.am',
  address: { hy: 'Երևան, Կիևյան փ. 11‑34', ru: 'Ереван, ул. Киевяна 11‑34', en: '11‑34 Kievyan St, Yerevan' },
  hours: { hy: 'Երկ–Ուրբ 10:30–19:30, Շբթ 11:00–16:00', ru: 'Пн–Пт 10:30–19:30, Сб 11:00–16:00', en: 'Mon–Fri 10:30–19:30, Sat 11:00–16:00' },
  fb: 'https://www.facebook.com/ledcomputersarm', ig: 'https://www.instagram.com/led_computers/', yt: 'https://www.youtube.com/channel/UCQOZDs72m_aFVqAXcYahdag',
};
/** 'contacts': phone = digits, spaces, + - ( ) only, 6–15 digits; strict (admin save) → 400 on a bad value instead of dropping it */
function cleanContacts(b: Record<string, unknown>, strict = false) {
  if (!b || !Object.keys(b).length) return CONTACTS_DEFAULT;
  const bad = (m: string) => { if (strict) throw new BadRequestException(m); return ''; };
  const phone = (v: unknown, what: string) => {
    const x = String(v ?? '').trim().slice(0, 30); if (!x) return '';
    const d = x.replace(/\D/g, '').length;
    return /^[+\d][\d\s()\-‑]*$/.test(x) && d >= 6 && d <= 15 ? x : bad(`${what}: неверный номер «${x}»`);
  };
  const mail = (v: unknown, what: string) => { const x = String(v ?? '').trim().slice(0, 80); return !x || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x) ? x : bad(`${what}: неверный e-mail`); };
  const url = (v: unknown, what: string) => { const x = String(v ?? '').trim().slice(0, 200); return !x || /^https:\/\/[^\s"'<>]+$/.test(x) ? x : bad(`${what}: ссылка должна начинаться с https://`); };
  const tgRaw = String(b.tg ?? '').trim().replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//i, '').replace(/^@/, '').replace(/\/$/, '');
  const tg = !tgRaw || /^[A-Za-z0-9_]{4,40}$/.test(tgRaw) ? tgRaw : bad('Telegram: имя из латинских букв, цифр и _');
  const phones = (Array.isArray(b.phones) ? b.phones : []).slice(0, 8)
    .map((p: { num?: unknown; main?: unknown }) => ({ num: phone(p?.num, 'Телефон'), main: !!p?.main })).filter((p) => p.num);
  if (!phones.length) bad('Нужен хотя бы один телефон');
  return {
    phones: phones.length ? phones : CONTACTS_DEFAULT.phones,
    wa: phone(b.wa, 'WhatsApp'), vb: phone(b.vb, 'Viber'), tg,
    email: mail(b.email, 'E-mail') || (strict ? bad('Нужен e-mail') : CONTACTS_DEFAULT.email), service: mail(b.service, 'E-mail сервиса'),
    address: txt(b.address, 160), hours: txt(b.hours, 160),
    fb: url(b.fb, 'Facebook'), ig: url(b.ig, 'Instagram'), yt: url(b.yt, 'YouTube'),
  };
}
const clean = (key: string, b: Record<string, unknown>, strict = false) => (key === 'info' ? cleanInfo(b) : key === 'credit' ? cleanCredit(b)
  : key === 'loyalty' ? cleanLoyalty(b, strict) : key === 'contacts' ? cleanContacts(b, strict) : cleanHome(b));

@Controller('admin/site-blocks')
@UseGuards(JwtGuard)
export class SiteBlocksController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  @Get(':key')
  async get(@Param('key') key: string) {
    if (!(KEYS as readonly string[]).includes(key)) throw new BadRequestException('Unknown block');
    const [r] = await this.ds.query(`SELECT data, updated_at AS "updatedAt", updated_by AS "updatedBy" FROM site_blocks WHERE key = $1`, [key]);
    return { data: clean(key, r?.data || {}), updatedAt: r?.updatedAt ?? null, updatedBy: r?.updatedBy ?? null, blocks: HOME_BLOCKS, pages: INFO_PAGES };
  }

  @Put(':key')
  async put(@Param('key') key: string, @Body() b: Record<string, unknown>, @Req() req: Req) {
    if (!(KEYS as readonly string[]).includes(key)) throw new BadRequestException('Unknown block');
    const data = clean(key, b || {}, true);
    const who = req.user?.email ?? 'admin';
    const [old] = await this.ds.query(`SELECT data FROM site_blocks WHERE key = $1`, [key]);
    await this.ds.query(
      `INSERT INTO site_blocks (key, data, updated_at, updated_by) VALUES ($1, $2::jsonb, now(), $3)
       ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by`, [key, JSON.stringify(data), who]);
    await this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('site_block', 'updated', $1, $2)`,
      [key, JSON.stringify({ data: [old?.data ?? null, data], by: [null, who] })]);
    revalidateSite(['blocks']);
    return { data };
  }
}

@Controller('shop/blocks')
export class SiteBlocksPublicController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  @Get(':key')
  @Header('Cache-Control', 'public, max-age=30')
  async get(@Param('key') key: string) {
    if (!(KEYS as readonly string[]).includes(key)) throw new BadRequestException('Unknown block');
    const [r] = await this.ds.query(`SELECT data FROM site_blocks WHERE key = $1`, [key]);
    return clean(key, r?.data || {});
  }
}
