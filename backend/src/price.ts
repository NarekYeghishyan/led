/**
 * The site price, in one place (storefront, orders, payment, filters, admin list).
 *
 * Owner's decision 2026-12-17: the site sells at Access `Товары`.`ЦенаПрайса`, like the old led.am. It is already in ֏,
 * whatever the product's currency column says (checked: 844 of 856 in-stock products equal to led.am's price).
 * Access `Цена` (mixed $ / ֏) and the `Курсы` rate are NOT used for the site any more.
 * The agent sends `ЦенаПрайса` inside products.raw with every product sync. `p` = products.
 */
/** ֏ price before a category discount; 0 when Access has no price-list price. */
export const BASE_PRICE = `(CASE WHEN jsonb_typeof(p.raw->'ЦенаПрайса') = 'number' THEN ROUND((p.raw->>'ЦенаПрайса')::numeric) ELSE 0 END)`;
/** Site price: base minus the product's category discount (products.discount_pct, discounts.ts), rounded to 100 ֏. */
export const SITE_PRICE = `(CASE WHEN p.discount_pct > 0 THEN ROUND(${BASE_PRICE} * (100 - p.discount_pct) / 10000) * 100 ELSE ${BASE_PRICE} END)`;
/** Sellable on the site: not deleted / hidden / discontinued, has a site price and is in stock. */
export const SELLABLE = `p.deleted_at IS NULL AND p.is_visible AND NOT p.discontinued AND ${BASE_PRICE} > 0 AND p.quantity > 0`;
