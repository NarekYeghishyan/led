/**
 * Configurator data by AI (/assembly compatibility): what the product name does not say — max memory and CPU generations of a board,
 * real watts of a CPU / card, cooler sockets and height, sizes a case accepts — is looked up on the web (client's OpenAI key, web search).
 *   - Only in-stock products of the six configurator categories (KINDS) and only the fields that no better source has
 *     (admin correction > name > led.am > AI, see specs.ts baseSpecs).
 *   - Every value needs a source page and passes a range / word check (FIELDS.clean); anything else is dropped → "the manager will confirm".
 *   - New and changed products are picked up every 10 min (switch `compat_auto`, on by default); a product with gaps is tried again once, a week later.
 * The AI gets the product name, brand and part number only — no prices, stock or customers. AI_COMPAT=off stops it completely.
 *   GET  /api/admin/compat            → switch, progress, all products with their values, sources and gaps
 *   POST /api/admin/compat/auto {on}  POST /api/admin/compat/run {id?} (id = search this product again; none = all that wait)  POST …/stop
 */
import { BadRequestException, Body, Controller, Get, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Post, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { identify, openai } from './photos';
import { SELLABLE } from './price';
import { revalidateSite } from './revalidate';
import { aiSpecsOf, dropSpecEdits, loadSpecEdits, specEditsOf } from './spec-edits';
import { baseSpecs, SPECS, type Specs } from './specs';

type Kind = 'mb' | 'cpu' | 'cool' | 'gpu' | 'case' | 'mon';
/** site category path + name start (the category also holds accessories) */
const KINDS: Record<Kind, { cat: string; re: RegExp; what: string }> = {
  mb: { cat: 'components/motherboards', re: /^Мат/i, what: 'motherboard' },
  cpu: { cat: 'components/processors', re: /^Процессор/i, what: 'desktop processor' },
  cool: { cat: 'components/cooling/universal-cpu-coolers', re: /^Кулер/i, what: 'CPU cooler' },
  gpu: { cat: 'components/graphics-cards', re: /^Видеокарта/i, what: 'graphics card' },
  case: { cat: 'components/cases', re: /^Корпус/i, what: 'PC case' },
  mon: { cat: 'peripherals/monitors', re: /^Монитор/i, what: 'monitor' },
};

const int = (lo: number, hi: number, unit = '') => (v: unknown) => {
  const n = Math.round(Number(/\d+(?:\.\d+)?/.exec(String(v))?.[0]));
  return n >= lo && n <= hi ? `${n}${unit}` : null;
};
/** words of a list that match the whitelist, in its order */
const words = (all: string[], norm: (s: string) => string = (s) => s) => (v: unknown) => {
  const got = (Array.isArray(v) ? v : String(v).split(/[\/,;]/)).map((x) => norm(String(x).trim()).toLowerCase());
  const l = all.filter((a) => got.includes(a.toLowerCase()));
  return l.length ? l.join(' / ') : null;
};
const FORMS = ['E-ATX', 'ATX', 'mATX', 'Mini-ITX'];
const formNorm = (s: string) => s.replace(/^(micro|m|u|µ)[\s-]?ATX$/i, 'mATX').replace(/^mini[\s-]?ITX$|^ITX$/i, 'Mini-ITX').replace(/^E[\s-]?ATX$/i, 'E-ATX');
const CPU_GENS = [...[2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((n) => `Core ${n}`), 'Core Ultra 200', 'AMD A',
  ...[1000, 2000, 3000, 4000, 5000, 7000, 8000, 9000].map((n) => `Ryzen ${n}`)];
const SOCKETS = ['LGA775', 'LGA1150', 'LGA1151', 'LGA1155', 'LGA1156', 'LGA1200', 'LGA1366', 'LGA1700', 'LGA1851', 'LGA2011', 'LGA2011-3', 'LGA2066', 'AM2', 'AM3', 'AM4', 'AM5', 'FM1', 'FM2', 'TR4'];
const sockNorm = (s: string) => s.replace(/^(socket|s-?)\s*/i, '').replace(/^LGA[\s-]*/i, '').replace(/^(\d)/, 'LGA$1').replace(/^(AM\d|FM\d)\+$/i, '$1');
const RADS = ['120', '140', '240', '280', '360', '420'];

interface Field { ask: string; clean: (v: unknown) => string | null; skip?: (s: Specs, name: string) => boolean }
const video = (s: Specs) => /HDMI|DP|DVI|VGA/i.test(`${s.proj_ports || ''} ${s.video_out || ''}`);
const liquid = (name: string) => /жидкост|\bAIO\b|liquid/i.test(name);
const VIDEO: Field = { ask: 'video connectors, array of "HDMI","DP","DVI","VGA" (DP also for DisplayPort over USB-C)', skip: video, clean: words(['HDMI', 'DP', 'DVI', 'VGA'], (s) => s.replace(/^display\s?port.*/i, 'DP')) };
export const FIELDS: Record<Kind, Record<string, Field>> = {
  mb: {
    form: { ask: 'board form factor: "E-ATX","ATX","mATX" or "Mini-ITX"', clean: words(FORMS, formNorm) },
    max_ram: { ask: 'maximum total memory in GB on the maker\'s page (number)', clean: int(4, 1024, ' GB') },
    ram_slots: { ask: 'number of DIMM slots', clean: int(1, 8) },
    m2_slots: { ask: 'number of M.2 slots for SSDs (not the Wi-Fi one); 0 if there are none', clean: int(0, 6) },
    cpu_gens: { ask: `CPU generations on the maker's support list, array of: ${CPU_GENS.map((g) => `"${g}"`).join(',')} (Core N = Nth generation)`, clean: words(CPU_GENS) },
    video_out: VIDEO,
  },
  cpu: {
    cpu_tdp: { ask: 'TDP / processor base power in W (number)', clean: int(10, 350, ' W') },
    power_max: { ask: 'maximum power in W: Intel "Maximum Turbo Power", AMD "PPT" (number); null if not published', clean: int(15, 450, ' W') },
    igpu: { ask: 'integrated graphics: "yes" or "no"', clean: words(['yes', 'no']), skip: (s, n) => !!s.igpu || /Ryzen|Core/i.test(n) }, // known from the model name (compat.ts hasGraphics); the AI got the 5600X wrong
  },
  cool: {
    cooler_socket: { ask: `all CPU sockets it is made for, array of: ${SOCKETS.map((g) => `"${g}"`).join(',')} ("115x" = LGA1150, LGA1151, LGA1155, LGA1156)`, clean: words(SOCKETS, sockNorm), skip: (s) => !!s.cooler_socket && !/^(Intel|AMD)/.test(s.cooler_socket) && !s._general },
    tdp: { ask: 'heat it can remove (TDP) in W as stated by the maker (number)', clean: int(35, 500, ' W') },
    cooler_h: { ask: 'height of the cooler with the fan in mm (number)', clean: int(20, 190, ' mm'), skip: (_, n) => liquid(n) },
    radiator: { ask: 'radiator size class: 120, 140, 240, 280, 360 or 420', clean: (v) => { const n = int(120, 420)(v); return n && RADS.includes(n) ? `${n} mm` : null; }, skip: (_, n) => !liquid(n) },
  },
  gpu: {
    card_len: { ask: 'length of the card in mm (number)', clean: int(80, 400, ' mm') },
    power_max: { ask: 'board power (TGP / TBP) of this card in W (number)', clean: int(15, 700, ' W') },
    video_out: VIDEO,
  },
  case: {
    board_forms: { ask: 'motherboard form factors it takes, array of "E-ATX","ATX","mATX","Mini-ITX"', clean: words(FORMS, formNorm) },
    max_gpu: { ask: 'maximum graphics card length in mm (number; the larger one when it depends on a removable drive cage)', clean: int(150, 550, ' mm') },
    max_cooler: { ask: 'maximum CPU cooler height in mm (number)', clean: int(40, 230, ' mm') },
    radiators: { ask: 'radiator sizes of liquid coolers it takes, array of 120, 140, 240, 280, 360, 420; "no" if the maker says none', clean: (v) => (/^(no|none)$/i.test(String(v).trim()) ? 'no' : ((l) => (l ? `${l} mm` : null))(words(RADS, (s) => s.replace(/\D+$/, ''))(v))) },
  },
  mon: { video_out: VIDEO },
};

/** fields of the product that no better source than the AI gives */
export function openFields(kind: Kind, name: string, edit: Record<string, string> = {}): string[] {
  const s = { ...baseSpecs(name, true), ...edit } as Specs;
  if (/universal|intel\s?\/\s?amd/i.test(name) && !edit.cooler_socket) s._general = 'yes'; // led.am's socket list of a "universal" cooler may be incomplete
  return Object.entries(FIELDS[kind]).filter(([k, f]) => edit[k] === undefined && (f.skip ? !f.skip(s, name) : !s[k]) && !(k === 'tdp' && s.tdp)).map(([k]) => k);
}

const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
/** asks the AI for the fields; returns only values that have a source page and pass the check */
export async function askCompat(kind: Kind, p: { name: string; barcode: string | null }, keys: string[]): Promise<{ data: Record<string, string>; src: Record<string, string> }> {
  const brand = identify({ name: p.name, brand: null, barcode: null }).brand;
  const prompt = `Find the technical data of one exact ${KINDS[kind].what} on the web (maker's specification page first, then well-known shops or reviews).
Product name in our store: ${p.name}
Brand: ${brand || 'unknown'}; part number: ${p.barcode || '-'}

Fields:
${keys.map((k) => `- "${k}": ${FIELDS[kind][k].ask}`).join('\n')}

Rules: the data must be of exactly this model and revision (colour may differ). Never guess or take values of a similar model; when no page states a value, use null.
Answer with JSON only, every field as {"v": value, "src": "URL of the page that states it"} or null:
{${keys.map((k) => `"${k}":{"v":…,"src":"https://…"}`).join(',')}}`;
  const r = await openai({ tools: [{ type: 'web_search' }], reasoning: { effort: 'low' }, input: prompt }, 120_000);
  const body = /\{[\s\S]*\}/.exec(r.text)?.[0];
  let d: Record<string, { v?: unknown; src?: unknown } | null>;
  try { d = JSON.parse(body || ''); } catch { throw new Error('AI answer was not valid JSON'); }
  const data: Record<string, string> = {}, src: Record<string, string> = {};
  for (const k of keys) {
    const x = d[k];
    if (!x || x.v === null || x.v === undefined || x.v === '') continue;
    const url = String(x.src || '').replace(/[?&]utm_source=openai$/, '').slice(0, 500);
    if (!/^https?:\/\//.test(url) || !host(url).includes('.')) continue;
    const v = FIELDS[kind][k].clean(x.v);
    if (v) { data[k] = v; src[k] = url; }
  }
  return { data, src };
}

const off = () => (process.env.AI_COMPAT || '').toLowerCase() === 'off' || !process.env.OPENAI_API_KEY;
const PER_RUN = 40, PARALLEL = 3;
interface Row { id: number; code: number; name: string; barcode: string | null; cat: string; edit: Record<string, string>; cname: string | null; data: Record<string, string> | null; src: Record<string, string> | null; tries: number | null; error: string | null; at: string | null }
interface Item extends Row { kind: Kind; open: string[] }

interface Run { total: number; done: number; failed: number; running: boolean; stop: boolean; by: string; error: string | null }

@Injectable()
export class CompatAiService implements OnApplicationBootstrap, OnApplicationShutdown {
  private log = new Logger('CompatAi');
  private ticks: NodeJS.Timeout[] = [];
  private stopping = false;
  auto = true;
  run: Run | null = null;
  constructor(@InjectDataSource() private ds: DataSource) {}

  async onApplicationBootstrap() {
    const [r] = await this.ds.query(`SELECT data FROM app_settings WHERE key = 'compat_auto'`).catch(() => []);
    if (r?.data) this.auto = r.data.on !== false;
    const tick = () => { if (this.auto) void this.start('auto').catch((e) => this.log.error((e as Error).message)); };
    this.ticks.push(setTimeout(tick, 2 * 60_000), setInterval(tick, 10 * 60_000));
  }
  onApplicationShutdown() { this.stopping = true; this.ticks.forEach((t) => clearTimeout(t)); }

  async setAuto(on: boolean, by: string) {
    const before = this.auto; this.auto = on;
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('compat_auto', $1, now(), $2)
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by`, [JSON.stringify({ on }), by]);
    if (before !== on) await this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('compat_auto', 'updated', 'Совместимость AI: авто', $1)`, [JSON.stringify({ by: [null, by], auto: [before, on] })]);
  }

  /** every configurator product on the site with its AI row */
  async items(): Promise<Item[]> {
    await loadSpecEdits(this.ds);
    const rows: Row[] = await this.ds.query(
      `WITH RECURSIVE t AS (SELECT id, slug::text AS path FROM site_categories WHERE parent_id IS NULL
         UNION ALL SELECT c.id, t.path || '/' || c.slug FROM site_categories c JOIN t ON c.parent_id = t.id)
       SELECT DISTINCT ON (p.id) p.id, p.external_id AS code, p.name, p.barcode, t.path AS cat, p.spec_edit AS edit,
         c.name AS cname, c.data, c.src, c.tries, c.error, c.checked_at AS at
       FROM products p JOIN product_site_categories x ON x.product_id = p.id JOIN t ON t.id = x.site_category_id
       LEFT JOIN product_compat c ON c.product_id = p.id
       WHERE ${SELLABLE} AND (${Object.values(KINDS).map((k) => `t.path = '${k.cat}' OR t.path LIKE '${k.cat}/%'`).join(' OR ')}) ORDER BY p.id DESC`);
    return rows.flatMap((r) => {
      const kind = (Object.keys(KINDS) as Kind[]).find((k) => (r.cat === KINDS[k].cat || r.cat.startsWith(`${KINDS[k].cat}/`)) && KINDS[k].re.test(r.name));
      return kind ? [{ ...r, kind, open: openFields(kind, r.name, r.edit || {}) }] : [];
    });
  }
  /** fields still empty after the AI */
  static gaps = (i: Item) => i.open.filter((k) => i.cname !== i.name || !i.data?.[k]);
  /** never searched / renamed, or gaps / an error left after the first try a week (a day) ago */
  static waits(i: Item) {
    if (!CompatAiService.gaps(i).length) return false;
    if (!i.at || i.cname !== i.name) return true;
    const age = Date.now() - new Date(i.at).getTime();
    return i.error ? (i.tries || 0) < 4 && age > 86_400_000 : (i.tries || 0) < 2 && age > 7 * 86_400_000;
  }

  async start(by: string, id?: number) {
    if (off()) { if (by === 'auto') return; throw new BadRequestException('AI is off on the server (OPENAI_API_KEY / AI_COMPAT)'); }
    if (this.run?.running) { if (by === 'auto') return; throw new BadRequestException('Already running'); }
    const run: Run = { total: 0, done: 0, failed: 0, running: true, stop: false, by, error: null };
    this.run = run;
    try {
      const all = await this.items();
      let list = id ? all.filter((i) => i.id === id) : all.filter(CompatAiService.waits);
      if (by === 'auto') list = list.slice(0, PER_RUN);
      run.total = list.length;
      void this.work(list, run, !!id).catch((e) => { run.error = (e as Error).message; }).finally(() => { run.running = false; });
    } catch (e) { run.running = false; throw e; }
  }

  private async work(list: Item[], run: Run, again: boolean) {
    const todo = [...list];
    const one = async () => {
      for (let i = todo.shift(); i && !run.stop && !this.stopping; i = todo.shift()) {
        const fresh = i.cname !== i.name;
        const keys = again ? i.open : CompatAiService.gaps(i);
        if (!keys.length) { run.done++; continue; }
        try {
          let r: Awaited<ReturnType<typeof askCompat>> | null = null;
          for (let a = 0; !r; a++) {
            try { r = await askCompat(i.kind, i, keys); } catch (e) {
              const m = (e as Error).message;
              const busy = (e as { getStatus?: () => number }).getStatus?.() === 429 || /overloaded|did not answer in time/i.test(m);
              if (busy && !/insufficient_quota|no credits|exceeded your current quota/i.test(m) && a < 2) { await new Promise((s) => setTimeout(s, 60_000)); continue; }
              throw e;
            }
          }
          const old = fresh ? {} : i.data || {}, oldSrc = fresh ? {} : i.src || {};
          const data = { ...old, ...r.data }, src = { ...oldSrc, ...r.src };
          await this.save(i, data, src, fresh || again ? 1 : (i.tries || 0) + 1, null);
          if (JSON.stringify(old) !== JSON.stringify(data)) {
            await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('product_compat', 'updated', $1, $2, $3)`,
              [i.code, i.name, JSON.stringify({ ...Object.fromEntries(Object.keys(data).filter((k) => old[k] !== data[k]).map((k) => [k, [old[k] ?? null, data[k]]])), by: [null, `AI (${run.by})`] })]);
          }
        } catch (e) {
          const m = String((e as Error).message).slice(0, 200);
          run.failed++;
          if (/no credits|insufficient_quota|exceeded your current quota|billing|api key|OpenAI 429/i.test(m)) { run.error = m; run.stop = true; break; } // not the product's fault: it stays in the queue
          await this.save(i, fresh ? {} : i.data || {}, fresh ? {} : i.src || {}, fresh ? 1 : (i.tries || 0) + 1, m);
        }
        run.done++;
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, one));
    if (run.done) { dropSpecEdits(); await loadSpecEdits(this.ds); revalidateSite(['products']); this.log.log(`${run.by}: ${run.done} products, ${run.failed} failed`); }
  }
  private save(i: Item, data: object, src: object, tries: number, error: string | null) {
    return this.ds.query(`INSERT INTO product_compat (product_id, name, data, src, tries, error, checked_at) VALUES ($1, $2, $3, $4, $5, $6, now())
      ON CONFLICT (product_id) DO UPDATE SET name = EXCLUDED.name, data = EXCLUDED.data, src = EXCLUDED.src, tries = EXCLUDED.tries, error = EXCLUDED.error, checked_at = now()`,
      [i.id, i.name, JSON.stringify(data), JSON.stringify(src), tries, error]);
  }
}

@Controller('admin/compat')
@UseGuards(JwtGuard)
export class CompatAiController {
  constructor(private svc: CompatAiService) {}

  @Get()
  async list() {
    const items = await this.svc.items();
    const names = Object.fromEntries(Object.values(FIELDS).flatMap((f) => Object.keys(f)).map((k) => [k, SPECS[k]?.names || [k, k, k]]));
    return {
      ai: !off(), auto: this.svc.auto, run: this.svc.run, names, waiting: items.filter(CompatAiService.waits).length,
      items: items.map((i) => {
        const base = baseSpecs(i.name, true), ai = aiSpecsOf(i.name) || {}, e = specEditsOf(i.name) || {};
        return {
          id: i.id, code: i.code, name: i.name, kind: i.kind, at: i.at, error: i.error,
          values: Object.keys(FIELDS[i.kind]).flatMap((k) => {
            if (e[k] !== undefined) return [{ k, v: e[k], from: 'edit' }];
            if (i.open.includes(k)) return ai[k] ? [{ k, v: ai[k], from: 'ai', src: i.src?.[k] }] : [];
            const own = base[k] || (k === 'video_out' ? base.proj_ports : '');
            return own ? [{ k, v: own, from: 'name' }] : [];
          }),
          gaps: i.open.filter((k) => !ai[k]),
        };
      }),
    };
  }
  @Post('auto')
  async auto(@Body() b: { on?: boolean }, @Req() req: { user?: { email?: string } }) { await this.svc.setAuto(!!b?.on, req.user?.email || 'admin'); return { ok: true }; }
  @Post('run')
  async go(@Body() b: { id?: number }, @Req() req: { user?: { email?: string } }) { await this.svc.start(req.user?.email || 'admin', Number(b?.id) || undefined); return { ok: true }; }
  @Post('stop')
  stop() { if (this.svc.run?.running) this.svc.run.stop = true; return { ok: true }; }
}
