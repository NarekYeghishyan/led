/**
 * Admin: a product's web fields (plan step 8) — PATCH /api/admin/products/:id/web
 *   { isVisible?, slug?, warranty?: months|null, web?: { desc, title, meta: { hy, ru, en } }, oldPrice?: number|null (֏),
 *     specialPrice?: number|null (֏), ownDiscount?: number|null (%), promoFrom?, promoTo?: 'YYYY-MM-DD'|null (period of both, discounts.ts), specEdit?: { key: value|'' } }
 * Access fields are never touched (read-only). Every change → change_log (entity 'product_web'); the storefront is refreshed.
 * GET …/web/specs → what the name parser reads (the admin shows parsed vs corrected values) + the list of spec keys, and the
 *   automatic values of the product page's other rows (brand, leftover "feature" text, part number, weight, code).
 *   Their corrections live in spec_edit too, under EXTRA_KEYS ('_brand', '_other', '_barcode', '_weight'; '' = hide).
 */
import { BadRequestException, Body, Controller, Get, HttpException, NotFoundException, Param, ParseIntPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { baseSpecs, EXTRA_KEYS, FILTER_ONLY, otherOf, parseSpecs, SPECS, SPEC_KEYS, SPEC_OPTIONS } from './specs';
import { identify, openai } from './photos';
import { translit } from './storefront';
import { checkPeriod, dateOrNull, DiscountsService, pctOf } from './discounts';
import { revalidateSite } from './revalidate';
import { monthsOrNull } from './warranty';
import { dropSpecEdits, loadSpecEdits } from './spec-edits';

type Req = { user?: { email?: string } };
const LANGS = ['hy', 'ru', 'en'] as const;
const KINDS = ['desc', 'title', 'meta'] as const;
const MAX = { desc: 20000, title: 120, meta: 300 };
const JSON_COLS = new Set(['web', 'spec_edit']);

export async function aiTexts(ds: DataSource, id: number): Promise<Record<string, Record<string, string>> | null> {
  const [p] = await ds.query(`SELECT name, barcode FROM products WHERE id = $1`, [id]);
  if (!p) return null;
  const cats = await ds.query(
    `WITH RECURSIVE up AS (SELECT c.id, c.parent_id, c.name_ru, 0 AS d, x.site_category_id AS leaf FROM product_site_categories x
       JOIN site_categories c ON c.id = x.site_category_id WHERE x.product_id = $1
     UNION ALL SELECT c.id, c.parent_id, c.name_ru, up.d + 1, up.leaf FROM site_categories c JOIN up ON c.id = up.parent_id)
     SELECT leaf, string_agg(name_ru, ' > ' ORDER BY d DESC) AS path FROM up GROUP BY leaf`, [id]);
  const parsed = parseSpecs(p.name);
  const specs = Object.entries(parsed).map(([k, v]) => `${SPECS[k]?.names[2] || k}: ${v}`).join('; ');
  const brand = identify({ name: p.name, brand: null, barcode: null }).brand || '';
  const prompt = `You write product texts for an online computer store in Armenia (LED Computers).
Product name: ${p.name}
Brand: ${brand || 'unknown'}
Part number: ${p.barcode || '-'}
Specs read from the name: ${specs || '-'}
Site category: ${cats.map((c: { path: string }) => c.path).join(' | ') || '-'}

Write in Armenian (hy), Russian (ru) and English (en):
- desc: product description, 2-4 short paragraphs of plain text separated by blank lines, factual, only what follows from the data above or is widely known about this exact model; no prices, no stock, no delivery or warranty promises, no invented numbers.
- title: SEO page title, max 60 characters, model name first.
- meta: SEO meta description, 120-160 characters.
Answer with JSON only: {"desc":{"hy":"","ru":"","en":""},"title":{"hy":"","ru":"","en":""},"meta":{"hy":"","ru":"","en":""}}`;
  const r = await openai({ input: prompt, text: { format: { type: 'json_object' } } }, 90000);
  let d: Record<string, Record<string, unknown>>;
  try { d = JSON.parse(r.text); } catch { throw new HttpException('AI answer was not valid JSON, try again', 502); }
  const out: Record<string, Record<string, string>> = {};
  for (const k of KINDS) for (const l of LANGS) {
    const v = String(d?.[k]?.[l] ?? '').trim().slice(0, MAX[k]);
    if (v) (out[k] ||= {})[l] = v;
  }
  return out;
}

@Controller('admin/products')
@UseGuards(JwtGuard)
export class ProductWebController {
  constructor(@InjectDataSource() private ds: DataSource, private discounts: DiscountsService) {}

  @Get(':id/web/specs')
  async specs(@Param('id', ParseIntPipe) id: number) {
    await loadSpecEdits(this.ds);
    const [p] = await this.ds.query(`SELECT name, external_id, barcode, weight FROM products WHERE id = $1`, [id]);
    if (!p) throw new NotFoundException();
    const own = baseSpecs(p.name, true), parsed = baseSpecs(p.name);
    const [c] = await this.ds.query(`SELECT src FROM product_compat WHERE product_id = $1 AND name = $2`, [id, p.name]);
    /** values found by the AI → the page they come from */
    const ai = Object.fromEntries(Object.entries((c?.src || {}) as Record<string, string>).filter(([k]) => parsed[k] !== undefined && parsed[k] !== own[k]));
    const auto = { _brand: identify({ name: p.name, brand: null, barcode: null }).brand || '', _other: otherOf(p.name, parsed),
      _barcode: p.barcode || '', _weight: p.weight ? String(p.weight) : '', _code: String(p.external_id) };
    const [w] = await this.ds.query(`SELECT slug FROM products WHERE id = $1`, [id]);
    const autoSlug = translit(p.name) || 'product';
    const [en] = await this.ds.query(`SELECT name, by FROM product_names_en WHERE product_id = $1`, [id]);
    return { nameEn: en?.name || '', nameEnBy: en?.by || null, url: `/product/${(w?.slug && translit(w.slug)) || autoSlug}-${p.external_id}`, autoSlug, parsed, ai, auto, keys: SPEC_KEYS.filter((k) => !FILTER_ONLY.has(k) || (parsed[k] && !parsed.gpu)).map((k) => ({ k, names: SPECS[k].names, group: SPECS[k].group, options: SPEC_OPTIONS[k] || [] })) };
  }

  /**
   * AI draft of description / SEO title / SEO description in HY·RU·EN (client's OpenAI key). Nothing is saved: the admin
   * fills the form and the person checks it and presses Save. Sent to the AI: product name, brand, specs, site category
   * names only — never prices, stock or customer data.
   */
  @Post(':id/web/ai')
  async ai(@Param('id', ParseIntPipe) id: number) {
    const out = await aiTexts(this.ds, id);
    if (!out) throw new NotFoundException();
    return out;
  }

  @Patch(':id/web')
  async save(@Param('id', ParseIntPipe) id: number, @Body() b: Record<string, unknown>, @Req() req: Req) {
    await loadSpecEdits(this.ds); // own keys from "Характеристики" must be known before spec_edit is checked
    const [p] = await this.ds.query(`SELECT id, external_id, name, is_visible, slug, web, old_price::float AS old_price, spec_edit,
      special_price::float AS special_price, own_discount::float AS own_discount, promo_from::text AS promo_from, promo_to::text AS promo_to, warranty FROM products WHERE id = $1`, [id]);
    if (!p) throw new NotFoundException();
    const set: Record<string, unknown> = {};
    if (b.isVisible !== undefined) set.is_visible = !!b.isVisible;
    if (b.slug !== undefined) {
      const s = String(b.slug || '').trim().toLowerCase();
      if (s && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)) throw new BadRequestException('Slug: latin letters, digits and "-" only');
      if (s) {
        const [dup] = await this.ds.query(`SELECT 1 FROM products WHERE slug = $1 AND id <> $2`, [s, id]);
        if (dup) throw new BadRequestException('Slug is used by another product');
      }
      set.slug = s || null;
    }
    if (b.web !== undefined) {
      const w = (b.web || {}) as Record<string, Record<string, unknown>>;
      const out: Record<string, Record<string, string>> = {};
      for (const k of KINDS) for (const l of LANGS) {
        const v = String(w?.[k]?.[l] ?? '').trim().slice(0, MAX[k]);
        if (v) (out[k] ||= {})[l] = v;
      }
      set.web = out;
    }
    if (b.oldPrice !== undefined) {
      const n = b.oldPrice === null || b.oldPrice === '' ? null : Math.round(Number(b.oldPrice));
      if (n !== null && !(n > 0)) throw new BadRequestException('Old price must be a positive number');
      set.old_price = n;
    }
    if (b.warranty !== undefined) set.warranty = monthsOrNull(b.warranty);
    const empty = (v: unknown) => v === null || v === '' || v === 0;
    if (b.specialPrice !== undefined) {
      const n = empty(b.specialPrice) ? null : Math.round(Number(b.specialPrice));
      if (n !== null && !(n > 0 && n < 1e11)) throw new BadRequestException('Специальная цена: положительное число');
      set.special_price = n;
    }
    if (b.ownDiscount !== undefined) set.own_discount = empty(b.ownDiscount) ? null : pctOf(b.ownDiscount);
    if (b.promoFrom !== undefined) set.promo_from = dateOrNull(b.promoFrom);
    if (b.promoTo !== undefined) set.promo_to = dateOrNull(b.promoTo);
    checkPeriod(set.promo_from !== undefined ? set.promo_from : p.promo_from, set.promo_to !== undefined ? set.promo_to : p.promo_to);
    if (b.specEdit !== undefined) {
      const e = (b.specEdit || {}) as Record<string, unknown>;
      const out: Record<string, string> = {};
      const extra = new Set<string>(EXTRA_KEYS);
      for (const [k, v] of Object.entries(e)) if (SPECS[k] || extra.has(k)) out[k] = String(v ?? '').trim().slice(0, k === '_other' ? 300 : 80);
      set.spec_edit = out;
    }
    // English name (names-en.ts): typed by a person → kept (AI never overwrites it); empty → removed, the AI translates it again
    if (b.nameEn !== undefined) {
      const en = String(b.nameEn ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
      const [old] = await this.ds.query(`SELECT name, by FROM product_names_en WHERE product_id = $1`, [id]);
      if (en !== (old?.by === 'ai' ? '' : old?.name || '') || (en && old?.name !== en)) {
        if (en) await this.ds.query(`INSERT INTO product_names_en (product_id, src, name, by) VALUES ($1, $2, $3, 'admin')
          ON CONFLICT (product_id) DO UPDATE SET src = $2, name = $3, by = 'admin', updated_at = now()`, [id, p.name, en]);
        else if (old?.by !== 'ai') await this.ds.query(`DELETE FROM product_names_en WHERE product_id = $1`, [id]);
        if (en !== (old?.name || '') && (en || old?.by !== 'ai')) {
          await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('product_web', 'updated', $1, $2, $3)`,
            [p.external_id, p.name, JSON.stringify({ name_en: [old?.name ?? null, en || null], by: [null, req.user?.email ?? 'admin'] })]);
        }
        revalidateSite(['products']);
      }
    }
    const cols = Object.keys(set);
    if (!cols.length) return { ok: true };
    await this.ds.query(
      `UPDATE products SET ${cols.map((c, i) => `${c} = $${i + 2}${JSON_COLS.has(c) ? '::jsonb' : ''}`).join(', ')}, updated_at = now() WHERE id = $1`,
      [id, ...cols.map((c) => (JSON_COLS.has(c) ? JSON.stringify(set[c]) : set[c]))]);
    const changes: Record<string, [unknown, unknown]> = {};
    for (const c of cols) {
      const before = p[c] ?? null, after = set[c] ?? null;
      if (JSON.stringify(before) !== JSON.stringify(after) && String(before ?? '') !== String(after ?? '')) changes[c] = [before, after];
    }
    if (Object.keys(changes).length) {
      await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('product_web', 'updated', $1, $2, $3)`,
        [p.external_id, p.name, JSON.stringify({ ...changes, by: [null, req.user?.email ?? 'admin'] })]);
    }
    if (set.spec_edit !== undefined) dropSpecEdits();
    await this.discounts.refresh(); // special price / discount in force from this moment
    revalidateSite(['products']);
    return { ok: true };
  }
}
