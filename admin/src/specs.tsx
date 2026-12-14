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
interface Group { k: string; names: N3; icon: string; builtin: boolean; defaultNames: N3 | null; count: number }
interface Data { inStock: number; groups: Group[]; icons: string[]; keys: Key[] }

/** Icon names of the site sprite offered for groups, with a readable label. */
const ICON_LABEL: Record<string, string> = {
  doc: 'документ', cpu: 'процессор', monitor: 'монитор', spark: 'память / искра', wifi: 'Wi‑Fi', ups: 'питание / ИБП', tool: 'инструмент',
  laptop: 'ноутбук', pc: 'компьютер', tower: 'системный блок', server: 'сервер', kb: 'клавиатура', head: 'наушники', print: 'принтер',
  shield: 'щит / гарантия', 'ix-box': 'коробка', clock: 'часы', fire: 'огонь', store: 'магазин', truck: 'доставка',
};
const TX = {
  title: ['Характеристики', 'Specs'],
  list: ['Список характеристик', 'Spec list'], unparsed: ['Нераспознанные', 'Unparsed'], groups: ['Группы', 'Groups'],
  gNote: ['Группы — это блоки таблицы характеристик на странице товара (и разделы на странице сравнения), в этом порядке. Встроенные группы можно переименовать, поменять иконку и порядок; свои — ещё и удалить (если в них нет характеристик). Какая характеристика в какой группе — меняется в «Список характеристик» → «Изменить» → «Группа».',
    'Groups are the blocks of the spec table on the product page (and sections of the compare page), in this order. Built-in groups can be renamed, get another icon and order; own groups can also be deleted (when empty). Which spec is in which group: "Spec list" → "Edit" → "Group".'],
  gAdd: ['+ Своя группа', '+ Own group'], gIcon: ['Иконка', 'Icon'], gSpecs: ['Характеристики в группе', 'Specs in the group'],
  gSaveAll: ['Сохранить группы', 'Save groups'], gUnsaved: ['Есть несохранённые изменения', 'Unsaved changes'],
  gDelAsk: ['Убрать группу?', 'Remove the group?'], gEmpty: ['пусто', 'empty'],
  fromPat: ['Новая характеристика для части названия', 'New spec for the name part'],
  fromHint: ['Придумайте название (например «Разъёмы USB») и ключ латиницей. Примеры из названий уже добавлены в подсказки. После сохранения откройте товары и впишите значение каждому.',
    'Pick a name (e.g. "USB ports") and a latin key. Examples from the names are already in the suggestions. After saving, open the products and fill the value on each.'],
  fillGo: ['Заполнить у товаров →', 'Fill on the products →'],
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
  const view = params.get('view') === 'unparsed' ? 'unparsed' : params.get('view') === 'groups' ? 'groups' : 'list';
  const go = (v: string) => setParams(v ? { view: v } : {});
  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <div className="tabs" style={{ marginBottom: 14 }}>
        <button type="button" className={view === 'list' ? 'on' : 'secondary'} onClick={() => go('')}>{tx('list')}</button>
        <button type="button" className={view === 'groups' ? 'on' : 'secondary'} onClick={() => go('groups')}>{tx('groups')}</button>
        <button type="button" className={view === 'unparsed' ? 'on' : 'secondary'} onClick={() => go('unparsed')}>{tx('unparsed')}</button>
      </div>
      {view === 'list' ? <SpecList /> : view === 'groups' ? <GroupList /> : <SpecReportPage embedded />}
    </>
  );
}

function SpecList() {
  const [params, setParams] = useSearchParams();
  const from = params.get('add') ? { pattern: params.get('from') || '', vals: (params.get('vals') || '').split('\n').filter(Boolean), ids: params.get('ids') || '' } : null;
  const [made, setMade] = useState<{ ids: string } | null>(null);
  const { lang } = useI18n();
  const L = lang === 'ru' ? 0 : 1;
  const tx = (k: keyof typeof TX) => TX[k][L];
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [g, setG] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(!!from);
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
          {d.groups.map((x) => <option key={x.k} value={x.k}>{gName(d, x.k, L)}</option>)}
        </select>
        <button type="button" onClick={() => setAdding(!adding)}>{tx('add')}</button>
      </div>
      {made?.ids && <div className="success" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>✓ {tx('saved')}
        <a href={`/admin/specs?view=unparsed&tab=products&ids=${made.ids}`} onClick={(e) => { e.preventDefault(); setParams({ view: 'unparsed', tab: 'products', ids: made.ids }); }}><b>{tx('fillGo')}</b></a></div>}
      {adding && <>
        {from && <div className="card" style={{ margin: '8px 0 0', borderLeft: '4px solid var(--blue, #1468DC)' }}>
          <b>{tx('fromPat')}: <code>{from.pattern}</code></b><div className="muted small">{tx('fromHint')}</div></div>}
        <KeyForm key={from?.pattern || '+'} data={d} init={from ? { options: from.vals } : undefined}
          onCancel={() => { setAdding(false); if (from) setParams({}); }}
          onSave={async (b) => { if (await call('', 'POST', b, '+')) { setAdding(false); setAt(''); if (from) { setMade({ ids: from.ids }); setParams({}); } } }} note={at === '+' ? { err, msg } : undefined} />
      </>}
      <table>
        <thead><tr><th>{tx('name')}</th><th>{tx('key')}</th><th>{tx('group')}</th><th>{tx('used')}</th><th>{tx('filter')}</th><th>{tx('kind')}</th><th /></tr></thead>
        <tbody>
          {list.map((k) => [
            <tr key={k.k}>
              <td><b>{k.names[L === 0 ? 0 : 2]}</b><div className="muted small">{k.names[1]} · {k.names[L === 0 ? 2 : 0]}</div></td>
              <td><code>{k.k}</code></td>
              <td className="small">{gName(d, k.group, L)}</td>
              <td>{k.count || <span className="muted">0</span>}</td>
              <td>{k.noFilter ? <span className="muted">—</span> : '✓'}</td>
              <td className="small">{k.builtin ? tx('builtin') : <b>{tx('own')}</b>}{k.renamed ? <div className="muted">{tx('renamed')}</div> : null}{k.options.length ? <div className="muted">{k.options.length} вар.</div> : null}</td>
              <td><button type="button" className="secondary" style={{ padding: '4px 12px' }} onClick={() => setOpen(open === k.k ? null : k.k)}>{open === k.k ? tx('close') : tx('edit')}</button></td>
            </tr>,
            open === k.k && (
              <tr key={`${k.k}-e`}><td colSpan={7} style={{ background: 'var(--bg)' }}>
                <KeyForm data={d} k={k}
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
const gName = (d: Data, k: string, L: number) => { const x = d.groups.find((g) => g.k === k); return x ? x.names[L === 0 ? 0 : 2] : k; };

function KeyForm({ k, data, init, onSave, onCancel, onReset, onDelete, note }: {
  note?: { err: string; msg: string }; k?: Key; data: Data; init?: { options: string[] }; onSave: (b: Body) => unknown; onCancel: () => void; onReset?: () => unknown; onDelete?: () => unknown;
}) {
  const { lang } = useI18n();
  const L = lang === 'ru' ? 0 : 1;
  const tx = (x: keyof typeof TX) => TX[x][L];
  const [key, setKey] = useState('');
  const [names, setNames] = useState<N3>(k ? [...k.names] as N3 : ['', '', '']);
  const [group, setGroup] = useState(k?.group || 'main');
  const [num, setNum] = useState(!!k?.num);
  const [filter, setFilter] = useState(k ? !k.noFilter : true);
  const [opts, setOpts] = useState((k?.options || init?.options || []).join('\n'));
  useEffect(() => { if (k) { setNames([...k.names] as N3); setOpts(k.options.join('\n')); setFilter(!k.noFilter); setGroup(k.group); } }, [k]);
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
        <label>{tx('group')}<select value={group} onChange={(e) => setGroup(e.target.value)}>
          {data.groups.map((x) => <option key={x.k} value={x.k}>{gName(data, x.k, L)}</option>)}</select></label>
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

/** Tab "Группы": order, names RU/HY/EN, icon; own groups added / removed. Saved as one list. */
function GroupList() {
  const { lang } = useI18n();
  const L = lang === 'ru' ? 0 : 1;
  const tx = (k: keyof typeof TX) => TX[k][L];
  const [d, setD] = useState<Data | null>(null);
  const [list, setList] = useState<Group[]>([]);
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const load = (r: Data) => { setD(r); setList(r.groups.map((g) => ({ ...g, names: [...g.names] as N3 }))); setDirty(false); };
  useEffect(() => { api<Data>('/admin/spec-keys').then(load).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 3000); return () => clearTimeout(t); }, [msg]);
  if (!d) return err ? <p className="error">{err}</p> : <p className="muted">…</p>;
  const upd = (i: number, patch: Partial<Group>) => { setList(list.map((g, j) => (j === i ? { ...g, ...patch } : g))); setDirty(true); };
  const move = (i: number, by: number) => { const n = [...list]; const [x] = n.splice(i, 1); n.splice(i + by, 0, x); setList(n); setDirty(true); };
  const save = async () => {
    setErr(''); setMsg('');
    try { load(await api<Data>('/admin/spec-keys/groups/all', { method: 'PUT', body: JSON.stringify({ groups: list.map(({ k, names, icon }) => ({ k, names, icon })) }) })); setMsg(tx('saved')); }
    catch (e) { setErr((e as Error).message); }
  };
  const specs = (g: string) => d.keys.filter((k) => k.group === g);
  return (
    <>
      <p className="muted small">{tx('gNote')}</p>
      {list.map((g, i) => (
        <div key={i} className="card cu-form" style={{ margin: '0 0 10px' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <b style={{ minWidth: 24 }}>{i + 1}.</b>
            <button type="button" className="secondary" style={{ padding: '2px 10px' }} disabled={!i} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="secondary" style={{ padding: '2px 10px' }} disabled={i === list.length - 1} onClick={() => move(i, 1)}>↓</button>
            <b>{g.names[L === 0 ? 0 : 2] || '…'}</b> <code className="muted">{g.k}</code>
            <span className="muted small">{g.builtin ? tx('builtin') : tx('own')}</span>
            {!g.builtin && <button type="button" className="danger" style={{ marginLeft: 'auto', padding: '2px 10px' }}
              onClick={() => { if (confirm(tx('gDelAsk'))) { setList(list.filter((_, j) => j !== i)); setDirty(true); } }}>{tx('del')}</button>}
          </div>
          <div className="cu-grid">
            {!g.builtin && !d.groups.some((x) => x.k === g.k)
              ? <label>{tx('key')}<input value={g.k} onChange={(e) => upd(i, { k: e.target.value.toLowerCase() })} /><small className="muted">{tx('keyHint')}</small></label> : null}
            {(['RU', 'HY', 'EN'] as const).map((l, j) => (
              <label key={l}>{l}<input required={j === 0} value={g.names[j]} placeholder={g.defaultNames?.[j]}
                onChange={(e) => { const n = [...g.names] as N3; n[j] = e.target.value; upd(i, { names: n }); }} /></label>))}
            <label>{tx('gIcon')}<select value={g.icon} onChange={(e) => upd(i, { icon: e.target.value })}>
              {d.icons.map((x) => <option key={x} value={x}>{ICON_LABEL[x] || x}</option>)}</select></label>
          </div>
          <div className="small"><span className="muted">{tx('gSpecs')}: </span>
            {specs(g.k).length ? specs(g.k).map((k) => k.names[L === 0 ? 0 : 2]).join(' · ') : <span className="muted">{tx('gEmpty')}</span>}</div>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', position: 'sticky', bottom: 0, background: 'var(--bg)', padding: '10px 0' }}>
        <button type="button" className="secondary" onClick={() => { setList([...list, { k: '', names: ['', '', ''], icon: 'doc', builtin: false, defaultNames: null, count: 0 }]); setDirty(true); }}>{tx('gAdd')}</button>
        <button type="button" onClick={save}>{tx('gSaveAll')}</button>
        {dirty && <span className="muted small">{tx('gUnsaved')}</span>}
        {(err || msg) && <div className={err ? 'error' : 'success'} role="status" style={{ margin: 0, fontWeight: 600 }}>{err ? '✕ ' + err : '✓ ' + msg}</div>}
      </div>
    </>
  );
}
