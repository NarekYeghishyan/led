/**
 * "Telegram" (/admin/telegram, super admin only; backend telegram.ts): order alerts to Telegram.
 * Steps: create a bot with @BotFather → paste its token → add the bot to the staff group (or write /start to it) →
 * "Find chats" → tick chats → turn on → "Send test". New orders arrive with their status; a status change edits the message.
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { AdminAlerts } from './admin-alerts';

type Chat = { id: string; title: string };
interface S { hasToken: boolean; tokenHint: string; botName: string; enabled: boolean; chats: Chat[]; lastError: { at: string; message: string } | null }

const TX = {
  title: ['Telegram: уведомления о заказах', 'Telegram: order alerts'],
  how: ['Как подключить', 'How to connect'],
  s1: ['В Telegram откройте @BotFather → /newbot → придумайте имя → скопируйте токен (вида 123456789:AA…).', 'In Telegram open @BotFather → /newbot → choose a name → copy the token (looks like 123456789:AA…).'],
  s2: ['Вставьте токен ниже и сохраните.', 'Paste the token below and save.'],
  s3: ['Добавьте бота в группу сотрудников (или напишите боту /start в личном чате), напишите там любое сообщение.', 'Add the bot to the staff group (or write /start to the bot in a private chat) and send any message there.'],
  s4: ['Нажмите «Найти чаты», отметьте нужные, включите уведомления и отправьте проверку.', 'Press "Find chats", tick the ones you need, turn alerts on and send a test.'],
  what: ['Что приходит: каждый новый заказ (номер, статус, покупатель, телефон, доставка, оплата, товары, сумма, ссылка в админку). При смене статуса сообщение обновляется и под ним появляется ответ «было → стало, кто изменил». В сообщениях есть имя и телефон покупателя — добавляйте бота только в чаты сотрудников.',
    'What arrives: every new order (number, status, customer, phone, delivery, payment, items, total, admin link). On a status change the message is updated and a reply "from → to, who" appears under it. Messages contain the customer\'s name and phone — add the bot only to staff chats.'],
  token: ['Токен бота', 'Bot token'], bot: ['Бот', 'Bot'], saveToken: ['Сохранить токен', 'Save token'], removeToken: ['Удалить бота', 'Remove bot'],
  removeQ: ['Удалить токен и выключить уведомления?', 'Remove the token and turn alerts off?'],
  chats: ['Чаты для уведомлений', 'Chats for alerts'], find: ['Найти чаты', 'Find chats'], none: ['Чатов не найдено. Добавьте бота в группу и напишите там сообщение, затем нажмите ещё раз.', 'No chats found. Add the bot to a group, write a message there, then press again.'],
  manual: ['или ID чата вручную', 'or chat ID by hand'], addId: ['Добавить', 'Add'],
  enabled: ['Уведомления включены', 'Alerts on'], save: ['Сохранить', 'Save'], saved: ['Сохранено', 'Saved'], test: ['Отправить проверку', 'Send test'],
  lastErr: ['Последняя ошибка отправки', 'Last sending error'], ok: ['отправлено', 'sent'],
} as const;

function useTx() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  return (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
}

export function TelegramPage() {
  const tx = useTx();
  const [s, setS] = useState<S | null>(null);
  const [token, setToken] = useState('');
  const [found, setFound] = useState<Chat[] | null>(null);
  const [sel, setSel] = useState<Chat[]>([]);
  const [on, setOn] = useState(false);
  const [manual, setManual] = useState('');
  const [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const take = (x: S) => { setS(x); setSel(x.chats); setOn(x.enabled); };
  useEffect(() => { api<S>('/admin/telegram').then(take).catch((e) => setErr(e.message)); }, []);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(''); setMsg('');
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const put = (body: Record<string, unknown>) => run(async () => { take(await api<S>('/admin/telegram', { method: 'PUT', body: JSON.stringify(body) })); setMsg(tx('saved')); });
  const toggle = (c: Chat) => setSel(sel.some((x) => x.id === c.id) ? sel.filter((x) => x.id !== c.id) : [...sel, c]);
  if (!s) return err ? <div className="error">{err}</div> : <p className="muted">…</p>;
  const options = [...sel, ...(found || []).filter((c) => !sel.some((x) => x.id === c.id))];

  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <section className="card" style={{ padding: 16, marginBottom: 16, maxWidth: 900 }}>
        <h3 style={{ marginTop: 0 }}>{tx('how')}</h3>
        <ol style={{ margin: '0 0 8px', paddingLeft: 20 }}><li>{tx('s1')}</li><li>{tx('s2')}</li><li>{tx('s3')}</li><li>{tx('s4')}</li></ol>
        <p className="muted small" style={{ margin: 0 }}>{tx('what')}</p>
      </section>
      {err && <div className="error">{err}</div>}
      {msg && <div className="card" style={{ padding: 10, marginBottom: 12 }}>{msg}</div>}

      <section className="card" style={{ padding: 16, marginBottom: 16, maxWidth: 900 }}>
        <h3 style={{ marginTop: 0 }}>{tx('token')}</h3>
        {s.hasToken ? <p>{tx('bot')}: <b>{s.botName}</b> <span className="muted small">({s.tokenHint})</span></p> : null}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:AA…" autoComplete="off" style={{ flex: 1, minWidth: 260 }} />
          <button className="primary" disabled={busy || !token.trim()} onClick={() => put({ token: token.trim() }).then(() => setToken(''))}>{tx('saveToken')}</button>
          {s.hasToken ? <button className="danger" disabled={busy} onClick={() => { if (confirm(tx('removeQ'))) put({ token: '' }); }}>{tx('removeToken')}</button> : null}
        </div>
      </section>

      {s.hasToken ? (
        <section className="card" style={{ padding: 16, marginBottom: 16, maxWidth: 900 }}>
          <h3 style={{ marginTop: 0 }}>{tx('chats')}</h3>
          <button disabled={busy} onClick={() => run(async () => { setFound((await api<{ chats: Chat[] }>('/admin/telegram/find-chats', { method: 'POST' })).chats); })}>{tx('find')}</button>
          {found && !found.length ? <p className="muted small">{tx('none')}</p> : null}
          <div style={{ display: 'grid', gap: 6, margin: '12px 0' }}>
            {options.map((c) => (
              <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={sel.some((x) => x.id === c.id)} onChange={() => toggle(c)} />{c.title} <span className="muted small mono">{c.id}</span>
              </label>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
            <span className="muted small">{tx('manual')}</span>
            <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="-1001234567890" style={{ width: 200 }} />
            <button type="button" disabled={!/^-?\d{3,20}$/.test(manual.trim())} onClick={() => { setSel([...sel, { id: manual.trim(), title: manual.trim() }]); setManual(''); }}>{tx('addId')}</button>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />{tx('enabled')}
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="primary" disabled={busy} onClick={() => put({ chats: sel, enabled: on })}>{tx('save')}</button>
            <button disabled={busy || !s.chats.length} onClick={() => run(async () => {
              const r = await api<{ results: { chat: string; ok: boolean; error?: string }[] }>('/admin/telegram/test', { method: 'POST' });
              setMsg(r.results.map((x) => `${x.chat}: ${x.ok ? tx('ok') : x.error}`).join(' · '));
            })}>{tx('test')}</button>
          </div>
        </section>
      ) : null}

      {s.lastError ? <p className="muted small">{tx('lastErr')}: {new Date(s.lastError.at).toLocaleString()} — {s.lastError.message}</p> : null}
      <AdminAlerts />
    </>
  );
}
