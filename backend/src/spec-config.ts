/**
 * Admin "Характеристики" — /api/admin/spec-keys (admin role only, not in WORKER_PATHS).
 * Every spec key the site knows (SPECS in specs.ts) with how many in-stock products have it and their values. The admin can:
 *  - add own keys (names RU/HY/EN, product-page group, filter on/off) — filled per product in the product card;
 *  - rename built-in keys / switch their filter off or on (the parser's rules stay in code);
 *  - keep a list of value options per key (suggestions in the product card's spec fields).
 * Stored in app_settings 'specs' ({ custom, over, options }), applied by spec-edits.ts loadSpecEdits (≤ 60 s, at once after a save).
 * Deleting an own key leaves product values in spec_edit; they are ignored (specsOf skips unknown keys) and come back if re-added.
 */
import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { revalidateSite } from './revalidate';
import { dropSpecEdits, loadSpecEdits } from './spec-edits';
import { builtinSpec, isBuiltinSpec, SPEC_KEYS, SPEC_OPTIONS, SPECS, specsOf, type SpecConfig, type SpecDef, type SpecGroup } from './specs';

const GROUPS: SpecGroup[] = ['main', 'cpu', 'display', 'memory', 'graphics', 'ports', 'power', 'body'];
const VISIBLE = `deleted_at IS NULL AND is_visible AND NOT discontinued AND price > 0 AND quantity > 0`;
type Req = { user?: AdminClaims };

const clean = (s: unknown, max = 60) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
function names(x: unknown): SpecDef['names'] {
  const a = Array.isArray(x) ? x : [];
  const n = [clean(a[0]), clean(a[1]), clean(a[2])] as SpecDef['names'];
  if (!n[0]) throw new BadRequestException('Название (RU) обязательно');
  return [n[0], n[1] || n[0], n[2] || n[0]];
}
const options = (x: unknown) => [...new Set((Array.isArray(x) ? x : []).map((v) => clean(v, 80)).filter(Boolean))].slice(0, 100);

@Controller('admin/spec-keys')
@UseGuards(JwtGuard)
export class SpecConfigController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  private async cfg(): Promise<SpecConfig> {
    const [r] = await this.ds.query(`SELECT data FROM app_settings WHERE key = 'specs'`);
    return (r?.data as SpecConfig) || {};
  }
  private async store(cfg: SpecConfig, req: Req, what: string, change: unknown) {
    const by = req.user?.email ?? 'admin';
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('specs', $1, now(), $2)
      ON CONFLICT (key) DO UPDATE SET data = $1, updated_at = now(), updated_by = $2`, [JSON.stringify(cfg), by]);
    await this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('spec_key', 'updated', $1, $2)`,
      [what, JSON.stringify({ change, by })]);
    dropSpecEdits();
    await loadSpecEdits(this.ds);
    revalidateSite(['products']);
    return this.list();
  }

  @Get()
  async list() {
    await loadSpecEdits(this.ds);
    const cfg = await this.cfg();
    const rows: { name: string }[] = await this.ds.query(`SELECT name FROM products WHERE ${VISIBLE}`);
    const used = new Map<string, Map<string, number>>();
    for (const r of rows) for (const [k, v] of Object.entries(specsOf(r.name))) {
      const m = used.get(k) || new Map<string, number>();
      m.set(v, (m.get(v) || 0) + 1);
      used.set(k, m);
    }
    return {
      inStock: rows.length,
      groups: GROUPS,
      keys: SPEC_KEYS.map((k) => {
        const d = SPECS[k], m = used.get(k) || new Map();
        return {
          k, names: d.names, group: d.group, num: !!d.num, noFilter: !!d.noFilter,
          builtin: isBuiltinSpec(k), defaultNames: builtinSpec(k)?.names || null, renamed: !!cfg.over?.[k]?.names,
          options: SPEC_OPTIONS[k] || [],
          count: [...m.values()].reduce((a, b) => a + b, 0),
          values: [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([v, n]) => ({ v, n })),
        };
      }),
    };
  }

  @Post()
  async add(@Body() b: { key?: string; names?: unknown; group?: string; num?: boolean; noFilter?: boolean; options?: unknown }, @Req() req: Req) {
    requireAdmin(req);
    const key = clean(b.key, 30).toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,29}$/.test(key)) throw new BadRequestException('Ключ: латинские буквы, цифры, _ (2–30 символов)');
    if (SPECS[key] || isBuiltinSpec(key)) throw new BadRequestException('Такой ключ уже есть');
    if (!GROUPS.includes(b.group as SpecGroup)) throw new BadRequestException('Группа?');
    const cfg = await this.cfg();
    const def: SpecDef = { names: names(b.names), group: b.group as SpecGroup, ...(b.num ? { num: true } : {}), ...(b.noFilter ? { noFilter: true } : {}) };
    cfg.custom = { ...cfg.custom, [key]: def };
    const o = options(b.options);
    if (o.length) cfg.options = { ...cfg.options, [key]: o };
    return this.store(cfg, req, key, { added: def });
  }

  @Put(':key')
  async edit(@Param('key') key: string, @Body() b: { names?: unknown; group?: string; num?: boolean; noFilter?: boolean; options?: unknown; reset?: boolean }, @Req() req: Req) {
    requireAdmin(req);
    await loadSpecEdits(this.ds);
    if (!SPECS[key]) throw new NotFoundException();
    const cfg = await this.cfg();
    const before = { ...SPECS[key], options: SPEC_OPTIONS[key] || [] };
    if (b.options !== undefined) {
      const o = options(b.options);
      cfg.options = { ...cfg.options };
      if (o.length) cfg.options[key] = o; else delete cfg.options[key];
    }
    if (isBuiltinSpec(key)) {
      const over = { ...cfg.over?.[key] };
      if (b.reset) { delete over.names; delete over.noFilter; }
      if (b.names !== undefined) {
        const n = names(b.names), d = builtinSpec(key).names;
        if (n.join('|') === d.join('|')) delete over.names; else over.names = n;
      }
      if (b.noFilter !== undefined) {
        if (!!b.noFilter === !!builtinSpec(key).noFilter) delete over.noFilter; else over.noFilter = !!b.noFilter;
      }
      cfg.over = { ...cfg.over };
      if (Object.keys(over).length) cfg.over[key] = over; else delete cfg.over[key];
    } else {
      const d = { ...cfg.custom![key] };
      if (b.names !== undefined) d.names = names(b.names);
      if (b.group !== undefined) {
        if (!GROUPS.includes(b.group as SpecGroup)) throw new BadRequestException('Группа?');
        d.group = b.group as SpecGroup;
      }
      if (b.num !== undefined) { if (b.num) d.num = true; else delete d.num; }
      if (b.noFilter !== undefined) { if (b.noFilter) d.noFilter = true; else delete d.noFilter; }
      cfg.custom = { ...cfg.custom, [key]: d };
    }
    return this.store(cfg, req, key, { before, after: b });
  }

  @Delete(':key')
  async remove(@Param('key') key: string, @Req() req: Req) {
    requireAdmin(req);
    if (isBuiltinSpec(key)) throw new BadRequestException('Встроенную характеристику нельзя удалить — можно выключить фильтр');
    const cfg = await this.cfg();
    if (!cfg.custom?.[key]) throw new NotFoundException();
    const def = cfg.custom[key];
    cfg.custom = { ...cfg.custom };
    delete cfg.custom[key];
    if (cfg.options?.[key]) { cfg.options = { ...cfg.options }; delete cfg.options[key]; }
    return this.store(cfg, req, key, { deleted: def });
  }
}
