/** Admin "Совместимость (AI)": data the PC configurator needs (sizes, max memory, watts, sockets), found by the AI with sources (backend compat-ai.ts). */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { useT } from './pages';

type Kind = 'mb' | 'cpu' | 'cool' | 'gpu' | 'case' | 'mon';
interface Item { id: number; code: number; name: string; kind: Kind; at: string | null; error: string | null;
  values: { k: string; v: string; from: 'name' | 'ai' | 'edit'; src?: string }[]; gaps: string[] }
interface St { ai: boolean; auto: boolean; waiting: number; names: Record<string, string[]>; items: Item[];
  run: null | { total: number; done: number; failed: number; running: boolean; by: string; error: string | null } }
const TX = {
  title: ['Совместимость (AI)', 'Compatibility (AI)'],
  note: ['Данные для конфигуратора «Собери свою конфигурацию», которых нет в названии товара. AI ищет их в интернете (только по названию, бренду и артикулу, без цен) и сохраняет вместе со ссылкой на источник. Чего не нашёл, остаётся пустым: на сайте будет «уточнит менеджер». Исправить или дописать значение можно в карточке товара → «Данные сайта» → «Характеристики»: ваше значение всегда важнее.',
    'Data for the PC configurator that the product name does not say. The AI looks it up on the web (by name, brand and part number only, no prices) and saves it with a link to the source. What it cannot find stays empty: the site says "the manager will confirm". Correct or add a value on the product card → "Website data" → "Specs": your value always wins.'],
  auto: ['Авто: искать для новых товаров в наличии (каждые 10 минут)', 'Auto: search for new in-stock products (every 10 minutes)'],
  waiting: ['Ждут поиска', 'Waiting'], start: ['Искать сейчас', 'Search now'], stop: ['Остановить', 'Stop'], done: ['Готово', 'Done'], failed: ['ошибок', 'failed'],
  noKey: ['AI выключен на сервере (нет OPENAI_API_KEY или AI_COMPAT=off)', 'AI is off on the server (no OPENAI_API_KEY or AI_COMPAT=off)'],
  all: ['Все', 'All'], gaps: ['Только с пробелами', 'Only with gaps'], product: ['Товар', 'Product'], data: ['Данные', 'Data'], none: ['Не найдено', 'Not found'], at: ['Проверено', 'Checked'],
  again: ['Искать снова', 'Search again'], edit: ['вручную', 'manual'], never: ['ещё не искали', 'not searched yet'],
  mb: ['Материнские платы', 'Motherboards'], cpu: ['Процессоры', 'Processors'], cool: ['Кулеры', 'Coolers'], gpu: ['Видеокарты', 'Graphics cards'], case: ['Корпуса', 'Cases'], mon: ['Мониторы', 'Monitors'],
} as const;
const KINDS: Kind[] = ['mb', 'cpu', 'cool', 'gpu', 'case', 'mon'];

export function CompatPage() {
  const { lang } = useI18n();
  const { fmt } = useT();
  const L = lang === 'ru' ? 0 : 1;
  const tx = (k: keyof typeof TX) => TX[k][L];
  const [s, setS] = useState<St | null>(null);
  const [kind, setKind] = useState<Kind | ''>('');
  const [gaps, setGaps] = useState(false);
  const [err, setErr] = useState('');
  const load = () => api<St>('/admin/compat').then(setS).catch((e) => setErr(e.message));
  const running = !!s?.run?.running;
  useEffect(() => { load(); }, []);
  useEffect(() => { const t = setInterval(load, running ? 4000 : 30000); return () => clearInterval(t); }, [running]);
  const act = async (path: string, body: unknown = {}) => {
    setErr('');
    try { await api(`/admin/compat/${path}`, { method: 'POST', body: JSON.stringify(body) }); await load(); } catch (e) { setErr((e as Error).message); }
  };
  const name = (k: string) => s?.names[k]?.[lang === 'ru' ? 0 : 2] || k;
  const items = s?.items.filter((i) => (!kind || i.kind === kind) && (!gaps || i.gaps.length)) || [];
  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <section className="card">
        <p className="muted small">{tx('note')}</p>
        {err && <div className="error">{err}</div>}
        {s && !s.ai && <div className="error">{tx('noKey')}</div>}
        {s?.run?.error && <div className="error">{s.run.error}</div>}
        {s && <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <label className="check"><input type="checkbox" checked={s.auto} onChange={(e) => act('auto', { on: e.target.checked })} /> {tx('auto')}</label>
          <span>{tx('waiting')}: <b>{s.waiting}</b></span>
          {running ? <button type="button" className="ghost bad" onClick={() => act('stop')}>{tx('stop')}</button>
            : <button type="button" disabled={!s.ai || !s.waiting} onClick={() => act('run')}>{tx('start')}</button>}
          {s.run && <span>{tx('done')}: <b>{s.run.done} / {s.run.total}</b>{s.run.failed ? <span className="error"> · {s.run.failed} {tx('failed')}</span> : null}{running && ' …'}</span>}
        </div>}
      </section>
      {s && <section className="card">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          {(['', ...KINDS] as const).map((k) => <button type="button" key={k} className={kind === k ? '' : 'ghost'} style={{ padding: '4px 12px' }} onClick={() => setKind(k)}>
            {k ? tx(k) : tx('all')} {s.items.filter((i) => !k || i.kind === k).length}</button>)}
          <label className="check" style={{ marginLeft: 8 }}><input type="checkbox" checked={gaps} onChange={(e) => setGaps(e.target.checked)} /> {tx('gaps')} ({s.items.filter((i) => i.gaps.length && (!kind || i.kind === kind)).length})</label>
        </div>
        <div style={{ overflowX: 'auto' }}><table className="tbl" style={{ tableLayout: 'fixed', minWidth: 860 }}>
          <thead><tr><th style={{ width: '32%' }}>{tx('product')}</th><th style={{ width: '31%' }}>{tx('data')}</th><th>{tx('none')}</th><th style={{ width: 110 }}>{tx('at')}</th><th style={{ width: 140 }} /></tr></thead>
          <tbody>{items.map((i) => (
            <tr key={i.id}>
              <td style={{ whiteSpace: 'normal', verticalAlign: 'top' }}><Link to={`/products/${i.id}`}>{i.name}</Link><div className="muted small">#{i.code}</div></td>
              <td style={{ whiteSpace: 'normal', verticalAlign: 'top' }}>{i.values.map((v) => (
                <div key={v.k} className="small"><span className="muted">{name(v.k)}:</span> <b>{v.v}</b>{' '}
                  {v.from === 'ai' && v.src ? <a className="tag" href={v.src} target="_blank" rel="noreferrer" title={v.src}>AI ↗</a> : v.from === 'edit' ? <span className="tag">{tx('edit')}</span> : null}</div>))}</td>
              <td className="small" style={{ whiteSpace: 'normal', verticalAlign: 'top' }}>{i.gaps.map(name).join(', ') || '—'}</td>
              <td className="muted small" style={{ whiteSpace: 'normal', verticalAlign: 'top' }}>{i.at ? fmt.date(i.at) : i.gaps.length ? tx('never') : '—'}{i.error && <div className="error">{i.error}</div>}</td>
              <td style={{ verticalAlign: 'top' }}><button type="button" className="ghost" disabled={running || !s.ai} style={{ padding: '4px 10px', whiteSpace: 'nowrap' }} onClick={() => act('run', { id: i.id })}>{tx('again')}</button></td>
            </tr>))}</tbody>
        </table></div>
      </section>}
    </>
  );
}
