/**
 * "Партнёры (API)" (/admin/partners, super admin only; backend partner-api.ts): logins of the partner sites that read our products through the
 * API of old led.am (api.led.am), when they last used it, and the state of the data they get.
 */
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { api } from './api';
import { useI18n } from './i18n';

interface P { id: number; login: string; name: string | null; active: boolean; requests: number; lastAt: string | null; lastIp: string | null; old: boolean }
interface D { data: { products: number; active: number; added: number }; last: { at: string; error?: string } | null; partners: P[] }

const RU = {
  title: 'Партнёры (API)',
  note: 'Сайты партнёров читают наши товары по адресу api.led.am: названия, категории, бренды, характеристики, фото, наличие (да / нет) и диллерскую цену 1 в долларах. Без логина и пароля API ничего не отдаёт. Данные обновляются каждые 5 минут. «Отключить» закрывает доступ сразу.',
  add: 'Добавить партнёра', login: 'Логин (латиницей)', name: 'Компания / сайт', pass: 'Пароль (мин. 10 символов)', gen: 'Придумать', create: 'Добавить',
  created: 'Добавлен. Скопируйте логин и пароль сейчас: пароль больше не будет показан.', last: 'Последний запрос', never: 'не было', count: 'Запросов', status: 'Статус', on: 'Активен', off: 'Отключён',
  edit: 'Изменить', save: 'Сохранить', cancel: 'Отмена', newPass: 'Новый пароль (пусто = не менять)', disable: 'Отключить', enable: 'Включить', del: 'Удалить',
  delQ: 'Удалить партнёра {e}? Его сайт перестанет получать товары.', offQ: 'Отключить {e}? Его сайт перестанет получать товары.', none: 'Партнёров пока нет.', old: 'со старого led.am',
  data: 'Партнёрам отдаётся: активных товаров {a}, всего в списке {n}, из них добавлено после старого сайта {k}.', empty: 'Данные старого led.am ещё не загружены: API отдаёт пустые списки.', upd: 'Обновлено', err: 'Ошибка обновления',
};
const EN: typeof RU = {
  title: 'Partners (API)',
  note: 'Partner sites read our products from api.led.am: names, categories, brands, specs, photos, availability (yes / no) and dealer price 1 in dollars. Without a login and password the API gives nothing. The data is refreshed every 5 minutes. "Disable" closes access at once.',
  add: 'Add a partner', login: 'Login (Latin letters)', name: 'Company / site', pass: 'Password (min. 10 characters)', gen: 'Generate', create: 'Add',
  created: 'Added. Copy the login and password now: the password will not be shown again.', last: 'Last request', never: 'never', count: 'Requests', status: 'Status', on: 'Active', off: 'Disabled',
  edit: 'Edit', save: 'Save', cancel: 'Cancel', newPass: 'New password (empty = keep)', disable: 'Disable', enable: 'Enable', del: 'Delete',
  delQ: 'Delete partner {e}? Their site will stop getting products.', offQ: 'Disable {e}? Their site will stop getting products.', none: 'No partners yet.', old: 'from old led.am',
  data: 'Partners get: {a} active products, {n} in the whole list, {k} of them added after the old site.', empty: 'The data of old led.am is not loaded yet: the API gives empty lists.', upd: 'Updated', err: 'Update failed',
};
const fld: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 };
const full: CSSProperties = { width: '100%', boxSizing: 'border-box' };
const genPass = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 55]).join('');
const when = (s: string) => new Date(s).toLocaleString('ru-RU', { timeZone: 'Asia/Yerevan' });

export function PartnersPage() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' }, tx = lang === 'ru' ? RU : EN;
  const [d, setD] = useState<D | null>(null), [err, setErr] = useState(''), [msg, setMsg] = useState('');
  const [f, setF] = useState({ login: '', name: '', password: '' });
  const [ed, setEd] = useState<{ id: number; name: string; password: string } | null>(null);
  const load = () => api<D>('/admin/partners').then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<unknown>, ok = '') => {
    setErr(''); setMsg('');
    try { await fn(); setMsg(ok); await load(); return true; } catch (e) { setErr((e as Error).message); return false; }
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api('/admin/partners', { method: 'POST', body: JSON.stringify(f) }), `${tx.created} ${f.login} / ${f.password}`)) setF({ login: '', name: '', password: '' });
  };
  const patch = (id: number, body: Record<string, unknown>) => run(() => api(`/admin/partners/${id}`, { method: 'PATCH', body: JSON.stringify(body) }));

  return (
    <>
      <header className="page-head"><h1>{tx.title}</h1></header>
      <p className="muted small" style={{ maxWidth: 900 }}>{tx.note}</p>
      {err && <div className="error">{err}</div>}
      {msg && <div className="card" style={{ padding: 12, marginBottom: 12, overflowWrap: 'anywhere' }}>{msg}</div>}
      {d && <p className="small" style={{ maxWidth: 900 }}>
        {d.data.products ? tx.data.replace('{a}', String(d.data.active)).replace('{n}', String(d.data.products)).replace('{k}', String(d.data.added)) : tx.empty}
        {d.last ? <span className={d.last.error ? undefined : 'muted'} style={d.last.error ? { color: '#c53030' } : undefined}> {d.last.error ? `${tx.err}: ${d.last.error}` : `${tx.upd}: ${when(d.last.at)}`}</span> : null}
      </p>}

      <form className="card" onSubmit={create} style={{ padding: 16, marginBottom: 16, maxWidth: 1100 }}>
        <h3 style={{ margin: '0 0 12px' }}>{tx.add}</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(220px,100%),1fr))', gap: 12, alignItems: 'end' }}>
          <div style={fld}><span>{tx.login}</span><input required pattern="[a-zA-Z0-9._\-]{2,40}" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} autoComplete="off" style={full} /></div>
          <div style={fld}><span>{tx.name}</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} style={full} /></div>
          <div style={fld}><span>{tx.pass}</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input required minLength={10} maxLength={72} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" style={{ ...full, flex: 1, minWidth: 0 }} />
              <button type="button" onClick={() => setF({ ...f, password: genPass() })}>{tx.gen}</button>
            </div>
          </div>
        </div>
        <button className="primary" style={{ marginTop: 14 }}>{tx.create}</button>
      </form>

      {d && !d.partners.length && <p className="muted">{tx.none}</p>}
      {!!d?.partners.length && <div className="table-wrap responsive">
        <table>
          <thead><tr><th>{tx.login}</th><th>{tx.name}</th><th>{tx.status}</th><th>{tx.last}</th><th>{tx.count}</th><th /></tr></thead>
          <tbody>
            {d.partners.map((p) => ed?.id === p.id ? (
              <tr key={p.id}>
                <td className="title">{p.login}</td>
                <td data-label={tx.name}><input value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></td>
                <td colSpan={3}><input placeholder={tx.newPass} value={ed.password} onChange={(e) => setEd({ ...ed, password: e.target.value })} autoComplete="new-password" style={full} /></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="primary" onClick={async () => { if (await patch(p.id, { name: ed.name, ...(ed.password ? { password: ed.password } : {}) })) setEd(null); }}>{tx.save}</button>{' '}
                  <button onClick={() => setEd(null)}>{tx.cancel}</button>
                </td>
              </tr>
            ) : (
              <tr key={p.id} style={p.active ? undefined : { opacity: 0.55 }}>
                <td className="title">{p.login}{p.old ? <span className="muted small"> · {tx.old}</span> : null}</td>
                <td data-label={tx.name}>{p.name || '—'}</td>
                <td data-label={tx.status}><span className={`tag ${p.active ? 'ok' : 'bad'}`}>{p.active ? tx.on : tx.off}</span></td>
                <td data-label={tx.last} className="muted">{p.lastAt ? `${when(p.lastAt)} · ${p.lastIp || ''}` : tx.never}</td>
                <td data-label={tx.count}>{p.requests}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button onClick={() => setEd({ id: p.id, name: p.name || '', password: '' })}>{tx.edit}</button>{' '}
                  <button onClick={() => { if (!p.active || confirm(tx.offQ.replace('{e}', p.login))) void patch(p.id, { active: !p.active }); }}>{p.active ? tx.disable : tx.enable}</button>{' '}
                  <button className="danger" onClick={() => { if (confirm(tx.delQ.replace('{e}', p.login))) void run(() => api(`/admin/partners/${p.id}`, { method: 'DELETE' })); }}>{tx.del}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </>
  );
}
