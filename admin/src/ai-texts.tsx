/** Admin "AI тексты": bulk AI description / SEO fields for in-stock products without a description (backend ai-texts.ts). */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';

interface St { inStock: number; missing: number; ai: boolean;
  run: null | { total: number; done: number; failed: number; running: boolean; by: string; started: string; last: { id: number; name: string; ok: boolean; error?: string }[] } }
const TX = {
  title: ['AI тексты товаров', 'AI product texts'],
  note: ['AI пишет описание, SEO заголовок и SEO описание (HY · RU · EN) для товаров в наличии, у которых описания ещё нет, и сразу сохраняет. Заполненные тексты не трогаются. AI получает только название, бренд, артикул, характеристики и категорию — без цен. Проверить и поправить можно в карточке товара → «Данные сайта». ~10–30 с на товар.',
    'The AI writes description, SEO title and SEO description (HY · RU · EN) for in-stock products with no description yet and saves them. Existing texts are never touched. The AI gets only name, brand, part number, specs and category — no prices. Check and edit on the product card → "Website data". ~10–30 s per product.'],
  inStock: ['В наличии', 'In stock'], missing: ['Без описания', 'No description'],
  count: ['Сколько товаров', 'How many products'], start: ['Запустить', 'Start'], stop: ['Остановить', 'Stop'],
  progress: ['Готово', 'Done'], failed: ['ошибок', 'failed'], noKey: ['На сервере нет OPENAI_API_KEY', 'OPENAI_API_KEY is not set on the server'],
} as const;

export function AiTextsPage() {
  const { lang } = useI18n();
  const tx = (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
  const [s, setS] = useState<St | null>(null);
  const [n, setN] = useState('20');
  const [err, setErr] = useState('');
  const load = () => api<St>('/admin/ai-texts').then(setS).catch((e) => setErr(e.message));
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, []);
  const act = async (path: string, body?: unknown) => {
    setErr('');
    try { await api(`/admin/ai-texts/${path}`, { method: 'POST', body: JSON.stringify(body || {}) }); load(); } catch (e) { setErr((e as Error).message); }
  };
  const r = s?.run;
  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <section className="card">
        <p className="muted small">{tx('note')}</p>
        {err && <div className="error">{err}</div>}
        {s && !s.ai && <div className="error">{tx('noKey')}</div>}
        {s && <p>{tx('inStock')}: <b>{s.inStock}</b> · {tx('missing')}: <b>{s.missing}</b></p>}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label>{tx('count')} <input type="number" min={1} max={500} value={n} onChange={(e) => setN(e.target.value)} style={{ width: 90 }} /></label>
          {r?.running
            ? <button type="button" className="ghost bad" onClick={() => act('stop')}>{tx('stop')}</button>
            : <button type="button" disabled={!s?.ai || !s?.missing} onClick={() => act('start', { limit: Number(n) })}>{tx('start')}</button>}
        </div>
      </section>
      {r && (
        <section className="card">
          <p>{tx('progress')}: <b>{r.done} / {r.total}</b>{r.failed ? <> · <span className="error">{r.failed} {tx('failed')}</span></> : null}
            {r.running && ' …'} <small className="muted">({r.by})</small></p>
          <progress max={r.total || 1} value={r.done} style={{ width: '100%' }} />
          <table className="tbl"><tbody>
            {r.last.map((x, i) => (
              <tr key={i}><td>{x.ok ? '✓' : '✕'}</td><td><Link to={`/products/${x.id}`}>{x.name}</Link></td><td className="error small">{x.error || ''}</td></tr>
            ))}
          </tbody></table>
        </section>
      )}
    </>
  );
}
