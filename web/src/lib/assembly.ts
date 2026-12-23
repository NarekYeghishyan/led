/**
 * PC configurator data (/assembly): for each row the in-stock products of its site category (GET /api/shop/products) with all their
 * specs (by-ids?full=1; the list cards carry only 5). What is read from them and how parts are checked: lib/compat.ts.
 * `ok` drops accessories that share the category (M.2 heatsinks, monitor arms, UPS batteries) and drives a PC can't use (external, SAS).
 */
import { getByCodes, getProducts, type ProductCard } from './api';
import { toPart, type Part, type ListKey } from './compat';

const ROWS: Record<ListKey, { cat: string; ok?: (n: string) => boolean }> = {
  mb: { cat: 'components/motherboards' }, cpu: { cat: 'components/processors', ok: (n) => /^Процессор/i.test(n) },
  cool: { cat: 'components/cooling/universal-cpu-coolers' }, ram: { cat: 'components/memory-modules/for-pc', ok: (n) => /DDR[345]/.test(n) },
  ssd: { cat: 'components/ssd-drives', ok: (n) => /^Накопитель/i.test(n) && !/внешний/i.test(n) },
  hdd: { cat: 'components/hard-drives/pc-sata-35', ok: (n) => !/\bSAS\b/.test(n) },
  gpu: { cat: 'components/graphics-cards' }, odd: { cat: 'components/optical-drives/for-pc' },
  case: { cat: 'components/cases', ok: (n) => /^Корпус/i.test(n) }, psu: { cat: 'components/power-supplies/atx' },
  mon: { cat: 'peripherals/monitors', ok: (n) => /^Монитор/i.test(n) }, kb: { cat: 'accessories/keyboards' },
  mouse: { cat: 'accessories/mice', ok: (n) => /^(Мыш|Mouse)/i.test(n) && !/Коврик|pad\b/i.test(n) }, head: { cat: 'accessories/headphones-and-mics/headphones' },
  cam: { cat: 'accessories/webcams' }, ups: { cat: 'peripherals/ups-and-power', ok: (n) => /ИБП|UPS/i.test(n) && !/^Аккумулятор/i.test(n) },
};

/** rows whose checks need the full spec list */
const FULL: ListKey[] = ['mb', 'cpu', 'cool', 'ram', 'ssd', 'gpu', 'psu', 'case', 'mon'];
/** Russian name for the name rules (HY pages swap `name` to Armenian, see swapHy) */
const rn = (p: ProductCard) => (p as ProductCard & { nameRu?: string }).nameRu || p.name;

async function row(k: ListKey): Promise<Part[]> {
  const r = ROWS[k];
  const all = await getProducts({ cat: r.cat, sort: 'cheap', limit: 100 }).then((x) => x.items).catch(() => [] as ProductCard[]);
  const items = all.filter((p) => !r.ok || r.ok(rn(p)));
  const full = new Map<number, ProductCard>();
  if (items.length && FULL.includes(k)) {
    for (const p of await getByCodes(items.map((p) => p.code), true).then((x) => x.items).catch(() => [] as ProductCard[])) full.set(p.code, p);
  }
  return items.map((p) => {
    const specs = full.get(p.code)?.specs || p.specs || [];
    return toPart(k, { code: p.code, name: p.name, slug: p.slug, price: p.price, image: p.image, section: p.section, st: p.stock?.qty }, rn(p), (key) => specs.find((s) => s.k === key)?.v, specs.some((s) => s.k === 'cooler_socket' && s.sure));
  });
}

export async function getAssembly(): Promise<Record<ListKey, Part[]>> {
  const keys = Object.keys(ROWS) as ListKey[];
  const lists = await Promise.all(keys.map(row));
  return Object.fromEntries(keys.map((k, i) => [k, lists[i]])) as Record<ListKey, Part[]>;
}
