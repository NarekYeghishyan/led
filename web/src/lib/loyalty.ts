/**
 * Customer status (backend loyalty.ts). Settings are public (/api/shop/blocks/loyalty); a customer's card comes from
 * /api/shop/me/loyalty; the order prices with the status from POST /api/shop/orders/quote — the server decides, the
 * browser only shows it (the order itself is re-priced on the server again).
 */
'use client';
import { useEffect, useMemo, useState } from 'react';
import { loggedIn } from './auth';
import type { Lang } from './i18n';
import { codeOf, type StoreItem } from './store';

export type L3 = { hy: string; ru: string; en: string };
export interface Tier { id: string; name: L3; min: number; pct: number; look: string; perk: L3 }
export interface LoyaltySettings { on: boolean; months: number; legacy: boolean; tiers: Tier[] }
export interface MyStatus { on: boolean; spent: number; months: number; since: string; orders: number; tier: Tier | null; next: Tier | null;
  toNext: number; progress: number; tiers: Tier[]; card: string; name: string | null; manual: { until: string | null } | null; dealer?: Record<string, number> | null }
export interface Quote { lines: { code: number; name: string; price: number; qty: number; was?: number; sale?: boolean; dealer?: boolean }[]; total: number; saved: number; dealer?: boolean;
  status: { id: string; name: L3; look: string; pct: number } | null }

export const l3 = (x: L3 | undefined, lang: Lang) => (x ? x[lang] || x.ru || x.en || x.hy : '');

let settings: Promise<LoyaltySettings | null> | null = null;
export const loyaltySettings = () => (settings ||= fetch('/api/shop/blocks/loyalty').then((r) => (r.ok ? r.json() : null)).catch(() => null));

/** Same rule as backend/src/orders.ts: tier % off, rounded to 100 ֏, never on a product that is already on sale. */
export const statusPrice = (price: number, sale: boolean, pct: number) => (pct > 0 && !sale ? Math.min(price, Math.round((price * (100 - pct)) / 10000) * 100) : price);

/** What the logged-in customer's prices depend on: the status, and for a confirmed dealer the dealer prices { code: ֏ } (backend dealer.ts). */
export interface Mine { tier: Tier | null; dealer: Record<string, number> | null }
type Priced = { p: number; sale?: boolean; code?: number | null };
/** The confirmed dealer's price of a product, or null: no dealer price, or the customer pays the same or less without it (orders.ts, same rule). */
export const dealerPrice = (m: Mine | null, x: Priced) => { const d = x.code ? m?.dealer?.[x.code] : undefined; return d && d <= statusPrice(x.p, !!x.sale, m?.tier?.pct || 0) ? d : null; };
/** The price shown as the usual one: the dealer price for a confirmed dealer, else the site price. */
export const usualPrice = (m: Mine | null, x: Priced) => dealerPrice(m, x) ?? x.p;
/** What the customer pays. */
export const myPrice = (m: Mine | null, x: Priced) => dealerPrice(m, x) ?? statusPrice(x.p, !!x.sale, m?.tier?.pct || 0);

let mine: Promise<Mine | null> | null = null;
/** The logged-in customer's status and dealer prices (one request per page load); null for guests / while loading. */
export function useMine() {
  const [me, setMe] = useState<Mine | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => {
      if (!loggedIn()) { mine = null; setMe(null); return; }
      mine ||= fetch('/api/shop/me/loyalty', { credentials: 'same-origin', cache: 'no-store' }).then((r) => (r.ok ? r.json() : null))
        .then((s: MyStatus | null) => (s ? { tier: s.on ? s.tier : null, dealer: s.dealer ?? null } : null)).catch(() => null);
      mine.then((x) => { if (live) setMe(x); });
    };
    read(); addEventListener('led:user', read);
    return () => { live = false; removeEventListener('led:user', read); };
  }, []);
  return me;
}
export const useMyTier = () => useMine()?.tier ?? null;

/** What this customer pays for a product: the normal price for guests, the dealer / status price for a customer who has one. */
export function useMyPrice(price: number, sale: boolean, code?: number | null) {
  return myPrice(useMine(), { p: price, sale, code });
}

/** Cart / favourites / compare / 1-click items with the dealer's prices as their usual ones; `sale` = no status discount on top of it. */
export function useMyItems<T extends StoreItem>(v: T[] | null): T[] | null {
  const m = useMine();
  return useMemo(() => (v && m?.dealer ? v.map((x) => { const d = dealerPrice(m, { p: x.p, sale: x.sale !== false, code: codeOf(x.id) }); return d ? { ...x, p: d, sale: true } : x; }) : v), [v, m]);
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
        .then((r) => (r.ok ? r.json() : null)).then((d) => setQ(d && (d.status || d.dealer) ? d : null)).catch(() => {});
    }, 250);
    return () => { clearTimeout(h); ctl.abort(); };
  }, [key]);
  return q;
}
