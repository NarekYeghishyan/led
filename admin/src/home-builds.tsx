/**
 * «Готовые сборки» card of the admin "Главная страница" (home block `builds`, backend site-blocks.ts cleanBuilds):
 * automatic (web lib/builds.ts name rules) or up to 4 own builds — a product per part role, picked by name / code in that role's category.
 * Every build is checked live by the storefront's configurator rules (web route /build-check): a build with a conflict is not shown on
 * the site. The status under an own build is what the home page really does with it now (`site` of /build-check). HowItWorks = the rules in
 * words for the administrator: keep it in step with web lib/builds.ts, the cart and orders.ts. "✨ Предложить AI" (backend site-builds.ts) drafts a build from in-stock products; nothing is saved until "use" + Save.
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
  /** own build only: what the home page does with it now */
  site?: { shown: boolean; why: 'gone' | 'noswap' | 'missing' | 'conflict' | null; roles: Role[]; swapped: { role: Role; from: number; to: Card }[]; price: number };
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
  shownNow: ['✓ Совместимо, показывается на сайте', '✓ Compatible, shown on the site'],
  hidGone: ['✕ Сейчас скрыта на сайте: закончилась деталь. Когда она снова будет в наличии, сборка вернётся сама.', '✕ Hidden on the site now: a part sold out. The build comes back by itself when the part is in stock again.'],
  hidSwap: ['✕ Сейчас скрыта на сайте: деталь закончилась, подходящей замены в наличии нет.', '✕ Hidden on the site now: a part sold out and there is no fitting replacement in stock.'],
  goneL: ['Нет в наличии:', 'Not in stock:'], swapL: ['на сайте вместо', 'on the site instead of'],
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
const webCheck = async (parts: Partial<Record<Role, number>>, own?: { k: Kind; gone: BuildCfg['gone'] }): Promise<Check> => {
  const qs = new URLSearchParams(Object.entries({ ...parts, ...own }).filter(([, v]) => v).map(([k, v]) => [k, String(v)]));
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
      <HowItWorks L={L} />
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
        <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'minmax(0, 1fr)' }}>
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

const HOW: { t: [string, string]; d: [string, string]; warn?: true }[] = [
  { t: ['На главной', 'Home page'], d: ['Показываются только детали в наличии, цена сборки — сумма их текущих цен. Продажа, внесённая в Access, доходит до сайта за 1–2 минуты.', 'Only parts in stock are shown, the price of a build is the sum of their current prices. A sale entered in Access reaches the site in 1–2 minutes.'] },
  { t: ['Режим «Автоматически»', 'Automatic mode'], d: ['Вместо закончившейся детали сайт сам берёт другую подходящую. Если подходящей нет, эта сборка не показывается, пока деталь не появится.', 'The site takes another fitting part instead of the sold-out one. If there is none, that build is not shown until a part arrives.'] },
  { t: ['Режим «Свои сборки»', 'Own builds'], d: ['Работает настройка «Если деталь закончилась» у каждой сборки. «Скрыть сборку»: сборка исчезает с главной и возвращается сама, когда деталь снова в наличии. «Заменить автоматически»: сайт временно ставит другую подходящую деталь, а если её нет, скрывает сборку. Сборка с несовместимыми деталями или без обязательной детали (*) тоже не показывается.', 'The setting "If a part sells out" of each build decides. "Hide the build": it leaves the home page and comes back by itself when the part is in stock again. "Replace automatically": the site uses another fitting part for the time being, and hides the build if there is none. A build with conflicting parts or without a required part (*) is not shown either.'] },
  { t: ['Страница конфигуратора', 'Configurator page'], d: ['В списках только товары в наличии. Если деталь закончилась, пока у покупателя была открыта главная, её строка в конфигураторе будет пустой, и он выберет другую. Без обязательной детали сборку нельзя положить в корзину.', 'The lists have only products in stock. If a part sold out while the customer had the home page open, its row in the configurator is empty and they choose another one. A build without a required part can\'t be added to the cart.'] },
  { t: ['Корзина и заказ', 'Cart and order'], d: ['Закончившуюся деталь заказать нельзя: она убирается из корзины с сообщением, и заказ с ней сайт не примет. Остальные детали сборки остаются в корзине.', 'A sold-out part can\'t be ordered: it is removed from the cart with a message, and the site refuses an order with it. The other parts of the build stay in the cart.'] },
  { t: ['Количество проверяется при заказе, но товар не резервируется', 'Quantity is checked, but products are not reserved'], warn: true, d: ['Сайт не примет заказ, в котором штук больше, чем осталось в Access. Но если осталась 1 штука, её могут заказать два покупателя по очереди: остаток уменьшается только после продажи в Access. Перед подтверждением заказа проверьте остаток.', 'The site refuses an order for more pieces than Access has. But with 1 piece left, two customers can still order it one after the other: the stock only goes down after the sale in Access. Check the stock before you confirm an order.'] },
];
/** the rules in words, open until the administrator closes it (remembered in this browser) */
function HowItWorks({ L }: { L: 0 | 1 }) {
  const KEY = 'led-builds-how';
  return (
    <details className="hb-how" open={localStorage.getItem(KEY) !== '0'} onToggle={(e) => localStorage.setItem(KEY, e.currentTarget.open ? '1' : '0')}>
      <summary>{['Как это работает и что будет, если деталь закончилась', 'How it works and what happens when a part sells out'][L]}</summary>
      <dl>
        {HOW.map((x) => <div key={x.t[1]} className={x.warn ? 'warn' : ''}><dt>{x.t[L]}</dt><dd>{x.d[L]}</dd></div>)}
        <div><dt>Telegram</dt><dd>{['Когда своя сборка скрыта с главной, администратору приходит сообщение с причиной. Включить или выключить:', 'When an own build is hidden from the home page, the administrator gets a message with the reason. Switch it on or off:'][L]}{' '}
          <a href="/admin/telegram" target="_blank" rel="noreferrer">{['«Telegram» → «Уведомления администратору»', '"Telegram" → "Administrator alerts"'][L]}</a>.</dd></div>
      </dl>
    </details>
  );
}

/** live check of a build: parts with photo / price, remarks, total */
function BuildCheck({ title, parts, own, tx, lang }: { title?: string; own?: { k: Kind; gone: BuildCfg['gone'] }; parts: Partial<Record<Role, number>>; tx: (k: keyof typeof TX) => string; lang: 'ru' | 'en' }) {
  const [c, setC] = useState<Check | null>(null), [err, setErr] = useState('');
  const key = JSON.stringify([parts, own]);
  useEffect(() => {
    setErr('');
    const tm = setTimeout(() => webCheck(parts, own).then(setC).catch((e) => setErr(e.message)), 350);
    return () => clearTimeout(tm);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className="error small">{err}</div>;
  if (!c) return <p className="muted small">{tx('checking')}</p>;
  const nm = (r: Role) => ROLES.find((x) => x.r === r)?.n[lang === 'ru' ? 0 : 1];
  const conflict = c.site ? !c.site.shown : c.issues.some((i) => i.kind === 'conflict') || c.missing.length > 0;
  const missing = c.missing.filter((m) => !c.gone.some((g) => g.role === m)); // sold out is not "not chosen"
  const status = !c.site ? (conflict ? 'conflict' : 'okAll') : c.site.shown ? 'shownNow' : c.site.why === 'gone' ? 'hidGone' : c.site.why === 'noswap' ? 'hidSwap' : 'conflict';
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12, display: 'grid', gap: 6, alignContent: 'start', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      {title ? <b>{title}</b> : null}
      {title ? c.parts.map((p) => (
        <div key={p.code} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {p.image ? <img src={p.image} alt="" style={{ width: 32, height: 32, objectFit: 'contain', flex: 'none' }} /> : <span style={{ width: 32 }} />}
          <span className="small" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{ROLES.find((r) => r.r === p.role)?.n[lang === 'ru' ? 0 : 1]}: #{p.code} {p.name}</span>
          <b className="small" style={{ whiteSpace: 'nowrap' }}>{money(p.price)}</b>
        </div>
      )) : null}
      {c.spec.filter(Boolean).length ? <span className="muted small">{c.spec.filter(Boolean).join(' · ')}</span> : null}
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{tx('total')}</span><b>{money(c.site?.shown ? c.site.price : c.price)}</b></div>
      {missing.length ? <span className="small error">{tx('missing')} {missing.map(nm).join(', ')}</span> : null}
      {c.gone.length ? <span className="small error">{tx('goneL')} {c.gone.map((g) => `${nm(g.role)} #${g.code}`).join(', ')}</span> : null}
      {c.site?.swapped.map((x) => <span key={x.role} className="small" style={{ color: '#b26a00' }}>⇄ {nm(x.role)}: #{x.to.code} {x.to.name} ({money(x.to.price)}) — {tx('swapL')} #{x.from}</span>)}
      {c.issues.map((i, j) => (
        <span key={j} className="small" style={{ color: i.kind === 'conflict' ? '#d33' : i.kind === 'warn' ? '#b26a00' : 'var(--muted, #667)' }}>
          {i.kind === 'conflict' ? '✕' : i.kind === 'warn' ? '⚠' : 'ℹ'} {lang === 'ru' ? i.ru : i.en}{i.arg ? ` (${i.arg})` : ''}
        </span>
      ))}
      <b className="small" style={{ color: conflict ? '#d33' : '#1a8f4c' }}>{tx(status)}</b>
    </div>
  );
}

function BuildEditor({ b, n, set, onUp, onDown, onDel, tx, L, lang }: {
  b: BuildCfg; n: number; set: (b: BuildCfg) => void; onUp: () => void; onDown: () => void; onDel: () => void;
  tx: (k: keyof typeof TX) => string; L: 0 | 1; lang: 'ru' | 'en';
}) {
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 14, padding: 14, display: 'grid', gap: 10, gridTemplateColumns: 'minmax(0, 1fr)' }}>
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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
        {(['hy', 'ru', 'en'] as const).map((l) => <input key={l} style={{ minWidth: 0 }} placeholder={l.toUpperCase()} maxLength={40} value={b.title[l]} onChange={(e) => set({ ...b, title: { ...b.title, [l]: e.target.value } })} />)}
      </div>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          {ROLES.map((r) => <PartRow key={r.r} role={r} code={b.parts[r.r]} tx={tx} L={L}
            set={(code) => { const parts = { ...b.parts }; if (code) parts[r.r] = code; else delete parts[r.r]; set({ ...b, parts }); }} />)}
        </div>
        <BuildCheck parts={b.parts} own={{ k: b.k, gone: b.gone }} tx={tx} lang={lang} />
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
  const label = <b className="small hb-role">{role.n[L]}{role.need ? ' *' : ''}</b>;
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <div className="hb-part">
        {label}
        {code ? <>
          {card?.image ? <img src={card.image} alt="" style={{ width: 30, height: 30, objectFit: 'contain', flex: 'none' }} /> : null}
          <span className={card === null ? 'small error' : 'small'} style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>#{code} {card ? card.name : card === null ? tx('soldOut') : '…'}</span>
          {card ? <b className="small" style={{ whiteSpace: 'nowrap' }}>{money(card.price)}</b> : null}
          <button type="button" className="ghost" onClick={() => { setOpen(!open); setQ(''); }}>✎</button>
          <button type="button" className="ghost" onClick={() => set(undefined)}>×</button>
        </> : <button type="button" className="ghost small" style={{ flex: 1, textAlign: 'left' }} onClick={() => setOpen(!open)}>
          {tx('none')}{role.need ? '' : ` (${tx('opt')})`}</button>}
      </div>
      {open ? <div className="hb-find">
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
