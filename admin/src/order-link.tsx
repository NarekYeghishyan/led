/**
 * Guest order → customer profile (order card, super admin only; backend orders.ts linkCustomer / unlinkCustomer).
 * Shows the profiles with the order's phone or e-mail, or a search over all customers; asks once more before linking, because
 * the customer then sees this order (with its name, phone and address) in their account. Other guest orders of the same person can go along.
 * An order linked by hand can be unlinked; an order the customer placed while logged in can't.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Paged } from './api';
import { useI18n } from './i18n';

export interface LinkProfile { id: number; name: string | null; phone: string | null; email: string | null; company: string | null; blocked: boolean; orderCount: number;
  samePhone?: boolean; sameEmail?: boolean }
export interface LinkOrder { id: number; number: string; customerId: number | null; customerName: string | null; linkedBy?: string | null; linkedAt?: string | null;
  profiles?: LinkProfile[]; sameOrders?: { id: number; number: string; orderedAt: string; total: number; name: string | null }[] }

const TX = {
  title: ['Привязать к профилю покупателя', 'Link to a customer profile'],
  found: ['Есть профиль с этим телефоном или e-mail:', 'There is a profile with this phone or e-mail:'],
  none: ['Профиль с этим телефоном или e-mail не найден.', 'No profile with this phone or e-mail.'],
  other: ['Найти другого покупателя', 'Find another customer'], search: ['Имя, телефон, e-mail, компания или ID', 'Name, phone, e-mail, company or ID'],
  nothing: ['Ничего не найдено', 'Nothing found'], link: ['Привязать', 'Link'], cancel: ['Отмена', 'Cancel'],
  samePhone: ['тот же телефон', 'same phone'], sameEmail: ['тот же e-mail', 'same e-mail'], blocked: ['заблокирован', 'blocked'], orders: ['заказов', 'orders'],
  sure: ['Привязать заказ {n} к профилю', 'Link order {n} to the profile'],
  what: ['Заказ появится в личном кабинете этого покупателя вместе с именем, телефоном и адресом из заказа. Когда заказ «Выполнен», его сумма войдёт в покупки для статуса клиента. Цены в заказе не меняются.',
    'The order will appear in this customer\'s account with the name, phone and address from the order. Once it is "Done", its total counts towards the customer status. The prices in the order do not change.'],
  differ: ['Телефон и e-mail в заказе и в профиле разные. Проверьте, что это один и тот же человек.', 'The phone and e-mail of the order and the profile are different. Make sure it is the same person.'],
  others: ['Привязать и другие заказы без входа с этим же телефоном или e-mail:', 'Also link the other guest orders with the same phone or e-mail:'],
  byHand: ['привязан вручную', 'linked by hand'], unlink: ['Отвязать', 'Unlink'],
  unlinkSure: ['Отвязать заказ {n}? Он снова станет заказом без аккаунта и пропадёт из личного кабинета покупателя.', 'Unlink order {n}? It becomes a guest order again and disappears from the customer\'s account.'],
  taken: ['Этот заказ уже привязан к покупателю. Обновите страницу.', 'This order is already linked to a customer. Refresh the page.'],
} as const;

function useLx() {
  const { lang } = useI18n();
  return (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
}

/** "linked by hand 23.12.2026, Name · Unlink" after the account name */
export function LinkedInfo<T extends LinkOrder>({ order, onDone }: { order: T; onDone: (o: T) => void }) {
  const lx = useLx();
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  if (!order.linkedBy) return null;
  const undo = async () => {
    if (!confirm(lx('unlinkSure').replace('{n}', order.number))) return;
    setBusy(true); setErr('');
    try { onDone(await api<T>(`/admin/orders/${order.id}/customer`, { method: 'DELETE' })); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <span className="muted small" style={{ display: 'block' }}>{lx('byHand')} {order.linkedAt ? new Date(order.linkedAt).toLocaleDateString('ru-RU', { timeZone: 'Asia/Yerevan' }) : ''}, {order.linkedBy}{' '}
      <button type="button" className="ghost bad" disabled={busy} onClick={undo}>{lx('unlink')}</button>
      {err ? <span className="error" style={{ display: 'block' }}>{err}</span> : null}
    </span>
  );
}

export function LinkCustomer<T extends LinkOrder>({ order, onDone }: { order: T; onDone: (o: T) => void }) {
  const lx = useLx();
  const [pick, setPick] = useState<LinkProfile | null>(null);
  const [open, setOpen] = useState(false), [q, setQ] = useState('');
  const [found, setFound] = useState<LinkProfile[] | null>(null);
  const [withOthers, setWithOthers] = useState(true);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const same = order.profiles || [], others = order.sameOrders || [];
  useEffect(() => {
    const s = q.trim();
    setFound(null);
    if (!s) return;
    let live = true; // an older, slower answer never replaces a newer one
    const id = setTimeout(() => {
      api<Paged<LinkProfile>>(`/admin/customers?limit=8&search=${encodeURIComponent(s)}`)
        .then((r) => { if (live) { setFound(r.items); setErr(''); } }).catch((e) => { if (live) setErr((e as Error).message); });
    }, 300);
    return () => { live = false; clearTimeout(id); };
  }, [q]);

  const go = async () => {
    if (!pick) return;
    setBusy(true); setErr('');
    try {
      onDone(await api<T>(`/admin/orders/${order.id}/customer`, { method: 'POST',
        body: JSON.stringify({ customerId: pick.id, others: withOthers ? others.map((x) => x.id) : [] }) }));
    } catch (e) { const m = (e as Error).message; setErr(/already belongs/.test(m) ? lx('taken') : m); setBusy(false); }
  };

  const who = (p: LinkProfile) => {
    const m = same.find((x) => x.id === p.id);
    return (
      <div className="olk-who">
        <Link to={`/customers/${p.id}`} target="_blank">{p.name || p.company || `#${p.id}`}</Link>
        {m?.samePhone ? <span className="tag ok">{lx('samePhone')}</span> : null}{m?.sameEmail ? <span className="tag ok">{lx('sameEmail')}</span> : null}
        {p.blocked ? <span className="tag bad">{lx('blocked')}</span> : null}
        <div className="muted small">{[`#${p.id}`, p.phone, p.email, p.company !== p.name && p.company, `${lx('orders')}: ${p.orderCount}`].filter(Boolean).join(' · ')}</div>
      </div>
    );
  };
  const row = (p: LinkProfile) => <li key={p.id}>{who(p)}<button type="button" className="secondary" onClick={() => { setPick(p); setErr(''); }}>{lx('link')}</button></li>;

  if (pick) {
    return (
      <div className="olk">
        <b>{lx('sure').replace('{n}', order.number)}:</b>
        {who(pick)}
        {!same.some((x) => x.id === pick.id) ? <p className="olk-warn">{lx('differ')}</p> : null}
        <p className="muted small">{lx('what')}</p>
        {others.length ? <label className="olk-chk"><input type="checkbox" checked={withOthers} onChange={(e) => setWithOthers(e.target.checked)} />
          <span>{lx('others')} {others.map((x) => `${x.number}${x.name ? ` (${x.name})` : ''}`).join(', ')}</span></label> : null}
        {err ? <div className="error">{err}</div> : null}
        <div className="olk-btns"><button type="button" className="primary" disabled={busy} onClick={go}>{lx('link')}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => { setPick(null); setErr(''); }}>{lx('cancel')}</button></div>
      </div>
    );
  }
  return (
    <div className="olk">
      <b>{lx('title')}</b>
      <p className="muted small">{lx(same.length ? 'found' : 'none')}</p>
      {same.length ? <ul>{same.map(row)}</ul> : null}
      {open ? <>
        <input type="search" autoFocus value={q} placeholder={lx('search')} aria-label={lx('search')} onChange={(e) => setQ(e.target.value)} />
        {found ? found.length ? <ul>{found.map(row)}</ul> : <p className="muted small">{lx('nothing')}</p> : null}
      </> : <div><button type="button" className="secondary" onClick={() => setOpen(true)}>{lx('other')}</button></div>}
      {err ? <div className="error">{err}</div> : null}
    </div>
  );
}
