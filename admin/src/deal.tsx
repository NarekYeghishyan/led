/**
 * "Товар дня" (/admin/deal, super admin; backend deal.ts + deal-admin.ts): one product a day at Access «Диллерская цена 2».
 * Today's product (change it by hand or pick another automatically), plan for the coming days, settings of the automatic choice with a
 * live count of suitable products, history of the last 60 days.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { useSiteCats } from './product-categories';
import { useT } from './pages';

type Settings = { on: boolean; auto: boolean; first: boolean; photo: boolean; extra: number; minPct: number; maxPct: number; minPrice: number; maxPrice: number; minQty: number; repeat: number; categoryIds: number[] };
type Num = 'extra' | 'minPct' | 'maxPct' | 'minPrice' | 'maxPrice' | 'minQty' | 'repeat';
type Form = Omit<Settings, Num> & Record<Num, string>;
type Cand = { code: number; name: string; image: string | null; was: number; price: number; pct: number; quantity: number };
type Row = { id: number; day: string; price: number | null; was: number | null; source: 'auto' | 'manual'; by: string | null; code: number; name: string; image: string | null; quantity: number; productId: number; problem?: string | null };
type Data = { settings: Settings; day: string; until: string | null; today: Row | null; plan: Row[]; history: Row[] };
const NUMS: Num[] = ['extra', 'minPct', 'maxPct', 'minPrice', 'maxPrice', 'minQty', 'repeat'];
const toForm = (s: Settings) => ({ ...s, ...Object.fromEntries(NUMS.map((k) => [k, k === 'maxPrice' && !s[k] ? '' : String(s[k])])) }) as unknown as Form;
const toBody = (f: Form) => ({ ...f, ...Object.fromEntries(NUMS.map((k) => [k, f[k].replace(',', '.')])) });
const dmy = (s: string) => s.split('-').reverse().join('.');

const TX = {
  title: ['Товар дня', 'Product of the day'],
  intro: ['Каждый день один товар продаётся по «Диллерской цене 2» из Access — до полуночи по Еревану. На сайте у него огненная рамка, метка «Товар дня» и обратный отсчёт, а в своих категориях он стоит первым. Цена в долларах переводится по последнему курсу из Access и округляется вверх до 100 ֏. Корзина, оформление и оплата берут эту же цену; скидка по статусу клиента на него не действует. Цены в Access не меняются.',
    'Every day one product is sold at Access dealer price 2, until midnight in Yerevan. On the site it has a hot frame, a "Deal of the day" label and a countdown, and stands first in its categories. Dollar prices use the latest Access rate and are rounded up to 100 ֏. Cart, checkout and payment use the same price; the customer-status discount does not apply to it. Access prices are not changed.'],
  now: ['Сегодня', 'Today'], isOff: ['Выключено — на сайте товара дня нет.', 'Off — there is no product of the day on the site.'],
  empty: ['На сегодня товара нет. Выберите его ниже или включите автоматический выбор.', 'No product for today. Pick one below or turn on the automatic choice.'],
  left: ['До конца', 'Time left'], other: ['Выбрать другой автоматически', 'Pick another automatically'], otherQ: ['Заменить сегодняшний товар? Прежний сразу вернётся к обычной цене.', 'Replace today\'s product? The old one returns to its normal price at once.'],
  auto: ['автоматически', 'automatic'], manual: ['вручную', 'by hand'], stock: ['в наличии', 'in stock'], site: ['на сайте ↗', 'on the site ↗'],
  pick: ['Выбрать товар вручную', 'Pick a product by hand'], find: ['Название или код товара', 'Product name or code'], date: ['День', 'Day'],
  set: ['Назначить', 'Set'], dealer: ['Цена дня', 'Deal price'], plan: ['Запланировано', 'Planned'], noPlan: ['Ничего не запланировано — товары выбираются автоматически.', 'Nothing planned — products are chosen automatically.'],
  noPlanM: ['Ничего не запланировано, а автоматический выбор выключен — товара дня не будет.', 'Nothing planned and the automatic choice is off — there will be no product of the day.'],
  planN: ['Цена посчитается заново в начале дня. Если товар к тому дню закончится, автоматически выберется другой (если автовыбор включён).', 'The price is calculated again when the day starts. If the product is sold out by then, another one is chosen (when the automatic choice is on).'],
  del: ['Убрать', 'Remove'], settings: ['Настройки', 'Settings'], on: ['Товар дня включён', 'Product of the day is on'], autoL: ['Выбирать автоматически, если на день ничего не назначено', 'Choose automatically when nothing is set for the day'],
  first: ['Показывать первым в своих категориях', 'Show first in its categories'], extra: ['Наценка к диллерской цене 2, %', 'Add to dealer price 2, %'],
  rules: ['Условия автоматического выбора', 'Rules of the automatic choice'], minPct: ['Скидка от, %', 'Discount from, %'], maxPct: ['Скидка до, %', 'Discount to, %'],
  maxN: ['Верхняя граница защищает от ошибок в диллерской цене.', 'The upper limit protects from typing errors in the dealer price.'],
  minPrice: ['Обычная цена от, ֏', 'Normal price from, ֏'], maxPrice: ['Обычная цена до, ֏ (пусто = без границы)', 'Normal price to, ֏ (empty = no limit)'],
  minQty: ['Остаток не меньше, шт', 'At least in stock, pcs'], repeat: ['Не повторять товар, дней', 'Don\'t repeat a product for, days'], photo: ['Только товары с фото', 'Only products with a photo'],
  cats: ['Категории (пусто = все)', 'Categories (empty = all)'], add: ['+ добавить категорию…', '+ add category…'], turns: ['Разделы каталога чередуются: сегодня ноутбук, завтра периферия и так далее. Товары, которые уже продаются со скидкой, не берутся.', 'Catalog sections take turns: a laptop today, peripherals tomorrow and so on. Products already on sale are not taken.'],
  fit: ['Подходит товаров сейчас', 'Suitable products now'], ex: ['Примеры', 'Examples'], save: ['Сохранить', 'Save'], saved: ['Сохранено', 'Saved'], done: ['Готово — сайт обновится в течение минуты', 'Done — the site updates within a minute'],
  history: ['История (60 дней)', 'History (60 days)'], bad: ['Проверьте проценты: «от» не больше «до».', 'Check the percents: "from" must not exceed "to".'], unsaved: ['Есть несохранённые изменения', 'Unsaved changes'],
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
  const [d, setD] = useState<Data | null>(null), [f, setF] = useState<Form | null>(null);
  const [pv, setPv] = useState<{ count: number; sample: Cand[] } | null>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ at: string; ok: boolean; text: string } | null>(null);
  const [q, setQ] = useState(''), [res, setRes] = useState<{ code: number; name: string; image: string | null }[]>([]);
  const [sel, setSel] = useState<{ product: Cand | null; problem: string | null } | null>(null), [day, setDay] = useState('');
  const show = (r: Data) => { setD(r); setDay((x) => (x >= r.day ? x : r.day)); };
  useEffect(() => { api<Data>('/admin/deal').then((r) => { show(r); setF(toForm(r.settings)); }).catch((e) => setMsg({ at: 'top', ok: false, text: e.message })); }, []);

  const draft = f ? JSON.stringify(toBody(f)) : '';
  useEffect(() => {
    if (!draft) return;
    let live = true;
    const h = setTimeout(() => api<{ count: number; sample: Cand[] }>('/admin/deal/preview', { method: 'POST', body: draft }).then((r) => { if (live) setPv(r); }).catch(() => { if (live) setPv(null); }), 400);
    return () => { live = false; clearTimeout(h); };
  }, [draft]);
  useEffect(() => {
    const s = q.trim(); if (s.length < 2) { setRes([]); return; }
    let live = true;
    const h = setTimeout(() => api<{ items: { code: number; name: string; image: string | null }[] }>(`/shop/products?limit=8&q=${encodeURIComponent(s)}`).then((r) => { if (live) setRes(r.items); }).catch(() => {}), 300);
    return () => { live = false; clearTimeout(h); };
  }, [q]);

  async function run(at: string, text: string, path: string, init: RequestInit) {
    setBusy(true); setMsg(null);
    try { const r = await api<Data>(`/admin/deal${path}`, init); show(r); setMsg({ at, ok: true, text }); return r; }
    catch (e) { setMsg({ at, ok: false, text: (e as Error).message }); return null; } finally { setBusy(false); }
  }
  const note = (at: string) => (msg?.at === at ? <span className={`save-note ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}>{msg.ok ? '✓' : '⚠'} {msg.text}</span> : null);
  if (!d || !f) return <><header className="page-head"><h1>{tx('title')}</h1></header>{note('top') || <p className="muted">…</p>}</>;

  const set = (x: Partial<Form>) => { setMsg(null); setF({ ...f, ...x }); };
  const dirty = draft !== JSON.stringify(toBody(toForm(d.settings)));
  const okPct = Number(f.minPct.replace(',', '.')) <= Number(f.maxPct.replace(',', '.'));
  const num = (k: Num) => <label>{tx(k === 'extra' ? 'extra' : k)}<input inputMode="decimal" value={f[k]} onChange={(e) => set({ [k]: e.target.value.replace(/[^\d.,]/g, '') })} /></label>;
  const price = (x: { was: number | null; price: number | null }) => (x.price ? <span className="dl-pr">{x.was ? <s>{fmt.num(x.was, 0)} ֏</s> : null} <b>{fmt.num(x.price, 0)} ֏</b>{x.was ? <span className="tag ok">−{Math.round((1 - x.price / x.was) * 100)}%</span> : null}</span> : null);
  const item = (x: { code: number; name: string; image: string | null }) => <>{x.image ? <img src={x.image} alt="" /> : <span className="dl-noimg" />}<Link className="dl-n" to={`/products/code/${x.code}`}>#{x.code} {x.name}</Link></>;

  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <p className="muted" style={{ maxWidth: 900 }}>{tx('intro')}</p>

      <section className="card dl-now">
        <h2>{tx('now')}, {dmy(d.day)}</h2>
        {!d.settings.on ? <p className="muted">{tx('isOff')}</p> : !d.today ? <p className="muted">{tx('empty')}</p> : (
          <div className="dl-row big">{item(d.today)}{price(d.today)}
            <span className="small muted">{tx(d.today.source)}{d.today.by ? ` · ${d.today.by}` : ''} · {fmt.num(d.today.quantity, 0)} {tx('stock')}{d.until ? <> · {tx('left')} <Left until={d.until} /></> : null} · <a href={`/product/p-${d.today.code}`} target="_blank" rel="noreferrer">{tx('site')}</a></span>
          </div>
        )}
        {d.settings.on && <div className="save-row"><button type="button" className="secondary" disabled={busy} onClick={() => (!d.today || confirm(tx('otherQ'))) && run('now', tx('done'), '/reroll', { method: 'POST' })}>{tx('other')}</button>{note('now')}</div>}
      </section>

      <div className="grid2 dl-g">
        <section className="card cu-form">
          <h2>{tx('settings')}</h2>
          <label className="check"><input type="checkbox" checked={f.on} onChange={(e) => set({ on: e.target.checked })} /> <b>{tx('on')}</b></label>
          <label className="check"><input type="checkbox" checked={f.auto} onChange={(e) => set({ auto: e.target.checked })} /> {tx('autoL')}</label>
          <label className="check"><input type="checkbox" checked={f.first} onChange={(e) => set({ first: e.target.checked })} /> {tx('first')}</label>
          {num('extra')}
          <h2>{tx('rules')}</h2>
          <p className="small muted" style={{ margin: 0 }}>{tx('turns')}</p>
          <div className="dl-two">{num('minPct')}{num('maxPct')}</div>
          <p className="small muted" style={{ margin: 0 }}>{tx('maxN')}</p>
          <div className="dl-two">{num('minPrice')}{num('maxPrice')}</div>
          <div className="dl-two">{num('minQty')}{num('repeat')}</div>
          <label className="check"><input type="checkbox" checked={f.photo} onChange={(e) => set({ photo: e.target.checked })} /> {tx('photo')}</label>
          <div>
            <div className="dc-l">{tx('cats')}</div>
            <div className="dc-cats">{f.categoryIds.map((id) => <span key={id} className="pf-chip">{cats.path(id) || `#${id}`}<button type="button" className="dc-x" onClick={() => set({ categoryIds: f.categoryIds.filter((x) => x !== id) })}>×</button></span>)}</div>
            <select value="" onChange={(e) => { const id = Number(e.target.value); if (id) set({ categoryIds: [...f.categoryIds, id] }); }}>
              <option value="">{tx('add')}</option>
              {cats.ordered.map(({ c, depth }) => <option key={c.id} value={c.id} disabled={f.categoryIds.includes(c.id)}>{' '.repeat(depth * 3)}{c.nameRu || c.nameEn}</option>)}
            </select>
          </div>
          {pv && <div className="small">{tx('fit')}: <b className={pv.count ? '' : 'error'}>{fmt.num(pv.count, 0)}</b>
            {pv.sample.length > 0 && <><div className="muted" style={{ marginTop: 6 }}>{tx('ex')}:</div>{pv.sample.map((x) => <div key={x.code} className="dl-row">{item(x)}{price(x)}</div>)}</>}</div>}
          <div className="save-row">
            <button type="button" disabled={busy || !okPct} onClick={async () => { const r = await run('set', tx('saved'), '', { method: 'PUT', body: draft }); if (r) setF(toForm(r.settings)); }}>{tx('save')}</button>
            {note('set') || (!okPct ? <span className="error small">{tx('bad')}</span> : dirty ? <span className="small muted">{tx('unsaved')}</span> : null)}
          </div>
        </section>

        <div className="dl-col">
          <section className="card cu-form">
            <h2>{tx('pick')}</h2>
            <div>
              <input className="dl-q" value={q} placeholder={tx('find')} aria-label={tx('find')} onChange={(e) => { setQ(e.target.value); setSel(null); setMsg(null); }} />
              {res.length > 0 && <div className="dl-res">{res.map((r) => (
                <button key={r.code} type="button" className="ghost" onClick={() => { setQ(''); setRes([]); api<typeof sel>(`/admin/deal/check?code=${r.code}`).then(setSel).catch((e) => setMsg({ at: 'pick', ok: false, text: e.message })); }}>
                  {r.image ? <img src={r.image} alt="" /> : <span className="dl-noimg" />}<span>#{r.code} {r.name}</span></button>))}</div>}
            </div>
            {sel?.product && <div className="dl-row">{item(sel.product)}{price(sel.product)}</div>}
            {sel?.problem && <div className="error small">{sel.problem}</div>}
            <label>{tx('date')}<input type="date" value={day} min={d.day} onChange={(e) => setDay(e.target.value)} /></label>
            <div className="save-row"><button type="button" disabled={busy || !sel?.product || !!sel.problem || !day} onClick={async () => { if (await run('pick', tx('done'), '/plan', { method: 'POST', body: JSON.stringify({ code: sel!.product!.code, day }) })) setSel(null); }}>{tx('set')}</button>{note('pick')}</div>
          </section>
          <section className="card">
            <h2>{tx('plan')}</h2>
            {!d.plan.length ? <p className="muted small">{tx(d.settings.auto ? 'noPlan' : 'noPlanM')}</p> : <p className="muted small">{tx('planN')}</p>}
            {d.plan.map((r) => <div key={r.id} className="dl-row"><b className="small">{dmy(r.day)}</b>{item(r)}{price(r)}
              <button type="button" className="ghost" disabled={busy} onClick={() => run('plan', tx('done'), `/${r.id}`, { method: 'DELETE' })}>{tx('del')}</button>
              {r.problem && <span className="error small">{r.problem}</span>}</div>)}
            {note('plan')}
          </section>
          {d.history.length > 0 && <section className="card"><h2>{tx('history')}</h2>
            {d.history.map((r) => <div key={r.id} className="dl-row"><b className="small">{dmy(r.day)}</b>{item(r)}{price(r)}<span className="small muted">{tx(r.source)}</span></div>)}
          </section>}
        </div>
      </div>
    </>
  );
}
