import { Controller, Get, NotFoundException, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { Category, ChangeLog, Currency, Product, SyncLog } from './entities';
import { agentState } from './sync';
import { brandOf } from './storefront';
import { loadSpecEdits } from './spec-edits';

const SORTS: Record<string, string> = {
  name: 'p.name', price: 'p.price', priceAmd: '"priceAmd"', quantity: 'p.quantity', externalId: 'p.external_id', syncedAt: 'p.synced_at', priceList: '"priceList"', dealerPrice1: '"dealerPrice1"',
};

@Controller('admin')
@UseGuards(JwtGuard)
export class AdminController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  /** ֏ price SQL like the storefront's (Access price × latest Курсы rate, rounded to 100; ֏ as is). Rates are numbers from the DB, cached 5 min. */
  private amd: { sql: string; at: number } | null = null;
  private async amdSql() {
    if (this.amd && Date.now() - this.amd.at < 5 * 60_000) return this.amd.sql;
    const cur: { id: number; short: string }[] = await this.ds.query(
      `SELECT external_id AS id, coalesce(raw->>'Кратко', '') AS short FROM currencies WHERE deleted_at IS NULL`);
    const rows: { cid: number; rate: string }[] = await this.ds.query(
      `SELECT DISTINCT ON ((data->>'КодВалюты')::int) (data->>'КодВалюты')::int AS cid, data->>'Курс' AS rate
       FROM mirror_rows WHERE tbl = 'Курсы' AND deleted_at IS NULL AND (data->>'Курс')::numeric > 0
       ORDER BY (data->>'КодВалюты')::int, data->>'Дата' DESC, (data->>'КодОперации')::int DESC`);
    const map = new Map<number, number>();
    for (const c of cur) if (c.short.toUpperCase() === 'AMD') map.set(Number(c.id), 1);
    for (const r of rows) if (!map.has(Number(r.cid)) && Number.isFinite(Number(r.rate))) map.set(Number(r.cid), Number(r.rate));
    const whens = [...map].map(([id, r]) => r === 1 ? `WHEN ${id} THEN ROUND(p.price)` : `WHEN ${id} THEN ROUND(p.price * ${r} / 100) * 100`).join(' ');
    const base = whens ? `(CASE p.currency_external_id ${whens} END)` : 'NULL::numeric';
    // same as the storefront: minus the category discount (discounts.ts), rounded to 100 ֏
    const sql = `(CASE WHEN p.discount_pct > 0 THEN ROUND(${base} * (100 - p.discount_pct) / 10000) * 100 ELSE ${base} END)`;
    this.amd = { sql, at: Date.now() };
    return sql;
  }

  @Get('products')
  async products(@Query() q: Record<string, string>) {
    const AMD = await this.amdSql();
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
    const qb = this.ds.getRepository(Product).createQueryBuilder('p')
      .leftJoin(Category, 'c', 'c.external_id = p.category_external_id')
      .leftJoin(Currency, 'cur', 'cur.external_id = p.currency_external_id')
      // Price-list and dealer price come from the admin-only Access mirror (never sent to /api/shop).
      .leftJoin('mirror_rows', 'm', "m.tbl = 'Товары' AND m.key = p.external_id::text")
      .select([
        'p.id AS id', 'p.external_id AS "externalId"', 'p.barcode AS barcode', 'p.name AS name',
        'p.brand AS brand', 'p.unit AS unit', 'p.price::float AS price', 'p.quantity::float AS quantity',
        'p.discontinued AS discontinued', 'p.in_price_list AS "inPriceList"', 'p.is_visible AS "isVisible"',
        'p.deleted_at AS "deletedAt"', 'p.synced_at AS "syncedAt"',
        `${AMD}::float AS "priceAmd"`, 'p.discount_pct::float AS "discountPct"', 'p.old_price::float AS "oldPrice"',
        'p.category_external_id AS "categoryExternalId"', 'c.name AS "categoryName"', 'cur.name AS "currencyName"',
        `(CASE WHEN m.data->>'ЦенаПрайса' ~ '^-?[0-9]+([.][0-9]+)?$' THEN (m.data->>'ЦенаПрайса')::float END) AS "priceList"`, `(CASE WHEN m.data->>'Диллерская цена1' ~ '^-?[0-9]+([.][0-9]+)?$' THEN (m.data->>'Диллерская цена1')::float END) AS "dealerPrice1"`,
        // main site category (an exact/leaf one first; manual > AI > rule) + how many the product has (product-categories.ts)
        `(SELECT json_build_object('id', x.site_category_id, 'source', x.source, 'conf', x.confidence) FROM product_site_categories x
          WHERE x.product_id = p.id ORDER BY EXISTS (SELECT 1 FROM site_categories k WHERE k.parent_id = x.site_category_id),
            CASE x.source WHEN 'manual' THEN 0 WHEN 'ai' THEN 1 ELSE 2 END, x.site_category_id LIMIT 1) AS "siteCat"`,
        `(SELECT COUNT(*)::int FROM product_site_categories x WHERE x.product_id = p.id) AS "siteCatCount"`,
      ]);

    if (q.deleted !== '1') qb.andWhere('p.deleted_at IS NULL');
    if (q.search?.trim()) {
      qb.andWhere('(p.name ILIKE :s OR p.barcode ILIKE :s OR p.brand ILIKE :s OR p.external_id::text = :exact)',
        { s: `%${q.search.trim()}%`, exact: q.search.trim() });
    }
    if (q.photos === 'yes') qb.andWhere(`p.images <> '[]'::jsonb`);
    else if (q.photos === 'no') qb.andWhere(`p.images = '[]'::jsonb`);
    else if (q.photos === 'new') qb.andWhere(`p.images = '[]'::jsonb AND NOT EXISTS (SELECT 1 FROM product_photo_jobs j WHERE j.product_id = p.id)`);
    // "Старая цена": crossed-out price on the site — a manual old price above the site price, or a category discount
    const OLD = `(p.discount_pct > 0 OR COALESCE(p.old_price > ${AMD}, false))`;
    if (q.old === 'yes') qb.andWhere(OLD);
    else if (q.old === 'no') qb.andWhere(`NOT ${OLD}`);
    else if (q.old === 'manual') qb.andWhere(`p.old_price > ${AMD}`);
    else if (q.old === 'discount') qb.andWhere('p.discount_pct > 0');
    if (q.categoryId) qb.andWhere('p.category_external_id = :cat', { cat: Number(q.categoryId) });
    if (q.siteCat === 'none') qb.andWhere('NOT EXISTS (SELECT 1 FROM product_site_categories x WHERE x.product_id = p.id)');
    else if (Number(q.siteCat)) {
      qb.andWhere(`EXISTS (SELECT 1 FROM product_site_categories x WHERE x.product_id = p.id AND x.site_category_id IN (
        WITH RECURSIVE t AS (SELECT id FROM site_categories WHERE id = :sc UNION ALL SELECT c2.id FROM site_categories c2 JOIN t ON c2.parent_id = t.id)
        SELECT id FROM t))`, { sc: Number(q.siteCat) });
    }
    // ֏ price range (site price)
    const pmin = Number(q.pmin), pmax = Number(q.pmax);
    if (q.pmin && Number.isFinite(pmin)) qb.andWhere(`${AMD} >= :pmin`, { pmin });
    if (q.pmax && Number.isFinite(pmax)) qb.andWhere(`${AMD} <= :pmax`, { pmax });
    if (q.stock === 'in') qb.andWhere('p.quantity > 0');
    if (q.stock === 'out') qb.andWhere('p.quantity <= 0');
    if (q.discontinued === '0') qb.andWhere('p.discontinued = false');
    if (q.discontinued === '1') qb.andWhere('p.discontinued = true');

    // Brand = the site's brand (read from the name, admin correction wins; Access brand column is empty).
    // Facet counts use every filter except brand; ?brand=a,b (OR), '-' = no brand.
    await loadSpecEdits(this.ds);
    const base = await qb.clone().select(['p.id AS id', 'p.name AS name']).getRawMany<{ id: number; name: string }>();
    const counts = new Map<string, number>();
    const brandById = new Map<number, string>();
    for (const r of base) { const b = brandOf(r.name || '') || '-'; brandById.set(r.id, b); counts.set(b, (counts.get(b) || 0) + 1); }
    const want = new Set(String(q.brand || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
    if (want.size) {
      const ids = base.filter((r) => want.has(brandById.get(r.id)!.toLowerCase())).map((r) => r.id);
      qb.andWhere('p.id = ANY(:ids)', { ids: ids.length ? ids : [0] });
    }
    const brands = [...counts].map(([name, n]) => ({ name, n })).sort((a, b) => (a.name === '-' ? 1 : b.name === '-' ? -1 : b.n - a.n || a.name.localeCompare(b.name)));

    const total = await qb.getCount();
    const sort = SORTS[q.sort] || 'p.name';
    const dir = q.dir === 'desc' ? 'DESC' : 'ASC';
    const items = await qb.orderBy(sort, dir, 'NULLS LAST').addOrderBy('p.id')
      .offset((page - 1) * limit).limit(limit).getRawMany();
    for (const it of items) it.brand = brandOf(it.name || '') || it.brand || null;
    return { items, total, page, limit, brands };
  }

  @Get('products/:id')
  async product(@Param('id', ParseIntPipe) id: number) {
    const p = await this.ds.getRepository(Product).findOneBy({ id });
    if (!p) throw new NotFoundException();
    const category = p.categoryExternalId === null ? null
      : await this.ds.getRepository(Category).findOneBy({ externalId: p.categoryExternalId });
    const currency = p.currencyExternalId === null ? null
      : await this.ds.getRepository(Currency).findOneBy({ externalId: p.currencyExternalId });
    // Price-list and dealer prices: admin only, read from the Access mirror (never sent to /api/shop).
    const [m] = await this.ds.query(
      `SELECT data->'ЦенаПрайса' AS pl, data->'Диллерская цена1' AS d1, data->'Диллерская цена2' AS d2
       FROM mirror_rows WHERE tbl = 'Товары' AND key = $1`, [String(p.externalId)]);
    const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
    return { ...p, category, currency, priceList: n(m?.pl), dealerPrice1: n(m?.d1), dealerPrice2: n(m?.d2) };
  }

  @Get('categories')
  categories() {
    return this.ds.query(`
      SELECT c.id, c.external_id AS "externalId", c.name, c.deleted_at AS "deletedAt", c.synced_at AS "syncedAt",
             COUNT(p.id) FILTER (WHERE p.deleted_at IS NULL)::int AS "productCount"
      FROM categories c LEFT JOIN products p ON p.category_external_id = c.external_id
      GROUP BY c.id ORDER BY c.name`);
  }

  @Get('currencies')
  currencies() {
    return this.ds.getRepository(Currency).find({ order: { externalId: 'ASC' } });
  }

  @Get('stats')
  async stats() {
    const [row] = await this.ds.query(`
      SELECT COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS products,
             COUNT(*) FILTER (WHERE deleted_at IS NULL AND quantity > 0)::int AS "inStock",
             COUNT(*) FILTER (WHERE deleted_at IS NULL AND quantity <= 0)::int AS "outOfStock",
             COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted
      FROM products`);
    const [cat] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM categories WHERE deleted_at IS NULL`);
    const last = await this.ds.getRepository(SyncLog).find({ order: { id: 'DESC' }, take: 1 });
    return { ...row, categories: cat.n, lastSyncAt: last[0]?.receivedAt ?? null,
      agentSeenAt: agentState.seenAt, agentVersion: agentState.version, agentError: agentState.error, serverNow: new Date() };
  }

  @Get('changes')
  async changes(@Query() q: Record<string, string>) {
    const page = Math.max(1, Number(q.page) || 1);
    const limit = 100;
    const qb = this.ds.getRepository(ChangeLog).createQueryBuilder('c').orderBy('c.id', 'DESC');
    // Source: Access sync (default) / site + admin edits / all.
    const ACCESS = "(c.entity IN ('products','categories','currencies') OR c.entity LIKE 't:%')";
    const src = q.src || 'access';
    if (src === 'access') qb.andWhere(ACCESS);
    else if (src === 'site') qb.andWhere(`NOT ${ACCESS}`);
    if (q.entity && q.entity !== 'tables') qb.andWhere('c.entity = :entity', { entity: q.entity });
    if (q.action) qb.andWhere('c.action = :action', { action: q.action });
    if (q.from) qb.andWhere('c.at >= :from', { from: q.from });
    if (q.to) qb.andWhere("c.at < (:to::date + 1)", { to: q.to });
    if (q.entity === 'tables') qb.andWhere("c.entity LIKE 't:%'");
    if (q.key) qb.andWhere('c.row_key = :key', { key: q.key });
    if (q.search) {
      const s = q.search.trim();
      if (/^\d+$/.test(s)) qb.andWhere('(c.external_id = :id OR c.row_key = :s0 OR c.name ILIKE :s)', { id: Number(s), s0: s, s: `%${s}%` });
      else qb.andWhere('(c.name ILIKE :s OR c.row_key = :s0 OR c.changes::text ILIKE :s)', { s0: s, s: `%${s}%` });
    }
    const [items, total] = await qb.skip((page - 1) * limit).take(limit).getManyAndCount();
    return { items, total, page, limit };
  }

  // ---- Copy of all Access tables ----

  @Get('tables')
  tables() {
    return this.ds.query(`
      SELECT t.name, t.columns, t.key_columns AS "keyColumns", t.loaded, t.synced_at AS "syncedAt",
             COALESCE(r.n, 0)::int AS rows,
             (SELECT COUNT(*)::int FROM change_log c WHERE c.entity = 't:' || t.name) AS changes,
             (SELECT MAX(c.at) FROM change_log c WHERE c.entity = 't:' || t.name) AS "lastChangeAt"
      FROM mirror_tables t
      LEFT JOIN (SELECT tbl, COUNT(*) AS n FROM mirror_rows WHERE deleted_at IS NULL GROUP BY tbl) r ON r.tbl = t.name
      ORDER BY t.name`);
  }

  @Get('tables/:name')
  async table(@Param('name') name: string, @Query() q: Record<string, string>) {
    const [meta] = await this.ds.query(
      `SELECT name, columns, key_columns AS "keyColumns", loaded, synced_at AS "syncedAt" FROM mirror_tables WHERE name = $1`, [name]);
    if (!meta) throw new NotFoundException();
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
    const where = ['tbl = $1', q.deleted === '1' ? 'TRUE' : 'deleted_at IS NULL'];
    const args: unknown[] = [name];
    if (q.search?.trim()) { args.push(`%${q.search.trim()}%`); where.push(`(key ILIKE $${args.length} OR data::text ILIKE $${args.length})`); }
    if (q.key) { args.push(q.key); where.push(`key = $${args.length}`); }
    const w = where.join(' AND ');
    const [{ n }] = await this.ds.query(`SELECT COUNT(*)::int AS n FROM mirror_rows WHERE ${w}`, args);
    let order = 'key';
    if (q.sort && (meta.columns as string[]).includes(q.sort)) { args.push(q.sort); order = `data -> $${args.length}`; }
    const dir = q.dir === 'desc' ? 'DESC' : 'ASC';
    const items = await this.ds.query(
      `SELECT key, data, deleted_at AS "deletedAt", synced_at AS "syncedAt" FROM mirror_rows WHERE ${w}
       ORDER BY ${order} ${dir} NULLS LAST, key LIMIT ${limit} OFFSET ${(page - 1) * limit}`, args);
    return { ...meta, items, total: n, page, limit };
  }

  @Get('sync-log')
  async syncLog(@Query('page') pageQ?: string) {
    const page = Math.max(1, Number(pageQ) || 1);
    const [items, total] = await this.ds.getRepository(SyncLog).findAndCount({
      order: { id: 'DESC' }, skip: (page - 1) * 50, take: 50,
    });
    return { items, total, page, limit: 50 };
  }
}
