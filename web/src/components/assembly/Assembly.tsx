'use client';
/**
 * PC configurator (/assembly) — port of Design/site-src/assembly_page.html with REAL in-stock parts (lib/assembly.ts):
 * 16 rows in 4 groups (required ones marked *), qty. Checks = lib/compat.ts: products that can't work with the chosen ones are hidden
 * from the lists in every direction ("show all" brings them back in their own group); the rest is a warning or "the manager will confirm";
 * progress, sticky summary, "add to cart" puts every part in the shared cart, print, reset.
 * Choices saved in localStorage `led-asm` as { row: { code, q } } (the home page "Top builds" → Configure preloads it).
 * Removed from the template: demo parts, "cash price −3 %".
 */
import { useEffect, useMemo, useState } from 'react';
import { href, money, type Lang } from '@/lib/i18n';
import { add, toast } from '@/lib/store';
import { baseMax, check, fits, maxQty, needWatts, type Part, type Qty, type RowKey, type Sel } from '@/lib/compat';
import { Icon } from '../Icon';
import { PartPicker } from './PartPicker';
import { AsmPrint } from './AsmPrint';

const T: Record<string, [string, string, string]> = {
  home: ['Գլխավոր', 'Главная', 'Home'], title: ['Հավաքիր քո համակարգիչը', 'Собери свою конфигурацию', 'Build your own PC'],
  sub: ['Ընտրեք բաղադրիչները․ մենք կստուգենք համատեղելիությունը, կհավաքենք և կփորձարկենք անվճար։', 'Выберите комплектующие — мы проверим совместимость, соберём и протестируем ПК бесплатно.', 'Pick the parts — we check compatibility, assemble and test the PC for free.'],
  g1: ['Համակարգի հիմքը', 'Основа системы', 'Core'], g2: ['Պահեստ և գրաֆիկա', 'Хранение и графика', 'Storage & graphics'], g3: ['Կորպուս և սնուցում', 'Корпус и питание', 'Case & power'], g4: ['Ծայրամասային սարքեր', 'Периферия', 'Peripherals'],
  pick: ['Ընտրեք ապրանքը', 'Выберите продукт', 'Select a product'], none: ['— պետք չէ —', '— не нужно —', '— not needed —'], out: ['Առկա չէ', 'Нет в наличии', 'Not in stock'],
  prog: ['Ընտրված պարտադիր բաղադրիչներ', 'Обязательных компонентов выбрано', 'Required parts selected'],
  sum: ['Ձեր հավաքածուն', 'Ваша сборка', 'Your build'], empty: ['Դեռ ոչինչ ընտրված չէ', 'Пока ничего не выбрано', 'Nothing selected yet'],
  total: ['Ընդամենը', 'Итого', 'Total'],
  note: ['Հավաքումը և փորձարկումը՝ անվճար։ Գները՝ առկա ապրանքների ընթացիկ գներն են։', 'Сборка и тестирование — бесплатно. Цены — текущие цены товаров в наличии.', 'Assembly and testing are free. Prices are the current prices of in-stock items.'],
  add: ['Ավելացնել զամբյուղ', 'Добавить в корзину', 'Add to cart'], added: ['Հավաքածուն ավելացվեց զամբյուղ', 'Сборка добавлена в корзину', 'Build added to cart'], go: ['Անցնել', 'Перейти', 'Open'],
  print: ['Տպել', 'Распечатать', 'Print'], reset: ['Զրոյացնել', 'Сбросить', 'Reset'], cleared: ['Կոնֆիգուրացիան մաքրվեց', 'Конфигурация очищена', 'Build cleared'],
  compOk: ['Բաղադրիչները համատեղելի են', 'Компоненты совместимы', 'Parts are compatible'], compBad: ['Կան համատեղելիության դիտողություններ', 'Есть замечания по совместимости', 'Compatibility warnings'],
  compAsk: ['Հակասություններ չկան, մի մասը կճշտի մենեջերը', 'Конфликтов нет, часть данных уточнит менеджер', 'No conflicts, the manager will confirm some details'],
  all: ['Ցույց տալ նաև անհամատեղելի ապրանքները', 'Показать и несовместимые товары', 'Show incompatible products too'],
  hid: ['Թաքցված են անհամատեղելիները՝', 'Скрыто несовместимых:', 'Incompatible hidden:'], bad: ['Չեն համապատասխանում', 'Не подходят', 'Do not fit'],
  nofit: ['Համատեղելի ապրանք առկա չէ', 'Нет подходящих в наличии', 'No compatible products in stock'],
  incase: ['Սնուցման բլոկն արդեն կա կորպուսում', 'Блок питания уже есть в корпусе', 'The case already has a power supply'],
  // conflicts and warnings; the details (arg) follow in brackets
  sock: ['Պրոցեսորի սոկետը չի համընկնում մայրական սալիկի հետ', 'Сокет процессора не совпадает с материнской платой', 'CPU socket does not match the motherboard'],
  gen: ['Մայրական սալիկը չի աջակցում այս սերնդի պրոցեսորին', 'Плата не поддерживает это поколение процессоров', 'The board does not support this CPU generation'],
  cform: ['Մայրական սալիկը չի տեղավորվի կորպուսում', 'Материнская плата не поместится в корпус', 'The motherboard does not fit the case'],
  clen: ['Վիդեոքարտը երկար է այս կորպուսի համար, մմ', 'Видеокарта длиннее, чем позволяет корпус, мм', 'The graphics card is too long for the case, mm'],
  chigh: ['Հովացուցիչը բարձր է այս կորպուսի համար, մմ', 'Кулер выше, чем позволяет корпус, мм', 'The cooler is too high for the case, mm'],
  crad: ['Հեղուկային հովացման ռադիատորը չի տեղավորվի կորպուսում, մմ', 'Радиатор СЖО не поместится в корпус, мм', 'The radiator does not fit the case, mm'],
  maxram: ['Հիշողությունն ավելին է, քան աջակցում է սալիկը, ԳԲ', 'Памяти больше, чем поддерживает плата, ГБ', 'More memory than the board supports, GB'],
  ramw: ['Հիշողության տեսակը չի համապատասխանում մայրական սալիկին', 'Тип памяти не подходит к материнской плате', 'Memory type does not fit the motherboard'],
  ramc: ['Պրոցեսորը չի աշխատում այս տեսակի հիշողության հետ', 'Процессор не работает с этим типом памяти', 'The CPU does not work with this memory type'],
  coolw: ['Հովացուցիչը չի համապատասխանում սոկետին', 'Кулер не подходит к сокету', 'The cooler does not fit the socket'],
  heat: ['Հովացուցիչը թույլ է այս պրոցեսորի համար, Վտ', 'Кулер слабый для этого процессора, Вт', 'The cooler is too weak for this CPU, W'],
  slots: ['Հիշողության մոդուլներն ավելի շատ են, քան սալիկի սլոտները', 'Модулей памяти больше, чем слотов на плате', 'More memory modules than slots on the board'],
  m2: ['M.2 կրիչներն ավելի շատ են, քան սալիկի սլոտները', 'Накопителей M.2 больше, чем слотов на плате', 'More M.2 drives than slots on the board'],
  nogpu: ['Պրոցեսորը չունի ներկառուցված գրաֆիկա․ անհրաժեշտ է վիդեոքարտ', 'У процессора нет встроенной графики — нужна видеокарта', 'The CPU has no integrated graphics: a graphics card is needed'],
  nocool: ['Պրոցեսորը վաճառվում է առանց հովացուցչի (TRAY)․ ընտրեք հովացուցիչ', 'Процессор продаётся без кулера (TRAY) — выберите кулер', 'The CPU comes without a cooler (TRAY): choose one'],
  port: ['Մոնիտորը և համակարգիչը չունեն ընդհանուր միակցիչ, անհրաժեշտ է ադապտեր', 'У монитора и компьютера нет общего разъёма, нужен переходник', 'The monitor and the PC share no connector, an adapter is needed'],
  psuw: ['Սնուցման բլոկի հզորությունը կարող է չբավարարել․ խորհուրդ է տրվում առնվազն, Վտ', 'Мощности блока питания может не хватить, рекомендуется от, Вт', 'The PSU may be too weak, recommended at least, W'],
  // not enough data
  a_sock: ['Սոկետի համատեղելիությունը կճշտի մենեջերը', 'Совместимость по сокету уточнит менеджер', 'The manager will confirm the socket'],
  a_gen: ['Պրոցեսորի աջակցությունը սալիկի կողմից կճշտի մենեջերը', 'Поддержку процессора платой уточнит менеджер', 'The manager will confirm the board supports this CPU'],
  a_bios: ['Հնարավոր է՝ պահանջվի BIOS-ի թարմացում, կճշտի մենեջերը', 'Может понадобиться обновление BIOS, уточнит менеджер', 'A BIOS update may be needed, the manager will confirm'],
  a_maxram: ['Սալիկի հիշողության առավելագույն ծավալը կճշտի մենեջերը, ԳԲ', 'Поддержку такого объёма памяти уточнит менеджер, ГБ', 'The manager will confirm the board takes this much memory, GB'],
  a_size: ['Չափսերի համապատասխանությունը կորպուսին կճշտի մենեջերը', 'Поместятся ли детали в корпус, уточнит менеджер', 'The manager will confirm the parts fit the case'],
  a_ram: ['Հիշողության համատեղելիությունը կճշտի մենեջերը', 'Совместимость памяти уточнит менеджер', 'The manager will confirm the memory'],
  a_cool: ['Հովացուցչի ամրակը այս սոկետի համար կճշտի մենեջերը', 'Крепление кулера под сокет уточнит менеджер', 'The manager will confirm the cooler mount for the socket'],
  a_heat: ['Հովացուցչի հզորությունը նշված չէ, կճշտի մենեջերը․ պրոցեսորի TDP, Վտ', 'Мощность кулера не указана, уточнит менеджер. TDP процессора, Вт', 'Cooler power is not stated, the manager will confirm. CPU TDP, W'],
  miss: ['Ընտրեք բոլոր պարտադիր (*) բաղադրիչները՝', 'Выберите все обязательные (*) компоненты:', 'Choose all required (*) parts:'],
  ovr: ['Տեսել եմ դիտողությունները և ուզում եմ պատվիրել այսպես․ մենեջերը կզանգի ճշտելու', 'Я видел замечания и хочу заказать так — менеджер перезвонит для уточнения', 'I have seen the warnings and want to order as is: the manager will call to confirm'],
  a_slots: ['Հիշողության սլոտների քանակը կճշտի մենեջերը', 'Число слотов памяти уточнит менеджер', 'The manager will confirm the number of memory slots'],
  a_m2: ['Սալիկի վրա M.2 սլոտի առկայությունը կճշտի մենեջերը', 'Наличие слота M.2 на плате уточнит менеджер', 'The manager will confirm the M.2 slot on the board'],
  a_gpu: ['Պրոցեսորում գրաֆիկայի առկայությունը կճշտի մենեջերը', 'Есть ли у процессора графика, уточнит менеджер', 'The manager will confirm if the CPU has graphics'],
  a_port: ['Մոնիտորի միակցիչները կճշտի մենեջերը', 'Разъёмы монитора уточнит менеджер', 'The manager will confirm the monitor connectors'],
  a_psu: ['Սնուցման բլոկի հզորությունը կճշտի մենեջերը․ անհրաժեշտ է, Վտ', 'Мощность блока питания уточнит менеджер. Нужно, Вт', 'The manager will confirm the PSU power. Needed, W'],
  need: ['Խորհուրդ տրվող սնուցման հզորություն', 'Рекомендуемая мощность БП', 'Recommended PSU'], w: ['Վտ', 'Вт', 'W'],
  mb: ['Մայրական սալիկներ', 'Материнские платы', 'Motherboards'], cpu: ['Պրոցեսորներ', 'Процессоры', 'Processors'], cool: ['Սառեցում', 'Охлаждение', 'Cooling'], ram: ['Հիշողության մոդուլներ', 'Модули памяти', 'Memory'],
  hdd: ['Կոշտ սկավառակներ', 'Жесткие диски', 'Hard drives'], ssd: ['SSD կրիչներ', 'Накопители SSD', 'SSD drives'], gpu: ['Վիդեոքարտեր', 'Видеокарты', 'Graphics cards'], odd: ['Դիսկովոդներ', 'Дисководы', 'Optical drives'],
  case: ['Կորպուսներ', 'Корпуса', 'Cases'], psu: ['Սնուցման բլոկներ', 'Блоки питания', 'Power supplies'], kb: ['Ստեղնաշարեր', 'Клавиатуры', 'Keyboards'], mouse: ['Մկնիկներ', 'Мышки', 'Mice'],
  head: ['Ականջակալներ', 'Наушники', 'Headsets'], cam: ['Վեբ տեսախցիկներ', 'Веб камеры', 'Webcams'], mon: ['Մոնիտորներ', 'Мониторы', 'Monitors'], ups: ['Անխափան սնուցման սարքեր', 'ИБП', 'UPS'],
};
const ROWS: [string, [RowKey, string, boolean][]][] = [
  ['g1', [['mb', 'pc', true], ['cpu', 'cpu', true], ['cool', 'spark', false], ['ram', 'grid', true]]],
  ['g2', [['ssd', 'doc', true], ['hdd', 'doc', false], ['gpu', 'monitor', false], ['odd', 'doc', false]]],
  ['g3', [['case', 'tower', true], ['psu', 'ups', true]]],
  ['g4', [['mon', 'monitor', false], ['kb', 'kb', false], ['mouse', 'kb', false], ['head', 'head', false], ['cam', 'user', false], ['ups', 'ups', false]]],
];
const KEY = 'led-asm';
type State = Partial<Record<RowKey, { code: number; q: number }>>;

export function Assembly({ lang, parts }: { lang: Lang; parts: Record<RowKey, Part[]> }) {
  const L = { hy: 0, ru: 1, en: 2 }[lang];
  const tx = (k: string) => (T[k] ?? [k, k, k])[L];
  const [st, setSt] = useState<State>({});
  const [all, setAll] = useState(false);
  useEffect(() => { try { setSt(JSON.parse(localStorage.getItem(KEY) || '{}') || {}); } catch { /* empty */ } }, []);
  const save = (v: State) => { setSt(v); try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* full */ } };

  const { sel, qty, chosen, goods, need, iss } = useMemo(() => {
    const sl: Sel = {}, qt: Qty = {}, ch: [RowKey, Part, number][] = [];
    let g = 0;
    for (const [, rows] of ROWS) for (const [k] of rows) {
      const x = st[k] && parts[k].find((p) => p.code === st[k]!.code); if (!x) continue;
      const q = Math.min(baseMax(k), Math.max(1, st[k]!.q || 1));
      sl[k] = x; qt[k] = q; g += x.price * q; ch.push([k, x, q]);
    }
    return { sel: sl, qty: qt, chosen: ch, goods: g, need: needWatts(sl, qt), iss: check(sl, qt) };
  }, [st, parts]);

  const inCase = sel.case?.p !== undefined; // case with a built-in PSU
  const must = (k: RowKey, r: boolean) => (k === 'psu' && inCase ? false : r || (k === 'gpu' && sel.cpu?.g === false));
  const req = ROWS.flatMap((g) => g[1]).filter((r) => must(r[0], r[2]));
  const done = req.filter((r) => sel[r[0]]).length;
  const bad = iss.some((i) => i.kind !== 'ask');
  const missing = req.filter((r) => !sel[r[0]]);
  const [ovr, setOvr] = useState(false);
  useEffect(() => { if (!bad) setOvr(false); }, [bad]);
  const canCart = chosen.length > 0 && !missing.length && (!bad || ovr);
  const toCart = () => {
    for (const [, x, q] of chosen) {
      add('cart', { id: `p${x.code}`, code: x.code, t: x.name, img: x.image || `/img/placeholder/${x.section || 'default'}.svg`, p: x.price, url: href(lang, `/product/${x.slug}`) }, q);
    }
    toast(tx('added'), tx('go'), href(lang, '/cart'));
  };

  return (
    <main className="wrap asm">
      <nav className="crumbs" aria-label="breadcrumb"><a href={href(lang, '/')}>{tx('home')}</a><span>/</span><b>{tx('title')}</b></nav>
      <div className="asm-head"><div><h1><span className="ic"><Icon name="tool" /></span>{tx('title')}</h1><p>{tx('sub')}</p></div></div>
      <div className="asm-grid">
        <div>
          <div className="asm-card asm-prog"><Icon name="check" /><div>
            <small>{tx('prog')}: <b>{done} / {req.length}</b>{need ? <> · {tx('need')}: <b>{need} {tx('w')}</b></> : null}</small>
            <div className="asm-bar"><i style={{ width: `${(done / req.length) * 100}%` }} /></div>
            <label className="asm-all"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {tx('all')}</label>
          </div></div>
          {ROWS.map(([g, rows]) => (
            <div key={g}>
              <div className="asm-grp">{tx(g)}</div>
              <div className="asm-card">
                {rows.map(([k, icon, r]) => {
                  const x = sel[k], q = qty[k] || 1, w = iss.filter((i) => i.row === k), list = parts[k], max = maxQty(k, sel);
                  // the chosen product stays in the list even when it no longer fits
                  const good = list.filter((p) => p === x || fits(k, p, sel)), rest = list.filter((p) => !good.includes(p));
                  return (
                    <div key={k} className={`asm-row${x ? ' on' : ''}`}>
                      <span className="ic"><Icon name={icon} /></span>
                      <b>{tx(k)}{must(k, r) ? <em>*</em> : null}</b>
                      <PartPicker lang={lang} label={tx(k)} value={x} good={good} rest={rest} showAll={all} disabled={!list.length}
                        placeholder={!list.length ? tx('out') : !good.length ? tx('nofit') : tx('pick')}
                        valueOk={!w.some((i) => i.kind !== 'ask')}
                        onPick={(p) => { const v = { ...st }; if (p) v[k] = { code: p.code, q: 1 }; else delete v[k]; save(v); }} />
                      <span className="asm-q">{x ? <>
                        <button aria-label="−" disabled={q <= 1} onClick={() => save({ ...st, [k]: { code: x.code, q: Math.max(1, q - 1) } })}>−</button><span>{q}</span>
                        <button aria-label="+" disabled={q >= max} onClick={() => save({ ...st, [k]: { code: x.code, q: Math.min(max, q + 1) } })}>+</button>
                      </> : <span>—</span>}</span>
                      <span className="pr">{x ? <a href={href(lang, `/product/${x.slug}`)} style={{ color: 'inherit', textDecoration: 'none' }}>{money(x.price * q)}</a> : money(0)}</span>
                      {x ? <button className="x" aria-label="×" onClick={() => { const v = { ...st }; delete v[k]; save(v); }}>×</button> : <span />}
                      {k === 'psu' && inCase && !x ? <div className="asm-warn ask">ℹ {tx('incase')}{sel.case?.p ? ` (${sel.case.p} ${tx('w')})` : ''}</div> : null}
                      {w.map((i) => <div key={i.key} className={`asm-warn ${i.kind}`}>{i.kind === 'ask' ? 'ℹ' : '⚠'} {tx(i.key)}{i.arg ? ` (${i.arg})` : ''}</div>)}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <aside className="asm-card asm-sum">
          <h3>{tx('sum')}</h3>
          {chosen.length
            ? <ul>{chosen.map(([k, x, q]) => <li key={k}><span>{tx(k)}{q > 1 ? ` ×${q}` : ''}</span><b>{money(x.price * q)}</b></li>)}</ul>
            : <p className="asm-note">{tx('empty')}</p>}
          {chosen.length > 1 ? <div className={`asm-ok${bad ? ' bad' : iss.length ? ' ask' : ''}`}>{bad ? `⚠ ${tx('compBad')}` : iss.length ? `ℹ ${tx('compAsk')}` : `✓ ${tx('compOk')}`}</div> : null}
          <div className="asm-tot"><span>{tx('total')}</span><b>{money(goods)}</b></div>
          <p className="asm-note">{tx('note')}</p>
          {missing.length ? <p className="asm-need">{tx('miss')} {missing.map((r) => tx(r[0])).join(', ')}</p> : null}
          {!missing.length && bad ? <label className="asm-ovr"><input type="checkbox" checked={ovr} onChange={(e) => setOvr(e.target.checked)} /> <span>{tx('ovr')}</span></label> : null}
          <button className="asm-b p big" disabled={!canCart} onClick={() => { if (canCart) toCart(); }}><Icon name="cart" /> {tx('add')}</button>
          <div className="asm-tools">
            <button className="asm-b" disabled={!chosen.length} onClick={() => {
              const t = document.title, d = new Date(), z = (n: number) => String(n).padStart(2, '0');
              document.title = `LED-Computers_${tx('title').replace(/\s+/g, '-')}_${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
              print(); setTimeout(() => { document.title = t; }, 500);
            }}>{tx('print')}</button>
            <button className="asm-b" onClick={() => { save({}); toast(tx('cleared')); }}>{tx('reset')}</button>
          </div>
        </aside>
      </div>
      <AsmPrint lang={lang} rows={chosen} total={goods} need={need} label={(k) => tx(k)}
        status={bad ? 'bad' : iss.length ? 'ask' : 'ok'}
        issues={iss.map((i) => ({ kind: i.kind, text: `${tx(i.key)}${i.arg ? ` (${i.arg})` : ''}` }))} />
    </main>
  );
}
