/**
 * Customer status (backend loyalty.ts). Settings are public (/api/shop/blocks/loyalty); a customer's card comes from
 * /api/shop/me/loyalty; the order prices with the status from POST /api/shop/orders/quote — the server decides, the
 * browser only shows it (the order itself is re-priced on the server again).
 */
'use client';
import { useEffect, useState } from 'react';
import { loggedIn } from './auth';
import type { Lang } from './i18n';

export type L3 = { hy: string; ru: string; en: string };
export interface Tier { id: string; name: L3; min: number; pct: number; look: string; perk: L3 }
export interface LoyaltySettings { on: boolean; months: number; legacy: boolean; tiers: Tier[] }
export interface MyStatus { on: boolean; spent: number; months: number; since: string; orders: number; tier: Tier | null; next: Tier | null;
  toNext: number; progress: number; tiers: Tier[]; card: string; name: string | null; manual: { until: string | null } | null }
export interface Quote { lines: { code: number; name: string; price: number; qty: number; was?: number; sale?: boolean }[]; total: number; saved: number;
  status: { id: string; name: L3; look: string; pct: number } | null }

export const l3 = (x: L3 | undefined, lang: Lang) => (x ? x[lang] || x.ru || x.en || x.hy : '');

let settings: Promise<LoyaltySettings | null> | null = null;
export const loyaltySettings = () => (settings ||= fetch('/api/shop/blocks/loyalty').then((r) => (r.ok ? r.json() : null)).catch(() => null));

/** Same rule as backend/src/orders.ts: tier % off, rounded to 100 ֏, never on a product that is already on sale. */
export const statusPrice = (price: number, sale: boolean, pct: number) => (pct > 0 && !sale ? Math.min(price, Math.round((price * (100 - pct)) / 10000) * 100) : price);

let mine: Promise<Tier | null> | null = null;
/** The logged-in customer's tier (one request per page load); null for guests / no tier. */
export function useMyTier() {
  const [tier, setTier] = useState<Tier | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => {
      if (!loggedIn()) { mine = null; setTier(null); return; }
      mine ||= fetch('/api/shop/me/loyalty', { credentials: 'same-origin', cache: 'no-store' }).then((r) => (r.ok ? r.json() : null))
        .then((s: MyStatus | null) => (s?.on ? s.tier : null)).catch(() => null);
      mine.then((x) => { if (live) setTier(x); });
    };
    read(); addEventListener('led:user', read);
    return () => { live = false; removeEventListener('led:user', read); };
  }, []);
  return tier;
}

/** What this customer pays for a product: the normal price for guests, the status price for a customer with a tier. */
export function useMyPrice(price: number, sale: boolean) {
  const tier = useMyTier();
  return tier ? statusPrice(price, sale, tier.pct) : price;
}

/** Prices of these cart lines as the order would get them; null for guests / while loading / on error. */
export function useQuote(items: { code: number | null; q: number }[] | null) {
  const [q, setQ] = useState<Quote | null>(null);
  const key = items ? JSON.stringify(items.filter((x) => x.code).map((x) => [x.code, x.q])) : '';
  useEffect(() => {
    if (!key || key === '[]' || !loggedIn()) { setQ(null); return; }
    const ctl = new AbortController();
    const h = setTimeout(() => {
      fetch('/api/shop/orders/quote', { method: 'POST', credentials: 'same-origin', signal: ctl.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: (JSON.parse(key) as [number, number][]).map(([code, q]) => ({ code, q })) }) })
        .then((r) => (r.ok ? r.json() : null)).then((d) => setQ(d && d.status ? d : null)).catch(() => {});
    }, 250);
    return () => { clearTimeout(h); ctl.abort(); };
  }, [key]);
  return q;
}
