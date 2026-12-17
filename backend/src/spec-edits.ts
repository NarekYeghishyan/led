/**
 * Admin corrections of parsed specs (products.spec_edit, plan step 8), applied on top of the name parser everywhere the
 * storefront reads specs (filters, facets, cards, product page, compare). Kept in memory by product name (the parser is
 * keyed by name too), reloaded at most every 60 s or right after an admin save.
 */
import type { DataSource } from 'typeorm';
import { LED_VALUES } from './led-values';
import { applySpecConfig, type SpecConfig } from './specs';

let edits = new Map<string, Record<string, string>>();
let led = new Map<string, Record<string, string>>();
let ai = new Map<string, Record<string, string>>();
let at = 0;
let loading: Promise<void> | null = null;

export const dropSpecEdits = () => { at = 0; };
export const specEditsOf = (name: string) => edits.get(name);
/** Values typed by hand on the old led.am (led-values.ts), by product name; used only where the name says nothing. */
export const ledValuesOf = (name: string) => led.get(name);

/** Configurator data found by the AI (product_compat, compat-ai.ts), by product name; the lowest priority. */
export const aiSpecsOf = (name: string) => ai.get(name);

export function loadSpecEdits(ds: DataSource) {
  if (Date.now() - at < 60000) return Promise.resolve();
  loading ||= Promise.all([
    ds.query(`SELECT name, spec_edit FROM products WHERE spec_edit <> '{}'::jsonb AND deleted_at IS NULL`),
    ds.query(`SELECT data FROM app_settings WHERE key = 'specs'`), // admin "Характеристики" (spec-config.ts)
    ds.query(`SELECT external_id AS code, name FROM products WHERE external_id = ANY($1::int[]) AND deleted_at IS NULL`, [Object.keys(LED_VALUES).map(Number)]),
    ds.query(`SELECT c.name, c.data FROM product_compat c JOIN products p ON p.id = c.product_id AND p.name = c.name WHERE c.data <> '{}'::jsonb AND p.deleted_at IS NULL`),
  ]).then(([rows, cfg, old, found]: [{ name: string; spec_edit: Record<string, string> }[], { data: SpecConfig }[], { code: number; name: string }[], { name: string; data: Record<string, string> }[]]) => {
      applySpecConfig(cfg[0]?.data || {});
      led = new Map(old.map((r) => [r.name, LED_VALUES[Number(r.code)]]));
      ai = new Map(found.map((r) => [r.name, r.data]));
      edits = new Map(rows.map((r) => [r.name, r.spec_edit])); at = Date.now();
    })
    .finally(() => { loading = null; });
  return loading;
}
