const TOKEN_KEY = 'led_admin_token';

/**
 * Admin token: "remember me" → localStorage (30-day token, survives closing the browser);
 * otherwise sessionStorage (12-hour token, gone when the browser is closed).
 */
export const auth = {
  get token() {
    try { return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  set(token: string | null, remember?: boolean) {
    try {
      if (!token) { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); return; }
      // a refreshed token keeps the place of the old one
      const keep = remember ?? !!localStorage.getItem(TOKEN_KEY);
      (keep ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
      (keep ? sessionStorage : localStorage).removeItem(TOKEN_KEY);
    } catch { /* ignore */ }
  },
};

/** Who is logged in, read from the token (display only — the server checks every request). */
export interface Me { sub: number; email: string; role: 'admin' | 'orders'; name?: string | null }
export function me(): Me | null {
  const tk = auth.token;
  if (!tk) return null;
  try {
    const p = tk.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(p))));
  } catch { return null; }
}
export const isAdmin = () => me()?.role === 'admin';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  const res = await fetch(`/api${path}`, { ...init, headers: { ...headers, ...(init.headers as object) } });
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    auth.set(null);
    window.location.assign(`${import.meta.env.BASE_URL}login`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.message || res.statusText);
  return body as T;
}

/** Like api(), for a multipart upload (POST FormData): no Content-Type here, the browser adds it with the boundary. */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const headers: Record<string, string> = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  const res = await fetch(`/api${path}`, { method: 'POST', body: form, headers });
  if (res.status === 401) {
    auth.set(null);
    window.location.assign(`${import.meta.env.BASE_URL}login`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.message || res.statusText);
  return body as T;
}

export interface ProductRow {
  id: number; externalId: number; barcode: string | null; name: string; brand: string | null;
  unit: string | null; price: number | null; quantity: number; /** pieces in new / confirmed site orders (information only) */ held: number; discontinued: boolean;
  inPriceList: boolean; isVisible: boolean; deletedAt: string | null; syncedAt: string | null;
  categoryExternalId: number | null; categoryName: string | null; currencyName: string | null;
  priceList: number | null; dealerPrice1: number | null; priceAmd: number | null; discountPct?: number; oldPrice?: number | null; specialOn?: boolean; promoTo?: string | null;
  siteCat: SiteCatLink | null; siteCatCount: number;
}
/** A product's place in a site category (backend product-categories.ts): who put it there and how sure the AI was. */
export interface SiteCatLink { id: number; source: 'manual' | 'rule' | 'ai'; conf: number | null }
export interface AiSuggestion {
  cat: number | null; conf: number; why: string | null; status: 'applied' | 'pending' | 'accepted' | 'rejected' | 'none' | 'replaced';
  at: string; by: string | null;
}
export interface Paged<T> { items: T[]; total: number; page: number; limit: number }
export interface Category { id: number; externalId: number; name: string; productCount: number; deletedAt: string | null }
export interface Stats {
  products: number; inStock: number; outOfStock: number; deleted: number; categories: number; lastSyncAt: string | null;
  agentSeenAt: string | null; agentVersion: string | null; agentError: string | null; serverNow: string;
}
export interface ChangeRow {
  id: string; at: string; entity: string; action: 'created' | 'updated' | 'restored' | 'deleted';
  externalId: number | null; rowKey: string | null; name: string | null; changes: Record<string, [unknown, unknown]>;
}
export interface MirrorTable {
  name: string; columns: string[]; keyColumns: string[]; loaded: boolean; syncedAt: string | null;
  rows: number; changes: number; lastChangeAt: string | null;
}
export interface MirrorRow { key: string; data: Record<string, unknown>; deletedAt: string | null; syncedAt: string | null }
export interface MirrorPage extends Paged<MirrorRow> {
  name: string; columns: string[]; keyColumns: string[]; loaded: boolean; syncedAt: string | null;
}
export interface SyncLogRow {
  id: number; receivedAt: string; entity: string; batchId: string | null; upserts: number; deletes: number;
  agentVersion: string | null; error: string | null;
}

/** Locale-aware formatters; get them with useFmt() in pages. */
export function makeFmt(locale: string, t: (k: 'ago.never' | 'ago.s' | 'ago.m' | 'ago.h' | 'ago.d', v?: Record<string, number>) => string) {
  return {
    date: (s: string | null) => (s ? new Date(s).toLocaleString(locale, { timeZone: 'Asia/Yerevan' }) : '—'),
    num: (n: number | null | undefined, digits = 2) =>
      n === null || n === undefined ? '—' : n.toLocaleString(locale, { maximumFractionDigits: digits }),
    ago(s: string | null) {
      if (!s) return t('ago.never');
      const sec = Math.round((Date.now() - new Date(s).getTime()) / 1000);
      if (sec < 60) return t('ago.s', { n: Math.max(sec, 0) });
      if (sec < 3600) return t('ago.m', { n: Math.round(sec / 60) });
      if (sec < 86400) return t('ago.h', { n: Math.round(sec / 3600) });
      return t('ago.d', { n: Math.round(sec / 86400) });
    },
  };
}
