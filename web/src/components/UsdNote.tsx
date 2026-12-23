import { money, t, type Lang } from '@/lib/i18n';

/**
 * "Payment is only in drams" next to a price, seen only while the $ switch is on: always in the HTML, shown by the
 * body.cur-usd class (Currency.tsx), so cached pages stay the same for everyone. With `amd` = the exact sum to pay in ֏
 * (data-amd keeps it from being turned into $); without = the short line for cards.
 */
export function UsdNote({ lang, amd }: { lang: Lang; amd?: number }) {
  return <small className={`usd-note${amd === undefined ? ' s' : ''}`} data-amd>{amd === undefined ? t(lang, 'usdNoteS') : t(lang, 'usdNote', { sum: money(amd) })}</small>;
}
