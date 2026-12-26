'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Lang } from '@/lib/i18n';

const T = {
  left: { hy: 'Մնացել է', ru: 'Осталось', en: 'Time left' },
  next: { hy: 'Հաջորդ օրվա ապրանքը՝', ru: 'Следующий товар дня через', en: 'Next deal of the day in' },
  h: { hy: 'ժամ', ru: 'час', en: 'hrs' }, m: { hy: 'րոպե', ru: 'мин', en: 'min' }, s: { hy: 'վրկ', ru: 'сек', en: 'sec' },
};

/** Seconds left till `until` (null before the browser has started: pages are cached, so the time is filled in the browser). At zero (`over`) the page's
 *  data is loaded again every 80–120 s until the new products of the day are there (they are chosen within a minute after midnight). */
export function useCountdown(until: string): { left: number | null; over: boolean } {
  const router = useRouter();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  const end = Date.parse(until), left = now === null || !end ? null : Math.max(0, Math.floor((end - now) / 1000));
  const over = left === 0;
  useEffect(() => {
    if (!over) return;
    const h = setInterval(() => router.refresh(), 80_000 + Math.random() * 40_000);
    return () => clearInterval(h);
  }, [over, router]);
  return { left, over };
}

/** hours, minutes, seconds as boxes; `big` = with the words under the numbers */
export function TimerBoxes({ lang, left, big = true }: { lang: Lang; left: number | null; big?: boolean }) {
  const part = (n: number) => (left === null ? '--' : String(n).padStart(2, '0'));
  const v = [part(Math.floor((left ?? 0) / 3600)), part(Math.floor((left ?? 0) / 60) % 60), part((left ?? 0) % 60)];
  return <>{v.map((x, i) => <b key={i}>{x}{big ? <i>{T[(['h', 'm', 's'] as const)[i]][lang]}</i> : null}</b>)}</>;
}

/** Countdown of the product of the day (backend deal.ts; `until` = midnight in Armenia).
 *  `next` = the deal is sold out, count to the next one. At zero nothing is shown (`.off` hides the frame and label too, app.css). */
export function DealTimer({ lang, until, big, next }: { lang: Lang; until: string; big?: boolean; next?: boolean }) {
  const { left, over } = useCountdown(until);
  if (over) return <span className="dlx-t off" hidden />;
  return (
    <span className={`dlx-t${big ? ' big' : ''}`} role="timer" aria-live="off">
      <small>{T[next ? 'next' : 'left'][lang]}</small>
      <TimerBoxes lang={lang} left={left} big={!!big} />
    </span>
  );
}
