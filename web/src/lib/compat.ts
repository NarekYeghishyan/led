/**
 * PC configurator rules (/assembly): what is read from a product (toPart) and how the chosen parts are checked (hardConflicts, check).
 * Pure code, no imports: used by the server (lib/assembly.ts) and the browser (components/assembly/Assembly.tsx).
 *
 * Three levels:
 *   conflict = cannot work together → the product is hidden from the row's list (the old led.am did this for CPU / cooler / memory)
 *   warn     = the build needs a change (too many modules, weak PSU, no graphics, no common monitor port)
 *   ask      = our data does not say → "the manager will confirm". Missing data is never reported as compatible.
 *
 * What the product names do not say (max memory, sizes, watts of new models) comes from the specs the AI fills in or the admin types
 * (backend/src/compat-ai.ts). The tables here win: CPU_W / GPU_W = power, CHIPS = CPU generations of a chipset.
 */
/** ssd2 = an optional second drive, picked from the same list as ssd */
export type RowKey = 'mb' | 'cpu' | 'cool' | 'ram' | 'ssd' | 'ssd2' | 'hdd' | 'gpu' | 'odd' | 'case' | 'psu' | 'mon' | 'kb' | 'mouse' | 'head' | 'cam' | 'ups';
export interface Part {
  code: number; name: string; slug: string; price: number; image: string | null; section: string | null;
  /** pieces in stock */ st?: number;
  /** socket of a CPU / board without "LGA": 1700, AM5 */ s?: string;
  /** memory type of a board / module: DDR5 */ m?: string;
  /** PSU watts; for a case: its built-in PSU (0 = built in, watts unknown) */ p?: number;
  /** estimated peak power draw, W */ w?: number;
  /** CPU: nominal heat (TDP); cooler: heat it can remove */ t?: number;
  /** CPU has integrated graphics */ g?: boolean;
  /** board: memory slots; memory kit: modules in the pack */ n?: number;
  /** board: M.2 slots; SSD: 1 = M.2 drive */ m2?: number;
  /** video connectors of a board / card / monitor */ v?: string[];
  /** cooler: sockets it surely fits */ cs?: string[];
  /** cooler: platforms it is sold for (intel, amd) */ cp?: string[];
  /** cooler: "universal" in the name, so cs may be incomplete */ u?: boolean;
  /** board chipset */ ch?: string;
  /** CPU generation: "Core 14", "Ryzen 5000" */ gen?: string;
  /** board: CPU generations it takes; gb = those that came out after the board (may need a BIOS update) */ gens?: string[]; gb?: string[];
  /** memory kit: total GB; board: most GB it takes */ gbs?: number; mr?: number;
  /** board form factor */ f?: string;
  /** graphics card length, mm */ len?: number;
  /** cooler height, mm; radiator size of a liquid cooler */ h?: number; rad?: number;
  /** case: board forms, longest card, highest cooler, radiators ([] = none) */ bf?: string[]; mg?: number; mc?: number; mrad?: number[];
  /** CPU sold without a cooler */ tray?: boolean;
}
/** rows with a product list of their own */
export type ListKey = Exclude<RowKey, 'ssd2'>;
export const listKey = (k: RowKey): ListKey => (k === 'ssd2' ? 'ssd' : k);
export type Sel = Partial<Record<RowKey, Part>>;
export type Qty = Partial<Record<RowKey, number>>;
export interface Issue { row: RowKey; kind: 'conflict' | 'warn' | 'ask'; key: string; arg?: string }

// ---------------------------------------------------------------- reading the product

/** [model, nominal TDP, peak] W; first match wins, the rest falls to the class rules in cpuPower */
const CPU_W: [RegExp, number, number][] = [
  [/Ultra [579] 2\d5KF?\b/i, 125, 250], [/i[79][ -]?1[34][79]00F?\b/i, 65, 219],
  [/i9[ -]?1[234]900K/i, 125, 253], [/i7[ -]?12700K/i, 125, 190], [/i7[ -]?1[34]700K/i, 125, 253],
  [/i5[ -]?12600K/i, 125, 150], [/i5[ -]?1[34]600K/i, 125, 181], [/i5[ -]?12[45]00/i, 65, 117], [/i5[ -]?1[234]\d00/i, 65, 148], [/i3[ -]?12100/i, 60, 89], [/i3[ -]?1[34]100/i, 60, 110],
  [/Ryzen 9 [79]9\d0X/i, 170, 230], [/Ryzen [57] 7[67]00X\b/i, 105, 142], [/Ryzen 7 (?:5800X|[79]800X3D)/i, 120, 162],
  [/\bA6[ -]?9500E/i, 35, 45],
];
export function cpuPower(n: string, tdp?: number, peak?: number): [number, number] {
  for (const [re, t, w] of CPU_W) if (re.test(n)) return [t, w];
  if (tdp) return [tdp, Math.max(tdp, peak || Math.round(tdp * 1.4))];
  if (/\d{4,5}KF?\b/.test(n)) return [125, 200];
  if (/Ryzen 9 \d{4}X/i.test(n)) return [125, 200];
  return [65, /Ultra|i[79]|Ryzen 9/i.test(n) ? 150 : 90];
}

/** board power of graphics cards, W; "Ti" / "SUPER" / "XT" lines go before the plain model */
const GPU_W: [RegExp, number][] = [
  [/5090/, 575], [/5080/, 360], [/5070 ?Ti/i, 300], [/5070/, 250], [/5060 ?Ti/i, 180], [/5060/, 145], [/5050/, 130],
  [/4090/, 450], [/4080/, 320], [/4070 ?Ti/i, 285], [/4070 ?Super/i, 220], [/4070/, 200], [/4060 ?Ti/i, 165], [/4060/, 115],
  [/3090/, 350], [/3080/, 320], [/3070/, 220], [/3060/, 170], [/3050/, 130],
  [/1660/, 125], [/16[35]0|1050/, 75], [/1030/, 30], [/GTX ?750/i, 60], [/GT ?7[1-4]0/i, 65], [/G ?210|R5 ?230/i, 30],
  [/90[67]0 ?XT|7900|6[89]\d0/i, 310], [/9070|7[78]00/, 260], [/9060|7600|6[67]\d0|RX ?5[789]0/i, 185], [/6500/, 107], [/6400|RX ?550/i, 55],
];
export function gpuPower(n: string, spec?: number) {
  const model = /(?:RTX|GTX|GT|RX|G|R5) ?\d{3,4}(?: ?(?:Ti|SUPER|XTX?))*/i.exec(n)?.[0] || '';
  for (const [re, w] of GPU_W) if (re.test(model)) return w;
  return spec || 200; // unknown card: rather a stronger PSU
}

/** F / KF and AM4 Ryzen without G have no graphics; undefined = not known */
export function hasGraphics(n: string, socket?: string, spec?: string): boolean | undefined {
  if (/(?:i[3579][ -]?\d{4,5}|Ultra \d \d{3})K?F\b/i.test(n)) return false;
  if (/Core (?:i[3579]|Ultra)|AMD A\d/i.test(n)) return true;
  if (/Ryzen/i.test(n)) {
    if (/\d{4}GE?\b/i.test(n)) return true;
    if (/\d{4}X?F\b/i.test(n)) return false;
    if (socket === 'AM5') return true;
    if (socket === 'AM4') return false;
  }
  return spec === 'yes' ? true : spec === 'no' ? false : undefined;
}

const r = (a: number, b: number, w = 'Core') => Array.from({ length: b - a + 1 }, (_, i) => `${w} ${a + i}`);
const ryzen = (...n: number[]) => n.map((x) => `Ryzen ${x}`);
/** chipsets → CPU generations they take, and those that need a newer BIOS on boards made before them */
const CHIPS: [RegExp, string[], string[]?][] = [
  [/H610|B660|H670|Z690/, r(12, 14), r(13, 14)], [/B760|H770|Z790/, r(12, 14)], [/H810|B860|Z890/, ['Core Ultra 200']],
  [/H410|B460/, r(10, 10)], [/H470|Z490/, r(10, 11), r(11, 11)], [/H510|B560|H570|Z590/, r(10, 11)],
  [/H310|B360|B365|H370|Z370|Z390/, r(8, 9)], [/(?:H81|B85|H87|Z87|H97|Z97)(?!\d)/, r(4, 4)],
  [/A520|B550/, ryzen(3000, 4000, 5000), ryzen(5000)], [/X570/, ryzen(2000, 3000, 4000, 5000), ryzen(5000)],
  [/A320|B350|X370|B450|X470/, ['AMD A', ...ryzen(1000, 2000, 3000, 4000, 5000)], ryzen(5000)],
  [/A620|B650|X670/, ryzen(7000, 8000, 9000), ryzen(9000)], [/B840|B850|X870/, ryzen(7000, 8000, 9000)],
];
export function cpuGen(n: string): string | undefined {
  if (/AMD A\d/i.test(n)) return 'AMD A';
  if (/Ultra \d 2\d\d/i.test(n)) return 'Core Ultra 200';
  const i = /Core i\d[ -]?(\d{4,5})/i.exec(n); if (i) return `Core ${Math.floor(Number(i[1]) / 1000)}`;
  const a = /Ryzen \d (?:PRO )?(\d)\d{3}/i.exec(n); return a ? `Ryzen ${a[1]}000` : undefined;
}
const FORMS = ['Mini-ITX', 'mATX', 'ATX', 'E-ATX']; // small → big: a case that takes a big board takes the smaller ones

const VIDEO = ['HDMI', 'DP', 'DVI', 'VGA'];
const num = (v?: string) => { const m = /\d+/.exec(v || ''); return m ? Number(m[0]) : undefined; };
/** every socket named in a text; numbers need "LGA" / "S" before them (a cooler name may also have 1200rpm) */
const sockets = (s: string) => [...s.matchAll(/(?:LGA|S-?)(\d{3,4})|(AM[2345]|FM[12])/gi)].map((m) => (m[1] || m[2]).toUpperCase());

type Base = Pick<Part, 'code' | 'name' | 'slug' | 'price' | 'image' | 'section' | 'st'>;
/** name = the Russian Access name; spec(key) = value of a spec (admin correction > name parser > led.am > AI); sure = the cooler's socket list is complete */
export function toPart(k: RowKey, base: Base, name: string, spec: (k: string) => string | undefined, sure = false): Part {
  const x: Part = { ...base };
  // "PRIME H770-PLUS D4 (… 4DDR5 …)": the model's D4 is right, the bracket is a typing error
  const mem = () => (/\bD4\b|DDR4/i.test(name) ? 'DDR4' : /DDR[235]/i.exec(name)?.[0].toUpperCase() || spec('mem_type'));
  const socket = () => (spec('socket') || /S-?(1700|1851|1200|115\d|AM[345])/i.exec(name)?.[1] || '').toUpperCase().replace(/^(LGA|S-?)/, '') || undefined;
  const video = () => {
    const s = `${spec('proj_ports') || ''} ${spec('video_out') || ''}`;
    const v = VIDEO.filter((p) => new RegExp(p, 'i').test(s));
    return v.length ? v : undefined;
  };
  switch (k) {
    case 'mb': x.s = socket(); x.m = mem(); x.n = num(spec('ram_slots')); x.m2 = num(spec('m2_slots')); x.v = video(); x.w = 40; {
      x.ch = spec('chipset')?.toUpperCase(); x.mr = num(spec('max_ram'));
      const c = CHIPS.find(([re]) => re.test(x.ch || ''));
      x.gens = c?.[1] || spec('cpu_gens')?.split(/\s*[\/,]\s*/); x.gb = c?.[2];
      const f = spec('form') || '';
      x.f = FORMS.find((y) => y === f) || (/\b[ABHXZ]\d{3}M/i.test(name) ? 'mATX' : /\b[ABHXZ]\d{3}I\b/i.test(name) ? 'Mini-ITX' : undefined);
      break;
    }
    case 'cpu':
      x.s = socket(); [x.t, x.w] = cpuPower(name, num(spec('cpu_tdp')), num(spec('power_max'))); x.g = hasGraphics(name, x.s, spec('igpu'));
      x.gen = cpuGen(name); x.tray = /\bTRAY\b/i.test(name) || undefined;
      break;
    case 'cool': {
      const text = `${spec('cooler_socket') || ''} ${name}`;
      const list = [...new Set(sockets(text))];
      const p: string[] = [];
      if (/intel/i.test(text) || list.some((s) => /^\d/.test(s))) p.push('intel');
      if (/\bAMD\b/i.test(text) || list.some((s) => /^[AF]M/.test(s))) p.push('amd');
      x.w = 5; x.t = num(spec('tdp')); x.cs = list.length ? list : undefined; x.cp = p.length ? p : undefined;
      x.u = (!sure && /intel|\bamd\b/i.test(text)) || undefined;
      if (/жидкост/i.test(name)) x.rad = num(spec('radiator')) || num(/(?<!\d)(?:120|140|240|280|360|420)(?!\d)/.exec(name)?.[0]);
      else x.h = num(spec('cooler_h'));
      break;
    }
    case 'ram': x.m = mem(); x.n = num(spec('kit')) || 1; x.gbs = num(spec('capacity')); x.w = 6; break;
    case 'ssd': x.m2 = /M\.?2/i.test(spec('form') || name) ? 1 : undefined; x.w = 8; break;
    case 'hdd': case 'odd': x.w = 8; break;
    case 'gpu': x.w = gpuPower(name, num(spec('power_max'))); x.len = num(spec('card_len')); x.v = video(); break;
    case 'psu': x.p = Number(/(\d{3,4})\s?W\b/.exec(name)?.[1] || num(spec('psu_w')) || 0) || undefined; break;
    case 'case': {
      if (spec('psu') === 'yes') x.p = num(spec('psu_w')) || 0;
      x.bf = spec('board_forms')?.split(/\s*[\/,]\s*/) || (/\bmATX\b/.test(name) ? ['mATX'] : undefined);
      x.mg = num(spec('max_gpu')); x.mc = num(spec('max_cooler'));
      const l = spec('radiators'); x.mrad = l === 'no' ? [] : l ? (l.match(/\d+/g) || []).map(Number) : undefined;
      for (const [big, ...less] of [[420, 280, 140], [280, 140], [360, 240, 120], [240, 120]]) if (x.mrad?.includes(big)) x.mrad = [...new Set([...x.mrad, ...less])].sort((a, b) => a - b); // same fan grid
      break;
    }
    case 'mon': x.v = video(); break;
  }
  for (const f of Object.keys(x) as (keyof Part)[]) if (x[f] === undefined) delete x[f];
  return x;
}

// ---------------------------------------------------------------- checks

/** sockets with the same cooler mounting */
const MOUNT = [['1700', '1851'], ['1150', '1151', '1155', '1156', '1200'], ['AM4', 'AM5']];
const mount = (s: string) => { const b = s.replace(/V2$/, ''); return MOUNT.find((g) => g.includes(b)) || [b]; };
/** yes / no / undefined = the data does not say ("Universal socket INTEL/AMD" without this socket in the list) */
export function coolerFits(c: Part, socket: string): boolean | undefined {
  if (c.cs?.some((s) => mount(socket).includes(s))) return true;
  if (!c.cp) return undefined;
  if (!c.cp.includes(/^[AF]M/.test(socket) ? 'amd' : 'intel')) return false;
  // sold for this platform, but the list names none of its sockets, or only old AMD ones (their clip mount often fits AM4 too): not sure
  const amd = /^[AF]M/.test(socket), same = (c.cs || []).filter((s) => /^[AF]M/.test(s) === amd);
  return c.u || !same.length || amd ? undefined : false;
}

/** memory types a socket can use at all: keeps CPU + memory possible before a board is chosen */
const SOCKET_MEM: Record<string, string[]> = {
  AM5: ['DDR5'], '1851': ['DDR5'], AM4: ['DDR4'], '1700': ['DDR4', 'DDR5'], '1200': ['DDR4'], '1151V2': ['DDR4'], '1150': ['DDR3'], '775': ['DDR2', 'DDR3'],
};
export const socketName = (s: string) => (/^\d/.test(s) ? `LGA${s.replace('V2', 'v2')}` : s);

const genWords = (g: string[]) => g.join(', ').replace(/, (?:Core|Ryzen) (?=\d)/g, ', ');

interface Conflict { a: RowKey; b: RowKey; key: string; arg?: string }
export function hardConflicts(x: Sel): Conflict[] {
  const { mb, cpu, cool, ram, gpu } = x, box = x.case;
  const out: Conflict[] = [];
  if (mb?.s && cpu?.s && mb.s !== cpu.s) out.push({ a: 'mb', b: 'cpu', key: 'sock', arg: `${socketName(cpu.s)} ≠ ${socketName(mb.s)}` });
  else if (cpu?.gen && mb?.gens && !mb.gens.includes(cpu.gen)) out.push({ a: 'mb', b: 'cpu', key: 'gen', arg: `${mb.ch ? `${mb.ch}: ` : ''}${genWords(mb.gens)}` });
  if (mb?.m && ram?.m && mb.m !== ram.m) out.push({ a: 'mb', b: 'ram', key: 'ramw', arg: `${ram.m} ≠ ${mb.m}` });
  if (!mb && cpu?.s && ram?.m && SOCKET_MEM[cpu.s] && !SOCKET_MEM[cpu.s].includes(ram.m)) out.push({ a: 'cpu', b: 'ram', key: 'ramc', arg: `${ram.m}, ${socketName(cpu.s)}` });
  if (mb?.m2 && mb.m2 < 2 && x.ssd?.m2 && x.ssd2?.m2) out.push({ a: 'mb', b: 'ssd2', key: 'm2', arg: `2 > ${mb.m2}` });
  const s = cpu?.s || mb?.s;
  if (cool && s && coolerFits(cool, s) === false) out.push({ a: cpu?.s ? 'cpu' : 'mb', b: 'cool', key: 'coolw', arg: socketName(s) });
  if (cool?.t && cpu?.t && cool.t < cpu.t) out.push({ a: 'cpu', b: 'cool', key: 'heat', arg: `${cool.t} < ${cpu.t}` });
  if (box) {
    if (mb?.f && box.bf?.length && FORMS.indexOf(mb.f) > Math.max(...box.bf.map((f) => FORMS.indexOf(f)))) out.push({ a: 'mb', b: 'case', key: 'cform', arg: `${mb.f}; ${box.bf.join(', ')}` });
    if (gpu?.len && box.mg && gpu.len > box.mg) out.push({ a: 'gpu', b: 'case', key: 'clen', arg: `${gpu.len} > ${box.mg}` });
    if (cool?.h && box.mc && cool.h > box.mc) out.push({ a: 'cool', b: 'case', key: 'chigh', arg: `${cool.h} > ${box.mc}` });
    if (cool?.rad && box.mrad && !box.mrad.includes(cool.rad)) out.push({ a: 'cool', b: 'case', key: 'crad', arg: `${cool.rad}${box.mrad.length ? `; ${box.mrad.join(', ')}` : ''}` });
  }
  return out;
}
/** does x fit into row k with the other chosen parts? */
export const fits = (k: RowKey, x: Part, sel: Sel) => !hardConflicts({ ...sel, [k]: x }).some((c) => c.a === k || c.b === k);

/** most pieces of a row; memory and M.2 drives follow the board's slots */
const ONE: RowKey[] = ['mb', 'cpu', 'cool', 'gpu', 'case', 'psu'];
export const baseMax = (k: RowKey) => (ONE.includes(k) ? 1 : 8);
export function maxQty(k: RowKey, x: Sel, q: Qty = {}) {
  if (k === 'ram' && x.ram) return Math.max(1, Math.floor((x.mb?.n ?? 4) / (x.ram.n || 1)));
  if ((k === 'ssd' || k === 'ssd2') && x[k]?.m2) { // both SSD rows share the board's M.2 slots
    const o = k === 'ssd' ? 'ssd2' : 'ssd';
    return Math.max(1, (x.mb?.m2 ?? 4) - (x[o]?.m2 ? q[o] || 1 : 0));
  }
  return baseMax(k);
}

/** peak draw of all parts + 20 % + 50 W, rounded up to 50 */
export function needWatts(x: Sel, q: Qty) {
  const w = (Object.keys(x) as RowKey[]).reduce((s, k) => s + (x[k]?.w || 0) * (q[k] || 1), 0);
  return w ? Math.ceil((w * 1.2 + 50) / 50) * 50 : 0;
}

export function check(x: Sel, q: Qty): Issue[] {
  const { mb, cpu, cool, ram, gpu, psu, mon } = x;
  const out: Issue[] = hardConflicts(x).map((c) => ({ row: c.b, kind: 'conflict', key: c.key, arg: c.arg }));
  const add = (row: RowKey, kind: Issue['kind'], key: string, arg?: string | number) => out.push({ row, kind, key, arg: arg === undefined ? undefined : String(arg) });
  const s = cpu?.s || mb?.s;
  // missing data
  if (mb && cpu && !(mb.s && cpu.s)) add('cpu', 'ask', 'a_sock');
  if (mb?.s && cpu?.s && mb.s === cpu.s) {
    if (!cpu.gen || !mb.gens) add('cpu', 'ask', 'a_gen');
    else if (mb.gb?.includes(cpu.gen)) add('cpu', 'ask', 'a_bios', `${mb.ch}, ${cpu.gen}`);
  }
  if (mb && ram && !(mb.m && ram.m)) add('ram', 'ask', 'a_ram');
  if (cool && s && coolerFits(cool, s) === undefined) add('cool', 'ask', 'a_cool', socketName(s));
  if (cool && !cool.t && cpu?.t && cpu.t >= 100) add('cool', 'ask', 'a_heat', cpu.t);
  if (cpu?.tray && !cool) add('cool', 'warn', 'nocool');
  // slots
  if (ram && mb) {
    const modules = (ram.n || 1) * (q.ram || 1);
    if (mb.n && modules > mb.n) add('ram', 'warn', 'slots', `${modules} > ${mb.n}`);
    else if (!mb.n && modules > 2) add('ram', 'ask', 'a_slots');
    const gb = (ram.gbs || 0) * (q.ram || 1);
    if (mb.mr && gb > mb.mr) add('ram', 'warn', 'maxram', `${gb} > ${mb.mr}`);
    else if (!mb.mr && gb > 32) add('ram', 'ask', 'a_maxram', gb);
  }
  const m2 = (['ssd', 'ssd2'] as const).filter((k) => x[k]?.m2);
  if (m2.length && mb) {
    const n = m2.reduce((a, k) => a + (q[k] || 1), 0), row = m2[m2.length - 1];
    if (!mb.m2) add(row, 'ask', 'a_m2');
    else if (n > mb.m2 && !out.some((i) => i.key === 'm2')) add(row, 'warn', 'm2', `${n} > ${mb.m2}`);
  }
  // picture
  if (cpu && !gpu) {
    if (cpu.g === false) add('gpu', 'warn', 'nogpu');
    else if (cpu.g === undefined) add('gpu', 'ask', 'a_gpu');
  }
  const src = gpu || (cpu?.g ? mb : undefined);
  if (mon && src) {
    if (!mon.v || !src.v) add('mon', 'ask', 'a_port');
    else if (!mon.v.some((v) => src.v!.includes(v))) add('mon', 'warn', 'port', `${mon.v.join('/')} ≠ ${src.v.join('/')}`);
  }
  // sizes: one line for everything the case data does not tell
  const box = x.case;
  if (box && ((mb && !(mb.f && box.bf)) || (gpu && !(gpu.len && box.mg)) || (cool && !(cool.rad ? box.mrad : cool.h && box.mc)))) add('case', 'ask', 'a_size');
  // power: own PSU, else the one built into the case
  const need = needWatts(x, q);
  const w = psu ? psu.p : x.case?.p;
  if (psu ? !psu.p : x.case?.p === 0) add('psu', 'ask', 'a_psu', need);
  else if (w && w < need) add('psu', 'warn', 'psuw', need);
  return out;
}
