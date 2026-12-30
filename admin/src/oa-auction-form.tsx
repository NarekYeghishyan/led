/**
 * New auctions on OnlineAjurd (/admin/onlineajurd/auctions/new, super admin; backend onlineajurd-auctions.ts): one or many products, prices worked out from per
 * cents of the site's price (each can be typed over), common times. Products come from the search here, ticked in «Товары», from a product card, or from a
 * finished auction ("again"). Also the small window that changes one auction.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, type Paged, type ProductRow } from './api';
import { useI18n } from './i18n';
import { dayTime, many, money, OaHead, type OaLink, OaNoKey, OaRights, OaTrouble, type Tx, useOaError, useTx, useWhy, type Why } from './oa-common';

export interface Terms { start: number; step: number; buyNow: number | null; days: number; hour: number; codeHours: number }
export interface Again { times: number; drop: number }
/** What "again" and the other pages open the form with. */
export interface NewAuction { codes?: number[]; prevId?: number; terms?: Terms }
interface Prod {
  id: number; code: number; name: string; photo: string | null; price: number; /** Access «Диллерская цена2» in ֏ */ dealer: number | null; qty: number; free: number; hidden: boolean; why: Why[];
  there: { url: string | null; stock: number | null } | null; busy: number; last: { id: number; result: string; bids: number; price: number | null; start: number; at: string }[];
}
interface Loaded { key: boolean; lack: string[] | null; link: OaLink; items: Prod[]; form: { startPct: number; stepPct: number; buyPct: number | null; days: number; hour: number; codeHours: number; again: Again | null; tell: boolean } }

const HOUR = 3_600_000, DAY = 24 * HOUR, AM = 4 * HOUR; // Armenia: UTC+4 all year
const MANY = 100, QUIET = 20;
/** whole hundreds from 1000 ֏ up, as prices usually are */
const round = (x: number) => (x >= 1000 ? Math.round(x / 100) * 100 : Math.max(10, Math.round(x / 10) * 10));
/** the nearest of 10, 20, 50, 100, 200, 500, 1000… */
const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(Math.max(10, x))); return [1, 2, 5, 10].map((k) => k * p).reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a)); };
/** The next start price after a round without bids: the same in backend/src/onlineajurd-auctions.ts. */
export const cheaper = (start: number, drop: number) => { const x = start * (1 - drop / 100); return Math.max(1, x >= 1000 ? Math.round(x / 100) * 100 : Math.round(x)); };
export const rounds = (start: number, a: Again | null) => { const l = [start]; for (let i = 0; a && i < a.times; i++) l.push(cheaper(l[i], a.drop)); return l; };
/** When it ends: so many Armenian days after the day of the start, at the full hour. */
export const endOf = (start: number, days: number, hour: number) => Math.floor((start + AM) / DAY) * DAY + days * DAY + hour * HOUR - AM;
const toField = (t: number) => new Date(t + AM).toISOString().slice(0, 16), fromField = (s: string) => Date.parse(`${s}:00+04:00`);
/** tomorrow at 10:00 */
const morning = () => Math.floor((Date.now() + AM) / DAY + 1) * DAY + 10 * HOUR - AM;

const TX = {
  title: ['Новые аукционы', 'New auctions'], back: ['Аукционы', 'Auctions'],
  s1: ['Товары и цены', 'Products and prices'], s2: ['Время', 'Time'], s3: ['Чем закончится', 'How it ends'],
  find: ['Найти товар: название или код…', 'Find a product: name or code…'], nothing: ['Ничего не найдено', 'Nothing found'], chosen: ['выбран', 'chosen'], unknown: ['Не найдены товары с кодами: {l}', 'No products with the codes: {l}'],
  empty: ['Выберите один или несколько товаров. Можно также отметить их в разделе «Товары» и нажать «Аукцион на OnlineAjurd».', 'Choose one or more products. You can also tick them in "Products" and press "Auction on OnlineAjurd".'],
  pStart: ['Начальная цена, % от цены сайта', 'Start price, % of the site price'], pStep: ['Шаг ставки, %', 'Bid step, %'], pBuy: ['«Купить сразу», %', '"Buy now", %'], pBuyOff: ['без «Купить сразу»', 'no "Buy now"'],
  pNote: ['Суммы ниже считаются от цены на сайте. Любую можно исправить вручную.', 'The sums below follow the site price. Each can be typed over.'],
  start: ['Начальная цена', 'Start price'], step: ['Шаг ставки', 'Bid step'], buy: ['Купить сразу', 'Buy now'], none: ['нет', 'none'], ofSite: ['{n} % от цены сайта', '{n} % of the site price'], calc: ['Вернуть расчёт', 'Back to the per cents'],
  site: ['на сайте {p}', '{p} on the site'], pcs: ['в наличии {n} шт', '{n} in stock'], dealer: ['диллерская цена 2: {p}', 'dealer price 2: {p}'], remove: ['Убрать', 'Remove'], checking: ['Проверяем…', 'Checking…'],
  low: ['Начальная цена ниже диллерской цены 2. Если придёт один участник, товар уйдёт за {p}.', 'The start price is below dealer price 2. With a single bidder the product goes for {p}.'],
  one: ['Последняя штука. Если её купят в магазине, аукцион без ставок снимется сам, а со ставками решать придётся вам.', 'The last piece. If the store sells it, an auction without bids is taken off by itself; with bids you will have to decide.'],
  full: ['Свободных штук нет: все заняты аукционами или кодами покупателей.', 'No free piece: all are taken by auctions or codes of buyers.'], twice: ['Уже на аукционе: {n} шт', 'On auction already: {n}'], hidden: ['На сайте товар скрыт, но на аукцион его выставить можно.', 'Hidden on the site, but it can be put up for auction.'],
  before: ['Раньше', 'Before'], fixIt: ['Исправить в карточке товара', 'Correct on the product card'], badBuy: ['«Купить сразу» должно быть выше начальной цены.', '"Buy now" must be above the start price.'], badNum: ['Укажите начальную цену и шаг.', 'Enter the start price and the step.'],
  days: ['Сколько идёт', 'How long'], hour: ['Закончится в', 'Ends at'], hourNote: ['Лучше вечером: последние ставки делают в последние минуты. Ставка в последние 2 минуты продлевает аукцион на 2 минуты.', 'Evenings work best: people bid in the last minutes. A bid in the last 2 minutes adds 2 minutes.'],
  when: ['Начать', 'Start'], w_now: ['Сейчас', 'Now'], w_at: ['В выбранное время', 'At a chosen time'], w_row: ['По очереди', 'One after another'], perDay: ['в день', 'a day'], from: ['начиная с', 'from'], at: ['Начало', 'Start'], amTime: ['время Армении', 'Armenian time'],
  ends: ['Закончится: {t}', 'Ends: {t}'], endsRow: ['Первый начнётся {a}, последний закончится {b}.', 'The first starts {a}, the last ends {b}.'], past: ['Это время уже прошло: начнём сразу.', 'This time has passed: it starts at once.'],
  code: ['Сколько победитель может прийти за товаром', 'How long the winner has to come'], h: ['{n} ч', '{n} h'],
  again: ['Если ставок не будет, повторить', 'If nobody bids, repeat'], times: ['раз', 'times'], drop: ['каждый раз дешевле на, %', 'cheaper each time by, %'], chain: ['Например: {l}', 'For example: {l}'], againNote: ['Повтор начинается сразу после окончания. Те, кто следил за лотом, получат сообщение.', 'The next round starts right after the end. People who watched the lot get a message.'],
  tell: ['Сообщить на OnlineAjurd тем, кто ищет такие товары', 'Tell people on OnlineAjurd who look for such products'], tellNote: ['Больше {n} аукционов сразу: лучше без сообщений, иначе люди получат их слишком много.', 'More than {n} auctions at once: better without messages, or people get too many.'],
  sum: ['Сумма начальных цен {p} ({n} % от цен сайта)', 'Start prices {p} in all ({n} % of the site prices)'], publish: ['Опубликовать', 'Publish'], plan: ['Запланировать', 'Schedule'],
  need: ['Выберите товары', 'Choose products'], noRights: ['Сначала дайте ключу права', 'First give the key its permissions'], fixFirst: ['Исправьте или уберите товары с красной пометкой', 'Correct or remove the products marked in red'], tooMany: ['Не больше {n} товаров за один раз', 'No more than {n} products at once'], wait: ['Проверяем товары…', 'Checking the products…'],
  q: ['{n} на OnlineAjurd?\n\nРезервной цены там нет: товар достанется тому, кто предложит больше всех, даже если это начальная цена. После первой ставки изменить условия или снять аукцион нельзя.', '{n} on OnlineAjurd?\n\nThere is no reserve price: whoever bids most gets the product, even at the start price. After the first bid the terms cannot be changed and the auction cannot be taken off.'],
  edit: ['Условия аукциона', 'Terms of the auction'], save: ['Сохранить', 'Save'], cancel: ['Отмена', 'Cancel'], locked: ['Ставки уже есть, поэтому изменить можно только повтор.', 'There are bids already, so only the repeats can be changed.'],
  r_sold: ['продан', 'sold'], r_unsold: ['не выкуплен', 'not collected'], r_nobids: ['без ставок', 'no bids'], r_withdrawn: ['снят', 'taken off'], r_gone: ['снят', 'taken off'], r_blocked: ['заблокирован', 'blocked'], r_failed: ['не начался', 'did not start'],
} as const;
type T = Tx<keyof typeof TX>;
const auctions = (n: number, ru: boolean) => (ru ? many(n, 'аукцион', 'аукциона', 'аукционов') : `${n} auction${n === 1 ? '' : 's'}`);
const daysText = (n: number, ru: boolean) => (ru ? many(n, 'день', 'дня', 'дней') : `${n} day${n === 1 ? '' : 's'}`);

/** A whole number, grouped while nobody types in it. */
export function Num({ value, onChange, label, unit, placeholder, max = 9, disabled }: { value: string; onChange: (v: string) => void; label: string; unit?: string; placeholder?: string; max?: number; disabled?: boolean }) {
  const [on, setOn] = useState(false);
  return <span className="oau-num"><input inputMode="numeric" aria-label={label} disabled={disabled} placeholder={placeholder} value={on || !value ? value : Number(value).toLocaleString('ru-RU')}
    onFocus={() => setOn(true)} onBlur={() => setOn(false)} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, max))} />{unit && <i>{unit}</i>}</span>;
}
function Chips<V extends number>({ list, value, onChange, text, label, disabled }: { list: readonly V[]; value: V; onChange: (v: V) => void; text: (v: V) => string; label: string; disabled?: boolean }) {
  const all = list.includes(value) ? list : [...list, value].sort((a, b) => a - b);
  return <div className="oau-chips" role="group" aria-label={label}>{all.map((v) => <button key={v} type="button" disabled={disabled} aria-pressed={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{text(v)}</button>)}</div>;
}
/** How long, until which hour, how long the winner has */
interface Times { days: number; hour: number; codeHours: number }
const DaysField = ({ v, set, tx, ru, off }: { v: Times; set: (x: Partial<Times>) => void; tx: T; ru: boolean; off?: boolean }) => (
  <div className="oau-two">
    <div><div className="oau-l">{tx('days')}</div><Chips list={[1, 2, 3, 5, 7]} value={v.days} disabled={off} onChange={(days) => set({ days })} text={(n) => daysText(n, ru)} label={tx('days')} /></div>
    <label><div className="oau-l">{tx('hour')}</div><select value={v.hour} disabled={off} onChange={(e) => set({ hour: Number(e.target.value) })}>{Array.from({ length: 14 }, (_, i) => i + 9).map((h) => <option key={h} value={h}>{h}:00</option>)}</select></label>
  </div>
);
const CodeField = ({ v, set, tx, off }: { v: Times; set: (x: Partial<Times>) => void; tx: T; off?: boolean }) => (
  <div><div className="oau-l">{tx('code')}</div><Chips list={[24, 48, 72]} value={v.codeHours} disabled={off} onChange={(codeHours) => set({ codeHours })} text={(n) => tx('h', { n })} label={tx('code')} /></div>
);
/** Nobody bid: so many times more, so many per cent cheaper. `start` = an example. */
function AgainField({ v, set, start, tx }: { v: Again | null; set: (x: Again | null) => void; start: number; tx: T }) {
  return (
    <div className="oau-again">
      <label className="check"><input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked ? { times: 2, drop: 10 } : null)} /> {tx('again')}</label>
      {v && <>
        <div className="oau-row"><select aria-label={tx('again')} value={v.times} onChange={(e) => set({ ...v, times: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select><span>{tx('times')},</span>
          <label className="oau-row">{tx('drop')}<select value={v.drop} onChange={(e) => set({ ...v, drop: Number(e.target.value) })}>{[...new Set([0, 5, 10, 15, 20, 25, 30, 40, 50, v.drop])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}</option>)}</select></label></div>
        {start > 0 && <p className="small">{tx('chain', { l: rounds(start, v).map(money).join(' → ') })}</p>}
        <p className="small muted">{tx('againNote')}</p>
      </>}
    </div>
  );
}

/** Products by name or code, with photos. What isn't on the site is found by its code or name as well, only without a photo. */
function Finder({ codes, add, tx }: { codes: number[]; add: (code: number) => void; tx: T }) {
  const [q, setQ] = useState(''), [res, setRes] = useState<{ code: number; name: string; image?: string | null; price: number | null }[] | null>(null);
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) { setRes(null); return; }
    let on = true;
    const t = setTimeout(async () => {
      const site = await api<{ items: { code: number; name: string; image: string | null; price: number }[] }>(`/shop/products?limit=8&q=${encodeURIComponent(s)}`).then((r) => r.items, () => []);
      const l = site.length ? site : await api<Paged<ProductRow>>(`/admin/products?stock=in&limit=8&search=${encodeURIComponent(s)}`).then((r) => r.items.map((p) => ({ code: p.externalId, name: p.name, price: p.priceAmd })), () => []);
      if (on) setRes(l);
    }, 300);
    return () => { on = false; clearTimeout(t); };
  }, [q]);
  return (
    <div className="oau-find" onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); }}>
      <input type="search" value={q} placeholder={tx('find')} aria-label={tx('find')} onChange={(e) => setQ(e.target.value)} />
      {res && <div className="oau-res">{!res.length && <p className="muted small">{tx('nothing')}</p>}{res.map((r) => (
        <button key={r.code} type="button" disabled={codes.includes(r.code)} onClick={() => { add(r.code); setQ(''); }}>
          {r.image ? <img src={r.image} alt="" /> : <i />}<span>{r.name}<small className="muted"> #{r.code}</small></span><b>{codes.includes(r.code) ? tx('chosen') : r.price ? money(r.price) : ''}</b></button>
      ))}</div>}
    </div>
  );
}

/** Typed by hand; what isn't here follows the per cents. */
interface Own { start?: string; step?: string; buy?: string }
interface Common extends Times { startPct: string; stepPct: string; buyPct: string; buyOn: boolean; again: Again | null; tell: boolean }
type When = 'now' | 'at' | 'row';

export function AuctionNewPage() {
  const tx = useTx(TX), ru = useI18n().lang === 'ru', oaError = useOaError(), whyText = useWhy(), nav = useNavigate(), from = useLocation().state as NewAuction | null;
  const [codes, setCodes] = useState<number[]>(() => [...new Set(from?.codes ?? [])]), [prods, setProds] = useState<Record<number, Prod | null>>({}), [own, setOwn] = useState<Record<number, Own>>({});
  const [f, setF] = useState<Common | null>(null), [oa, setOa] = useState<Pick<Loaded, 'key' | 'lack' | 'link'> | null>(null), [when, setWhen] = useState<When>('now'), [at, setAt] = useState(() => toField(morning())), [per, setPer] = useState(1);
  const [toldBy, setToldBy] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');

  // the form's last settings come with the first answer, products as they are chosen
  const missing = codes.filter((c) => !(c in prods)).slice(0, MANY).join(',');
  useEffect(() => {
    if (f && !missing) return;
    let on = true;
    api<Loaded>(`/admin/onlineajurd/auctions/products?codes=${missing}`).then((r) => {
      if (!on) return;
      setOa(r); setErr('');
      const got = Object.fromEntries(missing.split(',').filter(Boolean).map((c) => [c, r.items.find((x) => x.code === Number(c)) ?? null]));
      setProds((p) => ({ ...p, ...got }));
      if (f) return;
      const t = from?.terms, { form: d } = r;
      setF({ startPct: String(d.startPct), stepPct: String(d.stepPct), buyPct: String(d.buyPct ?? 100), buyOn: d.buyPct !== null, days: t?.days || d.days, hour: t?.hour || d.hour, codeHours: t?.codeHours || d.codeHours, again: d.again, tell: d.tell });
      if (t && from?.codes?.length === 1) setOwn({ [from.codes[0]]: { start: String(t.start), step: String(t.step), buy: t.buyNow ? String(t.buyNow) : '' } });
    }).catch((e) => { if (on) setErr(oaError(e.message)); });
    return () => { on = false; };
  }, [missing]); // eslint-disable-line react-hooks/exhaustive-deps

  const pct = (s: string) => Number(s.replace(',', '.')) || 0, first = when === 'now' ? Date.now() : fromField(at) || Date.now(), planned = when !== 'now' && first > Date.now();
  const rows = useMemo(() => (f ? codes.map((c) => prods[c]).filter((p): p is Prod => !!p).map((p) => {
    const o = own[p.code] ?? {}, start = o.start ?? String(round((p.price * pct(f.startPct)) / 100)), b = pct(f.buyPct);
    const buy = o.buy ?? (f.buyOn && b > 0 ? String(b === 100 ? p.price : round((p.price * b) / 100)) : ''), step = o.step ?? String(nice((p.price * pct(f.stepPct)) / 100));
    const bad = p.why.length ? whyText(p.why) : p.qty < 1 || (p.free < 1 && !planned) ? [tx('full')] : !Number(start) || !Number(step) ? [tx('badNum')] : buy && Number(buy) <= Number(start) ? [tx('badBuy')] : [];
    return { p, start, step, buy, bad, own: !!own[p.code] };
  }) : []), [codes, prods, own, f, planned, ru]); // eslint-disable-line react-hooks/exhaustive-deps
  if (oa && !oa.key) return <OaNoKey />;

  const lost = codes.filter((c) => prods[c] === null), checking = !!missing, n = rows.length, set = (x: Partial<Common>) => setF((v) => v && { ...v, ...x });
  const type = (c: number, x: Own) => setOwn((v) => ({ ...v, [c]: { ...v[c], ...x } })), remove = (c: number) => { setCodes((l) => l.filter((x) => x !== c)); setOwn(({ [c]: _, ...rest }) => rest); };
  const startOf = (i: number) => (when === 'row' ? first + Math.floor(i / per) * DAY : first), last = startOf(Math.max(0, n - 1));
  const sum = rows.reduce((s, r) => s + Number(r.start), 0), site = rows.reduce((s, r) => s + r.p.price, 0), tell = toldBy ? !!f?.tell : !!f?.tell && n <= QUIET;
  const stop = oa?.lack?.length ? tx('noRights') : !n ? (checking ? tx('wait') : tx('need')) : codes.length > MANY ? tx('tooMany', { n: MANY }) : checking ? tx('wait') : rows.some((r) => r.bad.length) ? tx('fixFirst') : '';

  async function publish() {
    if (!f || stop || !confirm(tx('q', { n: `${tx(planned ? 'plan' : 'publish')} ${auctions(n, ru)}` }))) return;
    setBusy(true); setErr('');
    try {
      const items = rows.map((r, i) => ({ code: r.p.code, start: Number(r.start), step: Number(r.step), buyNow: r.buy ? Number(r.buy) : null, startAt: planned ? new Date(startOf(i)).toISOString() : null, prevId: n === 1 && from?.codes?.[0] === r.p.code ? from.prevId : undefined }));
      await api('/admin/onlineajurd/auctions', { method: 'POST', body: JSON.stringify({ items, common: { days: f.days, hour: f.hour, codeHours: f.codeHours, again: f.again, tell, startPct: pct(f.startPct), stepPct: pct(f.stepPct), buyPct: f.buyOn ? pct(f.buyPct) : null } }) });
      nav(`/onlineajurd/auctions?tab=${planned ? 'plan' : 'run'}`, { replace: true });
    } catch (e) { setErr(oaError((e as Error).message)); setBusy(false); }
  }

  const pctField = (k: 'startPct' | 'stepPct' | 'buyPct', label: string, extra?: ReactNode) => (
    <label><div className="oau-l">{label}</div><span className="oau-row"><span className="oau-num pct"><input inputMode="decimal" value={f![k]} disabled={k === 'buyPct' && !f!.buyOn} onChange={(e) => set({ [k]: e.target.value.replace(/[^\d.,]/g, '').slice(0, 5) })} /><i>%</i></span>{extra}</span></label>
  );
  return (
    <>
      <OaHead />
      <p className="oau-back"><Link to="/onlineajurd/auctions">← {tx('back')}</Link></p>
      {oa && <><OaTrouble link={oa.link} /><OaRights lack={oa.lack} /></>}
      <h2 className="oau-h">{tx('title')}</h2>
      {!f ? (err ? <div className="error">{err}</div> : <p className="muted">…</p>) : <div className="oau-form">
        <section className="card">
          <h3>1. {tx('s1')}</h3>
          <Finder codes={codes} add={(c) => setCodes((l) => (l.includes(c) ? l : [...l, c]))} tx={tx} />
          {!codes.length && <p className="muted small">{tx('empty')}</p>}
          {!!lost.length && <div className="error">{tx('unknown', { l: lost.join(', ') })} <button type="button" className="link-btn" onClick={() => setCodes((l) => l.filter((c) => !lost.includes(c)))}>{tx('remove')}</button></div>}
          {!!codes.length && <>
            <div className="oau-pcts">
              {pctField('startPct', tx('pStart'))}{pctField('stepPct', tx('pStep'))}
              {pctField('buyPct', tx('pBuy'), <span className="check small"><input type="checkbox" checked={!f.buyOn} onChange={(e) => set({ buyOn: !e.target.checked })} /> {tx('pBuyOff')}</span>)}
            </div>
            <p className="small muted">{tx('pNote')}</p>
            <ul className="oau-items">{rows.map(({ p, start, step, buy, bad, own: mine }) => (
              <li key={p.code} className={bad.length ? 'bad' : ''}>
                {p.photo ? <img src={p.photo} alt="" loading="lazy" /> : <i className="oau-noimg" />}
                <div className="oau-it">
                  <Link to={`/products/${p.id}`} target="_blank">{p.name}</Link>
                  <span className="muted small">#{p.code} · {tx('site', { p: money(p.price) })} · {tx('pcs', { n: p.qty })}{p.dealer ? ` · ${tx('dealer', { p: money(p.dealer) })}` : ''}</span>
                  {bad.map((b) => <span key={b} className="small oau-bad">{b}{!!p.why.length && <> <Link to={`/products/${p.id}`} target="_blank">{tx('fixIt')} ↗</Link></>}</span>)}
                  {!bad.length && !!p.dealer && Number(start) < p.dealer && <span className="small oau-warn">{tx('low', { p: money(Number(start)) })}</span>}
                  {!bad.length && p.free === 1 && <span className="small oau-warn">{tx('one')}</span>}
                  {p.hidden && !bad.length && <span className="small muted">{tx('hidden')}</span>}
                  {(p.busy > 0 || p.last.length > 0) && <span className="small muted">{[p.busy ? tx('twice', { n: p.busy }) : '', p.last.length ? `${tx('before')}: ${p.last.map((l) => `${tx(`r_${l.result}` as keyof typeof TX)} ${money(l.result === 'sold' || l.bids ? l.price ?? l.start : l.start)}`).join(', ')}` : ''].filter(Boolean).join(' · ')}</span>}
                </div>
                <div className="oau-pr">
                  <label><span className="oau-l">{tx('start')}</span><Num value={start} label={tx('start')} unit="֏" onChange={(v) => type(p.code, { start: v })} /><small className="muted">{tx('ofSite', { n: Math.round((Number(start) / p.price) * 100) })}</small></label>
                  <label><span className="oau-l">{tx('step')}</span><Num value={step} label={tx('step')} unit="֏" onChange={(v) => type(p.code, { step: v })} /></label>
                  <label><span className="oau-l">{tx('buy')}</span><Num value={buy} label={tx('buy')} unit="֏" placeholder={tx('none')} onChange={(v) => type(p.code, { buy: v })} />{!!buy && <small className="muted">{tx('ofSite', { n: Math.round((Number(buy) / p.price) * 100) })}</small>}</label>
                </div>
                <div className="oau-x">{mine && <button type="button" className="ghost" title={tx('calc')} aria-label={tx('calc')} onClick={() => setOwn(({ [p.code]: _, ...rest }) => rest)}>↺</button>}
                  <button type="button" className="ghost bad" title={tx('remove')} aria-label={`${tx('remove')}: ${p.name}`} onClick={() => remove(p.code)}><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2l-6 6" /></svg></button></div>
              </li>
            ))}{checking && <li className="muted">{tx('checking')}</li>}</ul>
          </>}
        </section>

        <section className="card">
          <h3>2. {tx('s2')}</h3>
          <DaysField v={f} set={set} tx={tx} ru={ru} />
          <p className="small muted">{tx('hourNote')}</p>
          <fieldset className="oau-when"><legend className="oau-l">{tx('when')}</legend>
            {(['now', 'at', 'row'] as const).filter((w) => w !== 'row' || n > 1).map((w) => <label key={w} className="check"><input type="radio" name="oau-when" checked={when === w} onChange={() => setWhen(w)} /> {tx(`w_${w}`)}</label>)}
          </fieldset>
          {when !== 'now' && <div className="oau-row">
            {when === 'row' && <><select aria-label={tx('perDay')} value={per} onChange={(e) => setPer(Number(e.target.value))}>{[1, 2, 3, 5, 10].map((x) => <option key={x} value={x}>{x}</option>)}</select><span>{tx('perDay')}, {tx('from')}</span></>}
            <input type="datetime-local" aria-label={tx('at')} value={at} min={toField(Date.now())} max={toField(Date.now() + 60 * DAY)} onChange={(e) => setAt(e.target.value)} /><span className="muted small">{tx('amTime')}</span>
          </div>}
          <p className="oau-ends">{when !== 'now' && !planned ? tx('past') : when === 'row' ? tx('endsRow', { a: dayTime(first, ru), b: dayTime(endOf(last, f.days, f.hour), ru) }) : tx('ends', { t: dayTime(endOf(first, f.days, f.hour), ru) })}</p>
        </section>

        <section className="card">
          <h3>3. {tx('s3')}</h3>
          <CodeField v={f} set={set} tx={tx} />
          <AgainField v={f.again} set={(again) => set({ again })} start={Number(rows[0]?.start) || 0} tx={tx} />
          <label className="check"><input type="checkbox" checked={tell} onChange={(e) => { setToldBy(true); set({ tell: e.target.checked }); }} /> {tx('tell')}</label>
          {n > QUIET && <p className="small muted">{tx('tellNote', { n: QUIET })}</p>}
        </section>

        <div className="oau-bar card">
          <div>{n > 0 && <><b>{auctions(n, ru)}</b><span className="small muted">{tx('sum', { p: money(sum), n: site ? Math.round((sum / site) * 100) : 0 })}</span></>}</div>
          <div className="oau-row">{(err || stop) && <span className={`small${err || (n > 0 && !checking) ? ' oau-bad' : ' muted'}`} role={err ? 'alert' : undefined}>{err || stop}</span>}
            <button type="button" disabled={busy || !!stop} onClick={() => void publish()}>{tx(planned ? 'plan' : 'publish')}</button></div>
        </div>
      </div>}
    </>
  );
}

/** The terms of one auction: all of them while nobody has bid, afterwards only the repeats. */
export function EditTerms({ x, onClose, onSaved }: { x: { id: number; name: string; terms: Terms; again: Again | null; tell: boolean; startAt: string; bids: number; planned: boolean; sitePrice: number | null }; onClose: () => void; onSaved: () => void }) {
  const tx = useTx(TX), ru = useI18n().lang === 'ru', oaError = useOaError(), was = x.terms, off = x.bids > 0;
  const [start, setStart] = useState(String(was.start)), [step, setStep] = useState(String(was.step)), [buy, setBuy] = useState(was.buyNow ? String(was.buyNow) : ''), [t, setT] = useState<Times>({ days: was.days, hour: was.hour, codeHours: was.codeHours });
  const [again, setAgain] = useState(x.again), [tell, setTell] = useState(x.tell), [at, setAt] = useState(toField(Date.parse(x.startAt))), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const bad = !Number(start) || !Number(step) ? tx('badNum') : buy && Number(buy) <= Number(start) ? tx('badBuy') : '';
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  async function save() {
    setBusy(true); setErr('');
    try {
      await api(`/admin/onlineajurd/auctions/${x.id}`, { method: 'PATCH', body: JSON.stringify({ again, ...(off ? {} : { start: Number(start), step: Number(step), buyNow: buy ? Number(buy) : null, ...t }), ...(x.planned ? { tell, ...(at !== toField(Date.parse(x.startAt)) ? { startAt: new Date(fromField(at)).toISOString() } : {}) } : {}) }) });
      onSaved();
    } catch (e) { setErr(oaError((e as Error).message)); setBusy(false); }
  }
  const pc = (v: string) => (x.sitePrice && Number(v) ? <small className="muted">{tx('ofSite', { n: Math.round((Number(v) / x.sitePrice) * 100) })}</small> : null);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal card oau-form oau-edit" role="dialog" aria-modal="true" aria-label={tx('edit')}>
        <div className="modal-head"><h2>{tx('edit')}</h2><button type="button" className="ghost" aria-label={tx('cancel')} onClick={onClose}><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2l-6 6" /></svg></button></div>
        <p className="small muted">{x.name}</p>
        {off ? <p>{tx('locked')}</p> : <>
          <div className="oau-pr">
            <label><span className="oau-l">{tx('start')}</span><Num value={start} label={tx('start')} unit="֏" onChange={setStart} />{pc(start)}</label>
            <label><span className="oau-l">{tx('step')}</span><Num value={step} label={tx('step')} unit="֏" onChange={setStep} /></label>
            <label><span className="oau-l">{tx('buy')}</span><Num value={buy} label={tx('buy')} unit="֏" placeholder={tx('none')} onChange={setBuy} />{pc(buy)}</label>
          </div>
          {x.planned && <label><span className="oau-l">{tx('at')} ({tx('amTime')})</span><input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>}
          <DaysField v={t} set={(v) => setT({ ...t, ...v })} tx={tx} ru={ru} />
          <CodeField v={t} set={(v) => setT({ ...t, ...v })} tx={tx} />
        </>}
        <AgainField v={again} set={setAgain} start={Number(start) || 0} tx={tx} />
        {x.planned && <label className="check"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} /> {tx('tell')}</label>}
        {(err || bad) && <div className="error">{err || bad}</div>}
        <div className="oau-row"><button type="button" disabled={busy || !!bad} onClick={() => void save()}>{tx('save')}</button><button type="button" className="secondary" disabled={busy} onClick={onClose}>{tx('cancel')}</button></div>
      </div>
    </div>
  );
}
