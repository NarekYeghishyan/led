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
import { builtinGroup, builtinSpec, isBuiltinGroup, isBuiltinSpec, SPEC_GROUPS, SPEC_KEYS, SPEC_OPTIONS, SPECS, specsOf, type GroupDef, type SpecConfig, type SpecDef, type SpecGroup } from './specs';

const ICONS = ['doc', 'cpu', 'monitor', 'spark', 'wifi', 'ups', 'tool', 'laptop', 'pc', 'tower', 'server', 'kb', 'head', 'print', 'shield', 'ix-box', 'clock', 'fire', 'store', 'truck'];
const isGroup = (g: unknown) => typeof g === 'string' && SPEC_GROUPS.some((x) => x.k === g);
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
      groups: SPEC_GROUPS.map((g) => ({ ...g, builtin: isBuiltinGroup(g.k), defaultNames: builtinGroup(g.k)?.names || null, count: SPEC_KEYS.filter((k) => SPECS[k].group === g.k).length })),
      icons: ICONS,
      keys: SPEC_KEYS.map((k) => {
        const d = SPECS[k], m = used.get(k) || new Map();
        return {
          k, names: d.names, group: d.group, num: !!d.num, noFilter: !!d.noFilter,
          builtin: isBuiltinSpec(k), defaultNames: builtinSpec(k)?.names || null, renamed: !!(cfg.over?.[k]?.names || cfg.over?.[k]?.group),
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
    await loadSpecEdits(this.ds);
    if (!isGroup(b.group)) throw new BadRequestException('Группа?');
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
      if (b.reset) { delete over.names; delete over.noFilter; delete over.group; }
      if (b.group !== undefined) {
        if (!isGroup(b.group)) throw new BadRequestException('Группа?');
        if (b.group === builtinSpec(key).group) delete over.group; else over.group = b.group;
      }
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
        if (!isGroup(b.group)) throw new BadRequestException('Группа?');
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

  /** Groups: whole list in the new order. Built-in groups can't be removed (renamed / icon / moved only); own groups
   *  are removed by leaving them out — only when no spec uses them. */
  @Put('groups/all')
  async groups(@Body() b: { groups?: unknown }, @Req() req: Req) {
    requireAdmin(req);
    await loadSpecEdits(this.ds);
    const list = Array.isArray(b.groups) ? b.groups : [];
    const out: GroupDef[] = [];
    for (const x of list as Partial<GroupDef>[]) {
      const k = clean(x?.k, 30).toLowerCase();
      if (!/^[a-z][a-z0-9_]{1,29}$/.test(k)) throw new BadRequestException('Ключ группы: латинские буквы, цифры, _ (2–30 символов)');
      if (out.some((g) => g.k === k)) throw new BadRequestException(`Группа ${k} дважды`);
      out.push({ k, names: names(x?.names), icon: ICONS.includes(String(x?.icon)) ? String(x!.icon) : builtinGroup(k)?.icon || 'doc' });
    }
    for (const g of SPEC_GROUPS) {
      if (out.some((x) => x.k === g.k)) continue;
      if (isBuiltinGroup(g.k)) throw new BadRequestException(`Встроенную группу «${g.names[0]}» нельзя удалить`);
      const used = SPEC_KEYS.filter((k) => SPECS[k].group === g.k);
      if (used.length) throw new BadRequestException(`В группе «${g.names[0]}» есть характеристики (${used.length}) — сначала перенесите их`);
    }
    const cfg = await this.cfg();
    const before = SPEC_GROUPS.map((g) => g.k).join(', ');
    cfg.groups = out;
    return this.store(cfg, req, 'groups', { before, after: out.map((g) => g.k).join(', ') });
  }
}
