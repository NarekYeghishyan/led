/**
 * Which spec filters a category page shows when the admin has not set an own list ("Категории сайта" → Filters).
 * The lists follow the old led.am (owner, 2026-12-17: "filters as on led.am, in every section"): each category type has its
 * fields, in led.am's order; a subcategory without a line uses its nearest parent. Our extra specs (DPI, 80+, PoE…) still
 * come after them by the automatic rule: spec on ≥ 30 % of the products, ≥ 2 values. Brand and price are always shown.
 */
import { SPEC_KEYS, SPECS } from './specs';

const w = (s: string) => [...new Set(s.trim().split(/\s+/))]; // no repeats: lists are combined (laptops + LAPTOP)
const PC = 'cpu socket cores cpu_ghz chipset gpu_chip mem_type ram mhz storage hdd gpu_type gpu_series gpu gaming os psu_w drive lan color';
const LAPTOP = 'cpu cores cpu_ghz gpu_chip mem_type ram storage gpu_type gpu_series gpu panel gaming screen resolution touch hz os color';
const DRIVE = 'form iface capacity cache_mb rpm placement max_capacity usb';
const LISTS: Record<string, string[]> = Object.fromEntries(Object.entries({
  computers: PC,
  laptops: `screen bag_type material ${LAPTOP}`,
  'laptops/home': LAPTOP, 'laptops/office': LAPTOP, 'laptops/gaming': LAPTOP,
  'laptops/bags': 'screen bag_type material color',
  'laptops/stands-and-coolers': 'screen ports rgb color',
  'laptops/chargers': 'power_w color', 'laptops/power-adapters': 'power_w color', 'laptops/batteries': 'battery_mah color',
  'components/processors': 'cpu socket cores cpu_ghz cache_mb pack igpu',
  'components/motherboards': 'socket chipset mem_type proj_ports ram_slots m2_slots lan wifi',
  'components/cooling': 'cool_type cooler_for fan_mm fan_rpm cooler_socket tdp pwm rgb color',
  'components/memory-modules': 'form mem_type capacity mhz kit heatsink',
  'components/ssd-drives': 'form iface capacity placement pcie nand',
  'components/hard-drives': DRIVE,
  'components/optical-drives': 'conn drive placement color',
  'components/sound-cards': 'conn channels placement',
  'components/graphics-cards': 'gpu_chip gpu_series vram vram_type bus_bit proj_ports',
  'components/power-supplies': 'fan_mm psu_w cert atx_ver form',
  'components/cases': 'psu_w form psu window rgb color',
  'components/controllers': 'conn proj_ports placement ports usb',
  'peripherals/monitors': 'panel touch screen resolution contrast proj_ports response hz aspect hdr speakers color',
  'peripherals/tvs': 'conn screen resolution contrast',
  'peripherals/projectors-and-screens': 'matrix resolution proj_contrast lumens proj_ports',
  'peripherals/printers-and-scanners': 'conn wireless printer_type paper',
  'peripherals/ups-and-power': 'power_va ups_type outlets length battery chem',
  'peripherals/drawing-tablets': 'conn', 'peripherals/pos-equipment': 'conn wireless',
  'peripherals/tablets': 'cpu_ghz ram storage screen resolution os battery_mah sims color',
  'peripherals/smartphones': 'ram storage screen resolution battery_mah sims color',
  'peripherals/gadgets': 'screen color',
  'accessories/keyboards': 'conn wireless gaming mech layout rgb color',
  'accessories/mice': 'gaming conn wireless buttons dpi rgb color',
  'accessories/speakers': 'power_src conn wireless gaming sound_w channels color',
  'accessories/memory-cards-and-usb-drives': 'usb capacity card_type color',
  'accessories/headphones-and-mics': 'conn wireless gaming mic color',
  'accessories/card-readers-and-hubs': 'conn usb ports placement card_type proj_ports color',
  'accessories/controllers': 'conn wireless color',
  'accessories/webcams': 'conn resolution camera_mp',
  'accessories/external-enclosures': DRIVE,
  'accessories/cables-and-adapters': 'length conn color',
  'network-equipment': 'lan ports switch_type placement conn router_type wifi poe length color',
}).map(([k, v]) => [k, w(v)]));

/** led.am fields of a category path ("components/processors/socket-1700" → the list of "components/processors"); [] = none. */
export function ledFilters(path: string): string[] {
  for (let p = path; p; p = p.slice(0, Math.max(0, p.lastIndexOf('/')))) if (LISTS[p]) return LISTS[p];
  return [];
}

/** Automatic filter keys in display order: the led.am list first, then the other specs. */
export const autoOrder = (path: string) => { const l = ledFilters(path).filter((k) => SPECS[k]); return [...l, ...SPEC_KEYS.filter((k) => !l.includes(k))]; };

/**
 * Is an automatic filter worth showing? `have` = products with the spec, `total` = products, `values` = different values.
 * led.am fields: whenever they can split the list (2 values, or one value that only some products have).
 */
export function autoShow(path: string, key: string, have: number, total: number, values: number): boolean {
  if (!have) return false;
  if (ledFilters(path).includes(key)) return values >= 2 || have < total;
  return !SPECS[key]?.noFilter && have / total >= 0.3 && values >= 2;
}
