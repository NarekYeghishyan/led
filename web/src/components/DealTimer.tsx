'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Lang } from '@/lib/i18n';

const T = {
  left: { hy: 'Մնացել է', ru: 'Осталось', en: 'Time left' },
  next: { hy: 'Հաջորդ օրվա ապրանքը՝', ru: 'Следующий товар дня через', en: 'Next deal of the day in' },
  h: { hy: 'ժամ', ru: 'час', en: 'hrs' }, m: { hy: 'րոպե', ru: 'мин', en: 'min' }, s: { hy: 'վրկ', ru: 'сек', en: 'sec' },
};

/** Countdown of the product of the day (backend deal.ts; `until` = midnight in Armenia). Pages are cached, so the time is filled in the browser.
 *  `next` = the deal is sold out, count to the next one. At zero nothing is shown (`.off` hides the frame and label too, app.css) and the page is
 *  loaded again once the new products of the day are chosen (within a minute after midnight). */
export function DealTimer({ lang, until, big, next }: { lang: Lang; until: string; big?: boolean; next?: boolean }) {
  const router = useRouter();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  const left = now === null ? null : Math.max(0, Math.floor((Date.parse(until) - now) / 1000));
  const over = left === 0;
  useEffect(() => {
    if (!over) return;
    const h = setTimeout(() => router.refresh(), 80_000 + Math.random() * 40_000);
    return () => clearTimeout(h);
  }, [over, router]);
  if (over) return <span className="dlx-t off" hidden />;
  const part = (n: number) => (left === null ? '--' : String(n).padStart(2, '0'));
  const v = [part(Math.floor((left ?? 0) / 3600)), part(Math.floor((left ?? 0) / 60) % 60), part((left ?? 0) % 60)];
  return (
    <span className={`dlx-t${big ? ' big' : ''}`} role="timer" aria-live="off">
      <small>{T[next ? 'next' : 'left'][lang]}</small>
      {v.map((x, i) => <b key={i}>{x}{big ? <i>{T[(['h', 'm', 's'] as const)[i]][lang]}</i> : null}</b>)}
    </span>
  );
}
