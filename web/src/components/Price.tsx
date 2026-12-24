'use client';
import { money } from '@/lib/i18n';
import { dealerPrice, useMine } from '@/lib/loyalty';

/** The product's price; a confirmed dealer sees the dealer price here as the usual one (added in the browser, pages are cached for everyone).
 *  .dlr hides the crossed-out price and the −% badge next to it (app.css): they belong to the normal price. */
export function Price({ code, p, sale, className }: { code?: number | null; p: number; sale?: boolean; className?: string }) {
  const d = dealerPrice(useMine(), { p, sale, code });
  return <b className={[className, d ? 'dlr' : ''].filter(Boolean).join(' ') || undefined}>{money(d ?? p)}</b>;
}
