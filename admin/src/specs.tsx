/**
 * Admin "Характеристики" (backend spec-config.ts): tab "List" = every spec key of the site with in-stock usage, own keys,
 * renaming, filter on/off, value options (suggestions in the product card); tab "Unparsed" = the spec report (spec-report.tsx).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { SpecReportPage } from './spec-report';

type N3 = [string, string, string];
interface Key {
  k: string; names: N3; group: string; num: boolean; noFilter: boolean; builtin: boolean; defaultNames: N3 | null; renamed: boolean;
  options: string[]; count: number; values: { v: string; n: number }[];
}
interface Data { inStock: number; groups: string[]; keys: Key[] }

const GROUP: Record<string, [string, string]> = {
  main: ['Основные', 'General'], cpu: ['Процессор', 'Processor'], display: ['Экран', 'Display'], memory: ['Память и накопитель', 'Memory and storage'],
  graphics: ['Графика', 'Graphics'], ports: ['Связь и разъёмы', 'Connectivity'], power: ['Питание', 'Power'], body: ['Корпус и прочее', 'Body and other'],
};
const TX = {
  title: ['Характеристики', 'Specs'],
  list: ['Список характеристик', 'Spec list'], unparsed: ['Нераспознанные', 'Unparsed'],
  note: ['Все характеристики сайта. Встроенные сайт читает из названия товара сам; свои вы добавляете здесь и заполняете в карточке товара → «Данные сайта» → «+ характеристика». «Варианты значений» — подсказки при вводе в карточке товара. Изменения видны на сайте в течение минуты.',
    'Every spec of the site. Built-in ones are read from the product name; own ones are added here and filled on the product card → "Website data" → "+ spec". "Value options" are suggestions when typing on the product card. Changes show on the site within a minute.'],
  find: ['Найти…', 'Find…'], allGroups: ['Все группы', 'All groups'], add: ['+ Своя характеристика', '+ Own spec'],
  name: ['Название', 'Name'], key: ['Ключ', 'Key'], group: ['Группа', 'Group'], used: ['Товаров', 'Products'], filter: ['Фильтр', 'Filter'],
  kind: ['Тип', 'Type'], builtin: ['встроенная', 'built-in'], own: ['своя', 'own'], edit: ['Изменить', 'Edit'], close: ['Закрыть', 'Close'],
  num: ['Значения — числа (сортировать 8 → 16 → 32, а не по алфавиту)', 'Values are numbers (sort 8 → 16 → 32, not alphabetically)'],
  hNames: ['1. Название на сайте', '1. Name on the site'],
  hNamesHint: ['Так строка называется в таблице характеристик товара и в фильтрах.', 'How the row is called in the product spec table and in filters.'],
  hFilter: ['2. Фильтр в категории', '2. Category filter'],
  inFilter: ['Показывать как фильтр слева на странице категории', 'Show as a filter on the left of the category page'],
  hFilterHint: ['Например «Процессор: ☐ Core i5 ☐ Core i7». Фильтр появляется только там, где у товаров есть эта характеристика.', 'E.g. "Processor: ☐ Core i5 ☐ Core i7". Shown only where products have this spec.'],
  hValues: ['3. Значения сейчас на сайте', '3. Values on the site now'],
  hValuesHint: ['Что сейчас указано у товаров в наличии (в скобках — сколько товаров). Только для просмотра; нажмите «+», чтобы добавить значение в подсказки ниже.', 'What in-stock products have now (number of products in brackets). View only; press "+" to add a value to the suggestions below.'],
  hOpts: ['4. Подсказки для ручного ввода (необязательно)', '4. Suggestions for manual input (optional)'],
  hOptsHint: ['Когда вы вручную вписываете эту характеристику в карточке товара («Данные сайта» → «Характеристики»), эти значения предлагаются в выпадающем списке — чтобы везде писать одинаково. На сайт сами по себе не влияют.', 'When you type this spec on a product card ("Website data" → "Specs"), these values are offered in a dropdown, so it is written the same everywhere. They do not change the site by themselves.'],
  optAdd: ['Добавить', 'Add'], optPh: ['новое значение, напр. 24 мес', 'new value, e.g. 24 months'], optNone: ['подсказок нет', 'no suggestions'],
  inOpts: ['в подсказках', 'in suggestions'],
  save: ['Сохранить', 'Save'], reset: ['Вернуть названия по умолчанию', 'Default names'], del: ['Удалить', 'Delete'],
  delAsk: ['Удалить характеристику? Значения у товаров перестанут показываться.', 'Delete this spec? Product values will stop showing.'],
  keyHint: ['латиница, цифры, _ — например warranty_m', 'latin, digits, _ — e.g. warranty_m'], saved: ['Сохранено', 'Saved'],
  renamed: ['переименована', 'renamed'], noVals: ['ни у одного товара в наличии', 'no in-stock product has it'],
} as const;

export function SpecsPage() {
  const [params, setParams] = useSearchParams();
  const { lang } = useI18n();
  const L = lang === 'ru' ? 0 : 1;
  const tx = (k: keyof typeof TX) => TX[k][L];
  const view = params.get('view') === 'unparsed' ? 'unparsed' : 'list';
  const go = (v: string) => setParams(v ? { view: v } : {});
  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <div className="tabs" style={{ marginBottom: 14 }}>
        <button type="button" className={view === 'list' ? 'on' : 'secondary'} onClick={() => go('')}>{tx('list')}</button>
        <button type="button" className={view === 'unparsed' ? 'on' : 'secondary'} onClick={() => go('unparsed')}>{tx('unparsed')}</button>
      </div>
      {view === 'list' ? <SpecList /> : <SpecReportPage embedded />}
    </>
  );
}

function SpecList() {
  const { lang } = useI18n();
  const L = lang === 'ru' ? 0 : 1;
  const tx = (k: keyof typeof TX) => TX[k][L];
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [g, setG] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [at, setAt] = useState(''); // form the last message belongs to ('' = toast)
  useEffect(() => { api<Data>('/admin/spec-keys').then(setD).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 3000); return () => clearTimeout(t); }, [msg]);
  const call = async (path: string, method: string, body?: unknown, where = '') => {
    setErr(''); setMsg(''); setAt(where);
    try {
      const r = await api<Data>(`/admin/spec-keys${path}`, { method, body: body ? JSON.stringify(body) : undefined });
      setD(r); setMsg(tx('saved')); return true;
    } catch (e) { setErr((e as Error).message); return false; }
  };
  const list = useMemo(() => (d?.keys || []).filter((k) => (!g || k.group === g) && (!q || [k.k, ...k.names].some((x) => x.toLowerCase().includes(q.toLowerCase())))), [d, q, g]);
  if (!d) return err ? <p className="error">{err}</p> : <p className="muted">…</p>;
  return (
    <>
      <p className="muted small">{tx('note')}</p>
      {(err || msg) && !at && (
        <div className={err ? 'error' : 'success'} role="status" onClick={() => { setErr(''); setMsg(''); }}
          style={{ position: 'fixed', right: 24, bottom: 24, zIndex: 1000, minWidth: 220, maxWidth: 420, margin: 0, cursor: 'pointer',
            boxShadow: '0 10px 30px rgba(16,27,47,.2)', fontWeight: 600 }}>{err ? '✕ ' + err : '✓ ' + msg}</div>)}
      <div className="filters">
        <input type="search" placeholder={tx('find')} value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={g} onChange={(e) => setG(e.target.value)}>
          <option value="">{tx('allGroups')}</option>
          {d.groups.map((x) => <option key={x} value={x}>{GROUP[x]?.[L] || x}</option>)}
        </select>
        <button type="button" onClick={() => setAdding(!adding)}>{tx('add')}</button>
      </div>
      {adding && <KeyForm groups={d.groups} onCancel={() => setAdding(false)} onSave={async (b) => { if (await call('', 'POST', b, '+')) { setAdding(false); setAt(''); } }} note={at === '+' ? { err, msg } : undefined} />}
      <table>
        <thead><tr><th>{tx('name')}</th><th>{tx('key')}</th><th>{tx('group')}</th><th>{tx('used')}</th><th>{tx('filter')}</th><th>{tx('kind')}</th><th /></tr></thead>
        <tbody>
          {list.map((k) => [
            <tr key={k.k}>
              <td><b>{k.names[L === 0 ? 0 : 2]}</b><div className="muted small">{k.names[1]} · {k.names[L === 0 ? 2 : 0]}</div></td>
              <td><code>{k.k}</code></td>
              <td className="small">{GROUP[k.group]?.[L] || k.group}</td>
              <td>{k.count || <span className="muted">0</span>}</td>
              <td>{k.noFilter ? <span className="muted">—</span> : '✓'}</td>
              <td className="small">{k.builtin ? tx('builtin') : <b>{tx('own')}</b>}{k.renamed ? <div className="muted">{tx('renamed')}</div> : null}{k.options.length ? <div className="muted">{k.options.length} вар.</div> : null}</td>
              <td><button type="button" className="secondary" style={{ padding: '4px 12px' }} onClick={() => setOpen(open === k.k ? null : k.k)}>{open === k.k ? tx('close') : tx('edit')}</button></td>
            </tr>,
            open === k.k && (
              <tr key={`${k.k}-e`}><td colSpan={7} style={{ background: 'var(--bg)' }}>
                <KeyForm groups={d.groups} k={k}
                  onCancel={() => setOpen(null)}
                  onSave={(b) => call(`/${k.k}`, 'PUT', b, k.k)} note={at === k.k ? { err, msg } : undefined}
                  onReset={k.builtin && k.renamed ? () => call(`/${k.k}`, 'PUT', { reset: true }, k.k) : undefined}
                  onDelete={!k.builtin ? async () => { if (confirm(tx('delAsk')) && await call(`/${k.k}`, 'DELETE')) setOpen(null); } : undefined} />
              </td></tr>
            ),
          ])}
        </tbody>
      </table>
    </>
  );
}

type Body = { key?: string; names: N3; group: string; num: boolean; noFilter: boolean; options: string[] };
function KeyForm({ k, groups, onSave, onCancel, onReset, onDelete, note }: {
  note?: { err: string; msg: string }; k?: Key; groups: string[]; onSave: (b: Body) => unknown; onCancel: () => void; onReset?: () => unknown; onDelete?: () => unknown;
}) {
  const { lang } = useI18n();
  const L = lang === 'ru' ? 0 : 1;
  const tx = (x: keyof typeof TX) => TX[x][L];
  const [key, setKey] = useState('');
  const [names, setNames] = useState<N3>(k ? [...k.names] as N3 : ['', '', '']);
  const [group, setGroup] = useState(k?.group || 'main');
  const [num, setNum] = useState(!!k?.num);
  const [filter, setFilter] = useState(k ? !k.noFilter : true);
  const [opts, setOpts] = useState((k?.options || []).join('\n'));
  useEffect(() => { if (k) { setNames([...k.names] as N3); setOpts(k.options.join('\n')); setFilter(!k.noFilter); } }, [k]);
  const own = !k || !k.builtin;
  const lines = opts.split('\n').map((x) => x.trim()).filter(Boolean);
  const [nv, setNv] = useState('');
  const addOpt = (v: string) => { v = v.trim(); if (v && !lines.includes(v)) setOpts([...lines, v].join('\n')); };
  const delOpt = (v: string) => setOpts(lines.filter((x) => x !== v).join('\n'));
  const H = ({ t, hint }: { t: string; hint: string }) => (
    <div style={{ marginTop: 6 }}><b>{t}</b><div className="muted small">{hint}</div></div>);
  const chip: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 999, border: '1px solid var(--line)', background: '#fff', fontSize: 13 };
  return (
    <form className="card cu-form" style={{ margin: '8px 0' }} onSubmit={(e) => { e.preventDefault(); onSave({ ...(k ? {} : { key }), names, group, num, noFilter: !filter, options: lines }); }}>
      <H t={tx('hNames')} hint={tx('hNamesHint')} />
      <div className="cu-grid">
        {!k && <label>{tx('key')}<input required value={key} pattern="[a-z][a-z0-9_]{1,29}" onChange={(e) => setKey(e.target.value.toLowerCase())} /><small className="muted">{tx('keyHint')}</small></label>}
        {(['RU', 'HY', 'EN'] as const).map((l, i) => (
          <label key={l}>{l}<input required={i === 0} value={names[i]} placeholder={k?.defaultNames?.[i]}
            onChange={(e) => { const n = [...names] as N3; n[i] = e.target.value; setNames(n); }} /></label>))}
        {own && <label>{tx('group')}<select value={group} onChange={(e) => setGroup(e.target.value)}>
          {groups.map((x) => <option key={x} value={x}>{GROUP[x]?.[L] || x}</option>)}</select></label>}
      </div>
      {own && <label className="check"><input type="checkbox" checked={num} onChange={(e) => setNum(e.target.checked)} /> {tx('num')}</label>}

      <H t={tx('hFilter')} hint={tx('hFilterHint')} />
      <label className="check"><input type="checkbox" checked={filter} onChange={(e) => setFilter(e.target.checked)} /> {tx('inFilter')}</label>

      {k && <>
        <H t={tx('hValues')} hint={tx('hValuesHint')} />
        {k.values.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {k.values.map((v) => (
              <span key={v.v} style={chip}>{v.v} <span className="muted">({v.n})</span>
                {lines.includes(v.v) ? <span className="muted small">✓ {tx('inOpts')}</span>
                  : <button type="button" className="link" title={tx('optAdd')} style={{ padding: 0 }} onClick={() => addOpt(v.v)}>+</button>}</span>))}
          </div>) : <span className="muted small">{tx('noVals')}</span>}
      </>}

      <H t={tx('hOpts')} hint={tx('hOptsHint')} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {lines.length ? lines.map((v) => (
          <span key={v} style={{ ...chip, borderColor: 'var(--blue, #1468DC)' }}>{v}
            <button type="button" className="link" style={{ padding: 0, color: '#c0392b' }} onClick={() => delOpt(v)}>×</button></span>))
          : <span className="muted small">{tx('optNone')}</span>}
      </div>
      <div style={{ display: 'flex', gap: 8, maxWidth: 420 }}>
        <input value={nv} placeholder={tx('optPh')} onChange={(e) => setNv(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOpt(nv); setNv(''); } }} />
        <button type="button" className="secondary" onClick={() => { addOpt(nv); setNv(''); }}>{tx('optAdd')}</button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button>{tx('save')}</button>
        <button type="button" className="secondary" onClick={onCancel}>{tx('close')}</button>
        {onReset && <button type="button" className="secondary" onClick={() => onReset()}>{tx('reset')}</button>}
        {onDelete && <button type="button" className="danger" style={{ marginLeft: 'auto' }} onClick={() => onDelete()}>{tx('del')}</button>}
      </div>
      {note && (note.err || note.msg) && (
        <div className={note.err ? 'error' : 'success'} role="status" style={{ margin: 0, fontWeight: 600 }}>{note.err ? '✕ ' + note.err : '✓ ' + note.msg}</div>)}
    </form>
  );
}
