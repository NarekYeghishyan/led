'use client';
/**
 * PC configurator (/assembly) — port of Design/site-src/assembly_page.html with REAL in-stock parts (lib/assembly.ts):
 * 17 rows in 4 groups (required ones marked *), qty. Checks = lib/compat.ts: products that can't work with the chosen ones are hidden
 * from the lists in every direction ("show all" brings them back in their own group); the rest is a warning or "the manager will confirm";
 * progress, sticky summary, "add to cart" puts every part in the shared cart, print, reset.
 * Choices saved in localStorage `led-asm` as { row: { code, q } } (the home page "Top builds" → Configure preloads it).
 * Removed from the template: demo parts, "cash price −3 %".
 */
import { UsdNote } from '@/components/UsdNote';
import { StatusLine } from '../info/Loyalty';
import { useMine, useQuote, usualPrice } from '@/lib/loyalty';
import { useEffect, useMemo, useState } from 'react';
import { href, money, t, type Lang } from '@/lib/i18n';
import { add, toast } from '@/lib/store';
import { baseMax, check, fits, listKey, maxQty, type ListKey, needWatts, type Part, type Qty, type RowKey, type Sel } from '@/lib/compat';
import { Icon } from '../Icon';
import { PartPicker } from './PartPicker';
import { AsmPrint } from './AsmPrint';
import { ISSUE_TEXT } from '@/lib/compat-text';

const T: Record<string, [string, string, string]> = {
  home: ['Գլխավոր', 'Главная', 'Home'], title: ['Հավաքիր քո համակարգիչը', 'Собери свою конфигурацию', 'Build your own PC'],
  sub: ['Ընտրեք բաղադրիչները․ մենք կստուգենք համատեղելիությունը, կհավաքենք և կփորձարկենք անվճար։', 'Выберите комплектующие — мы проверим совместимость, соберём и протестируем ПК бесплатно.', 'Pick the parts — we check compatibility, assemble and test the PC for free.'],
  g1: ['Համակարգի հիմքը', 'Основа системы', 'Core'], g2: ['Պահեստ և գրաֆիկա', 'Хранение и графика', 'Storage & graphics'], g3: ['Իրան և սնուցում', 'Корпус и питание', 'Case & power'], g4: ['Պերիֆերիկ սարքեր', 'Периферия', 'Peripherals'],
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
  incase: ['Սնուցման բլոկն արդեն կա իրանում', 'Блок питания уже есть в корпусе', 'The case already has a power supply'],
  ...ISSUE_TEXT,
  need: ['Խորհուրդ տրվող սնուցման հզորություն', 'Рекомендуемая мощность БП', 'Recommended PSU'], w: ['Վտ', 'Вт', 'W'],
  mb: ['Մայրական սալիկներ', 'Материнские платы', 'Motherboards'], cpu: ['Պրոցեսորներ', 'Процессоры', 'Processors'], cool: ['Սառեցում', 'Охлаждение', 'Cooling'], ram: ['Հիշողության մոդուլներ', 'Модули памяти', 'Memory'],
  hdd: ['Կոշտ սկավառակներ', 'Жесткие диски', 'Hard drives'], ssd: ['SSD կրիչներ', 'Накопители SSD', 'SSD drives'], ssd2: ['Երկրորդ SSD կրիչ', 'Второй SSD', 'Second SSD'], gpu: ['Տեսաքարտեր', 'Видеокарты', 'Graphics cards'], odd: ['Դիսկովոդներ', 'Дисководы', 'Optical drives'],
  case: ['Իրաններ', 'Корпуса', 'Cases'], psu: ['Սնուցման բլոկներ', 'Блоки питания', 'Power supplies'], kb: ['Ստեղնաշարեր', 'Клавиатуры', 'Keyboards'], mouse: ['Մկնիկներ', 'Мышки', 'Mice'],
  head: ['Ականջակալներ', 'Наушники', 'Headsets'], cam: ['Վեբ տեսախցիկներ', 'Веб камеры', 'Webcams'], mon: ['Մոնիտորներ', 'Мониторы', 'Monitors'], ups: ['Անխափան սնուցման սարքեր', 'ИБП', 'UPS'],
};
const ROWS: [string, [RowKey, string, boolean][]][] = [
  ['g1', [['mb', 'pc', true], ['cpu', 'cpu', true], ['cool', 'spark', false], ['ram', 'grid', true]]],
  ['g2', [['ssd', 'doc', true], ['ssd2', 'doc', false], ['hdd', 'doc', false], ['gpu', 'monitor', false], ['odd', 'doc', false]]],
  ['g3', [['case', 'tower', true], ['psu', 'ups', true]]],
  ['g4', [['mon', 'monitor', false], ['kb', 'kb', false], ['mouse', 'kb', false], ['head', 'head', false], ['cam', 'user', false], ['ups', 'ups', false]]],
];
const KEY = 'led-asm';
type State = Partial<Record<RowKey, { code: number; q: number }>>;

export function Assembly({ lang, parts: site }: { lang: Lang; parts: Record<ListKey, Part[]> }) {
  const mine = useMine(); // a confirmed dealer: the parts get the dealer prices, so the lists, totals and the print sheet follow
  const parts = useMemo(() => (mine?.dealer ? Object.fromEntries(Object.entries(site).map(([k, v]) => [k, v.map((p) => ({ ...p, price: usualPrice(mine, { p: p.price, code: p.code }) }))])) as typeof site : site), [site, mine]);
  const L = { hy: 0, ru: 1, en: 2 }[lang];
  const tx = (k: string) => (T[k] ?? [k, k, k])[L];
  const [st, setSt] = useState<State>({});
  const [all, setAll] = useState(false);
  useEffect(() => { try { setSt(JSON.parse(localStorage.getItem(KEY) || '{}') || {}); } catch { /* empty */ } }, []);
  const save = (v: State) => { setSt(v); try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* full */ } };

  const { sel, qty, chosen, goods, need, iss } = useMemo(() => {
    const sl: Sel = {}, qt: Qty = {}, ch: [RowKey, Part, number][] = [], used: Record<number, number> = {};
    let g = 0;
    for (const [, rows] of ROWS) for (const [k] of rows) {
      const x = st[k] && parts[listKey(k)].find((p) => p.code === st[k]!.code); if (!x) continue;
      const left = (x.st === undefined ? 99 : Math.max(1, x.st)) - (used[x.code] || 0); if (left < 1) continue; // the last piece is already in the other SSD row
      const q = Math.min(baseMax(k), left, Math.max(1, st[k]!.q || 1));
      used[x.code] = (used[x.code] || 0) + q;
      sl[k] = x; qt[k] = q; g += x.price * q; ch.push([k, x, q]);
    }
    return { sel: sl, qty: qt, chosen: ch, goods: g, need: needWatts(sl, qt), iss: check(sl, qt) };
  }, [st, parts]);

  const quote = useQuote(chosen.map(([, x, q]) => ({ code: x.code, q }))); // logged-in customer with a status

  const inCase = sel.case?.p !== undefined; // case with a built-in PSU
  const must = (k: RowKey, r: boolean) => (k === 'psu' && inCase ? false : r || (k === 'gpu' && sel.cpu?.g === false));
  const req = ROWS.flatMap((g) => g[1]).filter((r) => must(r[0], r[2]));
  const has = (k: RowKey) => !!(sel[k] || (k === 'ssd' && sel.ssd2)); // one SSD is enough, in either row
  const done = req.filter((r) => has(r[0])).length;
  const bad = iss.some((i) => i.kind !== 'ask');
  const missing = req.filter((r) => !has(r[0]));
  const [ovr, setOvr] = useState(false);
  useEffect(() => { if (!bad) setOvr(false); }, [bad]);
  const canCart = chosen.length > 0 && !missing.length && (!bad || ovr);
  /** pieces left for row k: the stock minus what the other SSD row took of the same product */
  const stockFor = (k: RowKey, p: Part) => {
    const o = k === 'ssd' ? 'ssd2' : k === 'ssd2' ? 'ssd' : null;
    return (p.st === undefined ? 99 : Math.max(1, p.st)) - (o && sel[o]?.code === p.code ? qty[o] || 1 : 0);
  };
  const toCart = () => {
    let short = 0;
    for (const [, x, q] of chosen) {
      short += add('cart', { id: `p${x.code}`, code: x.code, t: x.name, img: x.image || `/img/placeholder/${x.section || 'default'}.svg`, p: x.price, max: x.st, url: href(lang, `/product/${x.slug}`) }, q);
    }
    toast(short ? t(lang, 'partsLess') : tx('added'), tx('go'), href(lang, '/cart'));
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
                  const x = sel[k], q = qty[k] || 1, w = iss.filter((i) => i.row === k), list = parts[listKey(k)].filter((p) => p === x || stockFor(k, p) > 0);
                  const slots = maxQty(k, sel, qty), left = x ? stockFor(k, x) : 99, max = Math.min(slots, left);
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
                      {x && q >= left && left < slots ? <div className="asm-warn ask">ℹ {t(lang, 'lastN', { n: x.st! })}</div> : null}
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
          {goods ? <StatusLine lang={lang} quote={quote} guest={false} /> : null}
          <div className="asm-tot"><span>{tx('total')}</span><b>{money(goods ? quote?.total ?? goods : 0)}</b></div>
          {goods ? <UsdNote lang={lang} amd={quote?.total ?? goods} /> : null}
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
