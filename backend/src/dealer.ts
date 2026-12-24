/**
 * Confirmed dealers (owner, 2026-12-24). Anyone can choose "Dealer" when registering, so the type alone gives nothing: a super admin presses
 * «Подтвердить дилера» on the customer card (customers.dealer_ok_at / dealer_ok_by). From then on the site shows this customer Access
 * «Диллерская цена1» as the usual price, and orders use it.
 *
 * - In ֏: the product's Access currency (dollars × latest `Курсы` rate), rounded up to 100 ֏ — like the deal of the day (deal.ts).
 * - A product without dealer price 1, or already sold for the same or less (sale, deal of the day), keeps its normal price.
 * - These prices leave the server only in GET /api/shop/me/loyalty of a confirmed dealer (no-store) and in the dealer's own quote / orders;
 *   the cached pages, the catalog API and search engines get the normal price.
 * - Blocking the customer or changing the type ends it.
 */
import { DataSource } from 'typeorm';
import { dealerFrom } from './deal';
import { SELLABLE, SITE_PRICE } from './price';

export const DEALER_OK = `(c.type = 'dealer' AND c.dealer_ok_at IS NOT NULL AND NOT c.blocked)`;

/** Dealer prices of a confirmed dealer { Access code: ֏ }, only where they are below the site price; null for everybody else. */
export async function dealerPricesOf(ds: DataSource, customerId: number | null, codes?: number[]): Promise<Record<number, number> | null> {
  if (!customerId) return null;
  const [c] = await ds.query(`SELECT 1 FROM customers c WHERE c.id = $1 AND ${DEALER_OK}`, [customerId]);
  if (!c) return null;
  const rows: { code: number; price: number }[] = await ds.query(`SELECT p.external_id AS code, d.price::float AS price FROM ${dealerFrom(1)}
    WHERE ${SELLABLE} AND d.price > 0 AND d.price < ${SITE_PRICE} AND ($1::int[] IS NULL OR p.external_id = ANY($1::int[]))`, [codes ?? null]);
  return Object.fromEntries(rows.map((r) => [r.code, r.price]));
}
