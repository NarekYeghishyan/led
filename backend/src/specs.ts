/**
 * Product specs read from the Access product name (plan step 2). The store's names follow one pattern:
 *   "<type> [capacity/size] <brand> <model> (<spec>, <spec>, …)"   e.g.
 *   Ноутбук Dell XPS 13 … 13.4" (3K IPS Touch, Core 5 320, 8GB, 512GB SSD, Intel Xe3 Graphics, Sky, Win 11)
 *   Модуль памяти DIMM 16GB DDR5 Crucial CT16G56C46U5 (5600MHz)
 * No AI and no outside service: a pure function, cached per name. Specs the admin enters later (step 8) win over these.
 *
 * Every spec key is defined once in SPECS (labels [ru, hy, en], product-page group, sort). Values are language-neutral
 * (numbers with units, model names); yes/no values are the tokens 'yes'/'no' and translated by the site (YES_NO).
 */
import { specEditsOf } from './spec-edits';

/** Group key: one of the 8 built-in groups below, or an own group added in the admin ("Характеристики" → Группы). */
export type SpecGroup = string;
export interface GroupDef { k: string; names: [string, string, string]; icon: string }
/** Built-in product-page groups (order = order of blocks on the product page). */
const BUILTIN_GROUPS: GroupDef[] = [
  { k: 'main', names: ['Основные', 'Հիմնական', 'General'], icon: 'doc' },
  { k: 'cpu', names: ['Процессор', 'Պրոցեսոր', 'Processor'], icon: 'cpu' },
  { k: 'display', names: ['Экран', 'Էկրան', 'Display'], icon: 'monitor' },
  { k: 'memory', names: ['Память и накопитель', 'Հիշողություն և կուտակիչ', 'Memory and storage'], icon: 'spark' },
  { k: 'graphics', names: ['Графика', 'Գրաֆիկա', 'Graphics'], icon: 'monitor' },
  { k: 'ports', names: ['Связь и разъёмы', 'Կապ և միակցիչներ', 'Connectivity'], icon: 'wifi' },
  { k: 'power', names: ['Питание', 'Սնուցում', 'Power'], icon: 'ups' },
  { k: 'body', names: ['Корпус и прочее', 'Իրան և այլն', 'Body and other'], icon: 'tool' },
];
export const isBuiltinGroup = (k: string) => BUILTIN_GROUPS.some((g) => g.k === k);
export const builtinGroup = (k: string) => BUILTIN_GROUPS.find((g) => g.k === k);
/** Current groups in order (rebuilt in place by applySpecConfig). */
export const SPEC_GROUPS: GroupDef[] = BUILTIN_GROUPS.map((g) => ({ ...g, names: [...g.names] as GroupDef['names'] }));
export interface SpecDef { names: [string, string, string]; group: SpecGroup; num?: boolean; noFilter?: boolean }

/** Order here = order of filters and of rows on the product page. */
export const SPECS: Record<string, SpecDef> = {
  cpu: { names: ['Процессор', 'Պրոցեսոր', 'Processor'], group: 'cpu' },
  cpu_model: { names: ['Модель процессора', 'Պրոցեսորի մոդել', 'CPU model'], group: 'cpu', noFilter: true },
  socket: { names: ['Сокет', 'Սոկետ', 'Socket'], group: 'cpu' },
  chipset: { names: ['Чипсет', 'Չիպսեթ', 'Chipset'], group: 'cpu' },
  cpu_ghz: { names: ['Частота', 'Հաճախականություն', 'Clock'], group: 'cpu', num: true },
  cache_mb: { names: ['Кэш', 'Քեշ', 'Cache'], group: 'cpu', num: true },
  pack: { names: ['Комплектация', 'Կոմպլեկտացիա', 'Packaging'], group: 'cpu' },
  igpu: { names: ['Встроенная графика', 'Ներկառուցված գրաֆիկա', 'Integrated graphics'], group: 'cpu' },
  bus_gts: { names: ['Шина', 'Անվադող', 'Bus'], group: 'cpu', noFilter: true },
  cooler_socket: { names: ['Совместимость с сокетами', 'Սոկետների համատեղելիություն', 'Socket support'], group: 'cpu' },
  tdp: { names: ['Отвод тепла (TDP)', 'Ջերմահեռացում (TDP)', 'Heat dissipation (TDP)'], group: 'cpu', num: true },
  screen: { names: ['Диагональ', 'Անկյունագիծ', 'Screen size'], group: 'display', num: true },
  resolution: { names: ['Разрешение', 'Լուծաչափ', 'Resolution'], group: 'display' },
  panel: { names: ['Матрица', 'Մատրիցա', 'Panel'], group: 'display' },
  hz: { names: ['Частота обновления', 'Թարմացման հաճախականություն', 'Refresh rate'], group: 'display', num: true },
  response: { names: ['Время отклика', 'Արձագանքման ժամանակ', 'Response time'], group: 'display', num: true },
  touch: { names: ['Сенсорный экран', 'Սենսորային էկրան', 'Touch screen'], group: 'display' },
  aspect: { names: ['Соотношение сторон', 'Կողմերի հարաբերակցություն', 'Aspect ratio'], group: 'display' },
  contrast: { names: ['Контрастность', 'Կոնտրաստ', 'Contrast'], group: 'display', noFilter: true },
  hdr: { names: ['HDR', 'HDR', 'HDR'], group: 'display' },
  speakers: { names: ['Встроенные динамики', 'Ներկառուցված բարձրախոսներ', 'Built-in speakers'], group: 'display' },
  ram: { names: ['Оперативная память', 'Օպերատիվ հիշողություն', 'Memory (RAM)'], group: 'memory', num: true },
  capacity: { names: ['Объём', 'Ծավալ', 'Capacity'], group: 'memory', num: true },
  mem_type: { names: ['Тип памяти', 'Հիշողության տեսակ', 'Memory type'], group: 'memory' },
  mhz: { names: ['Частота памяти', 'Հիշողության հաճախականություն', 'Memory speed'], group: 'memory', num: true },
  kit: { names: ['Комплект модулей', 'Մոդուլների հավաքածու', 'Kit'], group: 'memory' },
  ram_slots: { names: ['Слоты памяти', 'Հիշողության սլոտներ', 'Memory slots'], group: 'memory', num: true },
  m2_slots: { names: ['Слоты M.2', 'M.2 սլոտներ', 'M.2 slots'], group: 'memory', num: true },
  max_capacity: { names: ['Макс. объём диска', 'Սկավառակի առավ. ծավալ', 'Max drive capacity'], group: 'memory', num: true },
  storage: { names: ['Накопитель', 'Կուտակիչ', 'Storage'], group: 'memory', num: true },
  storage_type: { names: ['Тип накопителя', 'Կուտակիչի տեսակ', 'Storage type'], group: 'memory' },
  form: { names: ['Форм-фактор', 'Ձևաչափ', 'Form factor'], group: 'body' },
  iface: { names: ['Интерфейс', 'Ինտերֆեյս', 'Interface'], group: 'ports' },
  pcie: { names: ['Шина PCIe', 'PCIe ինտերֆեյս', 'PCIe bus'], group: 'ports' },
  m2_size: { names: ['Типоразмер M.2', 'M.2 չափս', 'M.2 size'], group: 'body' },
  rpm: { names: ['Скорость вращения', 'Պտտման արագություն', 'Spindle speed'], group: 'memory', num: true },
  nand: { names: ['Тип флеш-памяти', 'Ֆլեշ հիշողության տեսակ', 'Flash type'], group: 'memory' },
  read_mb: { names: ['Скорость чтения', 'Ընթերցման արագություն', 'Read speed'], group: 'memory', num: true, noFilter: true },
  write_mb: { names: ['Скорость записи', 'Գրառման արագություն', 'Write speed'], group: 'memory', num: true, noFilter: true },
  gpu: { names: ['Видеокарта', 'Վիդեոքարտ', 'Graphics'], group: 'graphics' },
  gpu_model: { names: ['Модель графики', 'Գրաֆիկայի մոդել', 'Graphics model'], group: 'graphics', noFilter: true },
  vram: { names: ['Видеопамять', 'Վիդեոհիշողություն', 'Video memory'], group: 'graphics', num: true },
  vram_type: { names: ['Тип видеопамяти', 'Վիդեոհիշողության տեսակ', 'Video memory type'], group: 'graphics' },
  bus_bit: { names: ['Шина памяти', 'Հիշողության անվադող', 'Memory bus'], group: 'graphics', num: true },
  video_out: { names: ['Видеовыходы', 'Վիդեոելքեր', 'Video outputs'], group: 'ports', noFilter: true },
  os: { names: ['Операционная система', 'Օպերացիոն համակարգ', 'Operating system'], group: 'main' },
  power_w: { names: ['Мощность', 'Հզորություն', 'Power'], group: 'power', num: true },
  gaming: { names: ['Обычный/игровой', 'Սովորական/խաղային', 'Regular/gaming'], group: 'main' },
  mic: { names: ['Тип наушников', 'Ականջակալների տեսակ', 'Headphone type'], group: 'main' },
  power_src: { names: ['Тип питания', 'Սնուցման տեսակ', 'Power source'], group: 'power' },
  cool_type: { names: ['Тип охлаждения', 'Հովացման տեսակ', 'Cooling type'], group: 'main' },
  cooler_for: { names: ['Тип кулера', 'Հովացուցիչի տեսակ', 'Cooler type'], group: 'main' },
  fan_rpm: { names: ['Скорость вращения', 'Պտտման արագություն', 'Fan speed'], group: 'main', num: true },
  matrix: { names: ['Тип матрицы', 'Մատրիցայի տեսակ', 'Projection technology'], group: 'display' },
  proj_contrast: { names: ['Контрастность', 'Կոնտրաստ', 'Contrast'], group: 'display', num: true },
  lumens: { names: ['Яркость', 'Պայծառություն', 'Brightness'], group: 'display', num: true },
  proj_ports: { names: ['Тип портов', 'Պորտերի տեսակ', 'Port types'], group: 'ports' },
  drive: { names: ['Тип привода', 'Սկավառակակրի տեսակ', 'Drive type'], group: 'main' },
  placement: { names: ['Внутренний/внешний', 'Ներքին/արտաքին', 'Internal/external'], group: 'main' },
  card_type: { names: ['Тип карты памяти', 'Հիշողության քարտի տեսակ', 'Memory card type'], group: 'memory' },
  tws: { names: ['TWS (пара колонок)', 'TWS (զույգ բարձրախոս)', 'TWS pairing'], group: 'main' },
  fm: { names: ['FM-радио', 'FM ռադիո', 'FM radio'], group: 'main' },
  remote: { names: ['Пульт ДУ', 'Հեռակառավարման վահանակ', 'Remote control'], group: 'main' },
  card_slot: { names: ['Слот microSD', 'microSD սլոտ', 'microSD slot'], group: 'ports' },
  hdmi: { names: ['HDMI', 'HDMI', 'HDMI'], group: 'ports' },
  optical: { names: ['Оптический вход', 'Օպտիկական մուտք', 'Optical input'], group: 'ports' },
  display: { names: ['Дисплей', 'Էկրան', 'Display'], group: 'main' },
  sound_w: { names: ['Мощность звука', 'Ձայնի հզորություն', 'Sound output'], group: 'main', num: true },
  psu_w: { names: ['Мощность блока питания', 'Սնուցման բլոկի հզորություն', 'PSU power'], group: 'power', num: true },
  poe_w: { names: ['Бюджет PoE', 'PoE բյուջե', 'PoE budget'], group: 'power', num: true },
  battery_mah: { names: ['Ёмкость аккумулятора', 'Մարտկոցի տարողություն', 'Battery capacity'], group: 'power', num: true },
  power_va: { names: ['Мощность (ВА)', 'Հզորություն (ՎԱ)', 'Power (VA)'], group: 'power', num: true },
  cert: { names: ['Сертификат 80+', '80+ սերտիֆիկատ', '80+ certificate'], group: 'power' },
  atx_ver: { names: ['Стандарт ATX', 'ATX ստանդարտ', 'ATX standard'], group: 'power' },
  outlets: { names: ['Розетки', 'Վարդակներ', 'Outlets'], group: 'power', num: true },
  battery: { names: ['Типоразмер', 'Չափս', 'Size'], group: 'power' },
  chem: { names: ['Тип батарейки', 'Մարտկոցի տեսակ', 'Battery type'], group: 'power' },
  channels: { names: ['Количество колонок', 'Բարձրախոսների քանակ', 'Speaker channels'], group: 'main' },
  ports: { names: ['Порты', 'Պորտեր', 'Ports'], group: 'ports', num: true },
  lan: { names: ['Скорость сети', 'Ցանցի արագություն', 'Network speed'], group: 'ports' },
  poe: { names: ['PoE', 'PoE', 'PoE'], group: 'ports' },
  wifi: { names: ['Wi-Fi', 'Wi-Fi', 'Wi-Fi'], group: 'ports' },
  wireless: { names: ['Проводной/беспроводной', 'Լարով/անլար', 'Wired/wireless'], group: 'ports' },
  usb: { names: ['USB', 'USB', 'USB'], group: 'ports' },
  front_usb: { names: ['USB на передней панели', 'USB առջևի վահանակին', 'Front USB'], group: 'ports', noFilter: true },
  conn: { names: ['Интерфейс подключения', 'Միացման ինտերֆեյս', 'Connection interface'], group: 'ports' },
  buttons: { names: ['Кнопки', 'Կոճակներ', 'Buttons'], group: 'main', num: true },
  layout: { names: ['Раскладка', 'Դասավորություն', 'Layout'], group: 'main' },
  mech: { names: ['Механическая', 'Մեխանիկական', 'Mechanical'], group: 'main' },
  dpi: { names: ['Разрешение сенсора', 'Սենսորի լուծաչափ', 'Sensor DPI'], group: 'main', num: true },
  length: { names: ['Длина', 'Երկարություն', 'Length'], group: 'body', num: true },
  psu: { names: ['Блок питания', 'Սնուցման բլոկ', 'Power supply'], group: 'body' },
  window: { names: ['Боковое окно', 'Կողային պատուհան', 'Side window'], group: 'body' },
  fan_mm: { names: ['Размер вентилятора', 'Օդափոխիչի չափս', 'Fan size'], group: 'body', num: true },
  pwm: { names: ['PWM-управление', 'PWM կառավարում', 'PWM control'], group: 'body' },
  heatsink: { names: ['Радиатор', 'Ռադիատոր', 'Heatsink'], group: 'body' },
  material: { names: ['Материал', 'Նյութ', 'Material'], group: 'body', noFilter: true },
  rgb: { names: ['Подсветка', 'Լուսավորություն', 'Lighting'], group: 'body' },
  color: { names: ['Цвет', 'Գույն', 'Colour'], group: 'body' },
};
export const SPEC_KEYS = Object.keys(SPECS);
/** Built-in definitions as written above; the admin page "Характеристики" (spec-config.ts) adds keys / overrides labels on top. */
const BUILTIN: Record<string, SpecDef> = Object.fromEntries(Object.entries(SPECS).map(([k, d]) => [k, { ...d, names: [...d.names] as SpecDef['names'] }]));
const BUILTIN_KEYS = [...SPEC_KEYS];
export const isBuiltinSpec = (k: string) => !!BUILTIN[k];
export const builtinSpec = (k: string) => BUILTIN[k];
/** Value options per key typed in the admin (shown as suggestions in the product card). */
export const SPEC_OPTIONS: Record<string, string[]> = {};
export interface SpecConfig {
  custom?: Record<string, SpecDef>;
  over?: Record<string, { names?: SpecDef['names']; noFilter?: boolean; group?: string }>;
  options?: Record<string, string[]>;
  /** Group order + names/icons: built-in groups (overrides) and own groups. Missing built-ins are appended. */
  groups?: GroupDef[];
}
/** Rebuilds SPECS / SPEC_KEYS in place (other modules hold references to them). Custom keys go after their group's last key. */
export function applySpecConfig(cfg: SpecConfig) {
  const gl: GroupDef[] = [];
  for (const g of cfg.groups || []) if (g?.k && !gl.some((x) => x.k === g.k)) gl.push({ k: g.k, names: [...g.names] as GroupDef['names'], icon: g.icon || builtinGroup(g.k)?.icon || 'doc' });
  for (const g of BUILTIN_GROUPS) if (!gl.some((x) => x.k === g.k)) gl.push({ ...g, names: [...g.names] as GroupDef['names'] });
  SPEC_GROUPS.splice(0, SPEC_GROUPS.length, ...gl);
  const okGroup = (g?: string) => !!g && gl.some((x) => x.k === g);
  for (const k of Object.keys(SPECS)) delete SPECS[k];
  const order = [...BUILTIN_KEYS];
  for (const [k, d] of Object.entries(cfg.custom || {})) {
    if (BUILTIN[k]) continue;
    let at = -1;
    order.forEach((x, i) => { if ((BUILTIN[x] || cfg.custom?.[x])?.group === d.group) at = i; });
    order.splice(at < 0 ? order.length : at + 1, 0, k);
  }
  for (const k of order) {
    const d = BUILTIN[k] || cfg.custom![k];
    const o = cfg.over?.[k];
    SPECS[k] = { ...d, names: (o?.names || d.names) as SpecDef['names'], ...(o?.noFilter !== undefined ? { noFilter: o.noFilter } : {}) };
    if (okGroup(o?.group)) SPECS[k].group = o!.group!;
    if (!okGroup(SPECS[k].group)) SPECS[k].group = BUILTIN[k]?.group || 'main'; // own group deleted → back
  }
  SPEC_KEYS.splice(0, SPEC_KEYS.length, ...order);
  for (const k of Object.keys(SPEC_OPTIONS)) delete SPEC_OPTIONS[k];
  for (const [k, v] of Object.entries(cfg.options || {})) if (SPECS[k] && v?.length) SPEC_OPTIONS[k] = v;
}
export type Specs = Record<string, string>;

/** Display order for numbers: "512 GB" < "1 TB". Used to sort filter values. */
export function specNum(key: string, v: string): number {
  if (v.startsWith('<')) return 0;
  const m = /([\d.]+)\s*(TB|GB|MB|GHz|MHz|Hz|ms|W|VA|mm|m|″|rpm|DPI|bit)?/i.exec(v);
  if (!m) return NaN;
  const n = Number(m[1]);
  return /^TB$/i.test(m[2] || '') ? n * 1024 : n;
}

/**
 * Filter values of a spec (led.am groups): the product page shows the exact value ("100 W"), the category filter a range
 * ("50-100 W"); "USB / Bluetooth" counts under both. Ranges include their upper end.
 */
const RANGES: Record<string, { steps: [number, string][]; over: string }> = {
  sound_w: { steps: [[10, '1-10 W'], [20, '10-20 W'], [30, '20-30 W'], [50, '30-50 W'], [100, '50-100 W']], over: '>100 W' },
  lumens: { steps: [[1000, '1-1000 lm'], [3000, '1001-3000 lm']], over: '>3000 lm' },
  proj_contrast: { steps: [[9999, '<10000:1'], [15000, '10000-15000:1'], [25000, '15001-25000:1']], over: '>25000:1' },
};
const MULTI = new Set(['conn', 'proj_ports']);
export function facetValues(key: string, v: string | undefined): string[] {
  if (!v) return [];
  if (MULTI.has(key)) return v.split(' / ');
  const r = RANGES[key], n = r ? Number(/[\d.]+/.exec(v)?.[0]) : NaN;
  return r && Number.isFinite(n) ? [r.steps.find(([top]) => n <= top)?.[1] ?? r.over] : [v];
}
/** Does the product's value match the chosen filter values? Exact values work too (old links, e.g. ?sound_w=6 W). */
export const facetMatch = (key: string, v: string | undefined, want: Set<string>) => !!v && (want.has(v) || facetValues(key, v).some((x) => want.has(x)));

const COLORS = ['Black', 'White', 'Silver', 'Gray', 'Grey', 'Blue', 'Red', 'Green', 'Pink', 'Gold', 'Purple', 'Yellow', 'Orange',
  'Graphite', 'Beige', 'Brown'];
const KINDS: [RegExp, string][] = [
  [/^Ноутбук/i, 'laptop'], [/^Моноблок|^Компьютер/i, 'pc'], [/^Монитор/i, 'monitor'], [/^Модуль памяти/i, 'ram'],
  [/^Процессор/i, 'cpu'], [/^Мат\.? ?плата|^Материнская/i, 'board'], [/^Блок питания/i, 'psu'], [/^Накопитель/i, 'ssd'],
  [/^Жесткий диск внешний корпус/i, 'enclosure'], [/^Жесткий диск/i, 'hdd'], [/^Флешка|^Карта памяти/i, 'flash'],
  [/^Видеокарта/i, 'gpu'], [/^Коммуникатор USB|^Карт-ридер|^Док-станция/i, 'hub'], [/^Коммуникатор/i, 'switch'],
  [/^Источник питания|^Внешний аккумулятор|^Power\s?bank/i, 'powerbank'], [/^ИБП|^Источник/i, 'ups'],
  [/^(Автоматический\s+)?Стабилизатор/i, 'stabilizer'], [/^Зарядное устройство/i, 'charger'], [/^Кулер/i, 'cooler'], [/^Колонк|^Акустическ|^Саундбар/i, 'speakers'], [/^Наушники|^Гарнитура/i, 'headset'],
  [/^Сетевая карта/i, 'netcard'], [/^Точка доступа|^Роутер|^Маршрутизатор/i, 'router'], [/^Сетевой фильтр|^Удлинитель сетевой/i, 'surge'],
  [/^Веб-?камера/i, 'webcam'], [/^Микрофон/i, 'mic'], [/^Проектор/i, 'projector'], [/^Дисковод/i, 'drive'], [/^Коврик/i, 'pad'], [/^Джойстик/i, 'joystick'], [/^Батарейк|^Аккумулятор AA/i, 'battery'], [/^Мышь/i, 'mouse'], [/^Клавиатура/i, 'keyboard'], [/^Корпус/i, 'case'], [/^Кабель|^Удлинитель|^Переходник|^Адаптер/i, 'cable'],
];

const kindOf = (name: string) => KINDS.find(([re]) => re.test(name))?.[1] ?? null;
const gbOf = (n: string, unit: string) => `${Number(n)} ${unit.toUpperCase()}`;

/** Parse one product name. Never throws; unknown names give {}. */
export function parseSpecs(name: string): Specs {
  const s: Specs = {};
  const kind = kindOf(name);
  const m = /^(.*?)\s*\((.*)\)?\s*$/.exec(name);
  const head = m ? m[1] : name;
  const parts = (m ? m[2].replace(/\)\s*$/, '') : '').split(/\s*,\s*/).filter(Boolean);
  const all = name;

  // ---- display
  const inch = /(\d{2}(?:\.\d)?)\s*(?:"|″|''|”|inch)/i.exec(all);
  if (inch && ['laptop', 'monitor', 'pc'].includes(kind || '')) s.screen = `${Number(inch[1])}″`;
  if (kind === 'laptop' || kind === 'monitor' || kind === 'pc') {
    const res = /\b(\d{3,4})\s*x\s*(\d{3,4})\b/.exec(all);
    const tag = /\b(4K|UHD|QHD\+?|2\.5K|2K|3K|WQXGA|WUXGA|FHD\+?|HD\+?)\b/i.exec(all);
    if (tag) s.resolution = tag[1].toUpperCase();
    if (res) s.resolution = `${s.resolution ? `${s.resolution} ` : ''}${res[1]}×${res[2]}`;
    const panel = /\b(OLED|Mini[- ]?LED|IPS|VA|TN)\b/i.exec(all);
    if (panel) s.panel = panel[1].toUpperCase().replace(/MINI[- ]?LED/, 'Mini-LED');
    const hz = /\b(\d{2,3})\s?Hz\b/i.exec(all);
    if (hz) s.hz = `${hz[1]} Hz`;
    const ms = /\b(\d(?:\.\d)?)\s?ms\b/i.exec(all);
    if (ms && kind === 'monitor') s.response = `${ms[1]} ms`;
    if (kind === 'laptop') s.touch = /\btouch\b/i.test(all) ? 'yes' : 'no';
  }

  // ---- CPU
  const cpu = /\b(Core\s+Ultra\s+\d|Core\s+i[3579]|Core\s+\d|Ryzen\s+AI\s+\d|Ryzen\s+\d|Ryzen\s+Threadripper|Celeron|Pentium(?:\s+Gold)?|Athlon|Xeon|Snapdragon\s+X\w*|Apple\s+M\d|Intel\s+(?:Core\s+\d\s+)?N\d{3})/i.exec(all);
  if (cpu && ['laptop', 'pc', 'cpu'].includes(kind || '')) {
    s.cpu = cpu[1].replace(/\s+/g, ' ').replace(/^intel (core \d )?n\d+/i, 'Intel N').replace(/^(\w)/, (c) => c.toUpperCase());
    const model = new RegExp(`${cpu[1].replace(/\s+/g, '\\s+')}[\\s-]*([A-Z]?\\d{2,5}[A-Z]{0,3})`, 'i').exec(all);
    if (model) s.cpu_model = `${s.cpu} ${model[1].toUpperCase()}`;
  }
  if (kind === 'cpu' || kind === 'board' || kind === 'laptop' || kind === 'pc') {
    const sock = /\b(?:S-?|LGA\s?)(1151v2|1151|1200|1700|1851|2066|775|1150|1155)\b|\b(AM[345]|sTRX4|TR4|FM2\+?)\b/i.exec(all);
    if (sock && kind !== 'laptop' && kind !== 'pc') s.socket = sock[1] ? `LGA${sock[1]}` : sock[2].toUpperCase();
    const chip = /\b([ABHXZQ]\d{3}[EM]?)\b/.exec(m ? m[2] : '');
    if (chip && kind === 'board') s.chipset = chip[1];
    const ghz = /\b(\d(?:\.\d+)?)\s?GHz\b/i.exec(all);
    if (ghz && kind === 'cpu') s.cpu_ghz = `${ghz[1]} GHz`;
    const cache = /\b(\d{1,3})\s?Mb\b/.exec(all);
    if (cache && kind === 'cpu') s.cache_mb = `${cache[1]} MB`;
    if (kind === 'cpu') { if (/\bBOX\b/.test(all)) s.pack = 'BOX'; else if (/\bTRAY\b/.test(all)) s.pack = 'TRAY'; }
  }

  // ---- memory / storage
  const ddr = /(?:^|[^A-Z])(?:LP)?(DDR\d)\b/i.exec(all);
  if (ddr && ['ram', 'board', 'laptop', 'pc'].includes(kind || '')) s.mem_type = ddr[1].toUpperCase();
  if (kind === 'laptop' || kind === 'pc') {
    for (const p of parts) {
      const cap = /^(\d{1,4})\s?(GB|TB)\b(.*)$/i.exec(p);
      if (!cap) continue;
      const rest = cap[3];
      if (/SSD|HDD|eMMC|NVMe/i.test(rest)) { s.storage = gbOf(cap[1], cap[2]); s.storage_type = /HDD/i.test(rest) ? 'HDD' : /eMMC/i.test(rest) ? 'eMMC' : 'SSD'; }
      else if (!s.ram) s.ram = gbOf(cap[1], cap[2]);
    }
    if (!s.ram) { const r = /\b(\d{1,3})\s?GB\s+RAM\b/i.exec(all); if (r) s.ram = `${r[1]} GB`; }
    if (!s.storage) { const r = /\b(\d{2,4})\s?(GB|TB)\s+(SSD|HDD)\b/i.exec(all); if (r) { s.storage = gbOf(r[1], r[2]); s.storage_type = r[3].toUpperCase(); } }
  }
  if (['ram', 'ssd', 'hdd', 'flash'].includes(kind || '')) {
    const cap = /\b(\d{1,4})\s?(GB|TB)\b/i.exec(head);
    if (cap) s.capacity = gbOf(cap[1], cap[2]);
    const mhz = /\b(\d{3,4})\s?MHz\b/i.exec(all);
    if (mhz && kind === 'ram') s.mhz = `${mhz[1]} MHz`;
    if (kind === 'ram') s.form = /SO-?DIMM/i.test(all) ? 'SO-DIMM' : 'DIMM';
  }
  if (kind === 'ssd' || kind === 'hdd' || kind === 'enclosure') {
    const ff = /\b(M\.2|2\.5"|3\.5"|mSATA)/i.exec(all);
    if (ff) s.form = ff[1].replace('"', '″');
    const ifc = /\b(NVMe|SATA\s?III|SATA3|SATA|SAS|USB[ -]?\d(?:\.\d)?|USB-?C)/i.exec(all);
    if (ifc && kind !== 'enclosure') s.iface = /NVMe/i.test(ifc[1]) ? 'NVMe' : /SAS/i.test(ifc[1]) ? 'SAS' : /USB/i.test(ifc[1]) ? 'USB' : 'SATA';
    else if (kind === 'ssd' && /PCI-?E/i.test(all)) s.iface = 'NVMe';
    const rpm = /\b(\d{4,5})\s?rpm\b/i.exec(all);
    if (rpm) s.rpm = `${rpm[1]} rpm`;
  }
  if (kind === 'ssd') {
    // "M.2 2280 PCI-E 4.0, Reading 7100 MB/s, Writing 6000 Mb/s" · "2.5", SATA3, TLC 3D, 550/500Mbps" · "1000Mbps, USB-C"
    const m2 = /M\.2\s*(22\d{2})\b/i.exec(all);
    if (m2) s.m2_size = m2[1];
    const ver = /PCI-?E\s*(?:Gen\s*)?(\d)\.0/i.exec(all), lanes = /PCI-?E\s*x\s*(\d)\b/i.exec(all);
    if (ver) s.pcie = `PCIe ${ver[1]}.0`; else if (lanes) s.pcie = `PCIe x${lanes[1]}`;
    const rd = /Reading\s*(\d{3,5})\s*MB(?:ps|\/s)/i.exec(all), wr = /Writing\s*(\d{3,5})\s*MB(?:ps|\/s)/i.exec(all);
    const pair = /\b(\d{3,5})\s*\/\s*(\d{3,5})\s*MB(?:ps|\/s)/i.exec(all), one = /(?:^|[\s(,])(\d{3,5})\s*MB(?:ps|\/s)/i.exec(all);
    const r = rd?.[1] ?? pair?.[1] ?? one?.[1], w = wr?.[1] ?? pair?.[2];
    if (r) s.read_mb = `${r} MB/s`;
    if (w) s.write_mb = `${w} MB/s`;
    const nand = /\b(TLC|QLC|MLC|SLC)\s*3D\b|\b3D\s*(TLC|QLC|MLC|SLC|NAND)\b|(?:^|[\s(,])3D(?=\s*[,)]|$)/i.exec(all);
    if (nand) { const t = (nand[1] || nand[2] || 'NAND').toUpperCase(); s.nand = `3D ${t}`; }
  }

  // ---- graphics, OS
  if (kind === 'laptop' || kind === 'pc') {
    const gpu = /\b((?:GeForce\s+)?RTX\s?\d{4}(?:\s?Ti)?|(?:GeForce\s+)?GTX\s?\d{3,4}|Radeon\s+RX\s?\d{4}\w*|Arc\s+[AB]\d{3}\w*)\b/i.exec(all);
    if (gpu) s.gpu = gpu[1].replace(/GeForce\s+/i, '').replace(/\s+/g, ' ').toUpperCase().replace('RADEON', 'Radeon').replace('ARC', 'Arc');
    else if (kind === 'laptop') {
      s.gpu = 'integrated';
      const name = parts.find((p) => /\b(Graphics|Radeon|Arc|Iris|UHD|Adreno)\b/i.test(p));
      if (name) s.gpu_model = name;
    }
    const os = /\b(Win(?:dows)?\s?1[01](?:\s?(?:Pro|Home))?|Free\s?DOS|DOS|No\s?OS|Linux|Chrome\s?OS|macOS)\b/i.exec(all);
    s.os = os ? (/^win/i.test(os[1]) ? `Windows ${/1[01]/.exec(os[1])![0]}${/pro/i.test(os[1]) ? ' Pro' : ''}` : /dos|no\s?os/i.test(os[1]) ? 'no' : os[1]) : (kind === 'laptop' ? 'no' : '');
    if (!s.os) delete s.os;
  }

  // ---- power
  const w = /^(?:Блок питания)\s+(\d{3,4})\s?W\b/i.exec(name);
  if (w) s.psu_w = `${w[1]} W`; // led.am: "Мощность блока питания", the same field as for cases
  const cert = /80\+\s?(Titanium|Platinum|Gold|Silver|Bronze|White|Standard)?/i.exec(all);
  if (cert && kind === 'psu') s.cert = cert[1] ? cert[1][0].toUpperCase() + cert[1].slice(1).toLowerCase() : 'Standard';
  const va = /\b(\d{3,4})\s?VA\b/i.exec(all);
  if (va && kind === 'ups') s.power_va = `${va[1]} VA`;

  // ---- network, peripherals
  if (kind === 'switch') {
    const ports = /\b(\d{1,2})\s?port/i.exec(all);
    if (ports) s.ports = String(Number(ports[1]));
    s.lan = /10\/100\/1000|Gigabit|\b\dG\b/i.test(all) ? '1 Gbit/s' : /10\/100\b/.test(all) ? '100 Mbit/s' : '';
    if (!s.lan) delete s.lan;
    s.poe = /PoE/i.test(all) ? 'yes' : 'no';
  }
  if (kind === 'mouse' || kind === 'keyboard') {
    s.wireless = /беспровод|wireless|bluetooth|2\.4\s?G/i.test(all) ? 'yes' : 'no';
    const dpi = /(\d{3,5})\s?DPI/i.exec(all.replace(/(\d{3,5})-(\d{3,5})\s?DPI/i, '$2 DPI'));
    if (dpi && kind === 'mouse') s.dpi = `${dpi[1]} DPI`;
  }
  const wifi = /Wi-?Fi\s?(\d[E]?)|\b(BE|AX|AC)\d{3,5}\b|802\.11(be|ax|ac|n)/i.exec(all);
  if (wifi && /router|точка|адаптер|сетевая/i.test(name)) {
    const g = (wifi[1] || wifi[2] || wifi[3]).toUpperCase();
    s.wifi = { BE: 'Wi-Fi 7', AX: 'Wi-Fi 6', AC: 'Wi-Fi 5', N: 'Wi-Fi 4' }[g] ?? `Wi-Fi ${g}`;
  }
  if (kind === 'cable') {
    const len = /\b(\d{1,2}(?:\.\d{1,2})?)\s?m\b/i.exec(all);
    if (len) s.length = `${Number(len[1])} m`;
  }
  if (kind === 'case') {
    s.psu = /w\/o|без\s+бп|without/i.test(all) ? 'no' : /\d{3}W/i.test(all) ? 'yes' : '';
    if (!s.psu) delete s.psu;
    s.window = /window|TG\b|стекл/i.test(all) ? 'yes' : 'no';
    const f = /\b(Full\s?Tower|Midi\s?Tower|Mini\s?Tower|Micro\s?ATX|mATX|Mini-?ITX|Slim)/i.exec(all);
    if (f) s.form = f[1].replace(/\s+/g, '').replace(/^(\w)(\w+)Tower$/i, (_, a, b) => `${a.toUpperCase()}${b.toLowerCase()} Tower`);
  }
  // ---- 2026-12-14: rules from the "unparsed specs" report (admin /spec-report)
  const has = (re: RegExp) => parts.some((p) => re.test(p));
  const lanOf = (x: string) => { const g = /\b(\d+(?:\.\d)?)\s?G(?:b|bE)?\s?LAN\b/i.exec(x); return g ? `${Number(g[1])} Gbit/s` : /\bGbLAN\b|10\/100\/1000|Gigabit/i.test(x) ? '1 Gbit/s' : /10\/100\b/.test(x) ? '100 Mbit/s' : ''; };
  const usbOf = (x: string) => {
    const v = /USB\s?(\d\.\d)(?:\s*Gen\s?(\d(?:x\d)?))?/i.exec(x);
    if (v) return `USB ${v[1]}${v[2] ? ` Gen ${v[2]}` : ''}`;
    return /USB-?C|Type-?C/i.test(x) ? 'USB-C' : /\bUSB\b/i.test(x) ? 'USB' : '';
  };
  const vout = parts.filter((p) => /^(\d\s?x\s?)?(HDMI|DP|VGA|DVI)(\s?\/\s?(\d\s?x\s?)?(HDMI|DP|VGA|DVI|USB-C|USB-Hub))*$/i.test(p)).join('/');
  if (kind === 'cpu') {
    const gts = /\b(\d{1,2}(?:\.\d)?)\s?GT\/s\b/i.exec(all);
    if (gts) s.bus_gts = `${gts[1]} GT/s`;
    if (has(/^GPU$/i)) s.igpu = 'yes';
    else if (/Intel/i.test(all) && /\b\d{4,5}K?F\b/.test(head)) s.igpu = 'no';
    if (s.socket === undefined) { const k = /\bS-?(\d{4})\b/.exec(all); if (k) s.socket = `LGA${k[1]}`; }
  }
  if (kind === 'board') {
    const rs = /\b(\d)\s?x?\s?DDR\d\b/i.exec(m ? m[2] : '');
    if (rs) s.ram_slots = rs[1];
    const m2 = /\b(\d)\s?x\s?M\.2\b/i.exec(all);
    if (m2) s.m2_slots = m2[1];
    if (!s.mem_type) { const d = /\bDDR(\d)\b/i.exec(all); if (d) s.mem_type = `DDR${d[1]}`; }
  }
  if (['board', 'pc', 'netcard', 'router'].includes(kind || '')) { const l = lanOf(all); if (l) s.lan = l; }
  if (vout && ['board', 'gpu', 'monitor', 'pc'].includes(kind || '')) s.video_out = vout.replace(/\s+/g, '');
  if (kind === 'monitor') {
    const ar = parts.find((p) => /^\d{2}:\d$/.test(p));
    if (ar) s.aspect = ar;
    const cr = parts.find((p) => /^\d+M?:1$/i.test(p));
    if (cr) s.contrast = cr.toUpperCase();
    const hdr = /\b(HDR\s?\d{2,4})\b/i.exec(all);
    if (hdr) s.hdr = hdr[1].toUpperCase().replace(/\s/g, '');
    if (has(/^Speakers$/i)) s.speakers = 'yes';
  }
  if (kind === 'gpu') {
    const vr = /^Видеокарта\s+(\d{1,2})\s?GB/i.exec(name);
    if (vr) s.vram = `${vr[1]} GB`;
    const vt = /\b(G?DDR\d[XW]?)\b/i.exec(m ? m[2] : '');
    if (vt) s.vram_type = vt[1].toUpperCase();
    const bb = /\b(\d{2,4})\s?-?bit\b/i.exec(all);
    if (bb) s.bus_bit = `${bb[1]} bit`;
  }
  if (kind === 'cooler') {
    const t = /TDP\s*(?:up\s*to\s*)?(\d{2,3})\s?W/i.exec(all);
    if (t) s.tdp = `${t[1]} W`;
    const u = /Universal\s+socket\s+([^,)]+)/i.exec(all);
    if (u) s.cooler_socket = /AMD/i.test(u[1]) ? 'Intel / AMD' : /INTEL/i.test(u[1]) ? 'Intel' : 'AMD';
    if (/\bPWM\b/i.test(all)) s.pwm = 'yes';
  }
  if (kind === 'cooler' || kind === 'psu' || kind === 'case') {
    const f = /\b(\d{2,3})\s?mm\b/i.exec(m ? m[2] : '');
    if (f && Number(f[1]) >= 40) s.fan_mm = `${f[1]} mm`;
  }
  if (kind === 'psu') { const a = /\bATX\s?(3\.\d|2\.\d{1,2})\b/i.exec(all); if (a) s.atx_ver = `ATX ${a[1]}`; }
  if (kind === 'hdd') { const c = /\b(\d{2,3})\s?MB\b/i.exec(m ? m[2] : ''); if (c) s.cache_mb = `${c[1]} MB`; }
  if (kind === 'ram') {
    const k = /\b(\d)\s?x\s?(\d{1,2})\s?GB\b/i.exec(all);
    if (k) s.kit = `${k[1]}×${k[2]} GB`;
    if (/heatsink|радиатор/i.test(all)) s.heatsink = 'yes';
  }
  if (kind === 'enclosure') {
    const c = /up\s*to\s*(\d{1,2})\s?TB/i.exec(all);
    if (c) s.max_capacity = `${c[1]} TB`;
  }
  if (['flash', 'hub', 'enclosure', 'netcard'].includes(kind || '')) {
    // hubs: "USB 3.0 Type-A to 4xUSB 3.0 Type-A Ports" → the upstream side (before " to ")
    const u = usbOf(kind === 'hub' ? (all.split(/\s+to\s+/i)[0].replace(/^[^(]*\(/, '') || all) : (m ? m[2] : all));
    if (u) s.usb = u;
  }
  if (kind === 'hub' || kind === 'surge') {
    const n = [...(m ? m[2] : '').matchAll(/\b(\d{1,2})\s?x\s?(?:USB|Type|SD|TF|HDMI|RJ)/gi)].reduce((a, x) => a + Number(x[1]), 0);
    if (n) s.ports = String(n);
  }
  if (['mouse', 'keyboard', 'headset', 'speakers', 'webcam', 'mic', 'joystick'].includes(kind || '')) {
    // several interfaces = "USB / Bluetooth": the filter finds the product under each of them (facetValues)
    const c = [/\bPS\/2\b/i.test(all) && 'PS/2', /(?:^|[^>\w])USB/i.test(all) && 'USB', /bluetooth/i.test(all) && 'Bluetooth', /3\.5\s?mm|jack/i.test(all) && '3.5 mm'].filter(Boolean) as string[];
    if (!c.length && (kind === 'mouse' || kind === 'keyboard') && s.wireless === 'no') c.push('USB');
    if (c.length) s.conn = c.join(' / ');
  }

  if (kind === 'mouse') { const b = /\b(\d{1,2})\s?\+\s?(\d)\s?keys?\b/i.exec(all); if (b) s.buttons = String(Number(b[1]) + Number(b[2])); else { const b2 = /\b(\d{1,2})\s?x?\s?(?:keys|buttons?)\b/i.exec(all); if (b2) s.buttons = b2[1]; } }
  if (kind === 'keyboard') {
    const l = /\b(US\/RU|RU\/US|US|RU|UK|DE)\s+Layout\b/i.exec(all);
    if (l) s.layout = l[1].toUpperCase().replace('RU/US', 'US/RU');
    if (/mechanical|механич/i.test(all)) s.mech = 'yes';
  }
  if (kind === 'speakers') {
    const ch = parts.find((p) => /^[1-7]\.[01]$/.test(p));
    const ch2 = ch || /(?:^|\s)([257]\.1|2\.0)(?=\s|$)/.exec(head)?.[1] || (/^(Колонка|Саундбар)/i.test(name) ? '1.0' : '');
    if (ch2) s.channels = ch2;
    // "8W + 2x3.5W" = 15 W: every W figure in the brackets is added up
    const watts = [...(m ? m[2] : '').matchAll(/(?:\b(\d)\s?x\s?|(?<![\d.x]))(\d{1,3}(?:\.\d)?)\s?W\b/gi)].reduce((a, x) => a + Number(x[1] || 1) * Number(x[2]), 0);
    if (watts) s.power_w = `${Math.round(watts * 10) / 10} W`;
  }
  if (kind === 'surge') {
    const o = /\b(\d{1,2})\s+(?:Universal\s+)?Sockets?\b/i.exec(all);
    if (o) s.outlets = o[1];
    const len = /\b(\d{1,2}(?:\.\d{1,2})?)\s?m\b/i.exec(m ? m[2] : '');
    if (len) s.length = `${Number(len[1])} m`;
  }
  if (kind === 'webcam') { const r = /\b(4K|Full\s?HD|HD)\b/i.exec(head); if (r) s.resolution = r[1].replace(/\s/g, '').replace(/^fullhd$/i, 'Full HD').toUpperCase().replace('FULLHD', 'Full HD'); }
  if (kind === 'battery') {
    const z = /\b(AAA|AA|CR\d{4}|9V|C|D)\b/.exec(head.replace(/^Батарейк\S*\s+\S+\s*/i, ''));
    if (z) s.battery = z[1];
    const c = /\b(Alkaline|Lithium|Li-?ion|NiMH|Zinc)\b/i.exec(all);
    if (c) s.chem = c[1][0].toUpperCase() + c[1].slice(1).toLowerCase();
  }
  // ---- 2026-12-17 (admin report "#w", led.am per-category fields): watts mean different things per product type (led.am too: speakers "Мощность звука", PSU "Мощность")
  const wIn = (x: string) => { const r = /(?:^|[\s(,])(\d{1,4})\s?W\b/i.exec(x); return r ? `${Number(r[1])} W` : ''; };
  const br = m ? m[2] : '';
  if (kind === 'speakers' && s.power_w) { s.sound_w = s.power_w; delete s.power_w; }
  if (kind === 'case') {
    const pw = wIn(br); if (pw) { s.psu_w = pw; s.psu = 'yes'; }
    const fu = parts.filter((p) => /^\d\s?x\s?USB\s?\d\.\d$/i.test(p)).map((p) => p.replace(/^(\d)\s?x\s?USB\s?/i, '$1×USB '));
    if (fu.length) s.front_usb = fu.join(', ');
  }
  if (kind === 'switch' && s.poe === 'yes') { const pw = wIn(br); if (pw) s.poe_w = pw; }
  if (['stabilizer', 'charger', 'powerbank'].includes(kind || '')) { const pw = wIn(br); if (pw) s.power_w = pw; }
  if (kind === 'stabilizer') {
    const n = [...br.matchAll(/\b(\d)\s?x\s?(?:CEE|IEC|Schuko|Euro)/gi)].reduce((a, x) => a + Number(x[1]), 0);
    if (n) s.outlets = String(n);
  }
  if (kind === 'speakers') {
    const yes = (k: string, re: RegExp) => { if (has(re)) s[k] = 'yes'; };
    yes('tws', /^TWS$/i); yes('fm', /^FM$/i); yes('remote', /^R\/C$|^ПДУ$|^Remote/i); yes('card_slot', /^micro\s?SD$|^TF$/i);
    yes('hdmi', /^HDMI(\s?ARC)?$/i); yes('optical', /^Optical$/i); yes('display', /^Display$/i); if (has(/^(A?RGB|LED)$/i)) s.rgb = 'yes';
    const mt = parts.find((p) => /^(MDF|Wood|Plastic|Metal)\b/i.test(p)); if (mt) s.material = mt;
  }
  if (kind === 'speakers' || kind === 'powerbank') { const r = /\b(\d{3,6})\s?mAh\b/i.exec(all); if (r) s.battery_mah = `${r[1]} mAh`; }
  if (kind === 'powerbank') {
    const n = [...br.matchAll(/\b(\d)\s?x\s?USB/gi)].reduce((a, x) => a + Number(x[1]), 0);
    if (n) s.ports = String(n);
  }
  if (kind === 'charger') { const u = usbOf(br); if (u) s.usb = u; }
  // ---- 2026-12-17: fields of the old led.am category filters (owner: "as on led.am")
  if (['mouse', 'keyboard', 'headset', 'speakers', 'pad'].includes(kind || '')) s.gaming = /gaming|игров|\bCMGH-/i.test(all) ? 'gaming' : 'regular';
  if (kind === 'headset') s.mic = /микрофон|microphone/i.test(all) ? 'yes' : 'no';
  if (kind === 'headset' || kind === 'joystick') s.wireless = /беспровод|wireless|bluetooth/i.test(all) ? 'yes' : 'no';
  if (kind === 'webcam' || kind === 'mic') s.wireless = /беспровод|wireless|bluetooth/i.test(all) ? 'yes' : 'no';
  if (kind === 'speakers') {
    s.wireless = /bluetooth/i.test(all) ? 'yes' : 'no';
    const total = Number(/[\d.]+/.exec(s.sound_w || '')?.[0] || 0);
    if (s.battery_mah) s.power_src = 'battery';
    else if (s.channels === '2.0' && /\bUSB\b/.test(all) && total <= 10) s.power_src = 'usb'; // small 2.0 sets: USB in the name is the power plug
    else if (/\b(OK-331|OK-420|HELIUM|SW-2\.1|SP-HF180|Z623)\b/i.test(all)) s.power_src = 'mains'; // not in the name; as set on led.am
  }
  if (kind === 'cooler' && !/ноутбук/i.test(name)) {
    s.cool_type = /жидкост/i.test(name) ? 'water' : 'air';
    s.cooler_for = /для корпуса/i.test(name) ? 'case' : 'cpu';
    const size = /\b(\d{2,3})x\1x\d{2}(?:mm)?\b/i.exec(br);
    if (size) s.fan_mm = `${size[1]} mm`;
    const rpm = /\b(?:\d{3,4}\s?-\s?)?(\d{3,4})\s?rpm\b/i.exec(br); // "300-2000rpm" → the top speed
    if (rpm) s.fan_rpm = `${rpm[1]} RPM`;
    if (!s.cooler_socket) {
      const so = /^S-(AM\d(?:\/AM\d)*|\d{4})$/i.exec(parts[0] || '');
      if (so) s.cooler_socket = /^\d/.test(so[1]) ? `LGA${so[1]}` : so[1].toUpperCase();
      else if (has(/^INTEL\s?\/\s?AMD$/i)) s.cooler_socket = 'Intel / AMD';
    }
  }
  if (kind === 'psu') { const f = /\b(SFX|TFX|Flex\s?ATX|ATX)(?=\d|\b)/i.exec(br); if (f) s.form = /^flex/i.test(f[1]) ? 'Flex ATX' : f[1].toUpperCase(); }
  if (kind === 'projector') {
    const mx = /\b(DLP|3LCD|LCD|LCoS)\b/i.exec(br); if (mx) s.matrix = mx[1].toUpperCase();
    const r = /\b(\d{3,4})\s?x\s?(\d{3,4})\b/.exec(br); if (r) s.resolution = `${r[1]}×${r[2]}`;
    const c = /\b(\d{3,6}):1\b/.exec(br); if (c) s.proj_contrast = `${c[1]}:1`;
    const lm = /\b(\d{3,5})\s?lm\b/i.exec(br); if (lm) s.lumens = `${lm[1]} lm`;
    const po = [['HDMI', /HDMI/i], ['VGA', /VGA/i], ['USB', /USB/i], ['AUDIO', /Audio/i]].filter(([, re]) => (re as RegExp).test(br)).map(([x]) => x);
    if (po.length) s.proj_ports = po.join(' / ');
  }
  if (kind === 'drive') {
    if (/DVD-?RW/i.test(all)) s.drive = 'DVD-RW';
    s.placement = /внешн/i.test(name) ? 'external' : 'internal';
    const c = /\b(USB|SATA)\b/i.exec(br); if (c) s.conn = c[1].toUpperCase();
  }
  if (kind === 'netcard') {
    const c = /PCI-?E/i.test(all) ? 'PCI-E' : /\bPCI\b/i.test(all) ? 'PCI' : /USB/i.test(all) ? 'USB' : '';
    if (c) { s.conn = c; s.placement = c === 'USB' ? 'external' : 'internal'; if (s.usb === 'USB') delete s.usb; }
  }
  if (kind === 'router' && /\bRepeater\b/i.test(all)) s.placement = 'external';
  if (kind === 'flash' && /^Карта памяти/i.test(name)) { const c = /\b(Micro|Mini)?\s?SD\b/i.exec(head); if (c) s.card_type = c[1] ? `${c[1][0].toUpperCase()}${c[1].slice(1).toLowerCase()} SD` : 'SD'; }
  const mat = parts.find((p) => /^(Aluminum|Aluminium|ABS|Plastic|Metal|Steel)\b/i.test(p) && p.length <= 30);
  if (mat && ['hub', 'enclosure', 'case', 'cable', 'switch'].includes(kind || '')) s.material = mat.replace(/\u200b/g, '').replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bAbs\b/g, 'ABS');

  if (/\b(A?RGB)\b/.test(all) && ['case', 'mouse', 'keyboard'].includes(kind || '')) s.rgb = 'RGB';

  // ---- colour: last part that starts with a known colour
  for (const p of [...parts].reverse()) {
    const c = COLORS.find((x) => new RegExp(`^${x}\\b`, 'i').test(p) || new RegExp(`\\b${x}$`, 'i').test(p));
    if (c && p.length <= 24) { s.color = c === 'Grey' ? 'Gray' : c; break; }
  }
  return s;
}

/** Parts of the name's brackets that no spec took ("Height, Pivot") — shown as one "Feature" row on the product page. */
const TAKEN: [RegExp, string][] = [
  [/^\d{3,5}\s*(\/\s*\d{3,5})?\s*MB(ps|\/s)$/i, 'read_mb'], [/^(TLC|QLC|MLC|SLC)?\s*3D(\s*(TLC|QLC|MLC|SLC|NAND))?$/i, 'nand'],
  [/^PCI-?E\b/i, 'iface'],
  [/^S-?\d{3,4}(v2)?$|^LGA\s?\d{3,4}$/i, 'socket'], [/^\d{3,4}\s*x\s*\d{3,4}$/i, 'resolution'], [/^(\d\s?x?\s?)?DDR\d$/i, 'ram_slots'],
  [/^\d\s?x\s?M\.2$/i, 'm2_slots'], [/^(\d+(\.\d)?)?\s?Gb(E)?\s?LAN$|^10\/100(\/1000)?$/i, 'lan'], [/^\d{1,2}(\.\d)?\s?GT\/s$/i, 'bus_gts'],
  [/^GPU$/i, 'igpu'], [/^(AC|AX|BE|AXE)\d{3,5}$|^Wi-?Fi\s?\d[E]?$/i, 'wifi'], [/^(Midi|Mini|Micro|E)?-?ATX$/i, 'form'],
  [/^w\/o\s+PSU$|^без\s+БП$/i, 'psu'], [/^(TG\s+)?Side\s+(TG|Window)$|^TG\s+Side\s+Window$|^Window$/i, 'window'],
  [/^\d{1,2}\s?x\s?(USB|Type|SD|TF|HDMI|RJ)/i, 'ports'], [/^Universal\s+socket/i, 'cooler_socket'], [/^TDP/i, 'tdp'], [/^PWM$/i, 'pwm'], [/^\d{2,3}\s?mm$/i, 'fan_mm'],
  [/^(\d\s?x\s?)?(HDMI|DP|VGA|DVI)(\s?\/\s?(\d\s?x\s?)?(HDMI|DP|VGA|DVI|USB-C|USB-Hub))*$/i, 'video_out'], [/^\d+M?:1$/i, 'contrast'],
  [/^HDR\s?\d+$/i, 'hdr'], [/^Speakers$/i, 'speakers'], [/^G?DDR\d[XW]?$/i, 'vram_type'], [/^\d{2,4}\s?-?bit$/i, 'bus_bit'],
  [/^ATX(\s?\d\.\d+)?$/i, 'atx_ver'], [/^\d{2,3}\s?MB$/i, 'cache_mb'], [/^\d\s?x\s?\d{1,2}\s?GB$/i, 'kit'], [/^Heatsink$/i, 'heatsink'],
  [/^up\s*to\s*\d+\s?TB$/i, 'max_capacity'], [/^USB/i, 'usb'], [/^USB$|^Bluetooth|^3\.5\s?mm/i, 'conn'], [/keys?$/i, 'buttons'],
  [/Layout$/i, 'layout'], [/^Mechanical$/i, 'mech'], [/^[1-7]\.[01]$/, 'channels'], [/^\d\s?x\s?\d+(\.\d)?\s?W$|^\d+\s?W$/i, 'power_w'],
  [/Sockets?\b/i, 'outlets'], [/^\d+(\.\d+)?\s?m$/i, 'length'], [/^(Alkaline|Lithium|Li-?ion|NiMH|Zinc)$/i, 'chem'],
  [/^TWS$/i, 'tws'], [/^FM$/i, 'fm'], [/^R\/C$|^ПДУ$|^Remote/i, 'remote'], [/^micro\s?SD$|^TF$/i, 'card_slot'], [/^HDMI(\s?ARC)?$/i, 'hdmi'],
  [/^Optical$/i, 'optical'], [/^Display$/i, 'display'], [/^(A?RGB|LED)$/i, 'rgb'], [/^(MDF|Wood)\b/i, 'material'],
  [/^(\d\s?x\s?)?[\d.]+\s?W(\s?\+\s?(\d\s?x\s?)?[\d.]+\s?W)*$/i, 'sound_w'], [/^Gaming$/i, 'gaming'], [/^With Microphone$/i, 'mic'], [/^Wireless$/i, 'wireless'], [/Bluetooth/i, 'conn'],
  [/^(\dx)?(3\.5\s?mm|Mini-?Jack)/i, 'conn'], [/^USB$|^PCI(-?E)?$|^PS\/2$/i, 'conn'], [/^\d\s?x?\s?buttons?$/i, 'buttons'], [/^(\d{3,4}-)?\d{3,4}\s?rpm$/i, 'fan_rpm'],
  [/^\d{2,3}x\d{2,3}x\d{2}(mm)?$/i, 'fan_mm'], [/^INTEL\s?\/\s?AMD$|^S-AM\d/i, 'cooler_socket'], [/^(макс|max)?\.?\s?\d{3,4}x\d{3,4}$/i, 'resolution'],
  [/^(\d\s?x\s?)?(USB|HDMI|VGA)$|^Audio\b/i, 'proj_ports'], [/^\d+\s?W$/i, 'psu_w'], [/^\d+\s?W$/i, 'poe_w'], [/^\d{3,6}\s?mAh$/i, 'battery_mah'],
  [/^\d\s?x\s?USB\s?\d\.\d$/i, 'front_usb'], [/^\d\s?x\s?PoE$/i, 'poe'], [/^\d\s?x\s?(CEE|IEC)/i, 'outlets'],
  [/^(Aluminum|Aluminium|ABS|Plastic|Metal|Steel)\b/i, 'material'], [/^\d{3,5}\s?MHz$/i, 'mhz'], [/^\d{2}:\d$/, 'aspect'],
];
export function otherOf(name: string, specs: Specs = parseSpecs(name)): string {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(name);
  if (!m) return '';
  const norm = (x: string) => x.toLowerCase().replace(/["″]/g, '').replace(/\s+/g, '');
  const vals = Object.values(specs).map(norm).filter((v) => v && v !== 'yes' && v !== 'no');
  return m[2].split(/\s*,\s*/).filter((p) => p && !/^win(dows)?\s?1[01]/i.test(p)
    && !vals.some((v) => norm(p).includes(v) || v.includes(norm(p)))
    && !TAKEN.some(([re, k]) => specs[k] && re.test(p))).join(', ');
}

/** Rows of the product page that are not name specs; admin edits are stored in spec_edit under these keys. */
export const EXTRA_KEYS = ['_brand', '_other', '_barcode', '_weight'] as const;

const cache = new Map<string, Specs>();
/** Cached parseSpecs (names change rarely; the cache is dropped when it grows past 50 000). */
export function specsOf(name: string): Specs {
  let v = cache.get(name);
  if (!v) {
    v = parseSpecs(name);
    if (cache.size > 50000) cache.clear();
    cache.set(name, v);
  }
  const e = specEditsOf(name); // admin corrections (spec-edits.ts): a value replaces, '' removes the key
  if (!e) return v;
  const out: Specs = { ...v };
  for (const [k, x] of Object.entries(e)) { if (!SPECS[k]) continue; if (x) out[k] = x; else delete out[k]; }
  return out;
}
