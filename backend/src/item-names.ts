/**
 * Names of ordered products in Armenian (Access Марка2, kept also after the product is deleted in Access) and English (names-en.ts); the site puts
 * the page's language into `name` (swapPage). Missing one → the name saved on the order is shown. `code` = SQL of the Access code.
 */
export const nameHy = (code: string) => `(SELECT NULLIF(TRIM(m.data->>'Марка2'), '') FROM mirror_rows m WHERE m.tbl = 'Товары' AND m.key = ${code}::text)`;
export const nameEn = (code: string) => `(SELECT e.name FROM product_names_en e JOIN products y ON y.id = e.product_id WHERE y.external_id = ${code})`;
/** both as pairs for json_build_object */
export const itemNames = (code: string) => `'nameHy', ${nameHy(code)}, 'nameEn', ${nameEn(code)}`;
