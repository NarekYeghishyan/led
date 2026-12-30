/**
 * "Telegram" page, second part: alerts for the administrator only (backend admin-alerts.ts).
 * Own bot (or the order bot's token), own chats — a private chat with the owner — and an on/off switch per event.
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';

type Chat = { id: string; title: string };
type Ev = { key: string; group: string; ru: string; en: string; value: boolean };
interface S { hasToken: boolean; tokenHint: string; botName: string; enabled: boolean; chats: Chat[]; sameAsOrders: boolean; orderBot: boolean; events: Ev[]; dailyAt: string; lastError: { at: string; message: string } | null }

const TX = {
  title: ['Уведомления администратору', 'Administrator alerts'],
  intro: ['Отдельно от уведомлений о заказах: приходят только администратору (лучше в личный чат с ботом). Сбои сайта, синхронизации и базы, новые товары, не готовые к показу, регистрация дилеров и компаний, вход в админку с нового IP, ежедневная сводка. Каждое уведомление включается и выключается ниже.',
    'Separate from the order alerts: for the administrator only (best in a private chat with the bot). Site, sync and database failures, new products not ready for the site, dealer and company registrations, admin logins from a new IP, daily summary. Each alert can be switched on or off below.'],
  how: ['Напишите боту /start в личном чате (с телефона администратора), затем «Найти чаты».', 'Write /start to the bot in a private chat (from the administrator\'s phone), then "Find chats".'],
  token: ['Бот', 'Bot'], saveToken: ['Сохранить токен', 'Save token'], useOrder: ['Использовать бота заказов', 'Use the order bot'],
  same: ['тот же бот, что и для заказов', 'same bot as orders'], remove: ['Удалить бота', 'Remove bot'], removeQ: ['Удалить токен и выключить уведомления администратору?', 'Remove the token and turn admin alerts off?'],
  chats: ['Куда отправлять', 'Where to send'], find: ['Найти чаты', 'Find chats'], none: ['Чатов не найдено. Напишите боту /start и нажмите ещё раз.', 'No chats found. Write /start to the bot and press again.'],
  enabled: ['Уведомления включены', 'Alerts on'], events: ['Какие уведомления присылать', 'Which alerts to send'],
  catalog: ['Каталог', 'Catalog'], system: ['Работа системы', 'System'], orders: ['Заказы и оплата', 'Orders and payment'], auctions: ['Аукционы на OnlineAjurd', 'Auctions on OnlineAjurd'], customers: ['Покупатели', 'Customers'], security: ['Безопасность', 'Security'], report: ['Отчёты', 'Reports'],
  at: ['в', 'at'], tz: ['(время Еревана)', '(Yerevan time)'],
  all: ['Все', 'All'], noneBtn: ['Ни одного', 'None'],
  save: ['Сохранить', 'Save'], saved: ['Настройки сохранены', 'Settings saved'], test: ['Отправить проверку', 'Send test'], daily: ['Прислать сводку сейчас', 'Send summary now'],
  ok: ['сообщение отправлено', 'message sent'], lastErr: ['Последняя ошибка отправки', 'Last sending error'],
} as const;

export function AdminAlerts() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  const L = lang === 'ru' ? 0 : 1;
  const tx = (k: keyof typeof TX) => TX[k][L];
  const [s, setS] = useState<S | null>(null);
  const [token, setToken] = useState('');
  const [found, setFound] = useState<Chat[] | null>(null);
  const [sel, setSel] = useState<Chat[]>([]);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState('09:00');
  const [ev, setEv] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const take = (x: S) => { setS(x); setSel(x.chats); setOn(x.enabled); setAt(x.dailyAt || '09:00'); setEv(Object.fromEntries(x.events.map((e) => [e.key, e.value]))); };
  useEffect(() => { api<S>('/admin/admin-alerts').then(take).catch((e) => setErr(e.message)); }, []);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(''); setMsg('');
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const put = (body: Record<string, unknown>) => run(async () => { take(await api<S>('/admin/admin-alerts', { method: 'PUT', body: JSON.stringify(body) })); setMsg(`${tx('saved')} · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`); });
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 6000); return () => clearTimeout(t); }, [msg]);
  if (!s) return err ? <div className="error">{err}</div> : null;
  const options = [...sel, ...(found || []).filter((c) => !sel.some((x) => x.id === c.id))];
  const groups = ['catalog', 'system', 'orders', 'auctions', 'customers', 'security', 'report'] as const;
  const box = { padding: 16, marginBottom: 16, maxWidth: 900 };

  return (
    <>
      <h2 style={{ margin: '28px 0 12px' }}>{tx('title')}</h2>
      <section className="card" style={box}><p className="muted small" style={{ margin: 0 }}>{tx('intro')}</p></section>

      <section className="card" style={box}>
        <h3 style={{ marginTop: 0 }}>{tx('token')}</h3>
        {s.hasToken ? <p><b>{s.botName}</b> <span className="muted small">({s.tokenHint}{s.sameAsOrders ? ` · ${tx('same')}` : ''})</span></p> : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:AA…" autoComplete="off" style={{ flex: 1, minWidth: 260 }} />
          <button className="primary" disabled={busy || !token.trim()} onClick={() => put({ token: token.trim() }).then(() => setToken(''))}>{tx('saveToken')}</button>
          {s.orderBot && !s.sameAsOrders ? <button disabled={busy} onClick={() => put({ useOrderBot: true })}>{tx('useOrder')}</button> : null}
          {s.hasToken ? <button className="danger" disabled={busy} onClick={() => { if (confirm(tx('removeQ'))) put({ token: '' }); }}>{tx('remove')}</button> : null}
        </div>
      </section>

      {s.hasToken ? (
        <section className="card" style={box}>
          <h3 style={{ marginTop: 0 }}>{tx('chats')}</h3>
          <p className="muted small">{tx('how')}</p>
          <button disabled={busy} onClick={() => run(async () => { setFound((await api<{ chats: Chat[] }>('/admin/admin-alerts/find-chats', { method: 'POST' })).chats); })}>{tx('find')}</button>
          {found && !found.length ? <p className="muted small">{tx('none')}</p> : null}
          <div style={{ display: 'grid', gap: 6, margin: '12px 0' }}>
            {options.map((c) => (
              <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={sel.some((x) => x.id === c.id)} onChange={() => setSel(sel.some((x) => x.id === c.id) ? sel.filter((x) => x.id !== c.id) : [...sel, c])} />
                {c.title} <span className="muted small mono">{c.id}</span>
              </label>
            ))}
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 }}>
            <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /><b>{tx('enabled')}</b>
          </label>

          <h3>{tx('events')}</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            <button type="button" onClick={() => setEv(Object.fromEntries(s.events.map((e) => [e.key, true])))}>{tx('all')}</button>
            <button type="button" onClick={() => setEv(Object.fromEntries(s.events.map((e) => [e.key, false])))}>{tx('noneBtn')}</button>
          </div>
          {groups.map((g) => (
            <div key={g} style={{ marginBottom: 12, opacity: on ? 1 : 0.6 }}>
              <div className="muted small" style={{ textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 4 }}>{tx(g)}</div>
              {s.events.filter((e) => e.group === g).map((e) => (
                <label key={e.key} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0' }}>
                  <input type="checkbox" checked={!!ev[e.key]} onChange={(x) => setEv({ ...ev, [e.key]: x.target.checked })} style={{ marginTop: 3 }} />
                  <span>{L ? e.en : e.ru}</span>
                  {e.key === 'daily' ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 8 }}>
                      <span className="muted small">{tx('at')}</span>
                      <input type="time" value={at} step={300} onChange={(x) => setAt(x.target.value)} style={{ width: 110, padding: '4px 8px' }} />
                      <span className="muted small">{tx('tz')}</span>
                    </span>
                  ) : null}
                </label>
              ))}
            </div>
          ))}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="primary" disabled={busy} onClick={() => put({ chats: sel, enabled: on, events: ev, dailyAt: at })}>{tx('save')}</button>
            <button disabled={busy || !s.chats.length} onClick={() => run(async () => {
              const r = await api<{ results: { chat: string; ok: boolean; error?: string }[] }>('/admin/admin-alerts/test', { method: 'POST' });
              setMsg(r.results.map((x) => `${x.chat}: ${x.ok ? tx('ok') : x.error}`).join(' · '));
            })}>{tx('test')}</button>
            <button disabled={busy || !s.enabled} onClick={() => run(async () => { await api('/admin/admin-alerts/daily', { method: 'POST' }); setMsg(tx('ok')); })}>{tx('daily')}</button>
            {msg ? (
              <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 10,
                background: '#E8F7EE', color: '#137A3F', border: '1px solid #B7E4C7', fontWeight: 600, fontSize: 14, animation: 'aaIn .25s ease' }}>
                <span style={{ display: 'inline-grid', placeItems: 'center', width: 20, height: 20, borderRadius: '50%', background: '#1F9D55', color: '#fff', fontSize: 12 }}>✓</span>
                {msg}
              </span>
            ) : null}
            <style>{'@keyframes aaIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}'}</style>
          </div>
          {err ? <div className="error" style={{ marginTop: 8 }}>{err}</div> : null}
        </section>
      ) : err ? <div className="error">{err}</div> : null}
      {s.lastError ? <p className="muted small">{tx('lastErr')}: {new Date(s.lastError.at).toLocaleString()} — {s.lastError.message}</p> : null}
    </>
  );
}
