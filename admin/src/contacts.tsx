/**
 * "Контакты" (/admin/contacts, super admin; backend site-blocks.ts key 'contacts', site web/src/lib/contacts.ts):
 * phones, WhatsApp / Viber / Telegram, e-mails, address, hours, social links — one record used all over the site.
 * The /contacts page body itself is still edited in "Страницы сайта" (it is a text page).
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { useT } from './pages';

type L3 = { hy: string; ru: string; en: string };
interface Phone { num: string; main: boolean }
interface Contacts {
  phones: Phone[]; wa: string; vb: string; tg: string; email: string; service: string;
  address: L3; hours: L3; fb: string; ig: string; yt: string;
}
const LANGS = ['hy', 'ru', 'en'] as const;
const phoneOk = (s: string) => !s.trim() || (/^[+\d][\d\s()\-‑]*$/.test(s.trim()) && s.replace(/\D/g, '').length >= 6 && s.replace(/\D/g, '').length <= 15);
const intl = (num: string) => {
  const plus = num.trim().startsWith('+'); let d = num.replace(/\D/g, '');
  if (!plus && d.startsWith('00')) d = d.slice(2); else if (!plus && d.startsWith('0') && d.length === 9) d = '374' + d.slice(1); else if (!plus && d.length === 8) d = '374' + d;
  return d;
};

export function ContactsPage() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  const r = (ru: string, en: string) => (lang === 'ru' ? ru : en);
  const { fmt } = useT();
  const [f, setF] = useState<Contacts | null>(null);
  const [meta, setMeta] = useState<{ updatedAt: string | null; updatedBy: string | null }>({ updatedAt: null, updatedBy: null });
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  const load = () => api<{ data: Contacts; updatedAt: string | null; updatedBy: string | null }>('/admin/site-blocks/contacts')
    .then((x) => { setF(x.data); setMeta(x); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!msg) return; const id = setTimeout(() => setMsg(''), 6000); return () => clearTimeout(id); }, [msg]);
  if (!f) return err ? <div className="error">{err}</div> : <p className="muted">…</p>;

  const set = (x: Partial<Contacts>) => { setMsg(''); setF({ ...f, ...x }); };
  const setPhone = (i: number, x: Partial<Phone>) => set({ phones: f.phones.map((p, j) => (j === i ? { ...p, ...x } : p)) });
  const move = (i: number, d: number) => { const a = [...f.phones]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set({ phones: a }); };
  const tgName = f.tg.trim().replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//i, '').replace(/^@/, '').replace(/\/$/, '');
  const bad = [
    ...f.phones.filter((p) => !phoneOk(p.num)).map((p) => `${r('Телефон', 'Phone')} «${p.num}»`),
    ...(!f.phones.some((p) => p.num.trim()) ? [r('нужен хотя бы один телефон', 'at least one phone is needed')] : []),
    ...(!phoneOk(f.wa) ? ['WhatsApp'] : []), ...(!phoneOk(f.vb) ? ['Viber'] : []),
    ...(tgName && !/^[A-Za-z0-9_]{4,40}$/.test(tgName) ? ['Telegram'] : []),
    ...(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) ? ['E-mail'] : []),
    ...(f.service.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.service.trim()) ? [r('E-mail сервиса', 'Service e-mail')] : []),
    ...(['fb', 'ig', 'yt'] as const).filter((k) => f[k].trim() && !/^https:\/\//.test(f[k].trim())).map((k) => ({ fb: 'Facebook', ig: 'Instagram', yt: 'YouTube' })[k]),
  ];

  async function save() {
    if (!f) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await api('/admin/site-blocks/contacts', { method: 'PUT', body: JSON.stringify({ ...f, phones: f.phones.filter((p) => p.num.trim()), tg: tgName }) });
      await load();
      setMsg(r('Сохранено. Сайт обновится в течение минуты.', 'Saved. The site updates within a minute.'));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  const where = (s: string) => <p className="muted small" style={{ margin: '0 0 10px' }}>{r('Где на сайте: ', 'On the site: ')}{s}</p>;

  return (
    <>
      <header className="page-head"><h1>{r('Контакты', 'Contacts')}</h1></header>
      <p className="muted" style={{ maxWidth: 900 }}>{r(
        'Телефоны, мессенджеры, e-mail, адрес и часы работы — одно место для всего сайта. Под каждым полем написано, где оно показывается. Текст самой страницы /contacts (карточки, список отделов) меняется в «Страницы сайта» → Контакты.',
        'Phones, messengers, e-mail, address and hours — one place for the whole site. Each field says where it is shown. The text of the /contacts page itself is edited in "Site pages" → Contacts.')}</p>
      {meta.updatedAt && <p className="small muted">{r('Изменено', 'Changed')}: {fmt.date(meta.updatedAt)}{meta.updatedBy ? ` · ${meta.updatedBy}` : ''}</p>}
      <div className="grid2">
        <section className="card cu-form">
          <h2>{r('Телефоны', 'Phones')}</h2>
          {where(r('все — в меню телефона в верхней полосе. Первый = главный: плавающая кнопка «Позвонить», корзина, карточка товара («Заказать по телефону»), оформление заказа и отслеживание, сообщения об ошибках, Google (данные магазина). Отмеченные «в подвале» — подвал, блок «Остались вопросы?» на страницах помощи, лист печати конфигуратора.',
            'all of them — top bar phone menu. The first = main: floating "Call" button, cart, product page ("Order by phone"), checkout and tracking, error messages, Google store data. Ticked "footer" — footer, "Have a question?" box on help pages, configurator print sheet.'))}
          {f.phones.map((p, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
              <input style={{ flex: 1, minWidth: 0, borderColor: phoneOk(p.num) ? undefined : '#e5484d' }} value={p.num} placeholder="010 502-802" onChange={(e) => setPhone(i, { num: e.target.value })} />
              <label className="check" style={{ whiteSpace: 'nowrap' }}><input type="checkbox" checked={p.main} onChange={(e) => setPhone(i, { main: e.target.checked })} /> {r('в подвале', 'footer')}</label>
              {i === 0 && <span className="tag">{r('главный', 'main')}</span>}
              <button type="button" className="ghost" title="↑" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
              <button type="button" className="ghost" title="↓" onClick={() => move(i, 1)} disabled={i === f.phones.length - 1}>↓</button>
              <button type="button" className="ghost" title={r('Удалить', 'Delete')} onClick={() => set({ phones: f.phones.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          {f.phones.length < 8 && <button type="button" className="ghost" onClick={() => set({ phones: [...f.phones, { num: '', main: false }] })}>+ {r('телефон', 'phone')}</button>}
          <p className="muted small">{r('Пишите как обычно: 010 502-802 или +7 900 123-45-67. Ссылка для звонка (+374…) строится сама.', 'Type as usual: 010 502-802 or +7 900 123-45-67. The call link (+374…) is built automatically.')}</p>
        </section>

        <section className="card cu-form">
          <h2>{r('Мессенджеры', 'Messengers')}</h2>
          {where(r('меню телефона в верхней полосе, плавающая кнопка связи (справа внизу), значки в подвале. Пустое поле = кнопка не показывается.',
            'top bar phone menu, floating contact button (bottom right), footer icons. Empty = the button is hidden.'))}
          <label>WhatsApp ({r('номер', 'number')})<input value={f.wa} placeholder="099 502-802" onChange={(e) => set({ wa: e.target.value })} />
            {f.wa.trim() && phoneOk(f.wa) && <small className="muted">https://wa.me/{intl(f.wa)}</small>}</label>
          <label>Viber ({r('номер', 'number')})<input value={f.vb} placeholder="099 502-802" onChange={(e) => set({ vb: e.target.value })} />
            {f.vb.trim() && phoneOk(f.vb) && <small className="muted">viber://chat?number=+{intl(f.vb)}</small>}</label>
          <label>Telegram (@username {r('или ссылка t.me', 'or t.me link')})<input value={f.tg} placeholder="@ledcomputers" onChange={(e) => set({ tg: e.target.value })} />
            {tgName && <small className="muted">https://t.me/{tgName}</small>}</label>
        </section>

        <section className="card cu-form">
          <h2>{r('Адрес и часы работы', 'Address and hours')}</h2>
          {where(r('подвал, блок «Остались вопросы?», самовывоз в корзине, оформлении заказа и карточке товара, плитка «Шоурум» на главной и в /catalog, лист печати, тексты «в рабочее время».',
            'footer, "Have a question?" box, pick-up in cart / checkout / product page, "Showroom" tile on home and /catalog, print sheet, "during working hours" texts.'))}
          {LANGS.map((l) => <label key={'a' + l}>{r('Адрес', 'Address')} {l.toUpperCase()}<input maxLength={160} value={f.address[l]} onChange={(e) => set({ address: { ...f.address, [l]: e.target.value } })} /></label>)}
          {LANGS.map((l) => <label key={'h' + l}>{r('Часы работы', 'Hours')} {l.toUpperCase()}<input maxLength={160} value={f.hours[l]} onChange={(e) => set({ hours: { ...f.hours, [l]: e.target.value } })} /></label>)}
        </section>

        <section className="card cu-form">
          <h2>E-mail {r('и соцсети', 'and social')}</h2>
          {where(r('e-mail — подвал, лист печати; форма на странице контактов пишет на него (отдел «Сервисный центр» — на e-mail сервиса). Соцсети — значки в подвале, пусто = скрыто.',
            'e-mail — footer, print sheet; the contacts page form writes to it ("Service centre" department → service e-mail). Social — footer icons, empty = hidden.'))}
          <label>E-mail<input type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} /></label>
          <label>{r('E-mail сервисного центра', 'Service centre e-mail')}<input type="email" value={f.service} onChange={(e) => set({ service: e.target.value })} /></label>
          <label>Facebook<input value={f.fb} placeholder="https://www.facebook.com/…" onChange={(e) => set({ fb: e.target.value })} /></label>
          <label>Instagram<input value={f.ig} placeholder="https://www.instagram.com/…" onChange={(e) => set({ ig: e.target.value })} /></label>
          <label>YouTube<input value={f.yt} placeholder="https://www.youtube.com/…" onChange={(e) => set({ yt: e.target.value })} /></label>
        </section>
      </div>
      <div className="save-row">
        <button type="button" disabled={busy || bad.length > 0} onClick={save}>{busy ? r('Сохранение…', 'Saving…') : r('Сохранить', 'Save')}</button>
        {bad.length > 0 && <span className="save-note bad">⚠ {r('Проверьте', 'Check')}: {bad.join(', ')}</span>}
      </div>
      {msg && <span className="save-note ok" role="status" style={{ position: 'fixed', right: 24, bottom: 24, zIndex: 50 }} onClick={() => setMsg('')}>✓ {msg}</span>}
      {err && <span className="save-note bad" role="alert" style={{ position: 'fixed', right: 24, bottom: 24, zIndex: 50 }} onClick={() => setErr('')}>⚠ {err}</span>}
    </>
  );
}
