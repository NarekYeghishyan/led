/**
 * Storefront catalog tree — admin "Site categories" (/api/admin/site-categories) and the public tree the site menus
 * read (/api/shop/categories). 3 levels: section (icon + blue block of the popup, storefront.ts menu-offers) → group → item. Every change is written to change_log
 * (entity 'site_category'). Not the Access categories: those are read-only and come from the agent.
 */
import {
  BadRequestException, Body, Controller, Delete, Get, Header, NotFoundException, Param, ParseIntPipe, Patch, Post, Req, UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { cleanRules } from './category-rules';
import { ProductCategoriesService } from './product-categories';
import { categoryPaths, recordPathChanges, RESERVED_ROOT } from './url-redirects';
import { revalidateSite } from './revalidate';
import { autoOrder, autoShow } from './led-filters';
import { facetValues, SPECS, SPEC_KEYS, specsOf } from './specs';
import { loadSpecEdits } from './spec-edits';
import { SELLABLE } from './price';
import { monthsOrNull } from './warranty';

const MAX_DEPTH = 3; // section → group → item (the site's catalog popup shows exactly these levels)
const TEXT = ['name_ru', 'name_hy', 'name_en', 'icon', 'promo_ru', 'promo_hy', 'promo_en', 'promo_url', 'slug'] as const;
const COLS = `c.id, c.parent_id AS "parentId", c.sort, c.slug, c.name_ru AS "nameRu", c.name_hy AS "nameHy", c.name_en AS "nameEn",
  c.icon, c.promo_ru AS "promoRu", c.promo_hy AS "promoHy", c.promo_en AS "promoEn",
  c.promo_mode AS "promoMode", c.promo_code AS "promoCode", c.promo_url AS "promoUrl", c.is_visible AS "isVisible",
  c.access_category_ids AS "accessCategoryIds", c.match_rules AS "matchRules", c.filter_keys AS "filterKeys", c.warranty, c.oa_slug AS "oaSlug", c.updated_at AS "updatedAt"`;
/** camelCase body field → column */
const FIELD: Record<string, string> = {
  nameRu: 'name_ru', nameHy: 'name_hy', nameEn: 'name_en', icon: 'icon', promoRu: 'promo_ru', promoHy: 'promo_hy', promoEn: 'promo_en',
  promoMode: 'promo_mode', promoCode: 'promo_code', promoUrl: 'promo_url',
  slug: 'slug', isVisible: 'is_visible', accessCategoryIds: 'access_category_ids', parentId: 'parent_id', matchRules: 'match_rules',
  filterKeys: 'filter_keys', warranty: 'warranty', oaSlug: 'oa_slug',
};
/** Distinct products in each category or below it (root = the category). */
const SUBTREE_COUNTS = `sub AS (SELECT id AS root, id FROM site_categories
    UNION ALL SELECT sub.root, c.id FROM site_categories c JOIN sub ON c.parent_id = sub.id)`;

export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[″"'`]/g, '').replace(/&/g, 'and')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

type Req = { user?: { email?: string } };

@Controller('admin/site-categories')
@UseGuards(JwtGuard)
export class SiteCategoriesController {
  constructor(@InjectDataSource() private ds: DataSource, private products: ProductCategoriesService) {}

  /** Flat list (the admin builds the tree); productCount / inStockCount = products placed in the category or below it. */
  @Get()
  list() {
    return this.ds.query(`
      WITH RECURSIVE ${SUBTREE_COUNTS},
        cnt AS (SELECT sub.root, COUNT(DISTINCT x.product_id)::int AS n, COUNT(DISTINCT x.product_id) FILTER (WHERE p.quantity > 0)::int AS s
          FROM sub JOIN product_site_categories x ON x.site_category_id = sub.id
          JOIN products p ON p.id = x.product_id AND p.deleted_at IS NULL GROUP BY sub.root)
      SELECT ${COLS}, COALESCE(cnt.n, 0) AS "productCount", COALESCE(cnt.s, 0) AS "inStockCount"
      FROM site_categories c LEFT JOIN cnt ON cnt.root = c.id ORDER BY c.parent_id NULLS FIRST, c.sort, c.id`);
  }

  /**
   * Spec keys of the in-stock products in this category (and below), for the "Filters" setting: how many products have
   * the key, how many values, whether the automatic rule (led-filters.ts) shows it.
   */
  @Get(':id/filter-keys')
  async filterKeys(@Param('id', ParseIntPipe) id: number) {
    await loadSpecEdits(this.ds);
    const rows: { name: string }[] = await this.ds.query(`
      WITH RECURSIVE sub AS (SELECT id FROM site_categories WHERE id = $1 UNION ALL SELECT c.id FROM site_categories c JOIN sub ON c.parent_id = sub.id)
      SELECT DISTINCT p.name FROM products p JOIN product_site_categories x ON x.product_id = p.id JOIN sub ON sub.id = x.site_category_id
      WHERE ${SELLABLE}`, [id]);
    const path = ((await categoryPaths(this.ds)).paths.get(id) || '').slice(1);
    const keys = autoOrder(path).map((k) => {
      const vals = new Set<string>();
      let n = 0;
      for (const r of rows) { const v = specsOf(r.name)[k]; if (v) { n++; facetValues(k, v).forEach((x) => vals.add(x)); } }
      return { k, names: SPECS[k].names, n, values: vals.size, auto: autoShow(path, k, n, rows.length, vals.size) };
    }).filter((x) => x.n > 0);
    return { products: rows.length, keys };
  }

  @Post()
  async create(@Body() b: Record<string, unknown>, @Req() req: Req) {
    const parentId = b?.parentId === null || b?.parentId === undefined || b?.parentId === '' ? null : Number(b.parentId);
    if (parentId !== null) await this.checkParent(parentId, null);
    const v = this.clean(b, true);
    if (!v.name_ru && !v.name_hy && !v.name_en) throw new BadRequestException('Name is required');
    this.checkOffer(v);
    const slug = await this.freeSlug(parentId, String(v.slug || slugify(String(v.name_en || v.name_ru || v.name_hy || '')) || 'category'), null);
    const [{ s }] = await this.ds.query(
      `SELECT COALESCE(MAX(sort), 0) + 10 AS s FROM site_categories WHERE parent_id IS NOT DISTINCT FROM $1`, [parentId]);
    const [row] = await this.ds.query(
      `INSERT INTO site_categories (parent_id, sort, slug, name_ru, name_hy, name_en, icon, promo_ru, promo_hy, promo_en, is_visible, access_category_ids, match_rules, warranty, promo_mode, promo_code, promo_url, oa_slug)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
      [parentId, s, slug, v.name_ru ?? '', v.name_hy ?? '', v.name_en ?? '', v.icon ?? null, v.promo_ru ?? null, v.promo_hy ?? null,
        v.promo_en ?? null, v.is_visible ?? true, v.access_category_ids ?? [], JSON.stringify(v.match_rules ?? []), v.warranty ?? null,
        v.promo_mode ?? null, v.promo_code ?? null, v.promo_url ?? null, v.oa_slug ?? null]);
    await this.log('created', row.id, String(v.name_ru || v.name_en || ''), {}, req);
    await this.ds.query(`DELETE FROM url_redirects WHERE from_path = ANY($1::text[])`, [[...(await categoryPaths(this.ds)).paths.values()]]);
    revalidateSite(['categories']);
    this.products.scheduleRules();
    return this.one(row.id);
  }

  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() b: Record<string, unknown>, @Req() req: Req) {
    const [cur] = await this.ds.query(`SELECT * FROM site_categories WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    const v = this.clean(b, false);
    if ('promo_mode' in v) this.checkOffer({ ...cur, ...v });
    if ('parent_id' in v) {
      const p = v.parent_id === null ? null : Number(v.parent_id);
      if (p !== null) await this.checkParent(p, id);
      v.parent_id = p;
    }
    if ('slug' in v || 'parent_id' in v) {
      const parent = 'parent_id' in v ? (v.parent_id as number | null) : cur.parent_id;
      v.slug = await this.freeSlug(parent, String(v.slug || cur.slug), id);
    }
    const changes: Record<string, [unknown, unknown]> = {};
    const sets: string[] = [];
    const args: unknown[] = [id];
    for (const [k, val] of Object.entries(v)) {
      if (JSON.stringify(val) === JSON.stringify(cur[k])) continue;
      changes[k] = [cur[k], val];
      args.push(k === 'match_rules' ? JSON.stringify(val) : val);
      sets.push(`${k} = $${args.length}`);
    }
    if (!sets.length) return this.one(id);
    const pathsBefore = 'slug' in changes || 'parent_id' in changes ? await categoryPaths(this.ds) : null;
    if ('parent_id' in changes) { // moved: goes to the end of its new parent
      const [{ s }] = await this.ds.query(
        `SELECT COALESCE(MAX(sort), 0) + 10 AS s FROM site_categories WHERE parent_id IS NOT DISTINCT FROM $1`, [v.parent_id]);
      args.push(s); sets.push(`sort = $${args.length}`);
    }
    await this.ds.query(`UPDATE site_categories SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, args);
    // the category's URL (and its children's) changed: old URLs 301 to the new ones (url_redirects)
    if (pathsBefore) await recordPathChanges(this.ds, pathsBefore, `category ${id} ${'slug' in changes ? 'renamed' : 'moved'}`);
    await this.log('updated', id, cur.name_ru || cur.name_en, changes, req);
    revalidateSite(['categories', 'products']);
    if ('match_rules' in changes || 'access_category_ids' in changes || 'parent_id' in changes) this.products.scheduleRules();
    return this.one(id);
  }

  /** Moves the category one place up/down among its siblings. */
  @Post(':id/move')
  async move(@Param('id', ParseIntPipe) id: number, @Body() b: { dir?: string }) {
    const [cur] = await this.ds.query(`SELECT id, parent_id, sort FROM site_categories WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    const sib: { id: number }[] = await this.ds.query(
      `SELECT id FROM site_categories WHERE parent_id IS NOT DISTINCT FROM $1 ORDER BY sort, id`, [cur.parent_id]);
    const i = sib.findIndex((s) => s.id === id);
    const j = b?.dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= sib.length) return { ok: true };
    [sib[i], sib[j]] = [sib[j], sib[i]];
    await this.ds.transaction(async (m) => {
      for (const [k, s] of sib.entries()) await m.query(`UPDATE site_categories SET sort = $2 WHERE id = $1`, [s.id, (k + 1) * 10]);
    });
    revalidateSite(['categories']);
    return { ok: true };
  }

  /** Deletes the category with everything inside it. */
  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    const [cur] = await this.ds.query(`SELECT * FROM site_categories WHERE id = $1`, [id]);
    if (!cur) throw new NotFoundException();
    const [{ n }] = await this.ds.query(`
      WITH RECURSIVE t AS (SELECT id FROM site_categories WHERE id = $1 UNION ALL SELECT c.id FROM site_categories c JOIN t ON c.parent_id = t.id)
      SELECT COUNT(*)::int AS n FROM t`, [id]);
    const pathsBefore = await categoryPaths(this.ds);
    await this.ds.query(`DELETE FROM site_categories WHERE id = $1`, [id]);
    await recordPathChanges(this.ds, pathsBefore, `category ${id} deleted`); // its URLs 301 to the parent
    revalidateSite(['categories', 'products']);
    await this.log('deleted', id, cur.name_ru || cur.name_en, { removed: [n, null] }, req);
    this.products.scheduleRules();
    return { ok: true, removed: n };
  }

  // ---------------------------------------------------------------- helpers

  private async one(id: number) {
    const [r] = await this.ds.query(`SELECT ${COLS} FROM site_categories c WHERE c.id = $1`, [id]);
    return r;
  }

  /** Validates body fields and maps them to columns (only the ones present). */
  private clean(b: Record<string, unknown>, creating: boolean) {
    const out: Record<string, unknown> = {};
    for (const [k, col] of Object.entries(FIELD)) {
      if (!b || !(k in b) || (creating && k === 'parentId')) continue;
      const val = b[k];
      if (col === 'is_visible') out[col] = val === true || val === 'true' || val === 1;
      else if (col === 'promo_mode') out[col] = val === 'product' || val === 'text' ? val : null; // null = automatic
      else if (col === 'promo_code') out[col] = Number.isInteger(Number(val)) && Number(val) > 0 && Number(val) < 2 ** 31 ? Number(val) : null;
      else if (col === 'warranty') out[col] = monthsOrNull(val);
      else if (col === 'oa_slug') { // category on OnlineAjurd (onlineajurd.ts): null = as the parent, '-' = not sent
        if (val && !/^(-|[a-z0-9][a-z0-9-]{0,60})$/.test(String(val))) throw new BadRequestException('oaSlug');
        out[col] = val ? String(val) : null;
      }
      else if (col === 'match_rules') {
        try { out[col] = cleanRules(val); } catch (e) { throw new BadRequestException((e as Error).message); }
      } else if (col === 'access_category_ids') {
        if (!Array.isArray(val)) throw new BadRequestException('accessCategoryIds must be an array');
        out[col] = [...new Set(val.map(Number).filter((x) => Number.isInteger(x)))];
      } else if (col === 'filter_keys') { // null = automatic filters; array = exactly these spec keys, in this order
        if (val === null) { out[col] = null; continue; }
        if (!Array.isArray(val)) throw new BadRequestException('filterKeys must be an array or null');
        out[col] = [...new Set(val.map(String).filter((x) => SPECS[x]))].slice(0, 30);
      } else if (col === 'parent_id') out[col] = val === null || val === '' ? null : Number(val);
      else if ((TEXT as readonly string[]).includes(col)) {
        const s = val === null || val === undefined ? '' : String(val).trim().slice(0, 300);
        if (col === 'slug') { out[col] = slugify(s); continue; }
        if (col === 'promo_url' && s && !/^(\/(?![/\\])|https:\/\/)[^\s"'<>\\]*$/.test(s)) throw new BadRequestException('Ссылка должна начинаться с «/» или «https://»');
        if (col === 'icon' && s && !/^[\w-]{1,40}$/.test(s)) throw new BadRequestException('Bad icon');
        out[col] = col.startsWith('name_') ? s : s || null;
      }
    }
    if (!creating && ['name_ru', 'name_hy', 'name_en'].every((c) => c in out && !out[c])) throw new BadRequestException('Name is required');
    return out;
  }

  /** Blue block of the "Catalog" popup: a chosen product / own text must not be empty. */
  private checkOffer(v: Record<string, unknown>) {
    if (v.promo_mode === 'product' && !v.promo_code) throw new BadRequestException('Синий блок меню: выберите товар');
    if (v.promo_mode === 'text' && !v.promo_ru && !v.promo_hy && !v.promo_en) throw new BadRequestException('Синий блок меню: напишите текст');
  }

  /** Parent must exist, not be the category itself or inside it, and keep the tree at most MAX_DEPTH levels deep. */
  private async checkParent(parentId: number, selfId: number | null) {
    const chain: { id: number }[] = await this.ds.query(`
      WITH RECURSIVE up AS (SELECT id, parent_id, 1 AS d FROM site_categories WHERE id = $1
        UNION ALL SELECT c.id, c.parent_id, up.d + 1 FROM site_categories c JOIN up ON c.id = up.parent_id WHERE up.d < 10)
      SELECT id FROM up`, [parentId]);
    if (!chain.length) throw new BadRequestException('Parent not found');
    if (selfId !== null && chain.some((c) => c.id === selfId)) throw new BadRequestException('Cannot move a category inside itself');
    let below = 0; // levels the moved category brings with it (itself = 1)
    if (selfId !== null) {
      const [{ d }] = await this.ds.query(`
        WITH RECURSIVE t AS (SELECT id, 1 AS d FROM site_categories WHERE id = $1
          UNION ALL SELECT c.id, t.d + 1 FROM site_categories c JOIN t ON c.parent_id = t.id WHERE t.d < 10)
        SELECT MAX(d)::int AS d FROM t`, [selfId]);
      below = d;
    } else below = 1;
    if (chain.length + below > MAX_DEPTH) throw new BadRequestException(`The catalog has at most ${MAX_DEPTH} levels`);
  }

  private async freeSlug(parentId: number | null, base: string, selfId: number | null) {
    const b = slugify(base) || 'category';
    for (let i = 1; ; i++) {
      const s = i === 1 ? b : `${b}-${i}`;
      if (parentId === null && RESERVED_ROOT.has(s)) continue; // a section slug is a top-level URL: /laptops
      const [hit] = await this.ds.query(
        `SELECT 1 FROM site_categories WHERE parent_id IS NOT DISTINCT FROM $1 AND slug = $2 AND id IS DISTINCT FROM $3`, [parentId, s, selfId]);
      if (!hit) return s;
    }
  }

  private log(action: string, id: number, name: string, changes: Record<string, unknown>, req: Req) {
    return this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('site_category', $1, $2, $3, $4)`,
      [action, id, name, JSON.stringify({ ...changes, by: [null, req.user?.email ?? 'admin'] })]);
  }
}

/** Public: the visible tree for the site menus, only categories with products on the site. Compact keys: s slug, n [ru,hy,en], i icon, g [viewBox, svg] of the icon, k product count, c children. */
@Controller('shop')
export class SiteCategoriesPublicController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  @Get('categories')
  @Header('Cache-Control', 'public, max-age=60')
  async tree() {
    const rows: { id: number; parent_id: number | null; slug: string; name_ru: string; name_hy: string; name_en: string;
      icon: string | null; k: number;
      vb: string | null; svg: string | null }[] = await this.ds.query(
      `WITH RECURSIVE ${SUBTREE_COUNTS},
         cnt AS (SELECT sub.root, COUNT(DISTINCT x.product_id)::int AS k FROM sub JOIN product_site_categories x ON x.site_category_id = sub.id
           JOIN products p ON p.id = x.product_id AND ${SELLABLE} GROUP BY sub.root)
       SELECT c.id, parent_id, slug, name_ru, name_hy, name_en, icon, i.view_box AS vb, i.body AS svg,
         COALESCE(cnt.k, 0) AS k
       FROM site_categories c LEFT JOIN cnt ON cnt.root = c.id LEFT JOIN site_icons i ON i.key = c.icon AND c.parent_id IS NULL
       WHERE c.is_visible ORDER BY c.sort, c.id`);
    // k = sellable products (same rule as storefront VISIBLE) placed in the category or below it. Categories without any are left out (owner, 2026-12-17): they come
    // back by themselves with the first product; their pages still open by a direct link.
    type Node = { s: string; n: string[]; i?: string; g?: [string, string]; k?: number; c?: Node[] };
    const kids = new Map<number | null, typeof rows>();
    for (const r of rows) kids.set(r.parent_id, [...(kids.get(r.parent_id) || []), r]);
    const or = (...v: (string | null)[]) => v.find((x) => x) || '';
    const build = (parent: number | null): Node[] => (kids.get(parent) || []).filter((r) => r.k > 0).map((r) => {
      const n: Node = { s: r.slug, n: [or(r.name_ru, r.name_en, r.name_hy), or(r.name_hy, r.name_ru), or(r.name_en, r.name_ru)] };
      if (parent === null) {
        n.i = r.icon || 'pc';
        if (r.svg) n.g = [r.vb || '0 0 24 24', r.svg]; // the site adds it to its sprite when it lacks this symbol
      }
      const c = build(r.id);
      if (c.length) n.c = c;
      if (r.k) n.k = r.k;
      return n;
    });
    return build(null); // a hidden category hides everything inside it
  }
}
