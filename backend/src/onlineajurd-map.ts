/**
 * One LED product → the item we send to the marketplace OnlineAjurd (worker: onlineajurd.ts): title, text, price, payment, specs.
 * Pure functions, no database and no network, so tools/onlineajurd-test/map.cjs can run them over the whole catalog.
 *
 * OnlineAjurd asks for its own specs in every category ("Memory: 8 / 16 / 32 GB"). VALUES says how each of them is read from
 * our specs; everything it does not cover goes along as free rows with our names, so nothing we know is lost.
 * A required value we don't know → the product is not sent and the admin sees what is missing (Out.missing). Never guess one.
 * New required spec over there → add it to VALUES.
 */
import { highlights, lower, modelOf, typeOf, val } from './seo-texts';
import { isShown, SPEC_KEYS, SPECS, type Specs } from './specs';

export interface OaOption { key: string; labelEn: string | null }
export interface OaSpec {
  key: string; type: 'select' | 'multi' | 'text' | 'number' | 'bool'; required: boolean; dependsOn: string | null;
  nameHy: string; nameRu: string | null; nameEn: string | null; options: OaOption[];
}
/** What we know about a product. `path` = our category ("laptops/gaming"), price in ֏, warranty in months (null = not set). */
export interface Source {
  code: number; name: string; nameHy: string | null; brand: string | null; specs: Specs; path: string;
  price: number; old: number | null; stock: number; warranty: number | null; credit: boolean; cash: boolean;
}
export interface Body {
  title: string; categoryId: number; condition: 'new'; description: string; specs: { k: string; v: string }[]; specValues: Record<string, Value>;
  startPrice: number; oldPrice: number | null; stock: number; pickupMethods: string[]; paymentMethods: string[]; saleHold: boolean; codeValidHours: number;
}
type Value = string | number | boolean | string[];
export interface Out { body: Body; missing: OaSpec[] }

export const MAX_STOCK = 99, MAX_PHOTOS = 10;
const TITLE = 120, SPEC_ROWS = 30, SPEC_TEXT = 60;
/** The store is closed on Sunday: 24 hours (their usual time) from a Saturday evening would run out before it opens again. */
const CODE_HOURS = 48;

const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n).replace(/[\s,;:(–—-]+\S*$/, '').trim());
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const num = (v: unknown) => { const l = String(v ?? '').replace(',', '.').match(/\d+(\.\d+)?/g); return l ? Math.max(...l.map(Number)) : NaN; }; // "15.6–17.3″" → 17.3
const gb = (v: unknown) => { const m = /(\d+(?:[.,]\d+)?)\s*(TB|GB|ТБ|ГБ)/i.exec(String(v ?? '')); return m ? Number(m[1].replace(',', '.')) * (/^T|^Т/i.test(m[2]) ? 1024 : 1) : NaN; };

const has = (s: OaSpec, key: string) => s.options.some((o) => o.key === key);
const first = (s: OaSpec, ...keys: (string | null | undefined | false)[]) => keys.find((k): k is string => !!k && has(s, k));
const byLabel = (s: OaSpec, text: unknown) => { const n = norm(text); return n ? s.options.find((o) => norm(o.labelEn) === n || norm(o.key) === n)?.key : undefined; };
/**
 * The option with this many gigabytes (500 counts as 512, 480 does not) and our rows it says already. A size their list doesn't have (18 TB)
 * → the next smaller one, only where they insist on a value; our exact row stays next to it.
 */
const bySize = (s: OaSpec, n: number, sizeOf: (key: string) => number, ...rows: string[]): [string | undefined, ...string[]] => {
  if (!(n > 0)) return [undefined];
  const l = s.options.map((o) => ({ k: o.key, n: sizeOf(o.key) })).filter((x) => x.n > 0).sort((a, b) => Math.abs(a.n - n) - Math.abs(b.n - n));
  if (l[0] && Math.abs(l[0].n - n) / n <= 0.03) return [l[0].k, ...rows];
  return [s.required ? l.find((x) => x.n < n)?.k : undefined];
};
const plain = (key: string) => (/^\d+$/.test(key) ? Number(key) : NaN); // "512"
const withUnit = (key: string) => { const m = /^(\d+(?:-\d+)?)-(gb|tb)$/.exec(key); return m ? Number(m[1].replace('-', '.')) * (m[2] === 'tb' ? 1024 : 1) : NaN; }; // "512-gb", "1-5-tb"

/** Processor family. Our names leave out the maker ("Core i5"), so the label may match without it, but never as one short word. */
function cpuKey(s: OaSpec, p: Source): string | undefined {
  const known = [p.specs.cpu, p.specs.cpu_model].filter(Boolean).join(' '), words = (x: string) => ` ${x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const text = words(`${known} ${p.name}`);
  const hit = s.options.filter((o) => o.key !== 'other' && o.labelEn).map((o) => ({ k: o.key, w: words(o.labelEn!) })).sort((a, b) => b.w.length - a.w.length)
    .find(({ w }) => { const short = w.replace(/^ (intel|amd) /, ' '); return text.includes(w) || ((short.trim().includes(' ') || /celeron|pentium|athlon|xeon/.test(short)) && text.includes(short)); });
  if (hit) return hit.k;
  if (/\bIntel N\b|\bN\d{2,3}\b/i.test(known)) return first(s, 'intel-n-series');
  return known || /^Процессор/i.test(p.name) ? first(s, 'other') : undefined;
}
const COLOUR: Record<string, string> = { gray: 'grey', multicolor: 'multicolour', rose: 'pink' };
const colour = (s: OaSpec, p: Source) => { const c = (p.specs.color || '').toLowerCase(); return c ? first(s, COLOUR[c] || c) : undefined; };
const gpu = (p: Source) => `${p.specs.gpu || ''} ${p.specs.gpu_chip || ''} ${p.specs.gpu_model || ''}`;
const isAmd = (p: Source) => /ryzen|amd|athlon/i.test(`${p.specs.cpu || ''} ${p.specs.cpu_model || ''}`);
const isIntel = (p: Source) => /core|intel|celeron|pentium|xeon/i.test(`${p.specs.cpu || ''} ${p.specs.cpu_model || ''}`);
/** pixels across: "FHD", "FULL HD", "1920×1080", "2K 2560×1440", "WUXGA"… */
const pixels = (p: Source) => {
  const r = p.specs.resolution || '', m = /(\d{3,4})\s*[×x]\s*\d{3,4}/.exec(r);
  return m ? Number(m[1]) : /8K/i.test(r) ? 7680 : /4K|UHD/i.test(r) ? 3840 : /QHD|2K/i.test(r) ? 2560 : /FHD|FULL ?HD|WUXGA/i.test(r) ? 1920 : /^HD/i.test(r) ? 1280 : 0;
};
const isTv = (p: Source) => /^Телевизор/i.test(p.name);
const printer = (p: Source) => p.specs.printer_type || '';

/** makers they call by another name */
const BRAND: Record<string, string> = { WD: 'western-digital', LG: 'lg-display' };

/** Their spec → our value and the rows of ours it says already (`_brand` = the maker). Unknown value → undefined. */
const VALUES: Record<string, (s: OaSpec, p: Source) => [Value | undefined, ...string[]]> = {
  brand: (s, p) => {
    const k = byLabel(s, p.brand) ?? first(s, BRAND[p.brand || '']) ?? (p.brand && printer(p) ? s.options.find((o) => norm(o.labelEn).startsWith(norm(p.brand)) && norm(p.name).includes(norm(o.labelEn)))?.key ?? first(s, p.brand === 'HP' && 'hp-laserjet') : undefined);
    return k ? [k, '_brand'] : [s.required ? first(s, 'other') : undefined];
  },
  model: (s, p) => {
    if (s.type !== 'text') return [byLabel(s, modelOf(p.name, p.brand || '')) ?? first(s, 'other')];
    const m = clean(modelOf(p.name, p.brand || '').replace(new RegExp(`^${(p.brand || '').replace(/[^\w ]/g, '\\$&')}\\s+`, 'i'), ''));
    return [cut(m, SPEC_TEXT) || undefined];
  },
  cpu: (s, p) => [cpuKey(s, p), 'cpu'],
  ram: (s, p) => bySize(s, gb(p.specs.ram), plain, 'ram'),
  storage: (s, p) => bySize(s, gb(p.specs.storage || p.specs.hdd || p.specs.capacity), plain, p.specs.storage ? 'storage' : p.specs.hdd ? 'hdd' : 'capacity'),
  storage_type: (s, p) => [first(s, p.specs.storage && p.specs.hdd ? 'ssd-hdd' : p.specs.storage ? (/HDD/i.test(p.specs.storage_type || '') ? 'hdd' : 'ssd') : p.specs.hdd && 'hdd'), 'storage_type'],
  hard_drive_capacity: (s, p) => bySize(s, gb(p.specs.capacity || p.specs.storage || p.specs.hdd), withUnit, 'capacity'),
  memory_capacity: (s, p) => bySize(s, gb(p.specs.capacity || p.specs.ram), withUnit, 'capacity', 'ram'),
  capacity: (_, p) => [gb(p.specs.capacity) || undefined, 'capacity'],
  memory_type: (s, p) => [first(s, (p.specs.mem_type || /DDR\d?L?/i.exec(p.name)?.[0] || '').toLowerCase()), 'mem_type'],
  disk_type: (s, p) => {
    const out = /внешн/i.test(p.name) || p.specs.placement === 'external', ssd = /SSD|NVMe/i.test(p.name);
    return [first(s, !out && !ssd && /\bNAS\b|IronWolf|\bRed\b|N300/i.test(p.name) && 'nas', `${out ? 'external' : 'internal'}-${ssd ? 'ssd' : 'hdd'}`), 'placement'];
  },
  maximum_power: (s, p) => { const w = num(p.specs.psu_w || p.specs.power_w), k = first(s, `${w}-w`); return k ? [k, 'psu_w'] : [w > 0 ? first(s, 'other') : undefined]; },
  vram: (s, p) => { const n = gb(p.specs.vram); return n < 1 ? [first(s, 'under-1')] : bySize(s, n, plain, 'vram'); },
  gpu_brand: (s, p) => [first(s, /RTX|GTX|\bGT\b|NVIDIA|GeForce|Quadro/i.test(gpu(p)) ? 'nvidia' : /Radeon|\bRX\b/i.test(gpu(p)) ? 'amd' : /Arc|Iris|Intel/i.test(gpu(p)) ? 'intel'
    : p.specs.gpu === 'integrated' && (isAmd(p) ? 'amd' : isIntel(p) && 'intel'))],
  gpu_model: (_, p) => [p.specs.gpu && p.specs.gpu !== 'integrated' ? p.specs.gpu : p.specs.gpu_model, 'gpu', 'gpu_model'],
  type: (s, p) => [first(s, p.specs.screen ? 'all-in-one' : 'tower')],
  purpose: (_, p) => { const v = /gam/.test(p.path) || p.specs.gaming === 'gaming' ? 'gaming' : /office/.test(p.path) ? 'office' : /design/.test(p.path) ? 'design' : ''; return [v ? [v] : undefined, 'gaming']; },
  os: (s, p) => { const o = p.specs.os || ''; return [o && o !== 'no' ? first(s, /win/i.test(o) ? 'microsoft-windows' : /mac/i.test(o) ? 'macos' : /linux|ubuntu/i.test(o) ? 'linux' : /chrome/i.test(o) ? 'chrome-os' : /dos/i.test(o) ? 'dos' : 'other') : undefined]; },
  colour: (s, p) => [colour(s, p), 'color'],
  screen: (s, p) => {
    const n = num(p.specs.screen);
    if (!(n > 0)) return [undefined];
    if (s.type === 'number') return [n, 'screen'];
    const half = Math.round(n * 2) / 2, key = (x: number) => String(x).replace('.', '-');
    return [first(s, half < 18 ? 'under-18' : half > 50 ? 'over-50' : key(half), key(Math.round(n))), n === half ? 'screen' : ''];
  },
  fits_screen: (_, p) => { const n = num(p.specs.screen); return [n > 0 ? n : undefined, 'screen']; },
  resolution: (s, p) => {
    const w = pixels(p);
    if (!w) return [s.required ? first(s, p.specs.resolution && 'other') : undefined];
    return [first(s, w >= 7000 ? '8k' : w >= 3800 ? '4k' : w >= 2500 && !/2560×1080/.test(p.specs.resolution) ? '2k' : w >= 1900 && 'full-hd', w >= 1200 && w < 1900 && 'hd', 'other'), /×/.test(p.specs.resolution) ? '' : 'resolution'];
  },
  refresh: (s, p) => { const n = num(p.specs.hz); return !(n > 0) ? [undefined] : s.type === 'number' ? [n, 'hz'] : [first(s, `${n}-hz`, n <= 60 && '50-60-hz'), 'hz']; },
  screen_type: (s, p) => [/curved|изогнут/i.test(p.name) ? first(s, 'curved') : undefined],
  panel: (s, p) => [first(s, /QD-?OLED/i.test(p.name) ? 'qd-oled' : /QLED/i.test(p.name) ? 'qled' : /OLED/i.test(p.name) ? 'oled' : /NanoCell/i.test(p.name) && 'nanocell')],
  smart: (_, p) => [/smart|android|google tv|webos|tizen/i.test(p.name) ? true : undefined],
  smart_os: (s, p) => [first(s, /google tv/i.test(p.name) ? 'google-tv-android' : /android/i.test(p.name) ? 'android' : /webos/i.test(p.name) ? 'webos' : /tizen/i.test(p.name) && 'tizen')],
  printer_type: (s, p) => [first(s, /^laser/.test(printer(p)) ? 'laser' : /^ink/.test(printer(p)) ? 'inkjet' : /термо|thermal/i.test(p.name) ? 'thermal' : /матричн/i.test(p.name) && 'dot-matrix'), 'printer_type'],
  print_colour: (s, p) => [first(s, /^laserc|^ink/.test(printer(p)) ? 'colour' : /^laser/.test(printer(p)) && 'mono')],
  extras: (_, p) => [/3$/.test(printer(p)) ? ['scanner', 'copier'] : /4$/.test(printer(p)) ? ['scanner', 'copier', 'fax'] : undefined],
  connection: (s, p) => [first(s, p.specs.wireless === 'yes' ? 'wireless' : p.specs.wireless === 'no' && 'wired'), 'wireless'],
  keyboard_language: (_, p) => { const l = p.specs.layout || '', out = [/US|EN/i.test(l) && 'en', /RU/i.test(l) && 'ru', /ARM|HY/i.test(l) && 'hy', /Arab/i.test(l) && 'ar'].filter((x): x is string => !!x); return [out.length ? out : undefined, 'layout']; },
  anc: (_, p) => [/\bANC\b|noise.?cancel/i.test(p.name) ? true : undefined],
  esim: (_, p) => [/\be-?sim\b/i.test(p.name) ? true : p.specs.sims ? false : undefined], // the number of SIM cards is on the product card and the name says nothing about an eSIM
  sim_slots: (s, p) => [first(s, /\d/.exec(p.specs.sims || '')?.[0]), 'sims'],
  // "shop" = the store gives it; whether the maker stands behind it too we don't know
  warranty: (s, p) => [p.warranty === null ? undefined : first(s, p.warranty ? 'shop' : 'none'), p.warranty ? '' : '_warranty'],
};

/** Finer places than our categories have; only the product itself tells. */
const FINER: [string, (p: Source) => boolean, string][] = [
  ['headphones-wired', (p) => p.specs.wireless === 'yes', 'headphones-wireless'],
  ['phone-accessories-other', (p) => /^(беспроводное )?зарядное/i.test(p.name), 'phone-chargers'],
  ['phone-accessories-other', (p) => /^держатель/i.test(p.name), 'phone-holders'],
  ['printers', (p) => /^сканер/i.test(p.name), 'scanners'],
  ['ups', (p) => /^(сетевой фильтр|удлинитель|разветвитель)/i.test(p.name), 'computer-accessories-other'],
  ['computers', (p) => !p.specs.ram && /SODIMM|DIMM/i.test(p.name), 'computer-parts-other'], // a mini PC sold without memory: their "Computers" asks for memory and drive
];
export const placeOf = (slug: string, p: Source) => FINER.find(([from, is]) => from === slug && is(p))?.[2] ?? slug;

/** The Armenian name; too long for their title → the last parts inside the brackets go first. */
export function titleOf(p: Pick<Source, 'name' | 'nameHy'>): string {
  const s = clean(p.nameHy || p.name), m = /^(.*\()([^()]*)\)$/.exec(s);
  if (s.length <= TITLE) return s;
  const parts = m ? m[2].split(',') : [];
  while (m && parts.length > 1) { parts.pop(); const t = `${m[1]}${parts.join(',').trim()})`; if (t.length <= TITLE) return t; }
  return cut(s, TITLE);
}

/** Own short Armenian text. Not our site's description: it speaks about our site and delivery, and search engines dislike the same text twice. */
export function descriptionOf(p: Source): string {
  const brand = p.brand || '', type = typeOf(p.name, p.nameHy, brand), model = modelOf(p.name, brand) || clean(p.name);
  const facts = highlights(p.specs, 'hy', 8).filter((x) => /[^\d.,]/.test(x) && !/\d:1$/.test(x)).slice(0, 3).join(', '); // a bare "3" (ports) says nothing
  const text = [`${model} ${lower(type.t[1])}${facts ? `՝ ${facts}` : ''}։`, type.p[1]].filter(Boolean).join(' ');
  return `${text}\n\n${p.warranty ? `Նոր ապրանք է, երաշխիքը՝ ${p.warranty} ամիս։` : 'Նոր ապրանք է։'}`;
}

/** The whole item. `defs` = their specs of the category. */
export function itemOf(p: Source, categoryId: number, defs: OaSpec[]): Out {
  const specValues: Record<string, Value> = {}, said = new Set<string>(), missing: OaSpec[] = [];
  for (const s of defs) {
    const [v, ...rows] = VALUES[s.key]?.(s, p) ?? [undefined];
    if (v !== undefined && !(typeof v === 'number' && Number.isNaN(v))) { specValues[s.key] = v; rows.forEach((r) => said.add(r)); } else if (s.required) missing.push(s);
  }
  const free: { k: string; v: string }[] = [];
  const add = (k: string, v: string) => { if (k && v && free.length < SPEC_ROWS) free.push({ k: k.slice(0, 60), v: v.slice(0, 200) }); };
  if (p.brand && !said.has('_brand')) add('Ապրանքանիշ', p.brand);
  for (const k of SPEC_KEYS) {
    const v = p.specs[k];
    if (!v || said.has(k) || !SPECS[k] || !isShown(k, p.specs) || (k === 'gaming' && v === 'regular') || (k === 'cpu' && p.specs.cpu_model)) continue;
    add(SPECS[k].names[1], val(k, v, 'hy'));
  }
  if (p.warranty !== null && !said.has('_warranty')) free.splice(SPEC_ROWS - 2), add('Երաշխիքի ժամկետ', `${p.warranty} ամիս`);
  free.splice(SPEC_ROWS - 1); add('Ապրանքի կոդ', String(p.code)); // the code of the store: the staff find the product by it
  return {
    missing,
    body: {
      title: titleOf(p), categoryId, condition: 'new', description: descriptionOf(p), specs: free, specValues,
      startPrice: p.price, oldPrice: p.old && p.old > p.price ? p.old : null, stock: Math.max(0, Math.min(MAX_STOCK, p.stock)),
      pickupMethods: ['self_pickup'], paymentMethods: [...(p.cash ? ['cash'] : []), 'card', ...(p.credit ? ['installment'] : [])], saleHold: true, codeValidHours: CODE_HOURS,
    },
  };
}
