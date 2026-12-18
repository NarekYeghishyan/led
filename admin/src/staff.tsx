/**
 * "Сотрудники" (/admin/staff, super admin only; backend staff.ts): admin accounts.
 * Super admin = everything; store worker = only "Заказы" (site orders: list, card, status, notes).
 * Disable / role or password change logs the person out within seconds.
 */
import { LoginLogButton } from './login-log';
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { api, me } from './api';
import { useI18n } from './i18n';

interface U { id: number; email: string; name: string | null; role: 'admin' | 'orders'; active: boolean; lastLoginAt: string | null; createdAt: string }

const TX = {
  title: ['Сотрудники', 'Staff'],
  note: ['Супер-админ видит и меняет всё. Сотрудник магазина видит только «Заказы» с сайта: список, карточку заказа, смену статуса и заметки (без покупателей, товаров, настроек и старых заказов led.am). Отключение, смена роли или пароля сразу выводят человека из админки.',
    'A super admin sees and changes everything. A store worker sees only website "Orders": the list, the order card, status changes and notes (no customers, products, settings or old led.am orders). Disabling, a role or password change logs the person out at once.'],
  add: ['Добавить сотрудника', 'Add a person'], email: ['E-mail (логин)', 'E-mail (login)'], name: ['Имя', 'Name'], pass: ['Пароль (мин. 8 символов)', 'Password (min. 8 characters)'],
  role: ['Роль', 'Role'], admin: ['Супер-админ', 'Super admin'], orders: ['Сотрудник магазина (только заказы)', 'Store worker (orders only)'],
  create: ['Добавить', 'Add'], created: ['Добавлен. Передайте человеку адрес /admin, e-mail и пароль.', 'Added. Give the person /admin, the e-mail and the password.'],
  status: ['Статус', 'Status'], on: ['Активен', 'Active'], off: ['Отключён', 'Disabled'], last: ['Последний вход', 'Last login'], never: ['не входил', 'never'],
  edit: ['Изменить', 'Edit'], save: ['Сохранить', 'Save'], cancel: ['Отмена', 'Cancel'], newPass: ['Новый пароль (пусто = не менять)', 'New password (empty = keep)'],
  disable: ['Отключить', 'Disable'], enable: ['Включить', 'Enable'], del: ['Удалить', 'Delete'], delQ: ['Удалить сотрудника {e}? Его вход перестанет работать.', 'Delete {e}? Their login will stop working.'],
  you: ['это вы', 'you'], gen: ['Придумать', 'Generate'],
} as const;

function useTx() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  return (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
}
const fld: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 };
const full: CSSProperties = { width: '100%', boxSizing: 'border-box' };
const genPass = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 55]).join('');

export function StaffPage() {
  const tx = useTx();
  const self = me()?.sub;
  const [list, setList] = useState<U[] | null>(null);
  const [err, setErr] = useState(''), [msg, setMsg] = useState('');
  const [f, setF] = useState({ email: '', name: '', password: '', role: 'orders' as U['role'] });
  const [ed, setEd] = useState<{ id: number; name: string; role: U['role']; password: string } | null>(null);
  const load = () => api<U[]>('/admin/users').then(setList).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setErr(''); setMsg('');
    try { await fn(); if (ok) setMsg(ok); await load(); return true; } catch (e) { setErr((e as Error).message); return false; }
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api('/admin/users', { method: 'POST', body: JSON.stringify(f) }), tx('created'))) setF({ email: '', name: '', password: '', role: 'orders' });
  };
  const patch = (id: number, body: Record<string, unknown>) => run(() => api(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }));

  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <p className="muted small" style={{ maxWidth: 900 }}>{tx('note')}</p>
      {err && <div className="error">{err}</div>}
      {msg && <div className="card" style={{ padding: 10, marginBottom: 12 }}>{msg}</div>}

      <form className="card" onSubmit={create} style={{ padding: 16, marginBottom: 16, maxWidth: 1100 }}>
        <h3 style={{ margin: '0 0 12px' }}>{tx('add')}</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12, alignItems: 'end' }}>
          <div style={fld}><span>{tx('email')}</span><input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} style={full} /></div>
          <div style={fld}><span>{tx('name')}</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} style={full} /></div>
          <div style={fld}><span>{tx('pass')}</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" style={{ ...full, flex: 1, minWidth: 0 }} />
              <button type="button" onClick={() => setF({ ...f, password: genPass() })}>{tx('gen')}</button>
            </div>
          </div>
          <div style={fld}><span>{tx('role')}</span>
            <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as U['role'] })} style={full}>
              <option value="orders">{tx('orders')}</option><option value="admin">{tx('admin')}</option>
            </select>
          </div>
        </div>
        <button className="primary" style={{ marginTop: 14 }}>{tx('create')}</button>
      </form>

      <div className="table-wrap responsive">
        <table>
          <thead><tr><th>{tx('name')}</th><th>{tx('email')}</th><th>{tx('role')}</th><th>{tx('status')}</th><th>{tx('last')}</th><th /></tr></thead>
          <tbody>
            {list?.map((u) => ed?.id === u.id ? (
              <tr key={u.id}>
                <td data-label={tx('name')}><input value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></td>
                <td data-label={tx('email')}>{u.email}</td>
                <td data-label={tx('role')}>
                  <select value={ed.role} disabled={u.id === self} onChange={(e) => setEd({ ...ed, role: e.target.value as U['role'] })}>
                    <option value="orders">{tx('orders')}</option><option value="admin">{tx('admin')}</option>
                  </select>
                </td>
                <td colSpan={2}><input placeholder={tx('newPass')} value={ed.password} onChange={(e) => setEd({ ...ed, password: e.target.value })} autoComplete="new-password" style={{ width: '100%' }} /></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="primary" onClick={async () => {
                    const body: Record<string, unknown> = { name: ed.name };
                    if (u.id !== self) body.role = ed.role;
                    if (ed.password) body.password = ed.password;
                    if (await patch(u.id, body)) setEd(null);
                  }}>{tx('save')}</button>{' '}
                  <button onClick={() => setEd(null)}>{tx('cancel')}</button>
                </td>
              </tr>
            ) : (
              <tr key={u.id} style={u.active ? undefined : { opacity: 0.55 }}>
                <td data-label={tx('name')} className="title">{u.name || '—'}{u.id === self ? <span className="muted small"> · {tx('you')}</span> : null}</td>
                <td data-label={tx('email')}>{u.email}</td>
                <td data-label={tx('role')}><span className={`tag ${u.role === 'admin' ? 'warn' : ''}`}>{tx(u.role)}</span></td>
                <td data-label={tx('status')}><span className={`tag ${u.active ? 'ok' : 'bad'}`}>{tx(u.active ? 'on' : 'off')}</span></td>
                <td data-label={tx('last')} className="muted">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : tx('never')}
                  <div><LoginLogButton kind="admin" id={u.id} name={u.name || u.email} /></div></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button onClick={() => setEd({ id: u.id, name: u.name || '', role: u.role, password: '' })}>{tx('edit')}</button>{' '}
                  {u.id !== self ? <>
                    <button onClick={() => patch(u.id, { active: !u.active })}>{tx(u.active ? 'disable' : 'enable')}</button>{' '}
                    <button className="danger" onClick={() => { if (confirm(tx('delQ').replace('{e}', u.email))) run(() => api(`/admin/users/${u.id}`, { method: 'DELETE' })); }}>{tx('del')}</button>
                  </> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
