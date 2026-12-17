"""Old led.am "Параметры" → backend/src/led-values.ts (fields our name parser does not give).
Usage: python build_values.py <work dir> <led-values.ts>   (work dir: see README.md)
Live table (live.json) wins over the dump; values already in led-values.ts win over both (checked by hand earlier)."""
import collections, gzip, json, re, sys

S, TS = sys.argv[1], sys.argv[2]
d = json.load(open(S + '/dump.json', encoding='utf8'))
live = json.load(open(S + '/live.json', encoding='utf8'))
ours = json.load(open(S + '/ours.json', encoding='utf8'))
P = {str(p['code']): p for p in (json.loads(l) for l in gzip.open(S + '/prod.gz', 'rt', encoding='utf8') if l.startswith('{'))}
label = {o['id']: o['label'].strip() for o in d['s1_options_ml'] if o['lng_id'] == '1'}
word = {o['id']: o['name'].strip() for o in d['s1_datasource_ml'] if o['lng_id'] == '1'}

rows = collections.defaultdict(lambda: collections.defaultdict(list))  # code → label → values
code = {p['id']: p['articule'] for p in d['s1_product'] if p['articule'] in P}
for r in d['s1_product_options_rel']:
    if r['id'] in code and r['options'] in label and r['value'] in word:
        rows[code[r['id']]][label[r['options']]].append(word[r['value']])
nd = len(rows)
for c, t in live.items():
    if t:
        rows[c] = collections.defaultdict(list)
        for a, b in t: rows[c][a].append(b)

num = lambda v: re.search(r'[\d.]+', v)[0]
def gb(v):
    n, u = re.match(r'([\d.]+)\s*(TB|GB|MB)', v).groups()
    return f'{float(n):g} {u}'
unit = lambda u: lambda v: f'{float(num(v)):g} {u}'
table = lambda t: lambda v: t.get(v)
COLOR = {'Черный': 'Black', 'Белый': 'White', 'Серый': 'Gray', 'Тёмно Серый': 'Gray', 'Серебристый': 'Silver', 'Синий': 'Blue', 'Зеленый': 'Green', 'Красный': 'Red',
         'Фиолетовый': 'Purple', 'Коричневый': 'Brown', 'Прозрачный': 'Transparent', 'Розовый': 'Pink', 'Оранжевый': 'Orange', 'Желтый': 'Yellow', 'Золотистый': 'Gold', 'Бежевый': 'Beige'}
CONTRAST = {'До 10.000:1': '<10000:1', '10.000:1-15.000:1': '10000-15000:1', '16.000:1-25.000:1': '15001-25000:1', 'Более 25.000:1': '>25000:1'}
IFACE = {'USB': 'USB', 'HDMI': 'HDMI', '3.5mm jack': '3.5 mm', 'Bluetooth': 'Bluetooth', 'DVI': 'DVI', 'LAN': 'LAN', 'VGA': 'VGA', 'PCI-E': 'PCI-E', 'PCI': 'PCI', 'PCI-x': 'PCI-X',
         'DP': 'DP', 'PS/2': 'PS/2', 'LPT': 'LPT', 'USB Type C': 'USB-C', 'USB-C': 'USB-C', 'USB 2.0': 'USB 2.0', 'USB 3.0': 'USB 3.0', 'USB 3.1': 'USB 3.1', 'USB 3.2': 'USB 3.2',
         'SATA': 'SATA', 'SATA-II': 'SATA', 'SATA-III': 'SATA', 'M.2/B-M': 'M.2'}
PORT = {'HDMI': 'HDMI', 'Display port': 'DP', 'DVI': 'DVI', 'VGA': 'VGA', 'SATA': 'SATA', 'PCI': 'PCI', 'USB': 'USB', 'AUDIO': 'AUDIO', 'COM': 'COM'}
PORTS = ['HDMI', 'DP', 'DVI', 'VGA', 'USB', 'PCI-E', 'PCI', 'SATA', 'AUDIO', 'COM']
DRIVES = ('ssd', 'hdd', 'enclosure')

def socket(v):
    v = v.strip()
    if v in ('Universal', 'AMD F', 'AMD F+'): return {'AMD F': 'Socket F', 'AMD F+': 'Socket F'}.get(v)
    m = re.search(r'(AM\d|FM\d)', v)
    if m: return m[1]
    m = re.search(r'(\d{3,4}(?:-3|v2)?)$', v)
    return 'LGA' + m[1]

def cpu(v):
    v = re.sub(r'^(Intel|AMD)\s+', '', v.strip())
    return {'QuadCore': None, 'DualCore': None}.get(v, v)

def mem(kind, v): return ('vram_type', 'G' + v if v in ('DDR5', 'DDR6') else v) if kind == 'gpu' else ('mem_type', v)

# label → f(kind, value) → (key, value) | None
F = {
    'Цвет': lambda k, v: ('color', COLOR.get(v)),
    'Обычный/игровой': lambda k, v: ('gaming', {'Обычный': 'regular', 'Игровой': 'gaming'}.get(v)),
    'Проводной/беспроводной': lambda k, v: ('wireless', {'С проводом': 'no', 'Без провода': 'yes'}.get(v)),
    'Внутренний/внешний': lambda k, v: ('placement', {'Внешний': 'external', 'Внутренний': 'internal'}.get(v)),
    'Длина кабеля': lambda k, v: ('length', unit('cm' if 'cm' in v else 'm')(v)),
    'Серия ОЗУ': mem, 'Тип памяти мат.платы': mem, 'Тип модуля памяти': mem,
    'Количество портов/розеток': lambda k, v: ('outlets' if k in ('surge', 'ups', 'stabilizer') else 'ports', num(v)),
    'Размер ОЗУ': lambda k, v: ({'gpu': 'vram', 'ram': 'capacity'}.get(k, 'ram'), gb(v)),
    'Серия процессора': lambda k, v: ('cpu', cpu(v)),
    'Размер кулера': lambda k, v: ('fan_mm', unit('mm')(v)),
    'Сокет': lambda k, v: ('socket', socket(v)),
    'Размер SSD': lambda k, v: ('capacity' if k in ('ssd', 'hdd', 'flash') else 'storage', gb(v)),
    'Размер памяти': lambda k, v: ('storage' if k in ('pc', 'laptop', None) else 'capacity', gb(v)),
    'Диагональ': lambda k, v: ('screen', f'{float(num(v)):g}″'),
    'Тип охлаждения': lambda k, v: ('cool_type', {'Активное': 'air', 'Водяное': 'water', 'Пассивное': 'passive'}.get(v)),
    'Форм-фактор HDD/SSD': lambda k, v: ('form', 'M.2' if v.startswith('M2') else num(v) + '″') if k in DRIVES else None,
    'Тип кулера': lambda k, v: ('cooler_for', {'Для процессора': 'cpu', 'Для корпуса': 'case', 'Для видеокарты': 'gpu', 'Для чипсета': 'chipset'}.get(v)),
    'Размер корпуса': lambda k, v: ('form', {'MidiTower': 'Midi Tower', 'MiniTower': 'Mini Tower', 'Desktop': 'Desktop'}.get(v)),
    'Разрешение': lambda k, v: ('resolution', v.replace('x', '×')),
    'Разрешение МП': lambda k, v: ('camera_mp', unit('MP')(v)),
    'Скорость вращения': lambda k, v: ('rpm', num(v) + ' rpm') if k in DRIVES else ('fan_rpm', num(v) + ' RPM'),
    'Тип матрицы': lambda k, v: ('matrix', v) if v in ('DLP', '3LCD', 'LCD') else ('panel', v.upper()),
    'Тип наушников': lambda k, v: ('mic', {'С микрофоном': 'yes', 'Без микрофона': 'no'}.get(v)),
    'Скорость работы сети': lambda k, v: ('lan', {'10/100/1000 Mbps': '1 Gbit/s', '10/100 Mbps': '100 Mbit/s'}.get(v)),
    'Кол-во ядер процессора': lambda k, v: None,  # 67 of 104 checkable values are wrong there (threads, old defaults)
    'Количество колонок': lambda k, v: ('channels', v),
    'Тип коммуникатора': lambda k, v: ('switch_type', {'Настольный': 'desktop', 'KVM': 'kvm', 'Rackmount': 'rack'}.get(v)),
    'Тип памяти': lambda k, v: ('form', {'Для компьютера': 'DIMM', 'Для ноутбука': 'SO-DIMM'}.get(v)) if k == 'ram' else None,
    'Тип экрана': lambda k, v: ('touch', {'Обычный': 'no', 'Touch': 'yes'}.get(v)),
    'Скорость процессора': lambda k, v: ('cpu_ghz', f'{float(num(v)):.1f} GHz'),
    'Тип питания': lambda k, v: ('power_src', {'От USB': 'usb', 'От эл.сети': 'mains', 'От аккумуляторов': 'battery'}.get(v)),
    'Контрастность': lambda k, v: ('proj_contrast' if k == 'projector' else 'contrast', CONTRAST.get(v)),
    'Мощность звука': lambda k, v: ('sound_w', '>100 W' if 'Более' in v else v),
    'Время отклика': lambda k, v: ('response', unit('ms')(v)),
    'Тип роутера': lambda k, v: ('router_type', {'Точка доступа': 'ap', 'Роутер': 'router'}.get(v)),
    'Чипсет мат.платы': lambda k, v: ('chipset', (re.match(r'[A-Z]\d{2,3}[EM]?', v) or [None])[0]),
    'Скорость оперативной памяти': lambda k, v: ('mhz', num(v) + ' MHz'),
    'Тип видеокарты': lambda k, v: ('gpu_type', {'Встроенная': 'integrated', 'Отдельная': 'discrete'}.get(v)),
    'Тип сумки': lambda k, v: ('bag_type', {'Сумка': 'bag', 'Рюкзак': 'backpack', 'Чехол': 'sleeve', 'Для фото-видеокамер': 'camera'}.get(v)),
    'Размер кеш памяти': lambda k, v: ({'hdd': 'cache_mb'}.get(k, 'cache_mb'), num(v) + ' MB'),
    'Чипсет видеокарты': lambda k, v: ('gpu_chip', {'Intel HD Series': 'Intel Graphics', 'nVidia RTX': 'NVIDIA RTX', 'nVidia GTX series': 'NVIDIA GTX', 'nVidia GT series': 'NVIDIA GT',
                                                     'nVidia MX series': 'NVIDIA MX', 'Radeon HD Series': 'Radeon HD', 'Radeon R Series': 'Radeon R', 'Radeon RX Series': 'Radeon RX'}.get(v)),
    'Серия видеокарты': lambda k, v: ('gpu_series', {'nVidia Geforce': 'NVIDIA GeForce', 'AMD Radeon': 'AMD Radeon'}.get(v)),
    'Тип карты памяти': lambda k, v: ('card_type', v),
    'Мощность ИБП': lambda k, v: ('power_va', unit('VA')(v)),
    'Операционная система': lambda k, v: ('os', {'DOS': 'no', 'Mac': 'macOS'}.get(v, v)),
    'Материал сумки': lambda k, v: ('material', {'Ткань': 'fabric', 'Нейлон': 'nylon', 'Заменитель кожи': 'leatherette', 'Полиэстер': 'polyester'}.get(v)),
    'Разрядность': lambda k, v: ('bus_bit', num(v) + ' bit'),
    'Тип привода': lambda k, v: ('drive', v),
    'Размер бумаги': lambda k, v: ('paper', v),
    'Тип принтера': lambda k, v: ('printer_type', {'Лазерный Ч/Б': 'laserbw', 'Лазерный цветной': 'laserc', 'Лазерный 3-в-1': 'laser3', 'Лазерный 4-в-1': 'laser4', 'Лазерный цветной 3-в-1': 'laserc3',
                                                   'Струйный цветной': 'ink', 'Струйный 3-в-1': 'ink3'}.get(v)),
    'Яркость': lambda k, v: ('lumens', '>3000 lm' if v.startswith('3001') else '1001-3000 lm'),
    'Тип ИБП': lambda k, v: ('ups_type', v),
    'Количество сим-карт': lambda k, v: ('sims', v),
    'Аккумулятор': lambda k, v: ('battery_mah', v),
    'Скорость шины процессора': lambda k, v: ('bus_gts', '8 GT/s' if v.startswith('8000') else v),
    'Наличие': lambda k, v: None,  # live stock comes from Access
}
# product types a field makes sense for (a few old cards carry another product's table); None = type our parser does not know (phones, tablets…)
ONLY = {'storage': ('pc', 'laptop', None), 'power_va': ('ups', 'stabilizer'), 'bus_bit': ('gpu',), 'channels': ('speakers', 'soundcard'), 'sound_w': ('speakers',),
        'camera_mp': ('webcam', None), 'os': ('pc', 'laptop', None), 'chipset': ('pc', 'board'), 'socket': ('pc', 'cpu', 'board'), 'psu_w': ('pc', 'case', 'psu'),
        'touch': ('laptop', 'pc', 'monitor', 'watch', None), 'wireless': ('gtablet', 'mouse', 'keyboard', 'headset', 'printer', 'scanner', None), 'cool_type': ('gpu', 'cooler'),
        'placement': ('router', 'netcard', 'soundcard', 'cardreader', 'ssd', 'hdd', 'drive', 'enclosure'), 'power_src': ('speakers', 'enclosure'), 'screen': ('laptop', 'pc', 'monitor', 'bag', 'tv', None),
        'fan_mm': ('cooler', 'psu', None), 'gpu_chip': ('gpu', 'laptop', 'pc'), 'gpu_series': ('gpu', 'laptop', 'pc'), 'length': ('surge', 'cable', 'mouse', 'keyboard', 'headset', 'webcam')}
MULTI = {'Сокеты', 'Тип портов', 'Интерфейс подключения', 'Мощность блока питания'}
unknown = collections.Counter(); out = {}; conflict = collections.Counter(); ex = {}; same = collections.Counter()
for c, opts in rows.items():
    o = ours[c]; k = o.get('_kind'); s = {}
    for lab, vals in opts.items():
        lab = lab.strip(); vals = [v.replace('\\', '').strip() for v in vals if v.strip()]
        if lab in MULTI or not vals: continue
        if lab not in F: unknown[lab] += 1; continue
        r = F[lab](k, vals[0])
        if r and r[1] is None: unknown[f'{lab}={vals[0]}'] += 1
        elif r: s.setdefault(*r)
    if 'Мощность блока питания' in opts:
        w = int(float(num(opts['Мощность блока питания'][0])))
        if w: s['psu_w'] = f'{w} W'
        elif k == 'case': s['psu'] = 'no'
    if 'Сокеты' in opts:
        l = sorted({x for x in map(socket, opts['Сокеты']) if x}, key=lambda x: (not x.startswith('LGA'), re.sub(r'\d+', lambda m: m[0].zfill(5), x)))
        if l: s['cooler_socket'] = ' / '.join(l)
    if 'Тип портов' in opts:
        l = {('PCI-E' if 'PCI-E' in v else PORT.get(v.strip())) for v in opts['Тип портов']}
        s['proj_ports'] = ' / '.join(x for x in PORTS if x in l)
    if 'Интерфейс подключения' in opts:
        v = IFACE.get(opts['Интерфейс подключения'][0].strip())
        if not v: unknown['Интерфейс=' + opts['Интерфейс подключения'][0]] += 1
        elif k in DRIVES: s['iface'] = 'USB' if v.startswith('USB') else v
        elif k == 'flash': s['usb' if v.startswith('USB') else 'conn'] = v
        elif k in ('monitor', 'projector', 'gpu', 'board', 'tv') and v in PORTS: s['proj_ports'] = s.get('proj_ports') or v
        else: s['conn'] = v
    fill = {}
    for key, v in s.items():
        if key == 'cooler_socket' and o.get(key) in ('Intel / AMD', 'Intel', 'AMD'): fill[key] = v; continue  # led.am lists the exact sockets
        if key not in o: fill[key] = v
        elif o[key] == v: same[key] += 1
        else: conflict[key] += 1; ex.setdefault(key, []).append((c, o[key], v))
    fill = {a: b for a, b in fill.items() if a not in ONLY or k in ONLY[a]}
    if fill: out[c] = fill

old = {m[1]: dict(re.findall(r"(\w+): '([^']*)'", m[2])) for m in re.finditer(r'^  (\d+): \{ (.*) \},$', open(TS, encoding='utf8').read(), re.M)}
SKIP = {'17469': {'color'}}
for c, v in old.items(): out[c] = {**out.get(c, {}), **v}
for c, ks in SKIP.items():
    for k in ks: out.get(c, {}).pop(k, None)
sell = {c for c, p in P.items() if p['sell']}
fk = collections.Counter(); fs = collections.Counter(); kinds = collections.defaultdict(collections.Counter); vals = collections.defaultdict(collections.Counter)
for c, v in out.items():
    for k, x in v.items():
        fk[k] += 1; vals[k][x] += 1; kinds[k][ours[c].get('_kind')] += 1
        if c in sell and k not in old.get(c, {}): fs[k] += 1
print('products on led.am: dump', nd, 'total', len(rows), '| with new values', len(out), 'of them on the site', len(set(out) & sell), '| new values on the site', sum(fs.values()))
print('unknown', unknown)
for k, n in fk.most_common(): print(f'{k}: {n}, new on site {fs[k]} | same {same[k]} conflict {conflict[k]} | {kinds[k].most_common(6)} | {vals[k].most_common(8)} | CONFL {ex.get(k, [])[:4]}')
head = open(TS, encoding='utf8').read().split('export const')[0]
q = lambda v: "'" + v.replace("'", "\\'") + "'"
with open(S + '/led-values.new.ts', 'w', encoding='utf8', newline='\n') as f:
    f.write(head + 'export const LED_VALUES: Record<number, Record<string, string>> = {\n')
    for c in sorted(out, key=int):
        if out[c]: f.write(f"  {c}: {{ {', '.join(f'{k}: {q(v)}' for k, v in out[c].items())} }},\n")
    f.write('};\n')
