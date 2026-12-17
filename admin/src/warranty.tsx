import { useI18n } from './i18n';

/** The old led.am list: months, 0 = without warranty. */
const MONTHS = [0, 1, 3, 6, 12, 24, 36];

export const warrantyText = (n: number, ru: boolean) => {
  if (!n) return ru ? 'Без гарантии' : 'Without warranty';
  if (!ru) return `${n} month${n === 1 ? '' : 's'}`;
  const w = n % 10 === 1 && n % 100 !== 11 ? 'месяц' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'месяца' : 'месяцев';
  return `${n} ${w}`;
};

/** Warranty field of a product or a site category; null = inherited (`from`: what it gets then). */
export function WarrantySelect({ value, onChange, from, hint }: {
  value: number | null; onChange: (v: number | null) => void; from: { months: number; category: string } | null; hint?: string;
}) {
  const ru = useI18n().lang === 'ru';
  const list = value !== null && !MONTHS.includes(value) ? [...MONTHS, value].sort((a, b) => a - b) : MONTHS;
  return (
    <label>{ru ? 'Гарантия' : 'Warranty'}
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
        <option value="">{from ? `${ru ? 'По категории' : 'From category'} «${from.category}»: ${warrantyText(from.months, ru)}` : ru ? '— не указана —' : '— not set —'}</option>
        {list.map((n) => <option key={n} value={n}>{warrantyText(n, ru)}</option>)}
      </select>
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}
