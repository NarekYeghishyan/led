/**
 * «Готовые сборки» card of the admin "Главная страница" (home block `builds`, backend site-blocks.ts cleanBuilds):
 * automatic (web lib/builds.ts name rules) or up to 4 own builds — a product per part role, picked by name / code in that role's category.
 * Every build is checked live by the storefront's configurator rules (web route /build-check): a build with a conflict is not shown on
 * the site. "✨ Предложить AI" (backend site-builds.ts) drafts a build from in-stock products; nothing is saved until "use" + Save.
 */
import { useEffect, useState } from 'react';
import { api } from './api';

type L3 = { hy: string; ru: string; en: string };
export type Kind = 'office' | 'gamer' | 'pro';
export interface BuildCfg { k: Kind; title: L3; gone: 'hide' | 'auto'; parts: Partial<Record<Role, number>> }
export interface Builds { mode: 'auto' | 'manual'; items: BuildCfg[] }
type Role = 'cpu' | 'mb' | 'ram' | 'ssd' | 'case' | 'psu' | 'gpu' | 'cool';
interface Card { code: number; name: string; price: number; image: string | null }
interface Check {
  parts: (Card & { role: Role; ok: boolean })[]; gone: { role: Role; code: number }[]; missing: Role[];
  issues: { row: string; kind: 'conflict' | 'warn' | 'ask'; key: string; arg?: string; ru: string; en: string }[]; price: number; spec: string[];
}

const ROLES: { r: Role; cat: string; need: boolean; n: [string, string] }[] = [
  { r: 'cpu', cat: 'components/processors', need: true, n: ['Процессор', 'Processor'] },
  { r: 'mb', cat: 'components/motherboards', need: true, n: ['Материнская плата', 'Motherboard'] },
  { r: 'ram', cat: 'components/memory-modules/for-pc', need: true, n: ['Память', 'Memory'] },
  { r: 'ssd', cat: 'components/ssd-drives', need: true, n: ['SSD', 'SSD'] },
  { r: 'gpu', cat: 'components/graphics-cards', need: false, n: ['Видеокарта', 'Graphics card'] },
  { r: 'case', cat: 'components/cases', need: true, n: ['Корпус', 'Case'] },
  { r: 'cool', cat: 'components/cooling/universal-cpu-coolers', need: false, n: ['Кулер', 'Cooler'] },
  { r: 'psu', cat: 'components/power-supplies/atx', need: true, n: ['Блок питания', 'Power supply'] },
];
const KINDS: Record<Kind, [string, string]> = { office: ['Офисный (синий)', 'Office (blue)'], gamer: ['Игровой (фиолетовый)', 'Gaming (purple)'], pro: ['Ультра (оранжевый)', 'Ultra (orange)'] };
const TX = {
  title: ['Готовые сборки (блок «Конфигуратор» на главной)', 'Ready builds (home "Configurator" block)'],
  auto: ['Автоматически', 'Automatic'], manual: ['Свои сборки', 'Own builds'],
  autoNote: ['Офисный · Игровой · Ультра собираются сами из товаров в наличии по правилам (самые дешёвые совместимые детали). Ниже — что показывается сейчас.', 'Office · Gaming · Ultra are built from in-stock products by rules (the cheapest compatible parts). Below: what the site shows now.'],
  manualNote: ['До 4 сборок, вкладки в этом порядке. Цена = сумма текущих цен деталей. Сборка с конфликтом на сайте не показывается.', 'Up to 4 builds, tabs in this order. Price = sum of the current part prices. A build with a conflict is not shown on the site.'],
  fromAuto: ['Взять автоматические как основу', 'Start from the automatic ones'], add: ['+ сборка', '+ build'],
  style: ['Вид', 'Look'], name: ['Название вкладки (HY / RU / EN, пусто = по виду)', 'Tab name (HY / RU / EN, empty = by look)'],
  gone: ['Если деталь закончилась', 'If a part sells out'], goneHide: ['скрыть сборку', 'hide the build'], goneAuto: ['заменить автоматически', 'replace automatically'],
  find: ['Найти (название или код)…', 'Find (name or code)…'], none: ['— не выбрано —', '— none —'], opt: ['необязательно', 'optional'],
  total: ['Итого', 'Total'], okAll: ['✓ Совместимо, будет показана на сайте', '✓ Compatible, shown on the site'],
  conflict: ['✕ Конфликт — на сайте не показывается', '✕ Conflict — not shown on the site'], missing: ['Не выбрано (обязательно):', 'Not chosen (required):'],
  soldOut: ['нет в наличии / скрыт', 'not in stock / hidden'], checking: ['Проверка…', 'Checking…'],
  ai: ['✨ Предложить AI', '✨ Suggest with AI'], aiTitle: ['AI-подбор сборки', 'AI build suggestion'],
  aiNote: ['AI выбирает из товаров в наличии (передаются названия, характеристики и цены сайта), потом сайт проверяет совместимость. Ничего не сохраняется, пока вы не нажмёте «Использовать» и «Сохранить».', 'The AI picks from in-stock products (names, specs and site prices are sent), then the site checks compatibility. Nothing is saved until you press "Use" and Save.'],
  budget: ['Бюджет ֏ (необязательно)', 'Budget ֏ (optional)'], note: ['Пожелание (необязательно): «AMD», «белый корпус», «для стриминга»…', 'Wish (optional): "AMD", "white case", "for streaming"…'],
  asking: ['AI подбирает… (до 1–2 мин)', 'AI is picking… (up to 1–2 min)'], useNew: ['Использовать как новую сборку', 'Use as a new build'], useAs: ['Заменить сборку', 'Replace build'],
  up: ['↑', '↑'], down: ['↓', '↓'], del: ['×', '×'],
} as const;
const E3: L3 = { hy: '', ru: '', en: '' };
const money = (n: number) => `${n.toLocaleString('ru-RU')} ֏`;
/** web route (Next.js, same domain): the build as the site sees it */
const webCheck = async (parts: Partial<Record<Role, number>>): Promise<Check> => {
  const qs = new URLSearchParams(Object.entries(parts).filter(([, v]) => v).map(([k, v]) => [k, String(v)]));
  const r = await fetch(`/build-check?${qs}`);
  if (!r.ok) throw new Error(`build-check ${r.status}`);
  return r.json();
};

export function BuildsCard({ v, set, lang }: { v: Builds; set: (v: Builds) => void; lang: 'ru' | 'en' }) {
  const L = lang === 'ru' ? 0 : 1;
  const tx = (k: keyof typeof TX) => TX[k][L];
  const [autoB, setAutoB] = useState<{ k: Kind; parts: Partial<Record<Role, number>> }[] | null>(null);
  useEffect(() => { fetch('/build-check?auto=1').then((r) => r.json()).then((d) => setAutoB(d.builds)).catch(() => setAutoB([])); }, []);
  const items = v.items;
  const setItems = (items: BuildCfg[]) => set({ ...v, items });
  const move = (i: number, d: number) => { const b = [...items]; const j = i + d; if (j < 0 || j >= b.length) return; [b[i], b[j]] = [b[j], b[i]]; setItems(b); };

  return (
    <section className="card cu-form" style={{ gridColumn: '1 / -1' }}>
      <h2>{tx('title')}</h2>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <label className="check"><input type="radio" checked={v.mode === 'auto'} onChange={() => set({ ...v, mode: 'auto' })} /> {tx('auto')}</label>
        <label className="check"><input type="radio" checked={v.mode === 'manual'} onChange={() => set({ ...v, mode: 'manual' })} /> {tx('manual')}</label>
      </div>
      {v.mode === 'auto' ? <>
        <p className="muted small">{tx('autoNote')}</p>
        <div className="grid2">{(autoB || []).map((b) => <BuildCheck key={b.k} title={KINDS[b.k][L]} parts={b.parts} tx={tx} lang={lang} />)}</div>
        {autoB?.length ? <button type="button" className="ghost" onClick={() => set({ mode: 'manual', items: autoB.map((b) => ({ k: b.k, title: { ...E3 }, gone: 'auto', parts: b.parts })) })}>{tx('fromAuto')}</button> : null}
      </> : <>
        <p className="muted small">{tx('manualNote')}</p>
        {!items.length && autoB?.length ? <button type="button" className="ghost" onClick={() => setItems(autoB.map((b) => ({ k: b.k, title: { ...E3 }, gone: 'auto', parts: b.parts })))}>{tx('fromAuto')}</button> : null}
        <div style={{ display: 'grid', gap: 14 }}>
          {items.map((b, i) => (
            <BuildEditor key={i} b={b} n={i + 1} tx={tx} L={L} lang={lang}
              set={(x) => setItems(items.map((y, j) => (j === i ? x : y)))}
              onUp={() => move(i, -1)} onDown={() => move(i, 1)} onDel={() => setItems(items.filter((_, j) => j !== i))} />
          ))}
        </div>
        {items.length < 4 ? <button type="button" className="ghost" onClick={() => setItems([...items, { k: 'gamer', title: { ...E3 }, gone: 'hide', parts: {} }])}>{tx('add')}</button> : null}
      </>}
      <AiPanel tx={tx} L={L} lang={lang} count={v.mode === 'manual' ? items.length : 0}
        use={(b, at) => {
          const base = v.mode === 'manual' ? items : [];
          const next = at === null ? [...base, b].slice(0, 4) : base.map((x, j) => (j === at ? b : x));
          set({ mode: 'manual', items: next });
        }} />
    </section>
  );
}

/** live check of a build: parts with photo / price, remarks, total */
function BuildCheck({ title, parts, tx, lang }: { title?: string; parts: Partial<Record<Role, number>>; tx: (k: keyof typeof TX) => string; lang: 'ru' | 'en' }) {
  const [c, setC] = useState<Check | null>(null), [err, setErr] = useState('');
  const key = JSON.stringify(parts);
  useEffect(() => {
    setErr('');
    const tm = setTimeout(() => webCheck(parts).then(setC).catch((e) => setErr(e.message)), 350);
    return () => clearTimeout(tm);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className="error small">{err}</div>;
  if (!c) return <p className="muted small">{tx('checking')}</p>;
  const conflict = c.issues.some((i) => i.kind === 'conflict') || c.missing.length > 0;
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12, display: 'grid', gap: 6, alignContent: 'start' }}>
      {title ? <b>{title}</b> : null}
      {title ? c.parts.map((p) => (
        <div key={p.code} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {p.image ? <img src={p.image} alt="" style={{ width: 32, height: 32, objectFit: 'contain', flex: 'none' }} /> : <span style={{ width: 32 }} />}
          <span className="small" style={{ flex: 1, minWidth: 0 }}>{ROLES.find((r) => r.r === p.role)?.n[lang === 'ru' ? 0 : 1]}: #{p.code} {p.name}</span>
          <b className="small" style={{ whiteSpace: 'nowrap' }}>{money(p.price)}</b>
        </div>
      )) : null}
      {c.spec.filter(Boolean).length ? <span className="muted small">{c.spec.filter(Boolean).join(' · ')}</span> : null}
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{tx('total')}</span><b>{money(c.price)}</b></div>
      {c.missing.length ? <span className="small error">{tx('missing')} {c.missing.map((m) => ROLES.find((r) => r.r === m)?.n[lang === 'ru' ? 0 : 1]).join(', ')}</span> : null}
      {c.issues.map((i, j) => (
        <span key={j} className="small" style={{ color: i.kind === 'conflict' ? '#d33' : i.kind === 'warn' ? '#b26a00' : 'var(--muted, #667)' }}>
          {i.kind === 'conflict' ? '✕' : i.kind === 'warn' ? '⚠' : 'ℹ'} {lang === 'ru' ? i.ru : i.en}{i.arg ? ` (${i.arg})` : ''}
        </span>
      ))}
      <b className="small" style={{ color: conflict ? '#d33' : '#1a8f4c' }}>{conflict ? tx('conflict') : tx('okAll')}</b>
    </div>
  );
}

function BuildEditor({ b, n, set, onUp, onDown, onDel, tx, L, lang }: {
  b: BuildCfg; n: number; set: (b: BuildCfg) => void; onUp: () => void; onDown: () => void; onDel: () => void;
  tx: (k: keyof typeof TX) => string; L: 0 | 1; lang: 'ru' | 'en';
}) {
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 14, padding: 14, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>#{n}</b>
        <label>{tx('style')} <select value={b.k} onChange={(e) => set({ ...b, k: e.target.value as Kind })}>
          {(Object.keys(KINDS) as Kind[]).map((k) => <option key={k} value={k}>{KINDS[k][L]}</option>)}</select></label>
        <label>{tx('gone')} <select value={b.gone} onChange={(e) => set({ ...b, gone: e.target.value as BuildCfg['gone'] })}>
          <option value="hide">{tx('goneHide')}</option><option value="auto">{tx('goneAuto')}</option></select></label>
        <span style={{ flex: 1 }} />
        <button type="button" className="ghost" onClick={onUp}>{tx('up')}</button>
        <button type="button" className="ghost" onClick={onDown}>{tx('down')}</button>
        <button type="button" className="ghost" onClick={onDel}>{tx('del')}</button>
      </div>
      <small className="muted">{tx('name')}</small>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 6 }}>
        {(['hy', 'ru', 'en'] as const).map((l) => <input key={l} placeholder={l.toUpperCase()} maxLength={40} value={b.title[l]} onChange={(e) => set({ ...b, title: { ...b.title, [l]: e.target.value } })} />)}
      </div>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 6 }}>
          {ROLES.map((r) => <PartRow key={r.r} role={r} code={b.parts[r.r]} tx={tx} L={L}
            set={(code) => { const parts = { ...b.parts }; if (code) parts[r.r] = code; else delete parts[r.r]; set({ ...b, parts }); }} />)}
        </div>
        <BuildCheck parts={b.parts} tx={tx} lang={lang} />
      </div>
    </div>
  );
}

/** one part: chosen product (photo, name, price, ×) or a search inside the role's category */
function PartRow({ role, code, set, tx, L }: { role: (typeof ROLES)[number]; code?: number; set: (c?: number) => void; tx: (k: keyof typeof TX) => string; L: 0 | 1 }) {
  const [card, setCard] = useState<Card | null | undefined>(undefined);
  const [q, setQ] = useState(''), [res, setRes] = useState<Card[]>([]), [open, setOpen] = useState(false);
  useEffect(() => {
    if (!code) { setCard(undefined); return; }
    if (card?.code === code) return;
    api<{ items: Card[] }>(`/shop/products/by-ids?codes=${code}`).then((r) => setCard(r.items[0] ?? null)).catch(() => setCard(null));
  }, [code]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const s = q.trim();
    const tm = setTimeout(() => api<{ items: Card[] }>(`/shop/products?cat=${role.cat}&limit=30&sort=cheap${s ? `&q=${encodeURIComponent(s)}` : ''}`)
      .then((r) => setRes(r.items)).catch(() => setRes([])), 250);
    return () => clearTimeout(tm);
  }, [q, open, role.cat]);
  const label = <b className="small" style={{ width: 118, flex: 'none' }}>{role.n[L]}{role.need ? ' *' : ''}</b>;
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        {label}
        {code ? <>
          {card?.image ? <img src={card.image} alt="" style={{ width: 30, height: 30, objectFit: 'contain', flex: 'none' }} /> : null}
          <span className={card === null ? 'small error' : 'small'} style={{ flex: 1, minWidth: 0 }}>#{code} {card ? card.name : card === null ? tx('soldOut') : '…'}</span>
          {card ? <b className="small" style={{ whiteSpace: 'nowrap' }}>{money(card.price)}</b> : null}
          <button type="button" className="ghost" onClick={() => { setOpen(!open); setQ(''); }}>✎</button>
          <button type="button" className="ghost" onClick={() => set(undefined)}>×</button>
        </> : <button type="button" className="ghost small" style={{ flex: 1, textAlign: 'left' }} onClick={() => setOpen(!open)}>
          {tx('none')}{role.need ? '' : ` (${tx('opt')})`}</button>}
      </div>
      {open ? <div style={{ marginLeft: 124 }}>
        <input autoFocus style={{ width: '100%', boxSizing: 'border-box' }} placeholder={tx('find')} value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }} />
        <div style={{ border: '1px solid var(--line)', borderRadius: 8, marginTop: 4, maxHeight: 260, overflow: 'auto', background: 'var(--card, #fff)' }}>
          {res.map((r) => (
            <button key={r.code} type="button" className="ghost" style={{ display: 'flex', gap: 8, alignItems: 'center', width: '100%', textAlign: 'left' }}
              onClick={() => { setCard(r); set(r.code); setOpen(false); setQ(''); }}>
              {r.image ? <img src={r.image} alt="" style={{ width: 28, height: 28, objectFit: 'contain', flex: 'none' }} /> : <span style={{ width: 28 }} />}
              <span className="small" style={{ flex: 1 }}>#{r.code} {r.name}</span><b className="small" style={{ whiteSpace: 'nowrap' }}>{money(r.price)}</b>
            </button>
          ))}
        </div>
      </div> : null}
    </div>
  );
}

/** AI draft: type + budget + wish → suggested parts, checked by the site; "use" puts it into the list (not saved yet) */
function AiPanel({ tx, L, lang, count, use }: { tx: (k: keyof typeof TX) => string; L: 0 | 1; lang: 'ru' | 'en'; count: number; use: (b: BuildCfg, at: number | null) => void }) {
  const [k, setK] = useState<Kind>('gamer'), [budget, setBudget] = useState(''), [note, setNote] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [d, setD] = useState<{ k: Kind; parts: Partial<Record<Role, number>>; title: L3; why: { ru: string; en: string } } | null>(null);
  const [at, setAt] = useState(0);
  const go = async () => {
    setBusy(true); setErr(''); setD(null);
    try {
      setD(await api('/admin/home-builds/ai', { method: 'POST', body: JSON.stringify({ k, budget: Number(budget.replace(/\D/g, '')) || 0, note }) }));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div style={{ border: '1px dashed var(--line)', borderRadius: 14, padding: 14, display: 'grid', gap: 8, marginTop: 6 }}>
      <b>{tx('aiTitle')}</b>
      <p className="muted small" style={{ margin: 0 }}>{tx('aiNote')}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={k} onChange={(e) => setK(e.target.value as Kind)}>{(Object.keys(KINDS) as Kind[]).map((x) => <option key={x} value={x}>{KINDS[x][L]}</option>)}</select>
        <input style={{ width: 170 }} inputMode="numeric" placeholder={tx('budget')} value={budget} onChange={(e) => setBudget(e.target.value)} />
        <input style={{ flex: 1, minWidth: 220 }} placeholder={tx('note')} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        <button type="button" disabled={busy} onClick={go}>{busy ? tx('asking') : tx('ai')}</button>
      </div>
      {err ? <div className="error small">{err}</div> : null}
      {d ? <>
        <b>{d.title?.[lang] || d.title?.ru}</b>
        {d.why?.[lang] ? <p className="small" style={{ margin: 0 }}>{d.why[lang]}</p> : null}
        <BuildCheck title={KINDS[d.k][L]} parts={d.parts} tx={tx} lang={lang} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {count < 4 ? <button type="button" onClick={() => use({ k: d.k, title: d.title, gone: 'hide', parts: d.parts }, null)}>{tx('useNew')}</button> : null}
          {count ? <>
            <button type="button" className="ghost" onClick={() => use({ k: d.k, title: d.title, gone: 'hide', parts: d.parts }, at)}>{tx('useAs')}</button>
            <select value={at} onChange={(e) => setAt(Number(e.target.value))}>{Array.from({ length: count }, (_, i) => <option key={i} value={i}>#{i + 1}</option>)}</select>
          </> : null}
        </div>
      </> : null}
    </div>
  );
}
