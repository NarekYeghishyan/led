/** Customer status settings (site_blocks 'loyalty'); how a status is earned and used: loyalty.ts. Kept apart so shop.ts can read them without an import cycle. */
import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';

export type L3 = Record<'hy' | 'ru' | 'en', string>;
export const LOOKS = ['bronze', 'silver', 'gold', 'platinum', 'black', 'blue'] as const;
export interface Tier { id: string; name: L3; min: number; pct: number; look: (typeof LOOKS)[number]; perk: L3 }
export interface Loyalty { on: boolean; months: number; legacy: boolean; tiers: Tier[] }

const L = (hy: string, ru: string, en: string): L3 => ({ hy, ru, en });
export const LOYALTY_DEFAULT: Loyalty = {
  on: true, months: 12, legacy: true,
  tiers: [
    { id: 'bronze', name: L('Բրոնզ', 'Бронза', 'Bronze'), min: 500_000, pct: 5, look: 'bronze', perk: L('', '', '') },
    { id: 'silver', name: L('Արծաթ', 'Серебро', 'Silver'), min: 1_000_000, pct: 8, look: 'silver', perk: L('', '', '') },
    { id: 'gold', name: L('Ոսկի', 'Золото', 'Gold'), min: 2_000_000, pct: 10, look: 'gold', perk: L('', '', '') },
  ],
};

const txt = (v: unknown, max: number): L3 => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { hy: String(o.hy ?? '').trim().slice(0, max), ru: String(o.ru ?? '').trim().slice(0, max), en: String(o.en ?? '').trim().slice(0, max) };
};

/** Whitelist + checks. Called with {} when nothing is saved yet → defaults. Throws on a broken ladder (admin sees the message). */
export function cleanLoyalty(b: Record<string, unknown>, strict = false): Loyalty {
  if (!b || !Object.keys(b).length) return LOYALTY_DEFAULT;
  const n = (v: unknown, lo: number, hi: number) => { const x = Number(v); return Number.isFinite(x) && x >= lo && x <= hi ? x : NaN; };
  const ids = new Set<string>();
  const tiers: Tier[] = [];
  for (const x of (Array.isArray(b.tiers) ? b.tiers : []).slice(0, 8) as Record<string, unknown>[]) {
    let id = String(x?.id ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
    if (!id || ids.has(id)) id = `t${Date.now().toString(36)}${tiers.length}`;
    const name = txt(x?.name, 30), min = Math.round(n(x?.min, 1, 10_000_000_000)), pct = Math.round(n(x?.pct, 0.5, 50) * 10) / 10;
    if (!name.ru && !name.hy && !name.en) { if (strict) throw new BadRequestException('Каждому статусу нужно название'); continue; }
    if (!Number.isFinite(min) || !Number.isFinite(pct)) { if (strict) throw new BadRequestException(`«${name.ru || name.hy || name.en}»: сумма от 1 ֏, скидка 0,5–50 %`); continue; }
    ids.add(id);
    tiers.push({ id, name, min, pct, look: (LOOKS as readonly string[]).includes(String(x?.look)) ? (x.look as Tier['look']) : 'blue', perk: txt(x?.perk, 120) });
  }
  tiers.sort((a, c) => a.min - c.min);
  if (strict) {
    for (let i = 1; i < tiers.length; i++) {
      if (tiers[i].min === tiers[i - 1].min) throw new BadRequestException('У двух статусов одинаковая сумма');
      if (tiers[i].pct <= tiers[i - 1].pct) throw new BadRequestException(`Скидка «${tiers[i].name.ru || tiers[i].name.en}» должна быть больше, чем у предыдущего статуса`);
    }
  }
  const months = Math.round(n(b.months, 1, 60));
  return { on: b.on !== false, months: Number.isFinite(months) ? months : 12, legacy: b.legacy !== false, tiers };
}

export async function loadLoyalty(ds: DataSource): Promise<Loyalty> {
  const [r] = await ds.query(`SELECT data FROM site_blocks WHERE key = 'loyalty'`);
  return cleanLoyalty(r?.data || {});
}

/** The Silver tier: by its id, else by its look (the admin may have renamed the tiers). */
export const silverOf = (s: Loyalty) => s.tiers.find((t) => t.id === 'silver') || s.tiers.find((t) => t.look === 'silver') || null;
