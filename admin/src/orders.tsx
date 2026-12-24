/**
 * Admin "Заказы" (/admin/orders, plan step 10; backend orders.ts): orders placed on the storefront (checkout and 1-click).
 * List with status tabs (opens on "new"; ?status=all = every status) and search (number, name, phone, e-mail, company); card with contact, delivery, payment, items
 * (link to the product card, current stock), history; status change with a note for the history, internal staff note.
 * Tab "Старые заказы led.am" (?src=legacy): orders imported from the old site, read-only (no status change).
 * A guest order can be put into a customer's account (order-link.tsx, super admin).
 * Online card payment (backend payments.ts): payment state tag in the list; on the card every payment attempt with the bank's codes,
 * "charge now" (blocked → charged; workers too) and "release / refund" (super admin), and the raw gateway log.
 */
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, isAdmin } from './api';
import { useI18n } from './i18n';
import { LinkCustomer, LinkedInfo, type LinkOrder } from './order-link';

type St = 'new' | 'confirmed' | 'shipped' | 'done' | 'cancelled' | 'received' | 'process' | 'resolved';
interface Row { id: number; number: string; source: 'site' | 'legacy'; status: St; kind: string; orderedAt: string; name: string | null; phone: string; company: string | null;
  total: number; shipping?: boolean; delivery: string | null; pay: string | null; payStatus: string | null; customerId: number | null; qty: number }
interface Payment { id: number; provider: 'egw' | 'idram'; gwOrder: string; trtype: string; amount: number; authAmount: number | null; currency: string; status: string; action: string | null;
  rc: string | null; approval: string | null; rrn: string | null; intRef: string | null; card: string | null; error: string | null; at: string; updatedAt: string;
  events: { at: string; kind: string; ok: boolean | null; mac: string | null; by: string | null; data: unknown }[] }
interface Order extends Row, Omit<LinkOrder, 'id' | 'number' | 'customerId'> {
  lang: string; updatedAt: string | null; customerName: string | null; email: string | null; customerType: string | null; tax: string | null;
  region: string | null; city: string | null; address: string | null; day: string | null; slot: string | null; comment: string | null; callMe: boolean;
  accountPhone?: string; // the profile's phone, only when it is not the one in the order
  staffNote: string | null; shop: string | null; paid: boolean; loyaltyTier?: string | null; loyaltyPct?: number | null; loyaltySaved?: number | null; dealer?: boolean;
  items: { code: number; article: string | null; name: string; price: number; qty: number; total: number; productId: number | null; stock: number | null; /** pieces other open orders hold; null = this order holds nothing */ other: number | null }[];
  history: { status: St; at: string; note: string | null; by: string | null }[];
  payments: Payment[]; payOn: boolean; payMsg?: string;
}

const TX = {
  title: ['Заказы', 'Orders'],
  note: ['Заказы с сайта: оформление и «купить в 1 клик». Цены — на момент заказа.',
    'Orders from the website: checkout and "buy in 1 click". Prices as at the time of the order.'],
  noteOld: ['Заказы со старого сайта led.am (перенесены из его базы). Только просмотр — статусы не меняются.',
    'Orders from the old led.am site (imported from its database). View only — statuses cannot be changed.'],
  src_site: ['С нового сайта', 'New site'], src_legacy: ['Старые заказы led.am', 'Old led.am orders'],
  s_received: ['Получен', 'Received'], s_process: ['В обработке', 'Processing'], s_resolved: ['Выполнен', 'Resolved'],
  p_arca_master: ['Карта ArCa / Master', 'Card ArCa / Master'], p_arca_virtual: ['Карта ArCa (онлайн)', 'Card ArCa (online)'], p_tt: ['TelCell', 'TelCell'],
  p_edram: ['Idram', 'Idram'], p_credit: ['Кредит / рассрочка', 'Credit'], paid: ['Оплачен', 'Paid'], shop: ['Магазин', 'Shop'],
  old_ship: ['Доставка', 'Delivery'], old_pick: ['Без доставки', 'No delivery'], readonly: ['Старый заказ led.am — только просмотр.', 'Old led.am order — view only.'],
  all: ['Все', 'All'], search: ['Номер, имя, телефон, e-mail, компания', 'Number, name, phone, e-mail, company'],
  num: ['Номер', 'Number'], date: ['Дата', 'Date'], client: ['Покупатель', 'Customer'], items: ['Шт.', 'Qty'], sum: ['Сумма', 'Total'],
  dl: ['Получение', 'Delivery'], pay: ['Оплата', 'Payment'], status: ['Статус', 'Status'], none: ['Заказов нет', 'No orders'], noneNew: ['Новых заказов нет', 'No new orders'],
  back: ['← Заказы', '← Orders'], contact: ['Контакт', 'Contact'], company: ['Компания', 'Company'], tax: ['ИНН', 'Tax code'],
  callHere: ['Указан в заказе — по этому заказу звоните сюда.', 'Given in the order — call this number about it.'],
  accPhone: ['Телефон профиля другой:', 'The profile has another phone:'],
  accPhoneH: ['Покупатель видит заказ в личном кабинете. Без входа статус открывается по номеру заказа и любому из двух телефонов.',
    'The customer sees the order in their account. Without logging in, the status opens with the order number and either of the two phones.'],
  account: ['Аккаунт', 'Account'], guest: ['гость (без входа)', 'guest (not logged in)'],
  address: ['Адрес', 'Address'], when: ['День и время', 'Day and time'],
  comment: ['Комментарий покупателя', 'Customer comment'], callMe: ['Просит перезвонить', 'Asks for a call back'], lang: ['Язык сайта', 'Site language'],
  product: ['Товар', 'Product'], code: ['Код', 'Code'], price: ['Цена', 'Price'], stock: ['Остаток', 'Stock'],
  other: ['в других заказах', 'in other orders'],
  otherH: ['Столько штук отложено для других заказов «Новый» и «Подтверждён»', 'Pieces held for other "New" and "Confirmed" orders'],
  holdH: ['Пока заказ «Новый» или «Подтверждён», его товары отложены: на сайте их больше никто не купит. Сначала проведите продажу в Access, потом поставьте «Отправлен» или «Выполнен». При «Отменён» товары сразу возвращаются в продажу.',
    'While the order is "New" or "Confirmed", its products are held: nobody else can buy them on the site. Enter the sale in Access first, then set "Shipped" or "Done". "Cancelled" puts the products back on sale at once.'],
  history: ['История', 'History'], change: ['Изменить статус', 'Change status'], noteH: ['Комментарий к смене (виден только в админке)', 'Note for the change (admin only)'],
  staff: ['Заметка менеджера (только для админки)', 'Staff note (admin only)'], save: ['Сохранить', 'Save'], saved: ['Сохранено', 'Saved'],
  kind_checkout: ['Оформление', 'Checkout'], kind_oneclick: ['1 клик', '1 click'],
  s_new: ['Новый', 'New'], s_confirmed: ['Подтверждён', 'Confirmed'], s_shipped: ['Отправлен / готов к выдаче', 'Shipped / ready'], s_done: ['Выполнен', 'Done'], s_cancelled: ['Отменён', 'Cancelled'],
  d_pick: ['Самовывоз', 'Pick-up'], d_cour: ['Курьер по Еревану', 'Courier, Yerevan'], d_reg: ['Доставка по Армении', 'Delivery in Armenia'],
  p_cash: ['Наличные', 'Cash'], p_card: ['Карта при получении', 'Card on receipt'], p_inst: ['Рассрочка', 'Instalments'], p_bank: ['Безнал (счёт)', 'Bank transfer'],
  shipNote: ['Стоимость доставки не рассчитана — сообщите покупателю по телефону.', 'Delivery cost is not calculated — tell the customer by phone.'],
  p_online: ['Картой онлайн', 'Card online'], p_idram: ['Idram', 'Idram'],
  ps_pending: ['ждёт оплаты', 'awaiting payment'], ps_authorized: ['заблокировано', 'blocked'], ps_paid: ['оплачен', 'paid'],
  ps_failed: ['не прошла', 'failed'], ps_review: ['проверить!', 'check!'], ps_reversed: ['возврат', 'reversed'],
  pp_started: ['начата', 'started'], pp_authorized: ['заблокировано', 'blocked'], pp_paid: ['оплачено', 'paid'], pp_declined: ['отклонено', 'declined'],
  pp_error: ['ошибка', 'error'], pp_reversed: ['отменено / возврат', 'reversed'],
  payH: ['Онлайн-оплата картой', 'Online card payment'], payHI: ['Оплата через Idram', 'Payment by Idram'],
  iRefund: ['Возврат по Idram делается вручную в кабинете продавца Idram — с сайта вернуть деньги нельзя.', 'Idram refunds are made by hand in the Idram merchant account — the site cannot return the money.'],
  hint_reviewI: ['Idram принял деньги, но сумма или счёт не совпали с заказом. Проверьте платёж в кабинете Idram.', 'Idram took the money, but the amount or the account does not match the order. Check the payment in the Idram merchant account.'],
  hint_pendingI: ['Покупатель ещё не оплатил (или Idram не ответил). Он может оплатить со страницы заказа; можно позвонить и предложить оплату при получении.',
    'Not paid yet (or no answer from Idram). The customer can pay from the order page; you may call and offer to pay on receipt.'],
  hint_paidI: ['Деньги получены через Idram.', 'The money was received through Idram.'],
  payOffI: ['Оплата через Idram сейчас выключена на сервере (нет IDRAM_ID / IDRAM_KEY в .env).', 'Idram payment is off on the server (no IDRAM_ID / IDRAM_KEY in .env).'],
  payNoneI: ['Покупатель ещё не переходил к оплате в Idram.', 'The customer has not gone to Idram yet.'],
  payLogI: ['Журнал обмена с Idram', 'Idram message log'], gwOrderI: ['Номер счёта (Idram)', 'Bill no. (Idram)'], rrnI: ['Транзакция Idram', 'Idram transaction'], cardI: ['Кошелёк покупателя', 'Payer wallet'],
  hint_pending: ['Покупатель ещё не оплатил (или банк не ответил). Он может оплатить со страницы заказа; можно позвонить и предложить оплату при получении.',
    'Not paid yet (or no answer from the bank). The customer can pay from the order page; you may call and offer to pay on receipt.'],
  hint_authorized: ['Деньги заблокированы на карте покупателя. Они спишутся сами, когда заказ станет «Отправлен» или «Выполнен»; при «Отменён» блокировка снимется. Блокировка действует ограниченное время (обычно до 7–30 дней — уточните в банке).',
    'The money is blocked on the customer\'s card. It is charged by itself when the order becomes "Shipped" or "Done"; "Cancelled" releases it. A block lasts a limited time (usually 7–30 days — ask the bank).'],
  hint_paid: ['Деньги списаны.', 'The money is charged.'],
  hint_failed: ['Оплата не прошла — деньги не списаны. Покупатель может попробовать ещё раз со страницы заказа.', 'The payment failed — no money taken. The customer can try again from the order page.'],
  hint_review: ['Банк одобрил оплату, но ответ не совпал с заказом (сумма, валюта или терминал). Проверьте в банке; при необходимости отмените оплату.',
    'The bank approved the payment, but its answer does not match the order (amount, currency or terminal). Check with the bank; reverse it if needed.'],
  hint_reversed: ['Оплата отменена: блокировка снята или деньги возвращены.', 'Payment reversed: the block is released or the money is refunded.'],
  payOff: ['Онлайн-оплата сейчас выключена на сервере (нет настроек банка EGW_* в .env) — кнопки списания и возврата не работают.',
    'Online payment is off on the server (no EGW_* bank settings in .env) — charge and refund buttons do not work.'],
  payNone: ['Покупатель ещё не открывал страницу оплаты банка.', 'The customer has not opened the bank\'s payment page yet.'],
  gwOrder: ['Номер в банке', 'Bank order no.'], rrn: ['RRN', 'RRN'], approval: ['Код авторизации', 'Approval code'], card: ['Карта', 'Card'],
  charge: ['Списать сейчас', 'Charge now'], release: ['Снять блокировку', 'Release block'], refund: ['Вернуть деньги', 'Refund'],
  chargeSure: ['Списать заблокированную сумму с карты покупателя?', 'Charge the blocked amount from the customer\'s card?'],
  releaseSure: ['Снять блокировку? Деньги вернутся покупателю, оплату нужно будет начать заново.', 'Release the block? The money goes back to the customer; they would have to pay again.'],
  refundSure: ['Вернуть всю сумму на карту покупателя? Это необратимо.', 'Refund the whole amount to the customer\'s card? This cannot be undone.'],
  payLog: ['Журнал обмена с банком', 'Gateway log'], done: ['Готово', 'Done'],
} as const;
const STS: St[] = ['new', 'confirmed', 'shipped', 'done', 'cancelled'];
const OLD_STS: St[] = ['received', 'process', 'resolved'];
const tone = (s: St) => (s === 'done' || s === 'resolved' ? 'ok' : s === 'cancelled' ? 'bad' : s === 'new' ? 'warn' : '');
const money = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n).toLocaleString('ru-RU')} ֏`);
const ptone = (s: string | null) => (s === 'paid' || s === 'authorized' ? 'ok' : s === 'failed' || s === 'review' || s === 'declined' || s === 'error' ? 'bad' : s === 'pending' || s === 'started' ? 'warn' : '');

function useTx() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  return (k: string) => (TX as Record<string, readonly [string, string]>)[k]?.[lang === 'ru' ? 0 : 1] ?? k;
}

export function OrdersPage() {
  const tx = useTx();
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') || '', page = Number(sp.get('page')) || 1, src = sp.get('src') === 'legacy' ? 'legacy' : '';
  const status = sp.get('status') || (src || q ? 'all' : 'new'); // the page opens on the new orders
  const [data, setData] = useState<{ items: Row[]; total: number; per: number; counts: Record<string, number>; legacyN: number } | null>(null);
  const [err, setErr] = useState('');
  const [qq, setQq] = useState(q);
  useEffect(() => {
    const load = () => api<typeof data>(`/admin/orders?src=${src}&status=${status === 'all' ? '' : status}&q=${encodeURIComponent(q)}&page=${page}`).then(setData).catch((e) => setErr(e.message));
    load();
    const id = setInterval(load, 60_000); // new orders show up without reloading
    return () => clearInterval(id);
  }, [src, status, q, page]);
  const go = (p: Record<string, string>) => setSp(Object.fromEntries(Object.entries({ src, status, q, ...p }).filter(([, v]) => v)));
  const all = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;
  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      {isAdmin() ? <div className="seg" style={{ marginBottom: 8 }}>
        <button type="button" className={!src ? 'on' : ''} onClick={() => go({ src: '', status: '', page: '' })}>{tx('src_site')}</button>
        <button type="button" className={src ? 'on' : ''} onClick={() => go({ src: 'legacy', status: '', page: '' })}>{tx('src_legacy')} {data?.legacyN ? `(${data.legacyN})` : ''}</button>
      </div> : null}
      <p className="muted small">{tx(src ? 'noteOld' : 'note')}</p>
      <div className="filters">
        <div className="seg">
          <button type="button" className={status === 'all' ? 'on' : ''} onClick={() => go({ status: 'all', page: '' })}>{tx('all')} {all ? `(${all})` : ''}</button>
          {(src ? OLD_STS : STS).map((s) => <button type="button" key={s} className={status === s ? 'on' : ''} onClick={() => go({ status: s, page: '' })}>
            {tx(`s_${s}`)} {data?.counts[s] ? `(${data.counts[s]})` : ''}</button>)}
        </div>
        {/* a search started on the "new" tab looks through all orders, or an older one would seem to be missing */}
        <form onSubmit={(e) => { e.preventDefault(); go({ q: qq.trim(), page: '', ...(status === 'new' && qq.trim() ? { status: 'all' } : {}) }); }}>
          <input type="search" placeholder={tx('search')} value={qq} onChange={(e) => setQq(e.target.value)} style={{ minWidth: 280 }} />
        </form>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="table-wrap responsive">
        <table>
          <thead><tr><th>{tx('num')}</th><th>{tx('date')}</th><th>{tx('client')}</th><th className="num">{tx('items')}</th><th className="num">{tx('sum')}</th>
            <th>{tx('dl')}</th><th>{tx('pay')}</th><th>{tx('status')}</th></tr></thead>
          <tbody>
            {data?.items.map((o) => (
              <tr key={o.id}>
                <td data-label={tx('num')} className="title"><Link to={`/orders/${o.id}`}>{o.number}</Link>{o.kind ? <div className="muted small">{tx(`kind_${o.kind}`)}</div> : null}</td>
                <td data-label={tx('date')} className="muted">{new Date(o.orderedAt).toLocaleString()}</td>
                <td data-label={tx('client')}>{o.customerId && isAdmin() ? <Link to={`/customers/${o.customerId}`}>{o.name || `#${o.customerId}`}</Link> : o.name || '—'}<div className="muted small">{[o.phone, o.company].filter(Boolean).join(' · ')}</div></td>
                <td data-label={tx('items')} className="num">{o.qty}</td>
                <td data-label={tx('sum')} className="num">{money(o.total)}</td>
                <td data-label={tx('dl')}>{o.delivery ? tx(`d_${o.delivery}`) : o.source === 'legacy' ? tx(o.shipping ? 'old_ship' : 'old_pick') : '—'}</td>
                <td data-label={tx('pay')}>{o.pay ? tx(`p_${o.pay}`) : '—'}{o.payStatus ? <div><span className={`tag ${ptone(o.payStatus)}`}>{tx(`ps_${o.payStatus}`)}</span></div> : null}</td>
                <td data-label={tx('status')}><span className={`tag ${tone(o.status)}`}>{tx(`s_${o.status}`)}</span></td>
              </tr>
            ))}
            {data && !data.items.length && <tr><td colSpan={8} className="empty">{tx(status === 'new' ? 'noneNew' : 'none')}</td></tr>}
          </tbody>
        </table>
      </div>
      {data && data.total > data.per && (
        <div className="pager">
          <button disabled={page <= 1} onClick={() => go({ page: String(page - 1) })}>‹</button>
          <span>{page} / {Math.ceil(data.total / data.per)}</span>
          <button disabled={page * data.per >= data.total} onClick={() => go({ page: String(page + 1) })}>›</button>
        </div>
      )}
    </>
  );
}

export function OrderPage() {
  const tx = useTx();
  const { id } = useParams();
  const [o, setO] = useState<Order | null>(null);
  const [err, setErr] = useState('');
  const [st, setSt] = useState<St>('new');
  const [note, setNote] = useState('');
  const [staff, setStaff] = useState('');
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const take = (x: Order) => { setO(x); setSt(x.status); setStaff(x.staffNote || ''); setNote(''); };
  useEffect(() => { api<Order>(`/admin/orders/${id}`).then(take).catch((e) => setErr(e.message)); }, [id]);
  if (!o) return err ? <div className="error">{err}</div> : <p className="muted">…</p>;
  const save = async (body: Record<string, string>) => {
    setBusy(true); setErr(''); setMsg('');
    try { const x = await api<Order>(`/admin/orders/${o.id}`, { method: 'PATCH', body: JSON.stringify(body) }); take(x); setMsg([tx('saved'), x.payMsg].filter(Boolean).join(' · ')); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const payOp = async (p: Payment, kind: 'complete' | 'reverse', sure: string) => {
    if (!confirm(tx(sure))) return;
    setBusy(true); setErr(''); setMsg('');
    try { await api(`/admin/orders/${o.id}/payments/${p.id}/${kind}`, { method: 'POST' }); setMsg(tx('done')); }
    catch (e) { setErr((e as Error).message); }
    try { take(await api<Order>(`/admin/orders/${o.id}`)); } catch { /* keep the old view */ }
    setBusy(false);
  };
  const byIdram = o.pay === 'idram';
  /** payment texts: the Idram variant (…I) where there is one */
  const px = (k: string) => tx(byIdram && `${k}I` in TX ? `${k}I` : k);
  const row = (k: string, v: React.ReactNode) => (v ? <><dt className="muted">{tx(k)}</dt><dd style={{ margin: 0 }}>{v}</dd></> : null);
  const dl = { display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 16px', margin: 0 } as const;
  return (
    <>
      <p><Link to={o.source === 'legacy' ? '/orders?src=legacy' : '/orders'}>{tx('back')}</Link></p>
      <header className="page-head">
        <h1>{o.number} <span className={`tag ${tone(o.status)}`}>{tx(`s_${o.status}`)}</span></h1>
        <span className="muted small">{o.kind ? `${tx(`kind_${o.kind}`)} · ` : ''}{new Date(o.orderedAt).toLocaleString()} · {money(o.total)}</span>
      </header>
      {err && <div className="error">{err}</div>}
      <div className="grid2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 16 }}>
        <section className="card" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>{tx('contact')}</h3>
          <dl style={dl}>
            {row('client', o.customerId && isAdmin() ? <Link to={`/customers/${o.customerId}`}>{o.name || `#${o.customerId}`}</Link> : o.name || '—')}
            {row('contact', <><a href={`tel:${o.phone}`}>{o.phone}</a>{o.email ? <> · <a href={`mailto:${o.email}`}>{o.email}</a></> : null}{o.accountPhone ? <span className="muted small" style={{ display: 'block' }}>{tx('callHere')}</span> : null}</>)}
            {row('company', o.company)}{row('tax', o.tax)}
            {row('account', o.customerId ? !isAdmin() ? (o.customerName || `#${o.customerId}`) : <><Link to={`/customers/${o.customerId}`}>{o.customerName || `#${o.customerId}`}</Link>{o.accountPhone ? <span className="muted small" style={{ display: 'block' }}>{tx('accPhone')} <a href={`tel:${o.accountPhone}`}>{o.accountPhone}</a>{o.source === 'site' ? `. ${tx('accPhoneH')}` : ''}</span> : null}<LinkedInfo order={o} onDone={setO} /></> : <span className="muted">{tx('guest')}</span>)}
            {row('callMe', o.callMe ? '✓' : '')}
            {row('lang', o.lang?.toUpperCase())}
          </dl>
          {!o.customerId && o.profiles ? <LinkCustomer key={o.id} order={o} onDone={setO} /> : null}
        </section>
        <section className="card" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>{tx('dl')}</h3>
          <dl style={dl}>
            {row('dl', o.delivery ? tx(`d_${o.delivery}`) : o.source === 'legacy' ? tx(o.shipping ? 'old_ship' : 'old_pick') : '—')}
            {row('shop', o.shop)}{row('paid', o.source === 'legacy' && o.paid ? '✓' : '')}
            {row('address', [o.region, o.city, o.address].filter(Boolean).join(', '))}
            {row('when', o.day ? `${new Date(o.day).toLocaleDateString()}${o.slot ? `, ${o.slot}` : ''}` : '')}
            {row('pay', o.pay ? <>{tx(`p_${o.pay}`)}{o.payStatus ? <> <span className={`tag ${ptone(o.payStatus)}`}>{tx(`ps_${o.payStatus}`)}</span></> : null}</> : '')}
            {row('comment', o.comment ? <span style={{ whiteSpace: 'pre-wrap' }}>{o.comment}</span> : '')}
          </dl>
          {o.delivery && o.delivery !== 'pick' ? <p className="muted small">{tx('shipNote')}</p> : null}
        </section>
      </div>

      {o.pay === 'online' || (byIdram && o.payStatus) || o.payments?.length ? (
        <section className="card" style={{ padding: 16, marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>{px('payH')} {o.payStatus ? <span className={`tag ${ptone(o.payStatus)}`}>{tx(`ps_${o.payStatus}`)}</span> : null}</h3>
          {o.payStatus ? <p className="muted small" style={{ marginTop: 0 }}>{px(`hint_${o.payStatus}`)}</p> : null}
          {!o.payOn ? <p className="small" style={{ color: 'var(--bad)' }}>{px('payOff')}</p> : null}
          {byIdram && o.payments.some((p) => p.status === 'paid' || p.rrn) ? <p className="muted small">{tx('iRefund')}</p> : null}
          {o.payments.length ? (
            <div className="table-wrap responsive">
              <table>
                <thead><tr><th>{px('gwOrder')}</th><th>{tx('date')}</th><th>{tx('status')}</th><th className="num">{tx('sum')}</th><th>{px('rrn')}</th>
                  {byIdram ? null : <th>{tx('approval')}</th>}<th>{px('card')}</th><th /></tr></thead>
                <tbody>
                  {o.payments.map((p) => (
                    <tr key={p.id}>
                      <td data-label={px('gwOrder')} className="mono">{p.gwOrder}</td>
                      <td data-label={tx('date')} className="muted">{new Date(p.at).toLocaleString()}</td>
                      <td data-label={tx('status')}><span className={`tag ${ptone(p.status)}`}>{tx(`pp_${p.status}`)}</span>
                        {p.error ? <div className="small" style={{ color: 'var(--bad)', maxWidth: 360 }}>{p.error}</div> : null}</td>
                      <td data-label={tx('sum')} className="num">{money(p.authAmount ?? p.amount)}</td>
                      <td data-label={px('rrn')} className="mono">{p.rrn || '—'}</td>
                      {byIdram ? null : <td data-label={tx('approval')} className="mono">{p.approval || '—'}</td>}
                      <td data-label={px('card')} className="mono">{p.card || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {o.payOn && p.provider !== 'idram' && p.status === 'authorized' ? <button className="primary" disabled={busy} onClick={() => payOp(p, 'complete', 'chargeSure')}>{tx('charge')}</button> : null}{' '}
                        {o.payOn && p.provider !== 'idram' && isAdmin() && (p.status === 'authorized' || p.status === 'paid' || (p.status === 'error' && p.intRef)) ?
                          <button className="danger" disabled={busy} onClick={() => payOp(p, 'reverse', p.status === 'paid' ? 'refundSure' : 'releaseSure')}>
                            {tx(p.status === 'paid' ? 'refund' : 'release')}</button> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted small">{px('payNone')}</p>}
          {o.payments.some((p) => p.events.length) ? (
            <details style={{ marginTop: 10 }}><summary className="small">{px('payLog')}</summary>
              {o.payments.map((p) => p.events.map((e, i) => (
                <div key={`${p.id}-${i}`} className="small" style={{ borderTop: '1px solid var(--line)', padding: '6px 0' }}>
                  <b>{p.gwOrder}</b> · {new Date(e.at).toLocaleString()} · {e.kind}{e.ok === true ? ' ✓' : e.ok === false ? ' ✗' : ''}
                  {e.mac ? ` · ${p.provider === 'idram' ? 'EDP_CHECKSUM' : 'P_SIGN'} ${e.mac}` : ''}{e.by ? ` · ${e.by}` : ''}
                  <pre className="mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', margin: '4px 0 0', fontSize: 12 }}>{JSON.stringify(e.data)}</pre>
                </div>
              )))}
            </details>
          ) : null}
        </section>
      ) : null}

      <div className="table-wrap" style={{ marginTop: 16 }}>
        <table>
          <thead><tr><th>{tx('code')}</th><th>{tx('product')}</th><th className="num">{tx('price')}</th><th className="num">{tx('items')}</th><th className="num">{tx('sum')}</th><th className="num">{tx('stock')}</th></tr></thead>
          <tbody>
            {o.items.map((i, k) => (
              <tr key={k}>
                <td className="mono">{i.code ?? i.article ?? '—'}</td>
                <td>{i.productId && isAdmin() ? <Link to={`/products/${i.productId}`}>{i.name}</Link> : i.name}</td>
                <td className="num">{money(i.price)}</td><td className="num">{i.qty}</td><td className="num">{money(i.total)}</td>
                <td className="num">{i.stock == null ? '—' : <><span className={i.stock - (i.other || 0) < i.qty ? 'tag bad' : ''}>{i.stock}</span>{i.other ? <><br /><small className="muted" title={tx('otherH')}>{tx('other')}: {i.other}</small></> : null}</>}</td>
              </tr>
            ))}
            {o.dealer ? <tr><td colSpan={6} className="num muted">{document.documentElement.lang === 'en' ? 'confirmed dealer: Access dealer price 1 is already in the prices' : 'подтверждённый дилер: «Диллерская цена 1» уже в ценах'}</td></tr> : null}
            {o.loyaltyPct ? <tr><td colSpan={4} className="num muted">{o.loyaltyTier} −{o.loyaltyPct}% ({document.documentElement.lang === 'en' ? 'customer status, already in prices' : 'статус клиента, уже в ценах'})</td>
              <td className="num muted">−{money(o.loyaltySaved || 0)}</td><td /></tr> : null}
            <tr><td colSpan={4} className="num"><b>{tx('sum')}</b></td><td className="num"><b>{money(o.total)}</b></td><td /></tr>
          </tbody>
        </table>
      </div>

      {o.source === 'legacy' ? <p className="muted" style={{ marginTop: 16 }}>{tx('readonly')}</p> :
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 16, marginTop: 16 }}>
        <section className="card" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>{tx('change')}</h3>
          <div className="seg" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
            {STS.map((s) => <button type="button" key={s} className={st === s ? 'on' : ''} onClick={() => setSt(s)}>{tx(`s_${s}`)}</button>)}
          </div>
          {o.status === 'new' || o.status === 'confirmed' ? <p className="muted small" style={{ margin: '0 0 12px' }}>{tx('holdH')}</p> : null}
          <div className="ord-field">
            <span className="muted small">{tx('noteH')}</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            <div><button className="primary" disabled={busy || st === o.status} onClick={() => save({ status: st, note })}>{tx('save')}</button></div>
          </div>
          <div className="ord-field" style={{ borderTop: '1px solid var(--line)', paddingTop: 14, marginTop: 14 }}>
            <span className="muted small">{tx('staff')}</span>
            <textarea value={staff} onChange={(e) => setStaff(e.target.value)} rows={3} />
            <div><button className="primary" disabled={busy || staff === (o.staffNote || '')} onClick={() => save({ staffNote: staff })}>{tx('save')}</button></div>
          </div>
          {msg && <span className="muted small" style={{ marginLeft: 10 }}>{msg}</span>}
        </section>
        <section className="card" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>{tx('history')}</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {[...o.history].reverse().map((h, i) => (
              <li key={i} style={{ marginBottom: 8 }}><span className={`tag ${tone(h.status)}`}>{tx(`s_${h.status}`)}</span>{' '}
                <span className="muted small">{new Date(h.at).toLocaleString()} · {h.by}</span>{h.note ? <div className="small">{h.note}</div> : null}</li>
            ))}
          </ul>
        </section>
      </div>}
    </>
  );
}
