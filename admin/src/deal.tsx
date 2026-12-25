/**
 * "Товар дня" (/admin/deal, super admin; backend deal.ts + deal-admin.ts): products sold at Access «Диллерская цена 2» until midnight.
 * Only what the owner asked for: on / off, how many random products a day, minimum stock, and where from (all categories, chosen ones, or one product).
 * Below the form — what is on the site now. The other rules of the random choice are fixed in deal.ts.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { CatPicker, useSiteCats } from './product-categories';
import { useT } from './pages';

type Mode = 'all' | 'cats' | 'item';
type Settings = { on: boolean; count: number; minQty: number; mode: Mode; categoryIds: number[]; code: number | null };
type Prod = { code: number; name: string; image: string | null; was: number; price: number; quantity: number };
type Check = { product: Prod | null; problem: string | null };
type Data = { settings: Settings; until: string | null; today: Prod[]; /** sold out in Access today: no other product until midnight */ over: Prod[]; item: Check | null };

const TX = {
  title: ['Товар дня', 'Product of the day'],
  intro: ['Товары продаются по «Диллерской цене 2» до полуночи, на следующий день выбираются новые. На сайте у них огненная рамка и обратный отсчёт, в своих категориях они стоят первыми. Если товар дня закончился в Access, замены до полуночи нет: в его категориях написано, через сколько будет следующий.',
    'Products are sold at dealer price 2 until midnight, the next day new ones are chosen. On the site they have a hot frame and a countdown and stand first in their categories. If one sells out in Access, nothing replaces it until midnight: its categories say when the next one comes.'],
  on: ['Включено', 'On'], count: ['Сколько товаров в день (выбираются случайно)', 'Products a day (chosen at random)'],
  minQty: ['Минимальный остаток, шт (если товара меньше, он не выбирается)', 'Minimum stock, pcs (products with less are not chosen)'], stock: ['в наличии', 'in stock'], pcs: ['шт', 'pcs'],
  from: ['Из каких товаров', 'From which products'], all: ['Все категории', 'All categories'], cats: ['Выбранные категории', 'Chosen categories'], item: ['Один товар', 'One product'],
  pick: ['Выбрать категории…', 'Choose categories…'], done: ['Готово', 'Done'], del: ['Убрать', 'Remove'],
  itemN: ['Этот товар будет товаром дня каждый день, пока он есть в наличии.', 'This product is the product of the day every day while it is in stock.'], find: ['Название или код товара', 'Product name or code'], other: ['Выбрать другой', 'Choose another'],
  fit: ['Подходит товаров', 'Suitable products'], few: ['— меньше, чем вы указали', '— fewer than you asked for'],
  price: ['Цена', 'Price'], dealer: ['Диллерская цена 2', 'Dealer price 2'],
  save: ['Сохранить', 'Save'], saved: ['Сохранено — сайт обновится в течение минуты', 'Saved — the site updates within a minute'], unsaved: ['Есть несохранённые изменения', 'Unsaved changes'],
  now: ['Сейчас на сайте', 'On the site now'], off: ['Выключено — на сайте товара дня нет.', 'Off — nothing on the site.'], over: ['Закончился сегодня, следующий будет после полуночи:', 'Sold out today, the next one comes after midnight:'], empty: ['Сейчас подходящего товара нет.', 'No suitable product right now.'], left: ['до конца', 'time left'], site: ['на сайте ↗', 'on the site ↗'],
} as const;

function Left({ until }: { until: string }) {
  const [n, setN] = useState(Date.now());
  useEffect(() => { const h = setInterval(() => setN(Date.now()), 1000); return () => clearInterval(h); }, []);
  const s = Math.max(0, Math.floor((Date.parse(until) - n) / 1000));
  return <b style={{ fontVariantNumeric: 'tabular-nums' }}>{[Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, '0')).join(':')}</b>;
}

export function DealPage() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  const tx = (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
  const { fmt } = useT();
  const cats = useSiteCats();
  const [d, setD] = useState<Data | null>(null), [f, setF] = useState<Settings | null>(null), [cnt, setCnt] = useState('1'), [min, setMin] = useState('1');
  const [item, setItem] = useState<Check | null>(null), [fit, setFit] = useState<number | null>(null);
  const [q, setQ] = useState(''), [res, setRes] = useState<{ code: number; name: string; image: string | null }[]>([]);
  const [pick, setPick] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = (r: Data) => { setD(r); setF(r.settings); setCnt(String(r.settings.count)); setMin(String(r.settings.minQty)); setItem(r.item); };
  const fail = (e: Error) => setMsg({ ok: false, text: e.message });
  useEffect(() => { api<Data>('/admin/deal').then(load).catch(fail); }, []);

  const src = f && f.mode !== 'item' && (f.mode === 'all' || f.categoryIds.length) ? JSON.stringify({ mode: f.mode, categoryIds: f.categoryIds, minQty: Number(min) || 1 }) : '';
  useEffect(() => {
    setFit(null);
    if (!src) return;
    let live = true;
    api<{ count: number }>('/admin/deal/preview', { method: 'POST', body: src }).then((r) => { if (live) setFit(r.count); }).catch(() => {});
    return () => { live = false; };
  }, [src]);
  useEffect(() => {
    const s = q.trim(); if (s.length < 2) { setRes([]); return; }
    let live = true;
    const h = setTimeout(() => api<{ items: typeof res }>(`/shop/products?limit=8&q=${encodeURIComponent(s)}`).then((r) => { if (live) setRes(r.items); }).catch(() => {}), 300);
    return () => { live = false; clearTimeout(h); };
  }, [q]);

  const note = msg && <span className={`save-note ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}>{msg.ok ? '✓' : '⚠'} {msg.text}</span>;
  if (!d || !f) return <><header className="page-head"><h1>{tx('title')}</h1></header>{note || <p className="muted">…</p>}</>;

  const set = (x: Partial<Settings>) => { setMsg(null); setF({ ...f, ...x }); };
  const body = { ...f, count: Number(cnt) || 1, minQty: Number(min) || 1 };
  const dirty = JSON.stringify(body) !== JSON.stringify(d.settings);
  const ready = !f.on || f.mode === 'all' || (f.mode === 'cats' ? f.categoryIds.length > 0 : !!item?.product && !item.problem);
  async function save() {
    setBusy(true); setMsg(null);
    try { load(await api<Data>('/admin/deal', { method: 'PUT', body: JSON.stringify(body) })); setMsg({ ok: true, text: tx('saved') }); } catch (e) { fail(e as Error); } finally { setBusy(false); }
  }
  const row = (x: Prod, extra?: React.ReactNode) => (
    <div key={x.code} className="dl-row">{x.image ? <img src={x.image} alt="" /> : <span className="dl-noimg" />}<Link className="dl-n" to={`/products/code/${x.code}`}>#{x.code} {x.name}</Link>
      {x.price > 0 && <span className="dl-pr"><s>{fmt.num(x.was, 0)} ֏</s> <b>{fmt.num(x.price, 0)} ֏</b> <span className="tag ok">−{Math.round((1 - x.price / x.was) * 100)}%</span></span>}<span className="small muted">{tx('stock')} {fmt.num(x.quantity, 0)} {tx('pcs')}</span>{extra}</div>
  );
  const num = (k: 'count' | 'minQty', v: string, put: (x: string) => void, max: number) => (
    <label>{tx(k)}<input className="dl-cnt" type="number" min={1} max={max} value={v} onChange={(e) => { setMsg(null); put(e.target.value.replace(/\D/g, '').slice(0, String(max).length)); }} onBlur={() => put(String(Math.min(max, Math.max(1, Number(v) || 1))))} /></label>
  );
  const radio = (m: Mode) => <label className="check"><input type="radio" name="dl-mode" checked={f.mode === m} onChange={() => set({ mode: m })} /> {tx(m)}</label>;

  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <p className="muted" style={{ maxWidth: 760 }}>{tx('intro')}</p>

      <section className="card cu-form dl-card">
        <label className="check"><input type="checkbox" checked={f.on} onChange={(e) => set({ on: e.target.checked })} /> <b>{tx('on')}</b></label>
        <fieldset className="dl-src">
          <legend>{tx('from')}</legend>
          {radio('all')}
          {radio('cats')}
          {f.mode === 'cats' && <div className="dl-sub">
            <div className="dc-cats">{f.categoryIds.map((id) => <span key={id} className="pf-chip">{cats.path(id) || `#${id}`}<button type="button" className="dc-x" aria-label={tx('del')} onClick={() => set({ categoryIds: f.categoryIds.filter((x) => x !== id) })}>×</button></span>)}</div>
            <button type="button" className="secondary" onClick={() => setPick(true)}>{tx('pick')}</button>
          </div>}
          {radio('item')}
          {f.mode === 'item' && <div className="dl-sub">
            {item?.product && row(item.product)}
            {item?.problem && <div className="error small">{item.problem}</div>}
            <input className="dl-q" value={q} placeholder={tx(item?.product ? 'other' : 'find')} aria-label={tx('find')} onChange={(e) => { setQ(e.target.value); setMsg(null); }} />
            {res.length > 0 && <div className="dl-res">{res.map((r) => (
              <button key={r.code} type="button" className="ghost" onClick={() => { setQ(''); setRes([]); api<Check>(`/admin/deal/check?code=${r.code}`).then((c) => { setItem(c); set({ code: r.code }); }).catch(fail); }}>
                {r.image ? <img src={r.image} alt="" /> : <span className="dl-noimg" />}<span>#{r.code} {r.name}</span></button>))}</div>}
            <p className="small muted" style={{ margin: '6px 0 0' }}>{tx('itemN')}</p>
          </div>}
        </fieldset>
        {f.mode !== 'item' && num('count', cnt, setCnt, 50)}
        {f.mode !== 'item' && num('minQty', min, setMin, 1000)}
        <div>{tx('price')}: <b>{tx('dealer')}</b></div>
        {fit !== null && <div className="small muted">{tx('fit')}: <b className={fit ? '' : 'error'}>{fmt.num(fit, 0)}</b>{fit < body.count ? ` ${tx('few')}` : ''}</div>}
        <div className="save-row" style={{ margin: 0 }}>
          <button type="button" disabled={busy || !ready || !dirty} onClick={save}>{tx('save')}</button>
          {note || (dirty ? <span className="small muted">{tx('unsaved')}</span> : null)}
        </div>
      </section>

      <section className="card dl-card dl-now">
        <h2>{tx('now')}{d.until && d.today.length > 0 ? <span className="small muted" style={{ fontWeight: 400 }}> · {tx('left')} <Left until={d.until} /></span> : null}</h2>
        {!d.settings.on ? <p className="muted">{tx('off')}</p> : !d.today.length && !d.over.length ? <p className="muted">{tx('empty')}</p>
          : d.today.map((x) => row(x, <a className="small" href={`/product/p-${x.code}`} target="_blank" rel="noreferrer">{tx('site')}</a>))}
        {d.settings.on && d.over.length > 0 && <><p className="muted">{tx('over')}</p>{d.over.map((x) => row(x))}</>}
      </section>

      {pick && <CatPicker idx={cats} title={tx('cats')} initial={f.categoryIds} onClose={() => setPick(false)}
        actions={[{ label: tx('done'), primary: true, run: (ids) => { set({ categoryIds: ids }); setPick(false); } }]} />}
    </>
  );
}
