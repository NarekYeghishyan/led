/**
 * "Скидки" (/admin/discounts, super admin; backend discounts.ts): pick site categories + percent → every in-stock product
 * in them (subcategories included) is sold at base − %, rounded to 100 ֏, with the base price crossed out on the site.
 * Several rules on one product → the biggest percent wins. Turning a rule off or deleting it restores the prices.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { useSiteCats } from './product-categories';
import { useT } from './pages';

type Rule = { id: number; name: string; categoryIds: number[]; pct: number; active: boolean; updatedAt: string; updatedBy: string | null; products: number };

const TX = {
  title: ['Скидки по категориям', 'Category discounts'],
  intro: ['Выберите категории сайта и процент — все товары в них (и в подкатегориях) будут продаваться со скидкой: на сайте новая цена, а прежняя показана зачёркнутой с бейджем −%. Пример: цена 100 000 ֏, скидка 10 % → 90 000 ֏, 100 000 ֏ зачёркнута. Цена округляется до 100 ֏. Корзина, оформление и онлайн-оплата берут цену со скидкой. Если товар попадает под несколько скидок — действует наибольшая. Цены в Access не меняются.',
    'Pick site categories and a percent — every product in them (and their subcategories) is sold at a discount: the site shows the new price with the old one crossed out and a −% badge. Example: 100 000 ֏, 10 % → 90 000 ֏, 100 000 ֏ crossed out. Rounded to 100 ֏. Cart, checkout and online payment use the discounted price. Several discounts on a product → the biggest wins. Access prices are not changed.'],
  add: ['Новая скидка', 'New discount'], edit: ['Изменить скидку', 'Edit discount'],
  name: ['Название (для себя)', 'Name (internal)'], namePh: ['например: Новогодняя распродажа', 'e.g. New Year sale'],
  cats: ['Категории', 'Categories'], pick: ['+ добавить категорию…', '+ add category…'], pct: ['Скидка, %', 'Discount, %'],
  active: ['Включена', 'Active'], save: ['Сохранить', 'Save'], cancel: ['Отмена', 'Cancel'], create: ['Создать скидку', 'Create discount'],
  list: ['Скидки', 'Discounts'], none: ['Скидок пока нет.', 'No discounts yet.'], products: ['товаров в наличии', 'products in stock'],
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
  const [data, setData] = useState<{ items: Rule[]; discounted: number } | null>(null);
  const [form, setForm] = useState<{ id?: number; name: string; categoryIds: number[]; pct: string; active: boolean } | null>(null);
  const [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const load = () => api<{ items: Rule[]; discounted: number }>('/admin/discounts').then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const catName = (id: number) => cats.path(id) || `#${id}`;

  async function run(fn: () => Promise<{ changed?: number }>) {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await fn();
      setMsg(`${tx('saved')}${r.changed ? ` · ${tx('changed')}: ${r.changed}` : ''}`);
      await load();
      return true;
    } catch (e) { setErr((e as Error).message); return false; } finally { setBusy(false); }
  }
  async function save() {
    if (!form) return;
    const body = JSON.stringify({ name: form.name, categoryIds: form.categoryIds, pct: Number(form.pct.replace(',', '.')), active: form.active });
    const ok = await run(() => form.id
      ? api(`/admin/discounts/${form.id}`, { method: 'PATCH', body })
      : api('/admin/discounts', { method: 'POST', body }));
    if (ok) setForm(null);
  }
  const pctN = form ? Number(form.pct.replace(',', '.')) : 0;

  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <p className="muted" style={{ maxWidth: 900 }}>{tx('intro')}</p>
      {data && <p>{tx('total')}: <b>{fmt.num(data.discounted, 0)}</b> {data.discounted > 0 && <Link to="/products?old=discount&stock=in">{tx('show')} →</Link>}</p>}

      {!form && <button type="button" onClick={() => { setMsg(''); setForm({ name: '', categoryIds: [], pct: '10', active: true }); }}>+ {tx('add')}</button>}
      {form && (
        <section className="card dc-form">
          <h3>{form.id ? tx('edit') : tx('add')}</h3>
          <label>{tx('name')}<input value={form.name} placeholder={tx('namePh')} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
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
          <label className="dc-pct">{tx('pct')}
            <input inputMode="decimal" value={form.pct} onChange={(e) => setForm({ ...form, pct: e.target.value.replace(/[^\d.,]/g, '') })} />
          </label>
          {pctN > 0 && pctN <= 90 && (
            <p className="small muted">{tx('example')}: <s>100 000 ֏</s> → <b>{fmt.num(Math.round(100000 * (100 - pctN) / 10000) * 100, 0)} ֏</b> <span className="tag ok">−{pctN}%</span></p>
          )}
          <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> {tx('active')}</label>
          <div className="dc-act">
            <button type="button" disabled={busy || !form.categoryIds.length || !(pctN >= 1 && pctN <= 90)} onClick={save}>{form.id ? tx('save') : tx('create')}</button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setForm(null)}>{tx('cancel')}</button>
            {err && <span className="error small">{err}</span>}
          </div>
        </section>
      )}
      {msg && <p className="tag ok" style={{ display: 'inline-block', marginTop: 10 }}>✓ {msg}</p>}
      {!form && err && <div className="error">{err}</div>}

      <h3 style={{ marginTop: 24 }}>{tx('list')}</h3>
      {data && !data.items.length && <p className="muted">{tx('none')}</p>}
      <div className="dc-list">
        {data?.items.map((r) => (
          <div key={r.id} className={`card dc-item${r.active ? '' : ' off'}`}>
            <div className="dc-pctb">−{fmt.num(r.pct, r.pct % 1 ? 2 : 0)}%</div>
            <div className="dc-body">
              <b>{r.name || `#${r.id}`}</b> <span className={`tag${r.active ? ' ok' : ''}`}>{r.active ? tx('on') : tx('off')}</span>
              <div className="dc-cats">{r.categoryIds.map((id) => <span key={id} className="pf-chip">{catName(id)}</span>)}</div>
              <div className="small muted">{fmt.num(r.products, 0)} {tx('products')} · {fmt.date(r.updatedAt)}{r.updatedBy ? ` · ${r.updatedBy}` : ''}</div>
            </div>
            <div className="dc-btns">
              <button type="button" className="ghost" disabled={busy} onClick={() => run(() => api(`/admin/discounts/${r.id}`, { method: 'PATCH', body: JSON.stringify({ active: !r.active }) }))}>
                {r.active ? tx('off') : tx('on')}
              </button>
              <button type="button" className="ghost" disabled={busy} onClick={() => { setMsg(''); setErr(''); setForm({ id: r.id, name: r.name, categoryIds: r.categoryIds, pct: String(r.pct), active: r.active }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>✎</button>
              <button type="button" className="ghost danger" disabled={busy} onClick={() => confirm(tx('delQ')) && run(() => api(`/admin/discounts/${r.id}`, { method: 'DELETE' }))}>{tx('del')}</button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
