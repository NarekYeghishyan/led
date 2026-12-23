'use client';
import { useEffect, useState } from 'react';
import type { Lang } from '@/lib/i18n';

const T = {
  left: { hy: 'Մնացել է', ru: 'Осталось', en: 'Time left' },
  over: { hy: 'Ակցիան ավարտվել է', ru: 'Акция закончилась', en: 'The deal is over' },
  h: { hy: 'ժամ', ru: 'час', en: 'hrs' }, m: { hy: 'րոպե', ru: 'мин', en: 'min' }, s: { hy: 'վրկ', ru: 'сек', en: 'sec' },
};

/** Countdown of the product of the day (backend deal.ts; `until` = midnight in Armenia). Pages are cached, so the time is filled in the browser. */
export function DealTimer({ lang, until, big }: { lang: Lang; until: string; big?: boolean }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  const left = now === null ? null : Math.max(0, Math.floor((Date.parse(until) - now) / 1000));
  if (left === 0) return <span className={`dlx-t${big ? ' big' : ''} off`}>{T.over[lang]}</span>;
  const part = (n: number) => (left === null ? '--' : String(n).padStart(2, '0'));
  const v = [part(Math.floor((left ?? 0) / 3600)), part(Math.floor((left ?? 0) / 60) % 60), part((left ?? 0) % 60)];
  return (
    <span className={`dlx-t${big ? ' big' : ''}`} role="timer" aria-live="off">
      <small>{T.left[lang]}</small>
      {v.map((x, i) => <b key={i}>{x}{big ? <i>{T[(['h', 'm', 's'] as const)[i]][lang]}</i> : null}</b>)}
    </span>
  );
}
