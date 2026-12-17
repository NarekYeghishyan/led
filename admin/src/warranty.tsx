import { useI18n } from './i18n';

/** Quick picks = the old led.am list (months, 0 = without warranty); any other number can be typed. */
const MONTHS = [0, 1, 3, 6, 12, 24, 36];
/** Same limit as the server (backend/src/warranty.ts). */
const MAX = 120;

export const warrantyText = (n: number, ru: boolean) => {
  if (!n) return ru ? 'Без гарантии' : 'Without warranty';
  if (!ru) return `${n} month${n === 1 ? '' : 's'}`;
  const w = n % 10 === 1 && n % 100 !== 11 ? 'месяц' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'месяца' : 'месяцев';
  return `${n} ${w}`;
};

/** Warranty field of a product or a site category: typed months + quick picks; empty (null) = inherited (`from`: what it gets then). */
export function WarrantyField({ value, onChange, from, hint }: {
  value: number | null; onChange: (v: number | null) => void; from: { months: number; category: string } | null; hint?: string;
}) {
  const ru = useI18n().lang === 'ru';
  const bad = value !== null && value > MAX;
  const inherited = from ? `${ru ? 'По категории' : 'From category'} «${from.category}»: ${warrantyText(from.months, ru)}` : ru ? 'Не указана' : 'Not set';
  return (
    <div className="war">
      <label>{ru ? 'Гарантия, месяцев' : 'Warranty, months'}
        <input inputMode="numeric" value={value ?? ''} placeholder={from ? String(from.months) : ru ? 'например 5' : 'e.g. 5'}
          onChange={(e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 3); onChange(d === '' ? null : Number(d)); }} />
      </label>
      <div className="war-q">
        {MONTHS.map((n) => <button key={n} type="button" className={value === n ? 'on' : ''} onClick={() => onChange(n)}>{n || (ru ? 'Без гарантии' : 'None')}</button>)}
        {value !== null && <button type="button" onClick={() => onChange(null)}>{ru ? '× очистить' : '× clear'}</button>}
      </div>
      <small className={bad ? 'war-bad' : 'muted'}>{bad ? (ru ? `Не больше ${MAX} месяцев` : `${MAX} months at most`) : <><b>{value === null ? inherited : warrantyText(value, ru)}</b>{hint && ` · ${hint}`}</>}</small>
    </div>
  );
}
