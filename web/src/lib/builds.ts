/**
 * "Top ready builds" on the home page, made from REAL in-stock parts (the store has no ready builds): for each tier a
 * compatible set — LGA1700 CPU + board with the matching memory type + RAM + M.2 SSD + cooler + PSU + case (+ graphics card).
 * Price = sum of the parts' real prices. A tier is left out when a required part is not in stock. Rules are by name;
 * adjust the regexes here when the stock changes. Each next part must pass the configurator's checks (lib/compat.ts) with the parts picked
 * before it: the first one without any remark wins, else the first one that fits; a tier with a conflict is never shown.
 * The case goes before the cooler: there are more coolers to choose from than cases.
 * The admin can replace them with own builds ("Главная страница" → «Готовые сборки», home block `builds`): Access codes per part
 * role; a sold-out / hidden part either hides that build or is replaced by the automatic rule's part (`gone`). A build whose parts
 * conflict (lib/compat.ts) is never shown. checkBuild() = the same check for the admin (route /build-check).
 * ownState() = one own build as the site shows it, or why it is hidden: used by the home page, the admin's build editor and the
 * administrator's Telegram alert (backend admin-alerts.ts build_hidden), so all three always say the same.
 */
import { getByCodes, getProducts, type BuildCfg, type L3, type ProductCard } from './api';
import { check, fits, toPart, type Issue, type Part, type Sel } from './compat';

type Pick = 'cheap' | 'expensive';
interface Rule { cat: string; q?: Record<string, string>; ok: (n: string, p: ProductCard) => boolean; pick?: Pick; optional?: boolean }
export interface BuildPart { role: string; code: number; name: string; slug: string; price: number; image: string | null; section?: string | null; ru?: string; sale?: boolean; /** pieces in stock */ max?: number }
export interface Build { k: 'office' | 'gamer' | 'pro'; parts: BuildPart[]; price: number; spec: string[]; /** own title from the admin */ t?: L3 }

const C = {
  cpu: 'components/processors/socket-1700', mb: 'components/motherboards/socket-1700', ram: 'components/memory-modules/for-pc',
  ssd: 'components/ssd-drives/m2', gpu: 'components/graphics-cards', psu: 'components/power-supplies/atx', cs: 'components/cases',
  cool: 'components/cooling/universal-cpu-coolers',
};
const ddr = (n: string, p: ProductCard) => (/\bD4\b|DDR4/i.test(n) ? 'DDR4' : /DDR5/i.test(n) ? 'DDR5' : p.specs?.find((s) => s.k === 'mem_type')?.v);
const watts = (n: string) => Number(/(\d{3,4})\s?W\b/.exec(n)?.[1] || 0);
const isCase = (n: string) => /^Корпус/i.test(n) && /w\/o/i.test(n);
const cooler1700 = (n: string) => /Universal socket INTEL|S-?1700/i.test(n);

const TIERS: Record<Build['k'], Record<string, Rule>> = {
  office: {
    cpu: { cat: C.cpu, ok: (n) => /Core i5 1[234]400\b(?!F)/.test(n) },
    mb: { cat: C.mb, ok: (n, p) => ddr(n, p) === 'DDR4' && /B760|H610/.test(n) },
    ram: { cat: C.ram, q: { mem_type: 'DDR4' }, ok: (n) => /\b16GB\b/.test(n) },
    ssd: { cat: C.ssd, ok: (n) => /\b(480|500|512)GB\b/.test(n) },
    case: { cat: C.cs, ok: isCase },
    cool: { cat: C.cool, ok: (n, p) => cooler1700(n) && p.price >= 4000 },
    psu: { cat: C.psu, ok: (n) => /80\+/.test(n) && watts(n) >= 550 && watts(n) <= 650 },
  },
  gamer: {
    cpu: { cat: C.cpu, ok: (n) => /Core i5 14600K/.test(n) },
    mb: { cat: C.mb, ok: (n, p) => ddr(n, p) === 'DDR5' && /B760/.test(n) },
    ram: { cat: C.ram, q: { mem_type: 'DDR5' }, ok: (n) => /\b16GB\b/.test(n) },
    ssd: { cat: C.ssd, ok: (n) => /\b1TB\b/.test(n) },
    gpu: { cat: C.gpu, ok: (n) => /RTX/.test(n) },
    case: { cat: C.cs, ok: (n) => isCase(n) && /TG|Window|MESH/i.test(n) },
    cool: { cat: C.cool, ok: (n, p) => cooler1700(n) && p.price >= 10000 },
    psu: { cat: C.psu, ok: (n) => /Bronze|Gold/i.test(n) && watts(n) >= 750 },
  },
  pro: {
    cpu: { cat: C.cpu, ok: (n) => /Core i[79] 14700K/.test(n) },
    mb: { cat: C.mb, ok: (n, p) => ddr(n, p) === 'DDR5' && /Z790/.test(n) },
    ram: { cat: C.ram, q: { mem_type: 'DDR5' }, ok: (n) => /\b32GB\b/.test(n) },
    ssd: { cat: C.ssd, ok: (n) => /\b1TB\b/.test(n) && /990|SN850|FURY|VP4300/.test(n) },
    gpu: { cat: C.gpu, ok: (n) => /RTX/.test(n), pick: 'expensive' },
    case: { cat: C.cs, ok: (n) => isCase(n) && /MESH/i.test(n), pick: 'expensive' },
    cool: { cat: C.cool, ok: (n, p) => cooler1700(n) && p.price >= 15000 && p.price <= 60000, pick: 'expensive' },
    psu: { cat: C.psu, ok: (n) => /Gold|80\+ G/i.test(n) && watts(n) >= 850 },
  },
};

/** short labels for the 4 spec chips: CPU, graphics, memory, storage */
function specOf(parts: Record<string, BuildPart>): string[] {
  const n = (r: string) => parts[r]?.ru || parts[r]?.name || '';
  const cpu = /Core (i\d) (\d{4,5}\w*)/.exec(n('cpu'));
  const gpu = parts.gpu ? /(RTX ?\d{4}(?: Ti| Super)?)/i.exec(n('gpu'))?.[1]?.replace(/RTX ?/, 'RTX ') : null;
  const vram = parts.gpu ? /(\d+)GB/.exec(n('gpu'))?.[1] : null;
  const ram = /(\d+)GB (DDR\d)/.exec(n('ram'));
  const ssd = /(\d+(?:GB|TB))/.exec(n('ssd'))?.[1]?.replace(/(GB|TB)/, ' $1');
  const igpu = /Ryzen/i.test(n('cpu')) ? 'Radeon Graphics' : 'Intel UHD';
  const cpuS = cpu ? `Core ${cpu[1]}‑${cpu[2]}` : (/Ryzen \d \d{4}\w*/i.exec(n('cpu'))?.[0] || parts.cpu?.name || '');
  return [cpuS, gpu ? `${gpu}${vram ? ` ${vram} GB` : ''}` : parts.gpu ? (/(RX ?\d{4}\w*|GTX ?\d{3,4}\w*|Arc \w+)/i.exec(n('gpu'))?.[1] || '') : igpu,
    ram ? `${ram[1]} GB ${ram[2]}` : '', ssd ? `${ssd} NVMe` : ''];
}

/** Russian name for the name rules (HY pages swap `name` to Armenian, see swapHy) */
const rn = (p: ProductCard) => (p as ProductCard & { nameRu?: string }).nameRu || p.name;

/** part roles of a build, in the order they are picked / shown; the first six are required */
export const ROLES = ['cpu', 'mb', 'ram', 'ssd', 'case', 'psu', 'gpu', 'cool'] as const;
export type Role = (typeof ROLES)[number];
export const REQUIRED: Role[] = ['cpu', 'mb', 'ram', 'ssd', 'case', 'psu'];
const LATER = ['nocool', 'nogpu']; // solved by a part picked after this one

/** shared loaders of one request: category lists and full spec cards */
function ctx() {
  const lists = new Map<string, Promise<ProductCard[]>>();
  const full = new Map<number, ProductCard>();
  const st = { failed: false }; // the API did not answer: "no such part" then says nothing about the stock
  return {
    st,
    list(cat: string, q?: Record<string, string>) {
      const key = cat + JSON.stringify(q || {});
      if (!lists.has(key)) lists.set(key, getProducts({ cat, sort: 'cheap', limit: 100, ...q }).then((r) => r.items).catch(() => { st.failed = true; return []; }));
      return lists.get(key)!;
    },
    async load(codes: number[]) {
      const need = [...new Set(codes)].filter((c) => !full.has(c)).slice(0, 100);
      if (need.length) for (const p of await getByCodes(need, true).then((x) => x.items).catch(() => { st.failed = true; return [] as ProductCard[]; })) full.set(p.code, p);
    },
    card: (code: number) => full.get(code),
    /** part as the configurator sees it (needs all specs; the list cards carry only 5) */
    part(role: keyof Sel, p: ProductCard): Part {
      const specs = full.get(p.code)?.specs || p.specs || [];
      return toPart(role, { code: p.code, name: p.name, slug: p.slug, price: p.price, image: p.image, section: p.section }, rn(p), (k) => specs.find((s) => s.k === k)?.v, specs.some((s) => s.k === 'cooler_socket' && s.sure));
    },
  };
}
type Ctx = ReturnType<typeof ctx>;
const remarks = (x: Sel) => check(x, {}).filter((i) => !LATER.includes(i.key)).length;
const toBP = (role: string, p: ProductCard): BuildPart => ({ role, code: p.code, name: p.name, ru: rn(p), slug: p.slug, price: p.price, image: p.image, section: p.section, max: p.stock?.qty, ...(p.oldPrice ? { sale: true } : {}) });

/** the automatic rule's part for a role, fitting the parts already in `sel` */
async function autoPick(c: Ctx, k: Build['k'], role: string, sel: Sel): Promise<ProductCard | null> {
  const r = TIERS[k][role];
  if (!r) return null;
  const hits = (await c.list(r.cat, r.q)).filter((p) => r.ok(rn(p), p));
  if (r.pick === 'expensive') hits.reverse();
  await c.load(hits.map((p) => p.code));
  const key = role as keyof Sel, before = remarks(sel);
  const ok = hits.map((p) => ({ p, x: c.part(key, p) })).filter(({ x }) => fits(key, x, sel));
  return (ok.find(({ x }) => remarks({ ...sel, [key]: x }) <= before) || ok[0])?.p ?? null;
}

function finish(k: Build['k'], parts: Record<string, BuildPart>, t?: L3): Build {
  const arr = ROLES.flatMap((r) => (parts[r] ? [parts[r]] : []));
  return { k, parts: arr, price: arr.reduce((s, p) => s + p.price, 0), spec: specOf(parts), ...(t && Object.values(t).some(Boolean) ? { t } : {}) };
}

async function autoBuilds(c: Ctx): Promise<Build[]> {
  const out: Build[] = [];
  for (const k of ['office', 'gamer', 'pro'] as const) {
    const parts: Record<string, BuildPart> = {};
    const sel: Sel = {};
    let missing = false;
    for (const [role, r] of Object.entries(TIERS[k])) {
      const p = await autoPick(c, k, role, sel);
      if (!p) { if (!r.optional) missing = true; continue; }
      sel[role as keyof Sel] = c.part(role as keyof Sel, p);
      parts[role] = toBP(role, p);
    }
    if (!missing) out.push(finish(k, parts));
  }
  return out;
}

/** why an own build is not on the site: a part sold out (`hide`) · sold out and no replacement (`auto`) · a required part not chosen · conflict */
export type HiddenWhy = 'gone' | 'noswap' | 'missing' | 'conflict';
export interface OwnState { build: Build | null; why: HiddenWhy | null; roles: Role[]; swapped: { role: Role; from: number; to: BuildPart }[]; issues: Issue[] }

/** one admin build: its in-stock parts; gone parts → automatic part or hidden; a conflict → hidden */
async function ownState(c: Ctx, b: Omit<BuildCfg, 'title'> & { title?: L3 }): Promise<OwnState> {
  const swapped: OwnState['swapped'] = [];
  const hidden = (why: HiddenWhy, roles: Role[], issues: Issue[] = []): OwnState => ({ build: null, why, roles, swapped: [], issues });
  const codes = ROLES.map((r) => b.parts[r]).filter((x): x is number => !!x);
  await c.load(codes);
  const parts: Record<string, BuildPart> = {};
  const sel: Sel = {};
  const gone: Role[] = [];
  for (const role of ROLES) {
    const code = b.parts[role];
    if (!code) continue;
    const p = c.card(code);
    if (!p) { gone.push(role); continue; }
    sel[role] = c.part(role, p);
    parts[role] = toBP(role, p);
  }
  if (gone.length && b.gone !== 'auto') return hidden('gone', gone);
  for (const role of gone) {
    const p = await autoPick(c, b.k, role, sel);
    if (!p) return hidden('noswap', [role]);
    sel[role] = c.part(role, p);
    parts[role] = toBP(role, p);
    swapped.push({ role, from: b.parts[role]!, to: parts[role] });
  }
  const missing = REQUIRED.filter((r) => !parts[r]);
  if (missing.length) return hidden('missing', missing);
  const bad = check(sel, {}).filter((i) => i.kind === 'conflict');
  if (bad.length) return hidden('conflict', [], bad);
  return { build: finish(b.k, parts, b.title), why: null, roles: [], swapped, issues: [] };
}

export async function getBuilds(cfg?: { mode: 'auto' | 'manual'; items: BuildCfg[] } | null): Promise<Build[]> {
  const c = ctx();
  if (cfg?.mode === 'manual' && cfg.items.length) {
    const own = await Promise.all(cfg.items.map((b) => ownState(c, b).then((s) => s.build).catch(() => null)));
    return own.filter((b): b is Build => !!b);
  }
  return autoBuilds(c);
}

/** for the admin (route /build-check): the parts of a build as the site sees them + the configurator's remarks.
 *  With `own` (look + "if a part sells out"): also `site` = what the home page does with this build now. `failed` = the API did not answer. */
export async function checkBuild(codes: Partial<Record<string, number>>, own?: { k: Build['k']; gone: BuildCfg['gone'] }): Promise<{
  parts: (BuildPart & { ok: boolean })[]; gone: { role: string; code: number }[]; missing: string[]; issues: Issue[]; price: number; spec: string[];
  site?: Omit<OwnState, 'build'> & { shown: boolean; price: number }; failed: boolean;
}> {
  const c = ctx();
  await c.load(ROLES.map((r) => codes[r]).filter((x): x is number => !!x));
  const parts: Record<string, BuildPart> = {};
  const sel: Sel = {};
  const gone: { role: string; code: number }[] = [];
  for (const role of ROLES) {
    const code = codes[role];
    if (!code) continue;
    const p = c.card(code);
    if (!p) { gone.push({ role, code }); continue; }
    sel[role] = c.part(role, p);
    parts[role] = toBP(role, p);
  }
  const issues = check(sel, {});
  const arr = ROLES.flatMap((r) => (parts[r] ? [{ ...parts[r], ok: !issues.some((i) => i.kind === 'conflict' && i.row === r) }] : []));
  let site;
  if (own) {
    const { build, ...s } = await ownState(c, { ...own, parts: codes });
    site = { ...s, shown: !!build, price: build?.price ?? 0 };
  }
  return { parts: arr, gone, missing: REQUIRED.filter((r) => !parts[r]), issues, price: arr.reduce((s, p) => s + p.price, 0), spec: parts.cpu ? specOf(parts) : [], ...(site ? { site } : {}), failed: c.st.failed };
}

/** the automatic builds as Access codes per role, so the admin can start from them */
export async function autoBuildCodes() {
  return (await autoBuilds(ctx())).map((b) => ({ k: b.k, parts: Object.fromEntries(b.parts.map((p) => [p.role, p.code])) }));
}
