/**
 * Telegram order alerts (super admin sets them up in the admin "Telegram" page).
 *  - Bot token (from @BotFather) and the chats to write to live in app_settings 'telegram' — private, never sent back whole
 *    (the admin sees only "1234…abcd" and the bot's name).
 *  - New site order → one message per chat: number, status, customer, delivery, payment, items, total, link to the admin card.
 *  - Status change (admin or store worker) → that message is edited to the new status + a short reply "A → B (who)".
 *  - Chats are found with getUpdates: add the bot to a group (or write /start to it), then "Find chats" in the admin.
 *    No webhook, no background polling.
 * Failures never break an order or a status change; the last error is shown in the admin page.
 */
import { BadRequestException, Body, Controller, Get, Injectable, Logger, Post, Put, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';

type Chat = { id: string; title: string };
type Settings = { token?: string; botName?: string; enabled?: boolean; chats?: Chat[] };

const ST: Record<string, [string, string]> = {
  new: ['🟡', 'Новый'], confirmed: ['🔵', 'Подтверждён'], shipped: ['🚚', 'Отправлен / готов к выдаче'], done: ['✅', 'Выполнен'], cancelled: ['❌', 'Отменён'],
};
const SHIP: Record<string, string> = { pick: 'Самовывоз', cour: 'Курьер по Еревану', reg: 'Доставка по Армении' };
const PAY: Record<string, string> = { cash: 'Наличные', card: 'Карта при получении', online: 'Картой онлайн', idram: 'Idram', inst: 'Рассрочка', bank: 'Безнал (счёт)' };
/** online payment state (payments.ts) */
const PST: Record<string, string> = { pending: '⏳ ждёт оплаты', authorized: '🔒 сумма заблокирована, спишется при отправке', paid: '✅ оплачено',
  failed: '⚠️ оплата не прошла', review: '🔎 банк одобрил, но ответ не совпал с заказом — проверьте в админке', reversed: '↩️ оплата отменена / возвращена' };
const PREPLY: Record<string, string> = { idram_paid: '✅ оплачено через Idram', idram_error: '⚠️ Idram принял деньги, но ответ не совпал с заказом — проверьте в админке',
  authorized: '🔒 оплачено картой онлайн — сумма заблокирована, спишется при отправке', paid: '✅ оплачено картой онлайн',
  declined: '⚠️ онлайн-оплата отклонена банком', error: '⚠️ ошибка онлайн-оплаты — проверьте в админке', reversed: '↩️ оплата отменена / деньги возвращены' };
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ֏`;
const when = (d: Date | string) => new Date(d).toLocaleString('ru-RU', { timeZone: 'Asia/Yerevan', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const site = () => process.env.SITE_URL || 'https://led.creativeweb.am';

async function tg<T = unknown>(token: string, method: string, body: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
  if (!j?.ok) throw new Error(j?.description || `Telegram HTTP ${r.status}`);
  return j.result as T;
}

@Injectable()
export class TelegramService {
  private log = new Logger('Telegram');
  lastError: { at: string; message: string } | null = null;
  constructor(@InjectDataSource() private ds: DataSource) {}

  async settings(): Promise<Settings> {
    const [r] = await this.ds.query(`SELECT data FROM app_settings WHERE key = 'telegram'`);
    return (r?.data as Settings) || {};
  }
  async save(s: Settings, by: string) {
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('telegram', $1, now(), $2)
      ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = now(), updated_by = $2`, [JSON.stringify(s), by]);
  }
  async logChange(changes: string) {
    await this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('settings', 'updated', 'telegram', $1)`, [changes]);
  }
  private fail(e: unknown) {
    const message = String((e as Error)?.message || e).replace(/bot\d+:[\w-]+/g, 'bot…'); // never log the token
    this.lastError = { at: new Date().toISOString(), message };
    this.log.warn(message);
  }

  private async order(id: number) {
    const [o] = await this.ds.query(`
      SELECT o.id, o.number, o.status, o.kind, o.ordered_at AS "orderedAt", o.contact_person AS name, o.contact_phone AS phone,
             o.contact_email AS email, o.company, o.tax_code AS tax, o.delivery, o.region, o.city, o.address, o.delivery_day AS day,
             o.delivery_slot AS slot, o.payment_type AS pay, o.pay_status AS "payStatus", o.comment, o.call_me AS "callMe", o.total::float AS total,
             COALESCE((SELECT json_agg(json_build_object('code', i.product_external_id, 'name', i.name, 'price', i.price::float, 'qty', i.qty) ORDER BY i.id)
               FROM customer_order_items i WHERE i.order_id = o.id), '[]') AS items
      FROM customer_orders o WHERE o.id = $1 AND o.source = 'site'`, [id]);
    return o as {
      id: number; number: string; status: string; kind: string; orderedAt: string; name: string | null; phone: string; email: string | null;
      company: string | null; tax: string | null; delivery: string | null; region: string | null; city: string | null; address: string | null;
      day: string | null; slot: string | null; pay: string | null; payStatus: string | null; comment: string | null; callMe: boolean; total: number;
      items: { code: number; name: string; price: number; qty: number }[];
    } | undefined;
  }

  private text(o: NonNullable<Awaited<ReturnType<TelegramService['order']>>>, changed?: { by: string; at: Date }) {
    const [ico, st] = ST[o.status] || ['•', o.status];
    const L: string[] = [];
    L.push(`🛒 <b>Заказ ${esc(o.number)}</b> · ${o.kind === 'oneclick' ? '1 клик' : 'оформление'} · ${when(o.orderedAt)}`);
    L.push(`${ico} Статус: <b>${esc(st)}</b>${changed ? ` <i>(${esc(changed.by)}, ${when(changed.at)})</i>` : ''}`);
    L.push('');
    L.push(`👤 ${esc(o.name || '—')} · ${esc(o.phone)}${o.email ? ` · ${esc(o.email)}` : ''}`);
    if (o.company) L.push(`🏢 ${esc(o.company)}${o.tax ? ` · ИНН ${esc(o.tax)}` : ''}`);
    if (o.delivery) {
      const addr = [o.region, o.city, o.address].filter(Boolean).join(', ');
      const day = o.day ? ` · ${new Date(o.day).toLocaleDateString('ru-RU', { timeZone: 'Asia/Yerevan' })}${o.slot ? ` ${o.slot}` : ''}` : '';
      L.push(`🚚 ${esc(SHIP[o.delivery] || o.delivery)}${addr && o.delivery !== 'pick' ? `: ${esc(addr)}` : ''}${day}`);
    }
    if (o.pay) L.push(`💳 ${esc(PAY[o.pay] || o.pay)}${o.payStatus ? ` · ${esc(PST[o.payStatus] || o.payStatus)}` : ''}`);
    if (o.comment) L.push(`💬 ${esc(o.comment)}`);
    if (o.callMe) L.push('📞 Просит перезвонить');
    L.push('');
    for (const i of o.items.slice(0, 30)) L.push(`${i.qty} × ${esc(i.name)} <code>${i.code}</code> — ${fmt(i.price * i.qty)}`);
    if (o.items.length > 30) L.push(`… ещё ${o.items.length - 30}`);
    L.push(`<b>Итого: ${fmt(o.total)}</b>`);
    L.push('');
    L.push(`<a href="${site()}/admin/orders/${o.id}">Открыть в админке</a>`);
    return L.join('\n').slice(0, 4000);
  }

  /** New order → message to every chosen chat. */
  async orderCreated(id: number) {
    try {
      const s = await this.settings();
      if (!s.enabled || !s.token || !s.chats?.length) return;
      const o = await this.order(id);
      if (!o) return;
      const text = this.text(o);
      for (const c of s.chats) {
        try {
          const m = await tg<{ message_id: number }>(s.token, 'sendMessage', { chat_id: c.id, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
          await this.ds.query(`INSERT INTO order_telegram (order_id, chat_id, message_id) VALUES ($1, $2, $3) ON CONFLICT (order_id, chat_id) DO UPDATE SET message_id = $3`, [id, c.id, m.message_id]);
        } catch (e) { this.fail(e); }
      }
    } catch (e) { this.fail(e); }
  }

  /** A pickup code was bought or won on OnlineAjurd (onlineajurd.ts). Who the buyer is stays over there: the shop's page on OnlineAjurd shows it. false = nobody got it. */
  marketSale(c: { title: string; amount: number; until: Date | null; article: number | null; auction?: boolean; place?: number | null }): Promise<boolean> {
    return this.staff([c.auction ? `🏆 <b>Аукцион на OnlineAjurd выигран</b>${(c.place ?? 1) > 1 ? ` (предложение приняло ${c.place}-е место)` : ''}` : `🛒 <b>Покупка на OnlineAjurd</b>`, esc(c.title), `💰 ${fmt(c.amount)}`, c.until ? `⏳ Покупатель может прийти до ${when(c.until)}` : '',
      `📦 Отложите товар${c.article ? `, код ${c.article}` : ''}. Код покупателя проверьте в кабинете магазина на OnlineAjurd или в админке: OnlineAjurd → «Выдача».`]);
  }
  /** Auctions have started there (onlineajurd-auctions.ts): one piece of each product has to stay in the store. */
  marketAuctions(l: { title: string; article: number | null; start: number; until: Date | null }[]): Promise<boolean> {
    return this.staff([l.length === 1 ? '🔨 <b>Начался аукцион на OnlineAjurd</b>' : `🔨 <b>Начались аукционы на OnlineAjurd: ${l.length}</b>`,
      ...l.slice(0, 20).map((x) => `${l.length > 1 ? '• ' : ''}${esc(x.title.slice(0, 120))}${x.article ? `, код ${x.article}` : ''} — от ${fmt(x.start)}${x.until ? `, до ${when(x.until)}` : ''}`), l.length > 20 ? `… и ещё ${l.length - 20}` : '',
      `📦 Отложите по одной штуке: победитель придёт за ней после окончания.`]);
  }
  /** To every staff chat. false = nobody got it. */
  private async staff(lines: string[]): Promise<boolean> {
    let sent = 0;
    try {
      const s = await this.settings();
      if (!s.enabled || !s.token || !s.chats?.length) return true;
      const text = lines.filter(Boolean).join('\n');
      for (const x of s.chats) await tg(s.token, 'sendMessage', { chat_id: x.id, text, parse_mode: 'HTML' }).then(() => sent++, (e) => this.fail(e));
    } catch (e) { this.fail(e); }
    return sent > 0;
  }

  /** Status changed → edit the order's message to the new status and reply under it. */
  async statusChanged(id: number, from: string, to: string, by: string, note: string) {
    await this.push(id, (o) => `${(ST[to] || ['•'])[0]} <b>${esc(o.number)}</b>: ${esc((ST[from] || [, from])[1])} → <b>${esc((ST[to] || [, to])[1])}</b>\n👤 ${esc(by)}${note ? `\n💬 ${esc(note)}` : ''}`, by);
  }

  /** Online payment changed (payments.ts) → the order's message shows it + a reply line. by = staff (charge / refund), none = the customer paid. */
  async paymentChanged(id: number, status: string, by?: string) {
    const line = (pay: string | null) => (status === 'paid' && by ? '✅ деньги списаны' : (pay === 'idram' && PREPLY[`idram_${status}`]) || PREPLY[status] || status);
    await this.push(id, (o) => `💳 <b>${esc(o.number)}</b>: ${esc(line(o.pay))}${by ? `\n👤 ${esc(by)}` : ''}`, by);
  }

  private async push(id: number, reply: (o: NonNullable<Awaited<ReturnType<TelegramService['order']>>>) => string, by?: string) {
    try {
      const s = await this.settings();
      if (!s.enabled || !s.token || !s.chats?.length) return;
      const o = await this.order(id);
      if (!o) return;
      const text = this.text(o, by ? { by, at: new Date() } : undefined);
      const sent: { chat_id: string; message_id: string }[] = await this.ds.query(`SELECT chat_id, message_id FROM order_telegram WHERE order_id = $1`, [id]);
      for (const c of s.chats) {
        const m = sent.find((x) => x.chat_id === c.id);
        try {
          if (m) await tg(s.token, 'editMessageText', { chat_id: c.id, message_id: Number(m.message_id), text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }).catch(() => null);
          await tg(s.token, 'sendMessage', { chat_id: c.id, text: reply(o), parse_mode: 'HTML',
            ...(m ? { reply_parameters: { message_id: Number(m.message_id), allow_sending_without_reply: true } } : {}) });
        } catch (e) { this.fail(e); }
      }
    } catch (e) { this.fail(e); }
  }

  async getMe(token: string) {
    return tg<{ username: string; first_name: string }>(token, 'getMe');
  }

  /** Chats that wrote to the bot or added it, from Telegram's pending updates (last 24 h). */
  async findChats(token: string): Promise<Chat[]> {
    type Upd = { message?: { chat: TgChat }; channel_post?: { chat: TgChat }; my_chat_member?: { chat: TgChat } };
    type TgChat = { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string };
    const ups = await tg<Upd[]>(token, 'getUpdates', { limit: 100, allowed_updates: ['message', 'channel_post', 'my_chat_member'] });
    const map = new Map<string, Chat>();
    for (const u of ups) {
      const c = u.message?.chat || u.channel_post?.chat || u.my_chat_member?.chat;
      if (!c) continue;
      const title = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || (c.username ? `@${c.username}` : String(c.id));
      map.set(String(c.id), { id: String(c.id), title: `${title} (${c.type === 'private' ? 'личный чат' : c.type === 'channel' ? 'канал' : 'группа'})` });
    }
    return [...map.values()];
  }

  async test(s: Settings) {
    if (!s.token || !s.chats?.length) throw new BadRequestException('Set the bot token and choose at least one chat');
    const out: { chat: string; ok: boolean; error?: string }[] = [];
    for (const c of s.chats) {
      try {
        await tg(s.token, 'sendMessage', { chat_id: c.id, text: '✅ LED Computers: проверка. Сюда будут приходить новые заказы и смена их статуса.' });
        out.push({ chat: c.title, ok: true });
      } catch (e) { out.push({ chat: c.title, ok: false, error: String((e as Error).message) }); }
    }
    return out;
  }
}

const hint = (t?: string) => (t ? `${t.slice(0, 4)}…${t.slice(-4)}` : '');

@Controller('admin/telegram')
@UseGuards(JwtGuard)
export class TelegramController {
  constructor(private tg: TelegramService) {}

  private async view() {
    const s = await this.tg.settings();
    return { hasToken: !!s.token, tokenHint: hint(s.token), botName: s.botName || '', enabled: !!s.enabled, chats: s.chats || [], lastError: this.tg.lastError };
  }

  @Get()
  async get(@Req() req: { user?: AdminClaims }) { requireAdmin(req); return this.view(); }

  /** PUT { token?, enabled?, chats? } — a new token is checked with getMe first; token '' removes it. */
  @Put()
  async put(@Body() b: { token?: string; enabled?: boolean; chats?: Chat[] }, @Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    const s = await this.tg.settings();
    if (b?.token !== undefined) {
      const token = String(b.token).trim();
      if (!token) { delete s.token; delete s.botName; s.enabled = false; s.chats = []; }
      else {
        if (!/^\d{5,15}:[\w-]{30,60}$/.test(token)) throw new BadRequestException('This does not look like a bot token (123456789:ABC…)');
        const me = await this.tg.getMe(token).catch((e) => { throw new BadRequestException(`Telegram: ${e.message}`); });
        s.token = token; s.botName = `@${me.username}`;
      }
    }
    if (b?.chats !== undefined) {
      s.chats = (Array.isArray(b.chats) ? b.chats : []).slice(0, 10)
        .map((c) => ({ id: String(c?.id ?? '').trim(), title: String(c?.title ?? '').trim().slice(0, 120) }))
        .filter((c) => /^-?\d{1,20}$/.test(c.id) || /^@\w{4,64}$/.test(c.id));
    }
    if (b?.enabled !== undefined) s.enabled = !!b.enabled && !!s.token;
    await this.tg.save(s, req.user?.email ?? 'admin');
    await this.tg.logChange(JSON.stringify({ bot: [null, s.botName || null], enabled: [null, !!s.enabled], chats: [null, (s.chats || []).map((c) => c.title)], by: [null, req.user?.email] }));
    return this.view();
  }

  @Post('find-chats')
  async findChats(@Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    const s = await this.tg.settings();
    if (!s.token) throw new BadRequestException('Save the bot token first');
    try { return { chats: await this.tg.findChats(s.token) }; } catch (e) { throw new BadRequestException(`Telegram: ${(e as Error).message}`); }
  }

  @Post('test')
  async test(@Req() req: { user?: AdminClaims }) {
    requireAdmin(req);
    return { results: await this.tg.test(await this.tg.settings()) };
  }
}
