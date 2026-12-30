/**
 * Admin-only Telegram alerts (admin "Telegram" page → "Уведомления администратору", super admin only).
 * Separate from the staff order bot (telegram.ts): own bot token (or a copy of the order bot's), own chats, and a switch per event.
 * Stored in app_settings 'admin_alerts' { token, botName, enabled, chats, events: {key: bool} }; memory of what was already
 * sent in app_settings 'admin_alerts_state' (so a restart does not repeat alerts).
 *
 * One timer, every minute (first run 90 s after start). Events (EVENTS below):
 *  - not_ready: in-stock products that can't be shown or look unfinished (no price, not in the price list, no site category,
 *    no photo, no description) — reported once, 30 min after first seen (gives rules / auto photos / SEO template time).
 *    On the first run ever the current list is only recorded (no flood of old products).
 *  - web / admin / sync / db down and back up (2 failed checks in a row; "up" says how long it was down). api_start = API restarted.
 *    API itself down can't be told by the API: deploy/watchdog.sh (cron on the host) sends that with the same token (event api_down).
 *  - backup: no good copy of the database for more than a day / copies are made again; somebody restored data from a copy (backup.ts).
 *  - oa: the exchange with OnlineAjurd (onlineajurd.ts) had no good round for 15 minutes / works again.
 *  - oa_bid, oa_end, oa_decide: auctions there (onlineajurd-auctions.ts): the first bid, an end without a sale, a decision only a person can take.
 *  - disk_low, sync_error (agent reports an error), order_waiting (new order untouched > 1 h), payment_review,
 *    build_hidden (an own "ready build" of the home page is not shown: a part sold out, no replacement, conflict),
 *    org_registered (a dealer or company registered on the site; company name and tax code only, the phone is on the customer card),
 *    admin_login_failed (≥ 5 wrong admin passwords in 15 min), admin_login_new_ip, ai_paused (AI photo queue paused: credit/off),
 *    daily (summary at 09:00 Yerevan).
 * Messages never contain customer phones/addresses, card data or tokens.
 */
import { BadRequestException, Body, Controller, Get, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Post, Put, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { statfs } from 'node:fs/promises';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { agentState } from './sync';
import { BASE_PRICE } from './price';
import { PhotoBatchService } from './photo-batch';
import { ROLE_NAMES, webCheck } from './site-builds';
import { BackupService } from './backup';
import { OnlineAjurdService } from './onlineajurd';
import { OA_WAITS } from './onlineajurd-auctions';

type Chat = { id: string; title: string };
type Settings = { token?: string; botName?: string; enabled?: boolean; chats?: Chat[]; events?: Record<string, boolean>; dailyAt?: string };
type State = {
  seen?: Record<string, number>;      // not-ready product id → first seen (ms)
  told?: number[];                    // not-ready product ids already reported
  init?: boolean;                     // first not-ready run done
  orders?: number[]; pays?: number[];
  photoRev?: number[]; catRev?: number[]; // review ids already reported // order ids already reported (waiting / payment review)
  loginId?: number;                   // last login_log id looked at
  ips?: Record<string, string[]>;     // admin user id → addresses they logged in from (the journal keeps only 10 logins)
  regId?: number;                     // last customers.id looked at (dealer / company registrations)
  builds?: Record<string, number>;    // hidden own build (look + setting + parts) → 0 seen once, 1 reported
  daily?: string;                     // last summary date (Yerevan)
  down?: Record<string, number>;      // component → down since (ms)
  last?: Record<string, number>;      // event → last sent (ms), for repeat limits
  restored?: string;                  // time of the last restore already told
};

/** Event keys, group, default on/off, RU/EN labels for the admin page. */
export const EVENTS: { key: string; group: string; on: boolean; ru: string; en: string }[] = [
  { key: 'not_ready', group: 'catalog', on: true, ru: 'Новые товары в наличии, не готовые к показу (нет цены / прайс-листа / категории / фото / описания)', en: 'New in-stock products not ready for the site (no price / price list / category / photo / description)' },
  { key: 'photo_review', group: 'catalog', on: true, ru: 'AI нашёл фото, нужно подтвердить («Фото товаров (AI)» → на проверку)', en: 'AI found photos that need your confirmation (AI photos → review)' },
  { key: 'cat_review', group: 'catalog', on: true, ru: 'AI предложил категорию, нужно подтвердить («Привязка товаров» → AI на проверку)', en: 'AI suggested a category that needs your confirmation (Product placement → review)' },
  { key: 'build_hidden', group: 'catalog', on: true, ru: 'Своя готовая сборка скрыта с главной (закончилась деталь, нет замены, детали несовместимы)', en: 'An own ready build is hidden from the home page (a part sold out, no replacement, parts conflict)' },
  { key: 'ai_paused', group: 'catalog', on: true, ru: 'AI-подбор фото остановлен (закончился баланс OpenAI или AI выключен)', en: 'AI photo queue paused (OpenAI credit ran out or AI is off)' },
  { key: 'api_down', group: 'system', on: true, ru: 'API (сервер сайта) не отвечает / снова работает — отправляет сторож на сервере', en: 'API (site backend) down / back — sent by the server watchdog' },
  { key: 'web', group: 'system', on: true, ru: 'Сайт (витрина) недоступен / снова работает', en: 'Storefront down / back up' },
  { key: 'admin', group: 'system', on: true, ru: 'Админка недоступна / снова работает', en: 'Admin panel down / back up' },
  { key: 'db', group: 'system', on: true, ru: 'База данных недоступна / снова работает', en: 'Database down / back up' },
  { key: 'sync', group: 'system', on: true, ru: 'Синхронизация с Access остановилась (агент молчит 10 мин) / восстановилась', en: 'Access sync stopped (agent silent 10 min) / resumed' },
  { key: 'sync_error', group: 'system', on: true, ru: 'Агент Access сообщает об ошибке', en: 'Access agent reports an error' },
  { key: 'api_start', group: 'system', on: false, ru: 'API перезапущен (обновление или сбой)', en: 'API restarted (deploy or crash)' },
  { key: 'backup', group: 'system', on: true, ru: 'Резервная копия базы не сделана больше суток / снова делается; данные восстановлены из копии', en: 'No database backup for more than a day / made again; data restored from a backup' },
  { key: 'oa', group: 'system', on: true, ru: 'Обмен с OnlineAjurd не работает 15 минут (нет ответа, ключ не принят) / снова работает', en: 'OnlineAjurd exchange not working for 15 minutes (no answer, key refused) / works again' },
  { key: 'disk_low', group: 'system', on: true, ru: 'Мало места на диске сервера (< 10 % или < 5 ГБ)', en: 'Low disk space on the server (< 10 % or < 5 GB)' },
  { key: 'order_waiting', group: 'orders', on: true, ru: 'Новый заказ ждёт больше 1 часа (никто не взял)', en: 'New order waiting over 1 hour' },
  { key: 'payment_review', group: 'orders', on: true, ru: 'Онлайн-оплата требует проверки (банк одобрил, но ответ не совпал)', en: 'Online payment needs a check (approved but mismatched)' },
  { key: 'oa_bid', group: 'auctions', on: true, ru: 'Первая ставка на аукционе', en: 'First bid on an auction' },
  { key: 'oa_end', group: 'auctions', on: true, ru: 'Аукцион закончился без продажи (нет ставок, товар продан в магазине, никто не забрал)', en: 'An auction ended without a sale (no bids, sold in the store, nobody came)' },
  { key: 'oa_decide', group: 'auctions', on: true, ru: 'Аукцион ждёт вашего решения (победитель не пришёл или отказался, товара уже нет, не может начаться)', en: 'An auction needs your decision (the winner did not come or refused, the piece is gone, it cannot start)' },
  { key: 'org_registered', group: 'customers', on: true, ru: 'На сайте зарегистрировался дилер или компания', en: 'A dealer or company registered on the site' },
  { key: 'admin_login_failed', group: 'security', on: true, ru: 'Много неверных паролей в админку (≥ 5 за 15 мин)', en: 'Many wrong admin passwords (≥ 5 in 15 min)' },
  { key: 'admin_login_new_ip', group: 'security', on: true, ru: 'Вход в админку с нового IP-адреса', en: 'Admin login from a new IP address' },
  { key: 'daily', group: 'report', on: true, ru: 'Сводка каждый день (время ниже): заказы и продажи за вчера, проблемы каталога', en: 'Daily summary (time below): yesterday\'s orders and sales, catalog gaps' },
];
const DEFAULTS = Object.fromEntries(EVENTS.map((e) => [e.key, e.on]));
const MIN = 60_000;
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ֏`;
const site = () => process.env.SITE_URL || 'https://led.creativeweb.am';
const dur = (ms: number) => { const m = Math.round(ms / MIN); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
const ymd = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Yerevan' });
const hmNow = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Yerevan', hour: '2-digit', minute: '2-digit', hour12: false });
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const when = (at: string) => new Date(at).toLocaleString('ru-RU', { timeZone: 'Asia/Yerevan', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** The usual troubles of the backups in Russian (the admin page has its own: why() in admin/src/backups.tsx). */
const COPY_WHY: [RegExp, string][] = [
  [/^.*folder of the copies.*$/, 'папка для копий на сервере недоступна'], [/^.*disk space: ([\d.]+).*$/, 'мало места на сервере: свободно $1 ГБ'],
  [/^.*no fresh copy.*$/, 'новой копии нет больше суток'], [/^.*not complete.*$/, 'копия получилась неполной'],
];
const copyWhy = (e: string) => COPY_WHY.reduce((s, [r, to]) => s.replace(r, to), e);

async function tg<T = unknown>(token: string, method: string, body: Record<string, unknown> = {}): Promise<T> {
  const call = () => fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  // a short network failure ("fetch failed") must not lose the alert: 2 more tries
  const again = async (e: unknown) => { if (!(e instanceof TypeError)) throw e; await new Promise((r) => setTimeout(r, 3000)); return call(); };
  const r = await call().catch(again).catch(again);
  const j = (await r.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
  if (!j?.ok) throw new Error(j?.description || `Telegram HTTP ${r.status}`);
  return j.result as T;
}
async function up(url: string) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'manual' }); return r.status < 500; } catch { return false; }
}

@Injectable()
export class AdminAlertsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private log = new Logger('AdminAlerts');
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;
  private busy = false;
  private fails: Record<string, number> = {};
  private cache: Settings = {};          // last good settings: still usable when the DB is down
  private st: State = {};
  private stLoaded = false;
  private started = Date.now();
  lastError: { at: string; message: string } | null = null;
  constructor(@InjectDataSource() public ds: DataSource, private photos: PhotoBatchService, private backup: BackupService, private oa: OnlineAjurdService) {}

  onApplicationBootstrap() {
    this.first = setTimeout(() => { void this.tick(true); this.timer = setInterval(() => void this.tick(), MIN); }, 90_000);
  }
  onApplicationShutdown() { if (this.first) clearTimeout(this.first); if (this.timer) clearInterval(this.timer); }

  async settings(): Promise<Settings> {
    const [r] = await this.ds.query(`SELECT data FROM app_settings WHERE key = 'admin_alerts'`);
    this.cache = (r?.data as Settings) || {};
    return this.cache;
  }
  async save(s: Settings, by: string) {
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('admin_alerts', $1, now(), $2)
      ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = now(), updated_by = $2`, [JSON.stringify(s), by]);
    this.cache = s;
  }
  async orderBotToken(): Promise<string | undefined> {
    const [r] = await this.ds.query(`SELECT data->>'token' AS t FROM app_settings WHERE key = 'telegram'`);
    return r?.t || undefined;
  }
  on(s: Settings, key: string) { return !!s.enabled && !!s.token && !!s.chats?.length && (s.events?.[key] ?? DEFAULTS[key] ?? false); }

  private fail(e: unknown) {
    const message = String((e as Error)?.message || e).replace(/bot\d+:[\w-]+/g, 'bot…');
    this.lastError = { at: new Date().toISOString(), message };
    this.log.warn(message);
  }
  /** Sends to every chosen chat if the event is on. Returns true when at least one chat got it. */
  async send(key: string, text: string, s: Settings = this.cache) {
    if (!this.on(s, key)) return false;
    let ok = false;
    for (const c of s.chats!) {
      try { await tg(s.token!, 'sendMessage', { chat_id: c.id, text: text.slice(0, 4000), parse_mode: 'HTML', link_preview_options: { is_disabled: true } }); ok = true; }
      catch (e) { this.fail(e); }
    }
    return ok;
  }

  private async loadState() {
    if (this.stLoaded) return;
    const [r] = await this.ds.query(`SELECT data FROM app_settings WHERE key = 'admin_alerts_state'`);
    this.st = (r?.data as State) || {};
    this.stLoaded = true;
  }
  private async saveState() {
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('admin_alerts_state', $1, now(), 'system')
      ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = now()`, [JSON.stringify(this.st)]);
  }
  /** At most once per `every` ms for this key. */
  private due(key: string, every: number) {
    const last = (this.st.last ||= {})[key] || 0;
    if (Date.now() - last < every) return false;
    this.st.last![key] = Date.now();
    return true;
  }

  /** Component up/down with 2 failed checks in a row before "down". */
  private async component(key: string, name: string, ok: boolean, s: Settings, detail = '') {
    const down = (this.st.down ||= {});
    if (ok) {
      this.fails[key] = 0;
      if (down[key]) {
        const since = down[key];
        delete down[key];
        await this.send(key, `✅ <b>${esc(name)}</b> снова работает. Не работал ${dur(Date.now() - since)}.`, s);
      }
      return;
    }
    this.fails[key] = (this.fails[key] || 0) + 1;
    if (this.fails[key] === 2 && !down[key]) {
      down[key] = Date.now() - MIN;
      await this.send(key, `🔴 <b>${esc(name)}</b> не работает${detail ? `\n${esc(detail)}` : ''}\n${site()}`, s);
    }
  }

  async tick(boot = false) {
    if (this.busy) return;
    this.busy = true;
    try {
      // database first: if it is down, use the cached settings and stop here
      let s: Settings;
      try { s = await this.settings(); await this.loadState(); }
      catch (e) {
        const s0 = this.cache;
        this.fails.db = (this.fails.db || 0) + 1;
        if (this.fails.db === 2) await this.send('db', `🔴 <b>База данных</b> недоступна\n${esc(String((e as Error).message).slice(0, 200))}`, s0);
        return;
      }
      if ((this.fails.db || 0) >= 2) await this.send('db', '✅ <b>База данных</b> снова работает.', s);
      this.fails.db = 0;
      if (!s.enabled || !s.token || !s.chats?.length) return;

      if (boot) await this.send('api_start', '🔄 API сайта запущен (обновление или перезапуск после сбоя).', s);

      const web = process.env.WEB_ORIGIN || 'http://web:3000';
      await this.component('web', 'Сайт (витрина)', await up(`${web}/catalog`), s);
      await this.component('admin', 'Админка', await up(process.env.ADMIN_ORIGIN || 'http://admin:80/'), s);
      // Access agent: heartbeat every minute; 10 min of silence = sync stopped (10 min grace after an API restart)
      if (Date.now() - this.started > 10 * MIN) {
        const seen = agentState.seenAt?.getTime() || 0;
        const quiet = Date.now() - seen > 10 * MIN;
        await this.component('sync', 'Синхронизация с Access', !quiet, s, seen ? `Последний сигнал агента: ${dur(Date.now() - seen)} назад` : 'Агент не выходил на связь после перезапуска API');
      }
      if (agentState.error && this.due(`sync_error:${agentState.error.slice(0, 60)}`, 6 * 60 * MIN))
        await this.send('sync_error', `⚠️ Агент Access сообщает об ошибке:\n<code>${esc(agentState.error.slice(0, 500))}</code>`, s);

      const copies = await this.backup.state();
      await this.component('backup', 'Резервное копирование базы', !copies.problem, s, `Последняя хорошая копия: ${copies.at ? when(copies.at) : 'нет'}\nПричина: ${copyWhy(copies.problem || '')}\n${site()}/admin/backups`);
      const oa = await this.oa.health();
      if (oa) await this.component('oa', 'Обмен с OnlineAjurd', oa.ok, s, `${oa.text}\nЦены и остатки там пока не обновляются.\n${site()}/admin/onlineajurd`);
      else delete this.st.down?.oa;
      await this.restores(s);
      await this.disk(s);
      await this.notReady(s);
      await this.orders(s);
      await this.registrations(s);
      await this.auctions(s);
      await this.reviews(s);
      await this.builds(s);
      await this.logins(s);
      if (this.photos.paused && this.due(`ai_paused:${this.photos.paused.slice(0, 40)}`, 24 * 60 * MIN))
        await this.send('ai_paused', `⏸ AI-подбор фото остановлен:\n${esc(this.photos.paused.slice(0, 300))}\n<a href="${site()}/admin/photo-batch">Фото товаров (AI)</a>`, s);
      if (hmNow() >= (s.dailyAt && HM.test(s.dailyAt) ? s.dailyAt : '09:00') && this.st.daily !== ymd()) { this.st.daily = ymd(); await this.daily(s); }
      await this.saveState();
    } catch (e) { this.fail(e); }
    finally { this.busy = false; }
  }

  private async disk(s: Settings) {
    try {
      const f = await statfs('/');
      const free = f.bavail * f.bsize, total = f.blocks * f.bsize;
      if ((free / total < 0.1 || free < 5 * 2 ** 30) && this.due('disk_low', 6 * 60 * MIN))
        await this.send('disk_low', `💾 Мало места на диске сервера: свободно ${(free / 2 ** 30).toFixed(1)} ГБ из ${(total / 2 ** 30).toFixed(0)} ГБ (${Math.round((free / total) * 100)} %).`, s);
    } catch { /* statfs not available */ }
  }

  /** Data were restored from a copy: told even though somebody pressed the button, because it changes a lot at once. */
  private async restores(s: Settings) {
    const all = (await this.backup.restores()).reverse(); // oldest first
    if (this.st.restored === undefined) { this.st.restored = all.at(-1)?.at ?? ''; return; }
    const names: Record<string, string> = { catalog: 'каталог', products: 'товары', prices: 'скидки и цены', pages: 'страницы', settings: 'настройки' };
    for (const e of all.filter((x) => x.at > this.st.restored!)) {
      const sent = await this.send('backup', `♻️ <b>Данные сайта восстановлены из копии</b> от ${when(e.madeAt)}\nЧто: ${(e.areas || []).map((a) => names[a] || a).join(', ')} · изменений: ${e.changed ?? 0}\nКто: ${esc(e.by || '—')}\nОтменить: <a href="${site()}/admin/backups">Резервные копии</a>`, s);
      if (!sent && this.on(s, 'backup')) return; // not delivered → tried again next minute
      this.st.restored = e.at;
    }
  }

  /** In stock but not shown on the site or unfinished. */
  private async notReady(s: Settings) {
    const rows: { id: number; code: number; name: string; why: string[] }[] = await this.ds.query(`
      SELECT p.id, p.external_id AS code, p.name, ARRAY_REMOVE(ARRAY[
        CASE WHEN ${BASE_PRICE} = 0 THEN 'нет цены' END,
        CASE WHEN NOT p.in_price_list THEN 'не в прайс-листе' END,
        CASE WHEN NOT EXISTS (SELECT 1 FROM product_site_categories c WHERE c.product_id = p.id) THEN 'нет категории сайта' END,
        CASE WHEN jsonb_array_length(COALESCE(p.images, '[]')) = 0 THEN 'нет фото' END,
        CASE WHEN COALESCE(p.web->'desc'->>'hy', '') = '' AND COALESCE(p.web->'desc'->>'ru', '') = '' AND COALESCE(p.web_description, '') = '' THEN 'нет описания' END
      ], NULL) AS why
      FROM products p
      WHERE p.deleted_at IS NULL AND p.quantity > 0 AND p.is_visible AND NOT p.discontinued`);
    const bad = rows.filter((r) => r.why.length);
    const now = Date.now();
    const seen = (this.st.seen ||= {});
    const told = new Set(this.st.told || []);
    const ids = new Set(bad.map((r) => String(r.id)));
    for (const k of Object.keys(seen)) if (!ids.has(k)) delete seen[k];       // fixed or out of stock → forget (reported again if it comes back)
    for (const id of told) if (!ids.has(String(id))) told.delete(id);
    if (!this.st.init) {                                                       // first run: remember the old ones, report nothing
      for (const r of bad) { seen[r.id] = now; told.add(r.id); }
      this.st.init = true; this.st.told = [...told];
      return;
    }
    const fresh: typeof bad = [];
    for (const r of bad) {
      seen[r.id] ||= now;
      if (!told.has(r.id) && now - seen[r.id] >= 30 * MIN) fresh.push(r);
    }
    if (fresh.length) {
      const L = [`🆕 <b>Новые товары в наличии не готовы к показу: ${fresh.length}</b>`, ''];
      for (const r of fresh.slice(0, 25)) L.push(`• <a href="${site()}/admin/products/${r.id}">#${r.code}</a> ${esc(r.name.slice(0, 70))}\n   <i>${esc(r.why.join(', '))}</i>`);
      if (fresh.length > 25) L.push(`… и ещё ${fresh.length - 25}`);
      if (await this.send('not_ready', L.join('\n'), s) || !this.on(s, 'not_ready')) for (const r of fresh) told.add(r.id);
    }
    this.st.told = [...told];
  }

  /** AI results waiting for a person: photo jobs in review, category suggestions below the auto-apply level (in-stock only). */
  private async reviews(s: Settings) {
    const photo: { id: number; code: number; name: string }[] = await this.ds.query(`
      SELECT p.id, p.external_id AS code, p.name FROM product_photo_jobs j JOIN products p ON p.id = j.product_id
      WHERE j.status = 'review' AND p.deleted_at IS NULL AND p.quantity > 0 ORDER BY j.id`);
    const cat: { id: number; code: number; name: string; cat: string | null; conf: number | null }[] = await this.ds.query(`
      SELECT p.id, p.external_id AS code, p.name, k.name_ru AS cat, a.confidence AS conf FROM product_ai_categories a
      JOIN products p ON p.id = a.product_id LEFT JOIN site_categories k ON k.id = a.site_category_id
      WHERE a.status = 'pending' AND p.deleted_at IS NULL AND p.quantity > 0 ORDER BY a.confidence DESC NULLS LAST`);
    const run = async (key: string, rows: typeof photo, prev: number[] | undefined, title: string, link: string, line: (r: any) => string) => {
      const told = new Set(prev || []);
      const fresh = rows.filter((r) => !told.has(r.id));
      if (fresh.length) {
        const L = [`${title}: <b>${fresh.length}</b> новых (всего ждут: ${rows.length})`, ''];
        for (const r of fresh.slice(0, 15)) L.push(line(r));
        if (fresh.length > 15) L.push(`… и ещё ${fresh.length - 15}`);
        L.push('', `<a href="${site()}${link}">Открыть и подтвердить</a>`);
        await this.send(key, L.join('\n'), s);
      }
      return rows.map((r) => r.id); // forget the ones handled, keep the waiting ones
    };
    this.st.photoRev = await run('photo_review', photo, this.st.photoRev, '🖼 <b>AI нашёл фото — нужно подтвердить</b>', '/admin/photo-batch',
      (r) => `• <a href="${site()}/admin/products/${r.id}">#${r.code}</a> ${esc(String(r.name).slice(0, 70))}`);
    this.st.catRev = await run('cat_review', cat, this.st.catRev, '🗂 <b>AI предложил категорию — нужно подтвердить</b>', '/admin/product-categories?view=pending',
      (r) => `• <a href="${site()}/admin/products/${r.id}">#${r.code}</a> ${esc(String(r.name).slice(0, 60))}${r.cat ? ` → <i>${esc(r.cat)}</i>` : ''}${r.conf != null ? ` (${Math.round(Number(r.conf))} %)` : ''}`);
  }

  /**
   * Own ready builds («Главная страница» → «Готовые сборки») that the home page doesn't show now; the storefront itself says so (/build-check).
   * Reported once per build after 2 checks in a row (a minute apart); again only after it was back or its parts were changed. The automatic
   * builds and a home block that is switched off are not reported. Not delivered → tried again next minute.
   */
  private async builds(s: Settings) {
    if (!this.on(s, 'build_hidden')) { this.st.builds = {}; return; } // switched on later → builds hidden at that moment are reported
    type B = { k: string; gone: string; title?: { ru?: string; hy?: string; en?: string }; parts?: Record<string, number> };
    const [r] = await this.ds.query(`SELECT data->'builds' AS b, COALESCE(data->'hide', '[]') ? 'build' AS off FROM site_blocks WHERE key = 'home'`);
    const items: B[] = r && !r.off && r.b?.mode === 'manual' && Array.isArray(r.b.items) ? r.b.items : [];
    const prev = this.st.builds || {}, next: Record<string, number> = {};
    const fresh: { key: string; line: string }[] = [];
    let shown = 0, unknown = 0, stock = false;
    for (const [i, b] of items.entries()) {
      const parts = b.parts || {}, key = JSON.stringify([b.k, b.gone, parts]);
      const c = (await webCheck(parts, { k: b.k, gone: b.gone }).catch(() => null))?.site;
      if (!c) { unknown++; if (key in prev) next[key] = prev[key]; continue; } // site or API doesn't answer: nothing is known about the build
      if (c.shown) { shown++; continue; }
      if (key in next) continue; // the same build twice
      next[key] = prev[key] ?? 0;
      if (prev[key] !== 0) continue;
      const name = b.title?.ru || b.title?.hy || b.title?.en || { office: 'Офисный', gamer: 'Игровой', pro: 'Ультра' }[b.k] || b.k;
      let why = c.why === 'missing' ? `не выбрано: ${c.roles.map((x) => ROLE_NAMES[x] || x).join(', ')}`
        : `детали несовместимы: ${c.issues.map((x) => `${x.ru}${x.arg ? ` (${x.arg})` : ''}`).join('; ')}`;
      if (c.why === 'gone' || c.why === 'noswap') {
        stock = true;
        const p: { id: number; code: number; name: string; qty: number }[] = await this.ds.query(
          `SELECT id, external_id AS code, name, quantity::float AS qty FROM products WHERE external_id = ANY($1::int[]) AND deleted_at IS NULL`, [c.roles.map((x) => parts[x])]);
        why = c.roles.map((x) => {
          const q = p.find((y) => Number(y.code) === parts[x]);
          return `${ROLE_NAMES[x] || x} ${q ? `<a href="${site()}/admin/products/${q.id}">#${q.code}</a> ${esc(q.name.slice(0, 70))}` : `#${parts[x]}`} — ${!q || q.qty <= 0 ? 'нет в наличии' : 'не продаётся на сайте'}`;
        }).join('\n   ') + (c.why === 'noswap' ? '\n   подходящей замены в наличии нет' : '');
      } else why = esc(why);
      fresh.push({ key, line: `• <b>№${i + 1} «${esc(name)}»</b>\n   ${why}` });
    }
    if (fresh.length) {
      const L = [fresh.length === 1 ? '🖥 <b>Готовая сборка скрыта с главной страницы</b>' : `🖥 <b>Готовые сборки скрыты с главной страницы: ${fresh.length}</b>`, '', ...fresh.map((x) => x.line), ''];
      if (!shown && !unknown) L.push('Сейчас на главной не показывается ни одна сборка.');
      if (stock) L.push('Когда деталь снова будет в продаже, сборка вернётся сама. Или выберите другую деталь.');
      L.push(`<a href="${site()}/admin/home">Открыть «Готовые сборки»</a>`);
      if (await this.send('build_hidden', L.join('\n'), s)) for (const x of fresh) next[x.key] = 1;
    }
    this.st.builds = next;
  }

  private async orders(s: Settings) {
    const waiting: { id: number; number: string; total: number; at: string }[] = await this.ds.query(`
      SELECT id, number, total::float AS total, ordered_at AS at FROM customer_orders
      WHERE source = 'site' AND status = 'new' AND ordered_at < now() - interval '1 hour' AND ordered_at > now() - interval '3 days'`);
    const toldO = new Set(this.st.orders || []);
    const newO = waiting.filter((o) => !toldO.has(o.id));
    if (newO.length) {
      const text = `⏰ <b>Заказ ждёт больше часа</b> (статус «Новый»):\n` + newO.map((o) => `• <a href="${site()}/admin/orders/${o.id}">${esc(o.number)}</a> · ${fmt(o.total)} · ${dur(Date.now() - new Date(o.at).getTime())}`).join('\n');
      await this.send('order_waiting', text, s);
      for (const o of newO) toldO.add(o.id);
    }
    this.st.orders = [...toldO].slice(-200);

    const review: { id: number; number: string; total: number }[] = await this.ds.query(`
      SELECT id, number, total::float AS total FROM customer_orders WHERE source = 'site' AND pay_status = 'review'`);
    const toldP = new Set(this.st.pays || []);
    const newP = review.filter((o) => !toldP.has(o.id));
    if (newP.length) {
      await this.send('payment_review', `💳 <b>Онлайн-оплата требует проверки:</b>\n` + newP.map((o) => `• <a href="${site()}/admin/orders/${o.id}">${esc(o.number)}</a> · ${fmt(o.total)}`).join('\n'), s);
      for (const o of newP) toldP.add(o.id);
    }
    this.st.pays = [...toldP].slice(-200);
  }

  /** Dealers and companies that registered on the site themselves (not the led.am import, not "+ Добавить покупателя"). */
  private async registrations(s: Settings) {
    const [{ max }] = await this.ds.query(`SELECT COALESCE(MAX(id), 0)::bigint AS max FROM customers`);
    if (this.st.regId === undefined) { this.st.regId = Number(max); return; } // first run: old ones are not reported
    const rows: { id: number; type: string; name: string | null; tax: string | null }[] = await this.ds.query(`
      SELECT id, type, COALESCE(NULLIF(company, ''), NULLIF(law_name, '')) AS name, NULLIF(taxcode, '') AS tax FROM customers
      WHERE id > $1 AND id <= $2 AND source = 'site' AND type IN ('dealer', 'corporate') AND registered_at > now() - interval '3 days' ORDER BY id`, [this.st.regId, max]);
    if (rows.length) {
      const L = [rows.length === 1 ? '🏢 <b>Новая регистрация на сайте</b>' : `🏢 <b>Новые регистрации на сайте: ${rows.length}</b>`, ''];
      for (const r of rows.slice(0, 25)) L.push(`• ${r.type === 'dealer' ? 'Дилер' : 'Компания'}: <a href="${site()}/admin/customers/${r.id}">${esc((r.name || `#${r.id}`).slice(0, 100))}</a>${r.tax ? ` · ИНН ${esc(r.tax)}` : ''}`);
      if (rows.length > 25) L.push(`… и ещё ${rows.length - 25}`);
      L.push('', 'Тип клиент указал сам, телефон — в карточке клиента.');
      L.push('Регистрация ждёт вашего подтверждения: кнопка «Подтвердить» в карточке клиента.');
      if (rows.some((r) => r.type === 'corporate')) L.push('Компания получит статус «Серебро» после подтверждения.');
      if (!(await this.send('org_registered', L.join('\n'), s)) && this.on(s, 'org_registered')) return; // not delivered → try again next minute
    }
    this.st.regId = Number(max);
  }

  /** oa_auctions.told = what was reported. Not delivered → again next minute; switched off → not told later either. */
  private async auctions(s: Settings) {
    type A = { id: number; name: string; code: number | null; step: string; status: string | null; result: string | null; bids: number; price: number | null; start: number; site: number | null; told: string[];
      hold: string | null; offer: Date | null; short: Date | null; late: string | null; next: number | null; waits: boolean };
    const rows: A[] = await this.ds.query(`SELECT a.id, COALESCE(p.name, a.title) AS name, p.external_id AS code, a.step, a.status, a.result, a.bids, a.price, (a.terms->>'start')::float AS start, a.site_price AS site, a.told,
        a.hold, a.offer_since AS offer, a.short_since AS short, ${OA_WAITS} AS waits, (SELECT (n.terms->>'start')::float FROM oa_auctions n WHERE n.prev_id = a.id LIMIT 1) AS next,
        (SELECT c.code FROM oa_codes c WHERE c.lot_id = a.lot_id AND c.auction AND c.status = 'expired' ORDER BY c.created_at DESC LIMIT 1) AS late
      FROM oa_auctions a LEFT JOIN products p ON p.id = a.product_id WHERE a.step <> 'over' OR (a.own AND a.over_at > now() - interval '1 day') ORDER BY a.id`);
    const tell = async (event: string, title: (n: number) => string, mark: (a: A) => string | false | null, line: (a: A) => string, foot = '') => {
      const l = rows.filter((a) => { const k = mark(a); return k && !a.told.includes(k); });
      if (!l.length) return;
      const text = [`<b>${title(l.length)}</b>`, '', ...l.slice(0, 20).map((a) => `• <a href="${site()}/admin/onlineajurd/auctions/${a.id}">${esc(a.name.slice(0, 90))}</a>${a.code ? ` #${a.code}` : ''}\n   ${line(a)}`), l.length > 20 ? `… и ещё ${l.length - 20}` : '', foot].filter((x, i) => x || i === 1);
      if ((await this.send(event, text.join('\n'), s)) || !this.on(s, event)) for (const a of l) await this.ds.query(`UPDATE oa_auctions SET told = array_append(told, $2) WHERE id = $1`, [a.id, mark(a)]);
    };
    await tell('oa_bid', (n) => (n === 1 ? '🔨 Первая ставка на аукционе OnlineAjurd' : `🔨 Первые ставки на аукционах OnlineAjurd: ${n}`), (a) => a.status === 'active' && a.bids > 0 && 'bid', (a) => `${fmt(a.price || 0)}${a.site ? ` · цена на сайте ${fmt(a.site)}` : ''}`);
    const END: Record<string, string> = { nobids: 'ставок не было', unsold: 'никто не забрал товар', gone: 'снят: товар продан в магазине', blocked: 'заблокирован на OnlineAjurd', failed: 'не смог начаться' };
    await tell('oa_end', (n) => (n === 1 ? '🏁 Аукцион закончился без продажи' : `🏁 Аукционы закончились без продажи: ${n}`), (a) => a.step === 'over' && a.result! in END && 'end', (a) => `${END[a.result!]}${a.next ? `. Новый круг: от ${fmt(a.next)}` : ''}`);
    await tell('oa_decide', (n) => (n === 1 ? '❗ Аукцион ждёт вашего решения' : `❗ Аукционы ждут вашего решения: ${n}`),
      (a) => a.waits && (a.step === 'planned' ? (a.hold ? 'rejected' : 'stuck') : a.short && a.bids ? `short ${Number(a.short)}` : a.late ? `late ${a.late}` : `offer ${Number(a.offer)}`),
      (a) => (a.step === 'planned' ? (a.hold ? 'модератор OnlineAjurd не одобрил его' : 'не может начаться, причина на странице аукциона')
        : a.short && a.bids ? 'товара уже нет в Access, а ставки есть' : a.late ? 'победитель не пришёл вовремя: отметьте «Не пришёл» или «Выдан»' : 'победитель отказался или не пришёл: предложить следующему участнику?'));
  }

  private async logins(s: Settings) {
    const [{ max }] = await this.ds.query(`SELECT COALESCE(MAX(id), 0)::bigint AS max FROM login_log`);
    const first = this.st.loginId === undefined;
    const ips = (this.st.ips ||= Object.fromEntries((await this.ds.query(`SELECT subject_id AS uid, array_agg(DISTINCT ip) AS ips FROM login_log
      WHERE kind = 'admin' AND ok AND ip IS NOT NULL AND id <= $1 GROUP BY subject_id`, [this.st.loginId ?? max])).map((r: { uid: number; ips: string[] }) => [r.uid, r.ips])));
    if (first) { this.st.loginId = Number(max); return; }
    const rows: { id: string; ok: boolean; ip: string | null; country: string | null; uid: number; name: string; email: string; at: string }[] = await this.ds.query(`
      SELECT l.id, l.ok, l.ip, l.country, l.subject_id AS uid, u.name, u.email, l.at
      FROM login_log l JOIN admin_users u ON u.id = l.subject_id
      WHERE l.kind = 'admin' AND l.id > $1 ORDER BY l.id`, [this.st.loginId]);
    this.st.loginId = Number(max);
    for (const r of rows) {
      if (!r.ok || !r.ip) continue;
      const known = (ips[r.uid] ||= []), was = known.includes(r.ip);
      ips[r.uid] = [...known.filter((x) => x !== r.ip), r.ip].slice(-100);
      if (!was) await this.send('admin_login_new_ip', `🔐 Вход в админку с нового IP: <b>${esc(r.name || r.email)}</b> (${esc(r.email)})\nIP ${esc(r.ip)}${r.country ? ` · ${esc(r.country)}` : ''}\nЕсли это не вы — смените пароль в «Сотрудники».`, s);
    }
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM login_log WHERE kind = 'admin' AND NOT ok AND at > now() - interval '15 minutes'`);
    if (n >= 5 && this.on(s, 'admin_login_failed') && this.due('admin_login_failed', 60 * MIN)) {
      const who: { email: string; c: number; ips: string }[] = await this.ds.query(`
        SELECT COALESCE(u.email, 'неизвестный e-mail') AS email, COUNT(*)::int AS c, string_agg(DISTINCT COALESCE(l.ip, '?'), ', ') AS ips FROM login_log l LEFT JOIN admin_users u ON u.id = l.subject_id
        WHERE l.kind = 'admin' AND NOT l.ok AND l.at > now() - interval '15 minutes' GROUP BY u.email ORDER BY c DESC LIMIT 5`);
      const sent = await this.send('admin_login_failed', `🚨 <b>${n} неверных паролей в админку за 15 мин</b>\n` + who.map((w) => `• ${esc(w.email)}: ${w.c} (IP ${esc(w.ips)})`).join('\n'), s);
      if (!sent) delete this.st.last!.admin_login_failed; // not delivered → try again next minute
    }
  }

  /** Allow today's summary again (used when the time is moved later). */
  async resetDaily() {
    await this.loadState();
    if (this.st.daily === ymd()) { this.st.daily = undefined; await this.saveState(); }
  }

  async daily(s: Settings) {
    const [[o], [c], [n]] = await Promise.all([
      this.ds.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(total), 0)::float AS sum,
          COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
        FROM customer_orders WHERE source = 'site' AND (ordered_at AT TIME ZONE 'Asia/Yerevan')::date = (now() AT TIME ZONE 'Asia/Yerevan')::date - 1`),
      this.ds.query(`SELECT COUNT(*) FILTER (WHERE status = 'new')::int AS "new", COUNT(*) FILTER (WHERE status IN ('confirmed', 'shipped'))::int AS work
        FROM customer_orders WHERE source = 'site'`),
      this.ds.query(`SELECT
          COUNT(*) FILTER (WHERE p.quantity > 0 AND jsonb_array_length(COALESCE(p.images, '[]')) = 0)::int AS "noPhoto",
          COUNT(*) FILTER (WHERE p.quantity > 0 AND ${BASE_PRICE} = 0)::int AS "noPrice",
          COUNT(*) FILTER (WHERE p.quantity > 0 AND NOT EXISTS (SELECT 1 FROM product_site_categories x WHERE x.product_id = p.id))::int AS "noCat",
          (SELECT COUNT(*)::int FROM customers WHERE registered_at > now() - interval '1 day') AS reg,
          (SELECT COUNT(*)::int FROM product_photo_jobs j JOIN products x ON x.id = j.product_id WHERE j.status = 'review' AND x.quantity > 0 AND x.deleted_at IS NULL) AS "photoRev",
          (SELECT COUNT(*)::int FROM product_ai_categories a JOIN products x ON x.id = a.product_id WHERE a.status = 'pending' AND x.quantity > 0 AND x.deleted_at IS NULL) AS "catRev"
        FROM products p WHERE p.deleted_at IS NULL AND p.is_visible AND NOT p.discontinued`),
    ]);
    const [a] = await this.ds.query(`SELECT COUNT(*) FILTER (WHERE a.step = 'live' AND a.status = 'active')::int AS run, COUNT(*) FILTER (WHERE ${OA_WAITS})::int AS waits FROM oa_auctions a WHERE a.step <> 'over'`);
    const down = Object.keys(this.st.down || {}), copies = await this.backup.state();
    const L = [`📊 <b>Сводка за вчера</b>`, '',
      `🛒 Заказов: <b>${o.n}</b> на ${fmt(o.sum)}${o.cancelled ? ` (отменено ${o.cancelled})` : ''}`,
      `📥 Сейчас: новых ${c.new}, в работе ${c.work}`,
      `👤 Новых регистраций за сутки: ${n.reg}`,
      `🤖 Ждут подтверждения: фото AI ${n.photoRev} · категории AI ${n.catRev}`,
      `📦 В наличии без фото: ${n.noPhoto} · без цены: ${n.noPrice} · без категории: ${n.noCat}`,
      ...(a.run || a.waits ? [`🔨 Аукционы OnlineAjurd: идут ${a.run}${a.waits ? ` · ждут вашего решения ${a.waits}` : ''}`] : []),
      copies.problem ? '🔴 Нет свежей резервной копии' : copies.at ? `💾 Резервная копия: ${when(copies.at)}` : '💾 Резервной копии ещё нет',
      down.length ? `🔴 Не работает: ${down.join(', ')}` : '🟢 Все системы работают',
      '', `<a href="${site()}/admin/">Открыть админку</a>`];
    await this.send('daily', L.join('\n'), s);
  }

  async test(s: Settings) {
    if (!s.token || !s.chats?.length) throw new BadRequestException('Set the bot token and choose at least one chat');
    const out: { chat: string; ok: boolean; error?: string }[] = [];
    for (const c of s.chats) {
      try { await tg(s.token, 'sendMessage', { chat_id: c.id, text: '✅ LED Computers: проверка. Сюда будут приходить уведомления администратору.' }); out.push({ chat: c.title, ok: true }); }
      catch (e) { out.push({ chat: c.title, ok: false, error: String((e as Error).message) }); }
    }
    return out;
  }
  getMe(token: string) { return tg<{ username: string }>(token, 'getMe'); }
  async findChats(token: string): Promise<Chat[]> {
    type TgChat = { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string };
    const ups = await tg<{ message?: { chat: TgChat }; my_chat_member?: { chat: TgChat } }[]>(token, 'getUpdates', { limit: 100, allowed_updates: ['message', 'my_chat_member'] });
    const map = new Map<string, Chat>();
    for (const u of ups) {
      const c = u.message?.chat || u.my_chat_member?.chat;
      if (!c) continue;
      const title = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || (c.username ? `@${c.username}` : String(c.id));
      map.set(String(c.id), { id: String(c.id), title: `${title} (${c.type === 'private' ? 'личный чат' : 'группа'})` });
    }
    return [...map.values()];
  }
}

const hint = (t?: string) => (t ? `${t.slice(0, 4)}…${t.slice(-4)}` : '');

@Controller('admin/admin-alerts')
@UseGuards(JwtGuard)
export class AdminAlertsController {
  constructor(private svc: AdminAlertsService) {}

  private async view() {
    const s = await this.svc.settings();
    const orderToken = await this.svc.orderBotToken();
    return {
      hasToken: !!s.token, tokenHint: hint(s.token), botName: s.botName || '', enabled: !!s.enabled, chats: s.chats || [],
      sameAsOrders: !!s.token && s.token === orderToken, orderBot: !!orderToken,
      dailyAt: s.dailyAt || '09:00', events: EVENTS.map((e) => ({ ...e, value: s.events?.[e.key] ?? e.on })), lastError: this.svc.lastError,
    };
  }

  @Get()
  async get(@Req() req: { user?: AdminClaims }) { requireAdmin(req); return this.view(); }

  /** PUT { token? | useOrderBot?, enabled?, chats?, events? } */
  @Put()
  async put(@Body() b: { token?: string; useOrderBot?: boolean; enabled?: boolean; chats?: Chat[]; events?: Record<string, boolean>; dailyAt?: string }, @Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    const s = await this.svc.settings();
    let token = b?.token !== undefined ? String(b.token).trim() : undefined;
    if (b?.useOrderBot) {
      token = await this.svc.orderBotToken();
      if (!token) throw new BadRequestException('The order bot is not set up');
    }
    if (token !== undefined) {
      if (!token) { delete s.token; delete s.botName; s.enabled = false; s.chats = []; }
      else {
        if (!/^\d{5,15}:[\w-]{30,60}$/.test(token)) throw new BadRequestException('This does not look like a bot token (123456789:ABC…)');
        const me = await this.svc.getMe(token).catch((e) => { throw new BadRequestException(`Telegram: ${e.message}`); });
        s.token = token; s.botName = `@${me.username}`;
      }
    }
    if (b?.chats !== undefined) {
      s.chats = (Array.isArray(b.chats) ? b.chats : []).slice(0, 10)
        .map((c) => ({ id: String(c?.id ?? '').trim(), title: String(c?.title ?? '').trim().slice(0, 120) }))
        .filter((c) => /^-?\d{1,20}$/.test(c.id));
    }
    if (b?.events && typeof b.events === 'object') {
      s.events = { ...(s.events || {}) };
      for (const e of EVENTS) if (typeof b.events[e.key] === 'boolean') s.events[e.key] = b.events[e.key];
    }
    if (b?.dailyAt !== undefined) {
      if (!HM.test(String(b.dailyAt))) throw new BadRequestException('Time must be HH:MM');
      if (b.dailyAt !== (s.dailyAt || '09:00') && b.dailyAt > hmNow()) await this.svc.resetDaily(); // new time later today → today's summary may still come
      s.dailyAt = b.dailyAt;
    }
    if (b?.enabled !== undefined) s.enabled = !!b.enabled && !!s.token;
    await this.svc.save(s, req.user?.email ?? 'admin');
    await this.svc.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('settings', 'updated', 'admin_alerts', $1)`,
      [JSON.stringify({ bot: [null, s.botName || null], enabled: [null, !!s.enabled], chats: [null, (s.chats || []).map((c) => c.title)], events: [null, s.events || {}], by: [null, req.user?.email] })]);
    return this.view();
  }

  @Post('find-chats')
  async findChats(@Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    const s = await this.svc.settings();
    if (!s.token) throw new BadRequestException('Save the bot token first');
    try { return { chats: await this.svc.findChats(s.token) }; } catch (e) { throw new BadRequestException(`Telegram: ${(e as Error).message}`); }
  }

  @Post('test')
  async test(@Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    return { results: await this.svc.test(await this.svc.settings()) };
  }

  /** Sends the daily summary now (to check how it looks). */
  @Post('daily')
  async daily(@Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    const s = await this.svc.settings();
    if (!s.enabled || !s.token || !s.chats?.length) throw new BadRequestException('Turn the alerts on first');
    await this.svc.daily({ ...s, events: { ...(s.events || {}), daily: true } });
    return { ok: true };
  }
}
