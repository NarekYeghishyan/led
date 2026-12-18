/**
 * Login journal of a customer or a staff member: a button + a window with the last 6 months (at least the last 10 logins).
 * Data: GET /api/admin/login-log/:kind/:id (backend/src/login-log.ts).
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';

interface Row { id: string; at: string; ok: boolean; method: string | null; ip: string | null; country: string | null; ua: string | null; remember: boolean | null }
interface Data { items: Row[]; stats: { ok: number; failed: number; ips: number } }

const TX = {
  ru: {
    btn: 'Входы', title: 'Входы', of: 'Журнал входов', loading: 'Загрузка…', none: 'Входов пока нет. Журнал ведётся с 18.12.2026.',
    ok: 'Вход', fail: 'Неверный пароль', password: 'пароль', register: 'регистрация', reset: 'восстановление пароля',
    when: 'Когда', device: 'Устройство', where: 'IP / страна', how: 'Как', remember: 'запомнить', session: 'до закрытия браузера',
    stats: '{ok} входов и {failed} неудачных попыток за 6 месяцев, IP-адресов: {ips}', keep: 'Хранится 6 месяцев (последние 10 входов — всегда).',
    phone: 'телефон', tablet: 'планшет', pc: 'компьютер',
  },
  en: {
    btn: 'Logins', title: 'Logins', of: 'Login journal', loading: 'Loading…', none: 'No logins yet. The journal starts on 18.12.2026.',
    ok: 'Login', fail: 'Wrong password', password: 'password', register: 'registration', reset: 'password reset',
    when: 'When', device: 'Device', where: 'IP / country', how: 'How', remember: 'remember', session: 'until browser closes',
    stats: '{ok} logins and {failed} failed tries in 6 months, IP addresses: {ips}', keep: 'Kept for 6 months (the last 10 logins always).',
    phone: 'phone', tablet: 'tablet', pc: 'computer',
  },
};
type Tx = typeof TX.ru;

/** "Chrome 131 · Windows · computer" from a User-Agent string. */
export function device(ua: string | null, tx: Tx) {
  if (!ua) return '—';
  const b = /Edg\/(\d+)/.exec(ua) ? `Edge ${/Edg\/(\d+)/.exec(ua)![1]}`
    : /OPR\/(\d+)/.exec(ua) ? `Opera ${/OPR\/(\d+)/.exec(ua)![1]}`
    : /YaBrowser\/(\d+)/.exec(ua) ? `Yandex ${/YaBrowser\/(\d+)/.exec(ua)![1]}`
    : /SamsungBrowser\/(\d+)/.exec(ua) ? `Samsung ${/SamsungBrowser\/(\d+)/.exec(ua)![1]}`
    : /Firefox\/(\d+)/.exec(ua) ? `Firefox ${/Firefox\/(\d+)/.exec(ua)![1]}`
    : /CriOS\/(\d+)|Chrome\/(\d+)/.exec(ua) ? `Chrome ${(/CriOS\/(\d+)|Chrome\/(\d+)/.exec(ua)!.slice(1).find(Boolean))}`
    : /Version\/(\d+).*Safari/.exec(ua) ? `Safari ${/Version\/(\d+)/.exec(ua)![1]}` : ua.split(/[ /]/)[0];
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const kind = /iPad|Tablet/.test(ua) ? tx.tablet : /Mobi|iPhone|Android/.test(ua) ? tx.phone : tx.pc;
  return [b, os, kind].filter(Boolean).join(' · ');
}

const flag = (cc: string | null) => (cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) + ' ' + cc : '');

export function LoginLogButton({ kind, id, name, className = 'link-btn small' }: { kind: 'customer' | 'admin'; id: number; name: string; className?: string }) {
  const { lang } = useI18n();
  const tx = TX[lang === 'ru' ? 'ru' : 'en'];
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={className} onClick={() => setOpen(true)}>🕘 {tx.btn}</button>
    {open && <LoginLogModal kind={kind} id={id} name={name} onClose={() => setOpen(false)} />}
  </>;
}

function LoginLogModal({ kind, id, name, onClose }: { kind: 'customer' | 'admin'; id: number; name: string; onClose: () => void }) {
  const { lang } = useI18n();
  const tx = TX[lang === 'ru' ? 'ru' : 'en'];
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Data>(`/admin/login-log/${kind}/${id}`).then(setD, (e) => setErr((e as Error).message)); }, [kind, id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  const when = (s: string) => new Date(s).toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB', { timeZone: 'Asia/Yerevan', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fill = (s: string, v: Record<string, number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal card ll" role="dialog" aria-modal="true" aria-label={tx.of}>
        <div className="modal-head">
          <div><h2>{tx.of}</h2><div className="muted small">{name}</div></div>
          <button type="button" className="ghost close-x" aria-label="×" onClick={onClose}>×</button>
        </div>
        {err && <div className="error">{err}</div>}
        {!d && !err && <p className="muted">{tx.loading}</p>}
        {d && !d.items.length && <p className="muted">{tx.none}</p>}
        {d && !!d.items.length && <>
          <p className="muted small">{fill(tx.stats, d.stats)}</p>
          <ul className="ll-list">
            {d.items.map((r) => (
              <li key={r.id} className={r.ok ? '' : 'bad'}>
                <span className={`ll-dot ${r.ok ? 'ok' : 'bad'}`} aria-hidden="true" />
                <div className="ll-main">
                  <b>{when(r.at)}</b>
                  <span className={`tag ${r.ok ? 'ok' : 'bad'}`}>{r.ok ? tx.ok : tx.fail}</span>
                  {r.method && r.method !== 'password' && <span className="tag">{tx[r.method as 'register' | 'reset'] || r.method}</span>}
                  {r.ok && r.remember != null && <span className="muted small">{r.remember ? tx.remember : tx.session}</span>}
                </div>
                <div className="ll-sub muted small">
                  <span title={r.ua || ''}>{device(r.ua, tx)}</span>
                  <span className="mono">{[flag(r.country), r.ip].filter(Boolean).join(' · ') || '—'}</span>
                </div>
              </li>
            ))}
          </ul>
          <p className="muted small">{tx.keep}</p>
        </>}
      </div>
    </div>
  );
}
