/**
 * Admin "Unparsed specs" (backend spec-report.ts): in-stock products whose name has bracket parts the spec parser didn't take.
 * Tab "Patterns" = leftover parts grouped (digits → #) with counts; "Products" = every such product with a link to its card.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useData, useT } from './pages';

type Report = {
  inStock: number; withLeftover: number; handled: number;
  sections: { id: number | null; name: string; total: number; left: number }[];
  parts: { pattern: string; count: number; samples: string[]; sections: string[]; ids: number[] }[];
  products: { id: number; code: string; name: string; other: string; section: string }[];
};

export function SpecReportPage({ embedded = false }: { embedded?: boolean }) {
  const { t, fmt } = useT();
  const { data, error } = useData<Report>('/admin/spec-report');
  const [params, setParams] = useSearchParams();
  const sec = params.get('sec') || '';
  const tab = params.get('tab') === 'products' ? 'products' : 'patterns';
  const ids = params.get('ids');
  const [q, setQ] = useState('');
  const PER = 50;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const set = (patch: Record<string, string>) => {
    const n = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k);
    if (!('page' in patch)) n.delete('page');
    setParams(n);
  };

  const parts = useMemo(() => (data?.parts || []).filter((p) => !sec || p.sections.includes(sec))
    .filter((p) => !q || p.pattern.includes(q.toLowerCase()) || p.samples.some((s) => s.toLowerCase().includes(q.toLowerCase()))), [data, sec, q]);
  const prods = useMemo(() => {
    const only = ids ? new Set(ids.split(',').map(Number)) : null;
    const s = q.toLowerCase();
    return (data?.products || []).filter((p) => (!sec || p.section === sec) && (!only || only.has(p.id))
      && (!s || p.name.toLowerCase().includes(s) || p.other.toLowerCase().includes(s)));
  }, [data, sec, ids, q]);

  const list = tab === 'patterns' ? parts.length : prods.length;
  const pages = Math.max(1, Math.ceil(list / PER)), pg = Math.min(page, pages);
  const cut = <T,>(a: T[]) => a.slice((pg - 1) * PER, pg * PER);
  const pager = pages > 1 && (
    <div className="pager" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '12px 0', flexWrap: 'wrap' }}>
      <button type="button" className="secondary" disabled={pg <= 1} onClick={() => set({ page: String(pg - 1) })}>‹</button>
      {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
        <button type="button" key={n} className={n === pg ? '' : 'secondary'} onClick={() => set({ page: n === 1 ? '' : String(n) })}>{n}</button>))}
      <button type="button" className="secondary" disabled={pg >= pages} onClick={() => set({ page: String(pg + 1) })}>›</button>
      <span className="muted small">{(pg - 1) * PER + 1}–{Math.min(pg * PER, list)} / {list}</span>
    </div>);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">…</p>;
  return (
    <>
      {!embedded && <header className="page-head"><h1>{t('sr.title')}</h1></header>}
      <p className="muted">{t('sr.note')}</p>
      <div className="pc-tiles">
        <div className="pc-tile info"><b>{fmt.num(data.inStock, 0)}</b><span>{t('sr.inStock')}</span></div>
        <div className={`pc-tile ${data.withLeftover ? 'warn' : 'ok'}`}><b>{fmt.num(data.withLeftover, 0)}</b><span>{t('sr.left')}</span></div>
        <div className="pc-tile info"><b>{fmt.num(data.handled, 0)}</b><span>{t('sr.handled')}</span></div>
      </div>

      <div className="filters">
        <select value={sec} onChange={(e) => set({ sec: e.target.value, ids: '' })}>
          <option value="">{t('sr.allSections')}</option>
          {data.sections.map((s) => <option key={s.name} value={s.name}>{s.name} — {s.left} / {s.total}</option>)}
        </select>
        <input type="search" placeholder={t('sr.find')} value={q} onChange={(e) => { setQ(e.target.value); if (page > 1) set({}); }} />
        <div className="tabs">
          <button type="button" className={tab === 'patterns' ? 'on' : 'secondary'} onClick={() => set({ tab: '', ids: '' })}>{t('sr.patterns')} ({parts.length})</button>
          <button type="button" className={tab === 'products' ? 'on' : 'secondary'} onClick={() => set({ tab: 'products' })}>{t('sr.products')} ({prods.length})</button>
        </div>
      </div>

      {pager}
      {!data.withLeftover ? <p>{t('sr.none')}</p> : tab === 'patterns' ? (
        <table>
          <thead><tr><th>{t('sr.pattern')}</th><th>{t('sr.count')}</th><th>{t('sr.samples')}</th><th>{t('sr.sections')}</th><th /></tr></thead>
          <tbody>
            {cut(parts).map((p) => (
              <tr key={p.pattern}>
                <td><code>{p.pattern}</code></td>
                <td><b>{p.count}</b></td>
                <td>{p.samples.join(' · ')}</td>
                <td className="muted small">{p.sections.join(', ')}</td>
                <td className="nowrap">
                  <button type="button" className="link" onClick={() => set({ tab: 'products', ids: p.ids.join(',') })}>{t('sr.showProducts')} →</button>
                  <div><Link to={`/specs?add=1&from=${encodeURIComponent(p.pattern)}&vals=${encodeURIComponent(p.samples.slice(0, 20).join('\n'))}&ids=${p.ids.slice(0, 300).join(',')}`}
                    title="Создать свою характеристику для этой части названия">+ в характеристики</Link></div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <table>
          <thead><tr><th>{t('col.code')}</th><th>{t('col.name')}</th><th>{t('sr.leftover')}</th><th>{t('sr.sections')}</th></tr></thead>
          <tbody>
            {cut(prods).map((p) => (
              <tr key={p.id}>
                <td>{p.code}</td>
                <td><Link to={`/products/${p.id}`}>{p.name}</Link></td>
                <td><mark>{p.other}</mark></td>
                <td className="muted small">{p.section}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pager}
    </>
  );
}
