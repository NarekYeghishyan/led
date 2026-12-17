/**
 * "Скидки" (/admin/discounts, super admin; backend discounts.ts): pick brands and / or site categories (both = these
 * brands inside these categories) and / or product codes + percent + optional period → they are sold at base − %, rounded
 * to 100 ֏, with the base price crossed out on the site. After the last day the normal price returns by itself.
 * Addresses: /discounts = the list, /discounts/new and /discounts/<id> = the form (back button and refresh work).
 * The products list opens /discounts/new with a filled form (router state: codes / brands / categoryIds).
 * Several rules on one product → the biggest percent wins. Turning a rule off or deleting it restores the prices.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { useSiteCats } from './product-categories';
import { useT } from './pages';
import { BrandPicker, PF } from './product-filters';

type Rule = { id: number; name: string; categoryIds: number[]; brands: string[]; codes: number[]; dateFrom: string | null; dateTo: string | null;
  state: 'on' | 'off' | 'planned' | 'ended'; pct: number; active: boolean; updatedAt: string; updatedBy: string | null; products: number };
type Data = { items: Rule[]; discounted: number; special: number };
type Form = { id?: number; name: string; categoryIds: number[]; brands: string[]; codes: string; dateFrom: string; dateTo: string; pct: string; active: boolean };
type Preview = { count: number; sample: { code: number; name: string; price: number }[]; missing: number[] };
const EMPTY: Form = { name: '', categoryIds: [], brands: [], codes: '', dateFrom: '', dateTo: '', pct: '10', active: true };
const codesOf = (s: string) => [...new Set((s.match(/\d+/g) || []).map(Number).filter((n) => n > 0))];
const formOf = (r: Rule): Form => ({ id: r.id, name: r.name, categoryIds: r.categoryIds, brands: r.brands, codes: r.codes.join(', '), dateFrom: r.dateFrom || '', dateTo: r.dateTo || '', pct: String(r.pct), active: r.active });
/** Today in Armenia, YYYY-MM-DD (the server counts the period in Armenian days). */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Yerevan' });
const Ico = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
const day = (s: string) => s.split('-').reverse().join('.');

const TX = {
  title: ['Скидки', 'Discounts'],
  intro: ['Выберите бренд, категорию сайта или отдельные товары, процент и срок — эти товары будут продаваться со скидкой: на сайте новая цена, а прежняя показана зачёркнутой с бейджем −%. Пример: цена 100 000 ֏, скидка 10 % → 90 000 ֏, 100 000 ֏ зачёркнута. Цена округляется до 100 ֏. Корзина, оформление и онлайн-оплата берут цену со скидкой. Если товар попадает под несколько скидок — действует наибольшая; специальная цена и скидка в карточке товара важнее. После последнего дня обычная цена вернётся сама. Цены в Access не меняются.',
    'Pick a brand, a site category or single products, a percent and a period — they are sold at a discount: the site shows the new price with the old one crossed out and a −% badge. Example: 100 000 ֏, 10 % → 90 000 ֏, 100 000 ֏ crossed out. Rounded to 100 ֏. Cart, checkout and online payment use the discounted price. Several discounts on a product → the biggest wins; the special price and discount on the product card win over these. After the last day the normal price returns by itself. Access prices are not changed.'],
  add: ['Новая скидка', 'New discount'], edit: ['Изменить скидку', 'Edit discount'],
  name: ['Название (для себя)', 'Name (internal)'], namePh: ['например: Genesis −20% на Новый год', 'e.g. Genesis −20% New Year'],
  brands: ['Бренды', 'Brands'], codes: ['Отдельные товары (коды через запятую или пробел)', 'Single products (codes, comma or space)'],
  both: ['Если выбраны и бренд, и категория — скидка на товары этого бренда в этой категории. Отдельные товары добавляются всегда.', 'Brand and category together = products of that brand in that category. Single products are always added.'],
  from: ['Действует с', 'Valid from'], to: ['по (включительно)', 'to (inclusive)'], always: ['без срока', 'no end date'],
  planned: ['начнётся позже', 'starts later'], ended: ['срок закончился', 'ended'],
  covers: ['Товаров в наличии попадёт', 'In-stock products covered'], missing: ['Нет в продаже или неизвестны', 'Not on sale or unknown'], more: ['и ещё', 'and more:'],
  special: ['Со специальной ценой', 'With a special price'], codesN: ['товаров по кодам', 'products by code'],
  cats: ['Категории', 'Categories'], pick: ['+ добавить категорию…', '+ add category…'], pct: ['Скидка, %', 'Discount, %'],
  active: ['Включена', 'Active'], save: ['Сохранить', 'Save'], cancel: ['Отмена', 'Cancel'], create: ['Создать скидку', 'Create discount'],
  list: ['Скидки', 'Discounts'], none: ['Скидок пока нет.', 'No discounts yet.'], products: ['товаров в наличии', 'products in stock'],
  turnOn: ['Включить', 'Turn on'], turnOff: ['Выключить', 'Turn off'], editB: ['Изменить', 'Edit'], gone: ['Такой скидки нет — возможно, её удалили.', 'No such discount — it may have been deleted.'],
  past: ['Последний день уже прошёл — скидка действовать не будет.', 'The last day has passed — the discount will not apply.'],
  need: ['Выберите бренд, категорию или товары', 'Pick a brand, a category or products'], needPct: ['Скидка: от 1 до 90 %', 'Discount: 1 to 90 %'], deleted: ['Скидка удалена — обычные цены вернутся в течение минуты', 'Discount deleted — normal prices return within a minute'],
  on: ['вкл', 'on'], off: ['выкл', 'off'], del: ['Удалить', 'Delete'], delQ: ['Удалить скидку? Цены вернутся к обычным.', 'Delete the discount? Prices go back to normal.'],
  saved: ['Сохранено — цены на сайте обновятся в течение минуты', 'Saved — site prices update within a minute'],
  changed: ['изменено товаров', 'products changed'], total: ['Сейчас со скидкой', 'Discounted now'], show: ['показать', 'show'],
  example: ['Пример', 'Example'],
} as const;

export function DiscountsPage() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  const tx = (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
  const { fmt } = useT();
  const cats = useSiteCats();
  const [data, setData] = useState<Data | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [brands, setBrands] = useState<{ name: string; n: number }[]>([]);
  const [pv, setPv] = useState<Preview | null>(null);
  const loc = useLocation(), nav = useNavigate();
  const { id } = useParams();
  const [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const load = () => api<Data>('/admin/discounts').then(setData).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    api<{ brands: { name: string; n: number }[] }>('/admin/products?stock=in&limit=1').then((r) => setBrands(r.brands.filter((b) => b.name !== '-'))).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The address decides what is open: no id = the list, "new" = empty / prefilled form, a number = that rule.
  useEffect(() => {
    setErr('');
    if (!id) { setForm(null); return; }
    setMsg('');
    const s = loc.state as { codes?: number[]; brands?: string[]; categoryIds?: number[] } | null;
    if (id === 'new') setForm((f) => (f && !f.id ? f : { ...EMPTY, codes: (s?.codes || []).join(', '), brands: s?.brands || [], categoryIds: s?.categoryIds || [] }));
    else { const r = data?.items.find((x) => String(x.id) === id); setForm(r ? formOf(r) : null); }
  }, [id, !data]); // eslint-disable-line react-hooks/exhaustive-deps
  const codes = form ? codesOf(form.codes) : [];
  const hasTarget = !!form && (form.categoryIds.length > 0 || form.brands.length > 0 || codes.length > 0);
  const target = hasTarget ? JSON.stringify({ categoryIds: form!.categoryIds, brands: form!.brands, codes }) : '';
  useEffect(() => {
    setPv(null);
    if (!target) return;
    let live = true;
    const h = setTimeout(() => api<Preview>('/admin/discounts/preview', { method: 'POST', body: target }).then((r) => { if (live) setPv(r); }).catch(() => {}), 400);
    return () => { live = false; clearTimeout(h); };
  }, [target]);
  const catName = (id: number) => cats.path(id) || `#${id}`;

  async function run(fn: () => Promise<{ changed?: number }>, done = tx('saved')) {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await fn();
      setMsg(`${done}${r.changed ? ` · ${tx('changed')}: ${r.changed}` : ''}`);
      await load();
      return true;
    } catch (e) { setErr((e as Error).message); return false; } finally { setBusy(false); }
  }
  async function save() {
    if (!form) return;
    const body = JSON.stringify({ name: form.name, categoryIds: form.categoryIds, brands: form.brands, codes, dateFrom: form.dateFrom || null, dateTo: form.dateTo || null, pct: Number(form.pct.replace(',', '.')), active: form.active });
    const ok = await run(() => form.id
      ? api(`/admin/discounts/${form.id}`, { method: 'PATCH', body })
      : api('/admin/discounts', { method: 'POST', body }));
    if (ok) nav('/discounts', { replace: true });
  }
  const pctN = form ? Number(form.pct.replace(',', '.')) : 0;

  if (id) return (
    <>
      <p style={{ margin: '0 0 8px' }}><Link to="/discounts">← {tx('title')}</Link></p>
      <header className="page-head"><h1>{id === 'new' ? tx('add') : tx('edit')}</h1></header>
      {!form && data && id !== 'new' && <p className="muted">{tx('gone')}</p>}
      {!form && err && <div className="error">{err}</div>}
      {form && (
        <section className="card dc-form">
          <label>{tx('name')}<input value={form.name} placeholder={tx('namePh')} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <div>
            <div className="dc-l">{tx('brands')}</div>
            <BrandPicker brands={brands} value={form.brands} onChange={(v) => setForm({ ...form, brands: v })} tx={(k) => (k === 'allBrands' ? '—' : PF[k][lang === 'ru' ? 0 : 1])} />
          </div>
          <div>
            <div className="dc-l">{tx('cats')}</div>
            <div className="dc-cats">
              {form.categoryIds.map((id) => (
                <span key={id} className="pf-chip">{catName(id)}
                  <button type="button" className="dc-x" onClick={() => setForm({ ...form, categoryIds: form.categoryIds.filter((x) => x !== id) })}>×</button>
                </span>
              ))}
            </div>
            <select value="" onChange={(e) => { const id = Number(e.target.value); if (id && !form.categoryIds.includes(id)) setForm({ ...form, categoryIds: [...form.categoryIds, id] }); }}>
              <option value="">{tx('pick')}</option>
              {cats.ordered.map(({ c, depth }) => (
                <option key={c.id} value={c.id} disabled={form.categoryIds.includes(c.id)}>{' '.repeat(depth * 3)}{c.nameRu || c.nameEn}</option>
              ))}
            </select>
          </div>
          <label>{tx('codes')}<textarea rows={2} value={form.codes} placeholder="12030, 15066" onChange={(e) => setForm({ ...form, codes: e.target.value })} /></label>
          <p className="small muted" style={{ margin: 0 }}>{tx('both')}</p>
          {pv && (
            <div className="small">
              {tx('covers')}: <b>{fmt.num(pv.count, 0)}</b>
              {pv.sample.map((x) => <div key={x.code} className="muted">#{x.code} {x.name} — {fmt.num(x.price, 0)} ֏{pctN >= 1 && pctN <= 90 ? <> → <b>{fmt.num(Math.round(x.price * (100 - pctN) / 10000) * 100, 0)} ֏</b></> : null}</div>)}
              {pv.count > pv.sample.length && <div className="muted">{tx('more')} {fmt.num(pv.count - pv.sample.length, 0)}</div>}
              {pv.missing.length > 0 && <div className="error">{tx('missing')}: {pv.missing.join(', ')}</div>}
            </div>
          )}
          <div className="dc-dates">
            <label>{tx('from')}<input type="date" value={form.dateFrom} max={form.dateTo || undefined} onChange={(e) => setForm({ ...form, dateFrom: e.target.value })} /></label>
            <label>{tx('to')}<input type="date" value={form.dateTo} min={form.dateFrom || undefined} onChange={(e) => setForm({ ...form, dateTo: e.target.value })} /></label>
          </div>
          {form.dateTo && form.dateTo < today() && <div className="error small">{tx('past')}</div>}
          <label className="dc-pct">{tx('pct')}
            <input inputMode="decimal" value={form.pct} onChange={(e) => setForm({ ...form, pct: e.target.value.replace(/[^\d.,]/g, '') })} />
          </label>
          {pctN > 0 && pctN <= 90 && (
            <p className="small muted">{tx('example')}: <s>100 000 ֏</s> → <b>{fmt.num(Math.round(100000 * (100 - pctN) / 10000) * 100, 0)} ֏</b> <span className="tag ok">−{pctN}%</span></p>
          )}
          <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> {tx('active')}</label>
          <div className="dc-act">
            <button type="button" disabled={busy || !hasTarget || !(pctN >= 1 && pctN <= 90)} onClick={save}>{form.id ? tx('save') : tx('create')}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => nav('/discounts')}>{tx('cancel')}</button>
            {err ? <span className="error small">{err}</span> : !hasTarget ? <span className="small muted">{tx('need')}</span> : !(pctN >= 1 && pctN <= 90) && <span className="small muted">{tx('needPct')}</span>}
          </div>
        </section>
      )}
    </>
  );
  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <p className="muted" style={{ maxWidth: 900 }}>{tx('intro')}</p>
      {data && <p>{tx('total')}: <b>{fmt.num(data.discounted, 0)}</b> {data.discounted > 0 && <Link to="/products?old=discount&stock=in">{tx('show')} →</Link>}
        {data.special > 0 && <> · {tx('special')}: <b>{fmt.num(data.special, 0)}</b> <Link to="/products?old=special&stock=in">{tx('show')} →</Link></>}</p>}

      <button type="button" onClick={() => nav('/discounts/new')}>+ {tx('add')}</button>
      {msg && <p className="tag ok" style={{ display: 'inline-block', marginTop: 10 }}>✓ {msg}</p>}
      {err && <div className="error">{err}</div>}

      <h3 style={{ marginTop: 24 }}>{tx('list')}</h3>
      {data && !data.items.length && <p className="muted">{tx('none')}</p>}
      <div className="dc-list">
        {data?.items.map((r) => (
          <div key={r.id} className={`card dc-item${r.state === 'off' || r.state === 'ended' ? ' off' : ''}`}>
            <div className="dc-pctb">−{fmt.num(r.pct, r.pct % 1 ? 2 : 0)}%</div>
            <div className="dc-body">
              <b>{r.name || `#${r.id}`}</b> <span className={`tag${r.state === 'on' ? ' ok' : ''}`}>{tx(r.state)}</span>
              <div className="dc-cats">{r.brands.map((b) => <span key={b} className="pf-chip">{b}</span>)}{r.categoryIds.map((id) => <span key={id} className="pf-chip">{catName(id)}</span>)}
                {r.codes.length > 0 && <span className="pf-chip" title={r.codes.join(', ')}>{tx('codesN')}: {r.codes.length}</span>}</div>
              <div className="small">{r.dateFrom || r.dateTo ? `${r.dateFrom ? day(r.dateFrom) : '…'} – ${r.dateTo ? day(r.dateTo) : '…'}` : tx('always')}</div>
              <div className="small muted">{fmt.num(r.products, 0)} {tx('products')} · {fmt.date(r.updatedAt)}{r.updatedBy ? ` · ${r.updatedBy}` : ''}</div>
            </div>
            <div className="dc-btns">
              {r.state !== 'ended' && <button type="button" className={r.active ? '' : 'go'} disabled={busy} onClick={() => run(() => api(`/admin/discounts/${r.id}`, { method: 'PATCH', body: JSON.stringify({ active: !r.active }) }))}>
                <Ico d="M12 3v9M6.6 6.6a8 8 0 1 0 10.8 0" />{r.active ? tx('turnOff') : tx('turnOn')}
              </button>}
              <button type="button" disabled={busy} onClick={() => nav(`/discounts/${r.id}`)}><Ico d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />{tx('editB')}</button>
              <button type="button" className="del" disabled={busy} onClick={() => confirm(tx('delQ')) && run(() => api(`/admin/discounts/${r.id}`, { method: 'DELETE' }), tx('deleted'))}><Ico d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />{tx('del')}</button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
