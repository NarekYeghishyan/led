/**
 * "Рассрочка" (/admin/credit, super admin; backend site-blocks.ts key 'credit'): monthly payment shown on the product page
 * and used by the home calculator. Same formula as web/src/lib/credit.ts (= old led.am) — keep both in step.
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { useT } from './pages';

type L3 = { hy: string; ru: string; en: string };
interface Credit { on: boolean; rate: number; months: number; min: number; round: 'up' | 'near'; sum: number; tip: L3 }
type Form = Omit<Credit, 'rate' | 'months' | 'min' | 'sum'> & { rate: string; months: string; min: string; sum: string };

const TX = {
  title: ['Рассрочка', 'Installments'],
  intro: ['Платёж в месяц в карточке товара и калькулятор на главной. Это примерный расчёт для покупателя, точные условия даёт банк. Сайт обновляется в течение минуты после сохранения.',
    'Monthly payment on the product page and the home page calculator. It is an estimate for the customer; the bank gives the exact terms. The site updates within a minute after saving.'],
  calc: ['Расчёт', 'Calculation'], on: ['Рассрочка доступна (карточка товара и оформление заказа)', 'Installments available (product page and checkout)'],
  rate: ['Процент в месяц, % (от полной цены)', 'Monthly rate, % (of the full price)'], months: ['Срок, месяцев (3–60)', 'Term, months (3–60)'],
  min: ['Минимальная цена товара / сумма заказа, ֏ (0 = без минимума)', 'Minimum product price / order total, ֏ (0 = no minimum)'],
  round: ['Округление до 100 ֏', 'Rounding to 100 ֏'], up: ['вверх (как на led.am)', 'up (as on led.am)'], near: ['до ближайшей сотни', 'to the nearest hundred'],
  check: ['Проверка', 'Check'], price: ['Цена товара, ֏', 'Product price, ֏'], pay: ['Платёж в месяц', 'Monthly payment'],
  total: ['Всего покупатель заплатит', 'The customer pays in total'], over: ['переплата', 'overpayment'],
  low: ['Цена ниже минимальной — платёж в карточке не показывается.', 'Below the minimum price — no payment is shown on the product page.'],
  offN: ['Рассрочка выключена: её нет ни в карточке товара, ни при оформлении заказа.', 'Installments are off: not shown on the product page or at checkout.'],
  formula: ['Формула: цена × (1 + процент × срок) ÷ срок', 'Formula: price × (1 + rate × term) ÷ term'],
  tip: ['Подсказка «i» в карточке товара', '"i" hint on the product page'],
  tipN: ['Пусто = стандартный текст (показан серым). Срок и слова «примерный расчёт» добавляются сами.', 'Empty = standard text (shown in grey). The term and "estimate" are added automatically.'],
  home: ['Калькулятор на главной', 'Home page calculator'],
  homeN: ['Процент, срок и округление — те же. Здесь только сумма, с которой он открывается; пусто = цена товара из слайдера. Скрыть сам блок: «Главная страница» → «Блоки страницы».',
    'Rate, term and rounding are the same. This is only the sum it starts with; empty = price of a slider product. To hide the block: "Home page" → "Page blocks".'],
  sum: ['Начальная сумма, ֏', 'Start sum, ֏'],
  save: ['Сохранить', 'Save'], saving: ['Сохранение…', 'Saving…'], saved: ['Сохранено', 'Saved'], last: ['Изменено', 'Changed'],
  bad: ['Проверьте поля: процент 0–10, срок 3–60 месяцев.', 'Check the fields: rate 0–10, term 3–60 months.'],
} as const;
const TIP: L3 = {
  hy: 'Ապառիկը ձևակերպվում է տեղում՝ միայն անձնագրով և սոցիալական քարտով։',
  ru: 'Кредит оформляется на месте, нужны только паспорт и социальная карта.',
  en: 'Arranged in store; only a passport and a social card are needed.',
};
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const toForm = (c: Credit): Form => ({ ...c, rate: String(c.rate), months: String(c.months), min: String(c.min), sum: c.sum ? String(c.sum) : '' });
function monthly(price: number, rate: number, months: number, round: 'up' | 'near') {
  const x = Math.round((price * (1 + (rate / 100) * months)) / months * 1e4) / 1e6;
  return (round === 'up' ? Math.ceil(x) : Math.round(x)) * 100;
}

export function CreditPage() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  const tx = (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
  const { fmt } = useT();
  const [f, setF] = useState<Form | null>(null);
  const [meta, setMeta] = useState<{ updatedAt: string | null; updatedBy: string | null }>({ updatedAt: null, updatedBy: null });
  const [price, setPrice] = useState('41500');
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  const load = () => api<{ data: Credit; updatedAt: string | null; updatedBy: string | null }>('/admin/site-blocks/credit')
    .then((r) => { setF(toForm(r.data)); setMeta(r); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (!f) return err ? <div className="error">{err}</div> : <p className="muted">…</p>;

  const set = (x: Partial<Form>) => { setMsg(''); setF({ ...f, ...x }); };
  const rate = num(f.rate), months = num(f.months);
  const ok = f.rate.trim() !== '' && rate >= 0 && rate <= 10 && Number.isInteger(months) && months >= 3 && months <= 60 && num(f.min) >= 0 && num(f.sum) >= 0;
  const p = num(price) || 0;
  const pay = ok && p > 0 ? monthly(p, rate, months, f.round) : 0;

  async function save() {
    if (!f) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await api('/admin/site-blocks/credit', { method: 'PUT', body: JSON.stringify({ ...f, rate, months, min: num(f.min), sum: num(f.sum) }) });
      await load();
      setMsg(tx('saved'));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <p className="muted" style={{ maxWidth: 900 }}>{tx('intro')}</p>
      {meta.updatedAt && <p className="small muted">{tx('last')}: {fmt.date(meta.updatedAt)}{meta.updatedBy ? ` · ${meta.updatedBy}` : ''}</p>}
      <div className="grid2">
        <section className="card cu-form">
          <h2>{tx('calc')}</h2>
          <label className="check"><input type="checkbox" checked={f.on} onChange={(e) => set({ on: e.target.checked })} /> {tx('on')}</label>
          <label>{tx('rate')}<input inputMode="decimal" value={f.rate} onChange={(e) => set({ rate: e.target.value.replace(/[^\d.,]/g, '') })} /></label>
          <label>{tx('months')}<input inputMode="numeric" value={f.months} onChange={(e) => set({ months: e.target.value.replace(/\D/g, '') })} /></label>
          <label>{tx('min')}<input inputMode="numeric" value={f.min} onChange={(e) => set({ min: e.target.value.replace(/\D/g, '') })} /></label>
          <label>{tx('round')}
            <select value={f.round} onChange={(e) => set({ round: e.target.value as 'up' | 'near' })}><option value="up">{tx('up')}</option><option value="near">{tx('near')}</option></select>
          </label>
        </section>
        <section className="card cu-form">
          <h2>{tx('check')}</h2>
          <label>{tx('price')}<input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))} /></label>
          {!ok ? <p className="error small">{tx('bad')}</p> : pay > 0 && (
            <div>
              <div className="muted small">{tx('pay')}</div>
              <div style={{ fontSize: 26, fontWeight: 700 }}>{fmt.num(pay, 0)} ֏</div>
              <div className="small">{tx('total')}: <b>{fmt.num(pay * months, 0)} ֏</b> ({tx('over')} {fmt.num(pay * months - p, 0)} ֏)</div>
              {!f.on ? <p className="small muted">{tx('offN')}</p> : p < num(f.min) && <p className="small muted">{tx('low')}</p>}
            </div>
          )}
          <p className="small muted">{tx('formula')}</p>
        </section>
        <section className="card cu-form">
          <h2>{tx('tip')}</h2>
          <p className="muted small">{tx('tipN')}</p>
          {(['hy', 'ru', 'en'] as const).map((l) => (
            <label key={l}>{l.toUpperCase()}<textarea rows={2} maxLength={300} value={f.tip[l]} placeholder={TIP[l]} onChange={(e) => set({ tip: { ...f.tip, [l]: e.target.value } })} /></label>
          ))}
        </section>
        <section className="card cu-form">
          <h2>{tx('home')}</h2>
          <p className="muted small">{tx('homeN')}</p>
          <label>{tx('sum')}<input inputMode="numeric" value={f.sum} placeholder="auto" onChange={(e) => set({ sum: e.target.value.replace(/\D/g, '') })} /></label>
        </section>
      </div>
      <div className="save-row">
        <button type="button" disabled={busy || !ok} onClick={save}>{busy ? tx('saving') : tx('save')}</button>
        {msg && <span className="save-note ok" role="status">✓ {msg}</span>}
        {err && <span className="save-note bad" role="alert">⚠ {err}</span>}
      </div>
    </>
  );
}
