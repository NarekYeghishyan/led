/**
 * Products list filter panel parts: brand picker (searchable multi-select with counts) and the active-filter chip row.
 * Brands come from GET /api/admin/products `brands` (site brand read from the name; counts honour every other filter).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';

export const PF = {
  pl: ['Прайс-лист', 'Price list'], plYes: ['В прайс-листе', 'In price list'], plNo: ['Не в прайс-листе', 'Not in price list'],
  brand: ['Бренд', 'Brand'], allBrands: ['Все бренды', 'All brands'], noBrand: ['Без бренда', 'No brand'],
  findBrand: ['Найти бренд…', 'Find brand…'], clear: ['Очистить', 'Clear'], done: ['Готово', 'Done'],
  accessCat: ['Категория Access', 'Access category'], siteCat: ['Категория сайта', 'Site category'],
  stock: ['Остаток', 'Stock'], photos: ['Фото', 'Photos'], status: ['Статус', 'Status'], sort: ['Сортировка', 'Sort'],
  reset: ['Сбросить всё', 'Reset all'], found: ['Найдено', 'Found'], search: ['Поиск', 'Search'],
  held: ['в заказах', 'in orders'], heldRow: ['В открытых заказах', 'In open orders'],
  heldH: ['Штуки в заказах «Новый» и «Подтверждён». На остаток на сайте не влияют: его меняет только Access', 'Pieces in "New" and "Confirmed" orders. They don\'t change the stock on the site: only Access does'],
  removed: ['удалённые', 'removed'], price: ['Цена на сайте, ֏', 'Site price, ֏'], from: ['от', 'from'], to: ['до', 'to'], stAll: ['Все', 'All'], old: ['Скидка / спеццена', 'Discount / special price'], oldAny: ['Все', 'All'], oldYes: ['Все со скидкой или спецценой', 'Any discount or special price'], oldSpecial: ['Специальная цена', 'Special price'], oldPlanned: ['Начнётся позже', 'Starts later'],
  selDisc: ['Скидка на выбранные', 'Discount for selected'], selAuc: ['Аукцион на OnlineAjurd', 'Auction on OnlineAjurd'], discFor: ['Скидка на', 'Discount for'], oldManual: ['Своя старая цена', 'Own old price'], oldDisc: ['Скидка, %', 'Discount, %'], oldNo: ['Без скидки', 'No discount'], stIn: ['Есть', 'In stock'], stOut: ['Нет', 'Out'], nothing: ['ничего не найдено', 'nothing found'],
} as const;
export type PFKey = keyof typeof PF;

export function BrandPicker({ brands, value, onChange, tx }: {
  brands: { name: string; n: number }[]; value: string[]; onChange: (v: string[]) => void; tx: (k: PFKey) => string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);

  const label = (b: string) => (b === '-' ? tx('noBrand') : b);
  const on = new Set(value.map((x) => x.toLowerCase()));
  // selected brands that have 0 results under the other filters still show (so they can be unticked)
  const list = [...brands, ...value.filter((v) => !brands.some((b) => b.name.toLowerCase() === v.toLowerCase())).map((name) => ({ name, n: 0 }))];
  const shown = list.filter((b) => !q.trim() || label(b.name).toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (b: string) => onChange(on.has(b.toLowerCase()) ? value.filter((x) => x.toLowerCase() !== b.toLowerCase()) : [...value, b]);
  const summary = !value.length ? tx('allBrands') : value.length <= 2 ? value.map(label).join(', ') : `${value.slice(0, 2).map(label).join(', ')} +${value.length - 2}`;

  return (
    <div className="bp" ref={box}>
      <button type="button" className={`bp-btn ${value.length ? 'on' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>{summary}</span><i aria-hidden>▾</i>
      </button>
      {open && (
        <div className="bp-pop">
          <input autoFocus placeholder={tx('findBrand')} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="bp-list">
            {shown.map((b) => (
              <label key={b.name} className={`bp-it ${b.n ? '' : 'zero'}`}>
                <input type="checkbox" checked={on.has(b.name.toLowerCase())} onChange={() => toggle(b.name)} />
                <span>{label(b.name)}</span><em>{b.n}</em>
              </label>
            ))}
            {!shown.length && <p className="muted small" style={{ padding: 8 }}>{tx('nothing')}</p>}
          </div>
          <div className="bp-foot">
            <button type="button" className="ghost" disabled={!value.length} onClick={() => onChange([])}>{tx('clear')}</button>
            <button type="button" onClick={() => setOpen(false)}>{tx('done')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A labelled filter field. */
export const Field = ({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) => (
  <div className={`pf-f ${wide ? 'wide' : ''}`} role="group" aria-label={label}><small>{label}</small>{children}</div>
);

/** ֏ price range: two number fields, applied 500 ms after typing stops (or on Enter / blur). */
export function PriceRange({ min, max, onChange, tx }: { min: string; max: string; onChange: (min: string, max: string) => void; tx: (k: PFKey) => string }) {
  const [a, setA] = useState(min);
  const [b, setB] = useState(max);
  useEffect(() => { setA(min); setB(max); }, [min, max]);
  const clean = (v: string) => v.replace(/\D/g, '');
  const apply = () => { if (clean(a) !== min || clean(b) !== max) onChange(clean(a), clean(b)); };
  useEffect(() => { const h = setTimeout(apply, 500); return () => clearTimeout(h); }, [a, b]); // eslint-disable-line react-hooks/exhaustive-deps
  const fmt = (v: string) => clean(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return (
    <div className={`pr-rng ${min || max ? 'on' : ''}`}>
      <input inputMode="numeric" placeholder={tx('from')} value={fmt(a)} onChange={(e) => setA(clean(e.target.value))} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()} />
      <span>–</span>
      <input inputMode="numeric" placeholder={tx('to')} value={fmt(b)} onChange={(e) => setB(clean(e.target.value))} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()} />
    </div>
  );
}
