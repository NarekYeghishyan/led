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
/** The product's special price is in force (products.special_now, discounts.ts) and really below the base price. */
export const SPECIAL_ON = `(COALESCE(p.special_now, 0) > 0 AND p.special_now < ${BASE_PRICE})`;
/** A percent discount is in force (own or by a rule) and not replaced by a special price. */
export const PCT_ON = `(p.discount_pct > 0 AND ${BASE_PRICE} > 0 AND NOT ${SPECIAL_ON})`;
/** Site price: the special price as it is, else base minus the discount (products.discount_pct) rounded to 100 ֏, else base. */
export const SITE_PRICE = `(CASE WHEN ${SPECIAL_ON} THEN ROUND(p.special_now) WHEN p.discount_pct > 0 THEN ROUND(${BASE_PRICE} * (100 - p.discount_pct) / 10000) * 100 ELSE ${BASE_PRICE} END)`;
/** Crossed-out price: the base price (or a higher manual old price) under a special price / discount, else the manual old price. */
export const OLD_PRICE = `(CASE WHEN ${SPECIAL_ON} OR p.discount_pct > 0 THEN GREATEST(COALESCE(p.old_price, 0), ${BASE_PRICE}) ELSE p.old_price END)`;
/** Sold below its crossed-out price — the "discounts and special prices" filter. */
export const ON_SALE = `COALESCE(${OLD_PRICE} > ${SITE_PRICE}, false)`;
/** Pieces the site can sell = the Access stock (`ОстатокНВС`) and nothing else: only Access changes it, site orders don't (owner, 2026-12-25). */
export const STOCK = `p.quantity`;
/** On the site whenever Access has a piece of it: not deleted / hidden / discontinued, in the price list (Access `Прайс-Лист` = Да, owner 2026-12-17), has a site price. */
export const OFFERED = `p.deleted_at IS NULL AND p.is_visible AND p.in_price_list AND NOT p.discontinued AND ${BASE_PRICE} > 0`;
/** Sellable on the site: offered and in stock in Access. */
export const SELLABLE = `${OFFERED} AND ${STOCK} > 0`;
