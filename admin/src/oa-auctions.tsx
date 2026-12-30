/**
 * "OnlineAjurd" → «Аукционы» (/admin/onlineajurd/auctions, super admin; backend onlineajurd-auctions.ts). The list: first what a person has to decide, then what
 * runs, is planned, waits for a buyer, is over. /auctions/<id> = one auction with its bids, rounds, codes and who did what. New ones: oa-auction-form.tsx.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { type Again, EditTerms, endOf, type NewAuction, rounds, type Terms } from './oa-auction-form';
import { dayTime, Left, many, money, OaHead, type OaLink, OaNoKey, OaRights, type OaShop, OaTrouble, setClock, time, type Trouble, useOaError, useOaLog, usePoll, useTx, useWhy, type Why } from './oa-common';

interface Buyer { status: string; amount: number; until: string | null; place: number | null; code: string }
interface Offer { place: number; amount: number; bidderName: string; codeValidHours: number; decideBy: string; dropped: { amount: number; status: string; name: string } | null }
interface Line {
  id: number; /** false = made by hand in the shop's pages over there */ own: boolean; productId: number | null; code: number | null; name: string; photo: string | null; s: string; why?: Why[]; trouble?: Trouble;
  terms: Terms; again: Again | null; tell: boolean; run: number; price: number | null; bids: number; bidders: number; hearts: number; startAt: string; startsAt: string | null; endsAt: string | null; overAt: string | null;
  url: string | null; sitePrice: number | null; /** its piece was sold in the store */ short: boolean; buyer: Buyer | null; offer: Offer | null;
}
interface View { key: boolean; link: OaLink; shop: OaShop | null; lack: string[] | null; items: Line[]; sold: { n: number; sum: number; pct: number | null }; over: number; now: string }
interface Detail extends Line {
  createdBy: string | null; createdAt: string; bidList: { amount: number; isAuto: boolean; createdAt: string; bidderName: string; leading: boolean }[] | null;
  chain: { id: number; run: number; step: string; result: string | null; price: number | null; bids: number; start: number; at: string }[];
  codes: { code: string; status: string; place: number | null; amount: number; until: string | null; at: string; closedAt: string | null }[];
  log: { at: string; action: string; changes: Record<string, [unknown, unknown]> }[]; lack: string[] | null; link: OaLink;
}
type Tab = 'run' | 'plan' | 'wait' | 'over';

const TX = {
  note: ['Товары сайта на аукционах OnlineAjurd. На время аукциона одна штука откладывается для победителя, на сайте остаток не меняется.', "Products of the site on OnlineAjurd's auctions. While an auction runs, one piece is kept for the winner; the stock on the site does not change."],
  add: ['+ Новый аукцион', '+ New auction'], first: ['Создать первый аукцион', 'Make the first auction'],
  need: ['Требуют решения', 'Need a decision'], t_run: ['Идут', 'Running'], t_plan: ['Запланированы', 'Planned'], t_wait: ['Ждут покупателя', 'Waiting for the buyer'], t_over: ['Завершены', 'Over'],
  e_run: ['Сейчас аукционов нет.', 'No auctions are running.'], e_plan: ['Запланированных аукционов нет.', 'No planned auctions.'], e_wait: ['Никого не ждём.', 'Nobody is expected.'], e_over: ['Завершённых аукционов пока нет.', 'No auction is over yet.'], notFound: ['Ничего не найдено', 'Nothing found'],
  q_run: ['Идут сейчас', 'Running now'], q_bid: ['Уже предложено', 'Bid so far'], q_wait: ['Ждём оплату', 'To be paid'], q_sold: ['Продано за 30 дней', 'Sold in 30 days'], ofSite: ['{n} % от цены сайта', '{n} % of the site price'],
  product: ['Товар', 'Product'], price: ['Цена', 'Price'], bids: ['Ставки', 'Bids'], ends: ['Закончится', 'Ends'], starts: ['Начнётся', 'Starts'], state: ['Состояние', 'State'], sum: ['Сумма', 'Sum'], until: ['Ждём до', 'Expected until'], when: ['Закончился', 'Ended'], terms: ['Условия', 'Terms'],
  from: ['от {p}', 'from {p}'], none: ['ставок нет', 'no bids'], people: ['участников: {n}', 'bidders: {n}'], hearts: ['следят: {n}', 'watching: {n}'], left: ['осталось', 'left'],
  round: ['{n}-й круг', 'round {n}'], hand: ['создан на OnlineAjurd', 'made on OnlineAjurd'], place: ['{n}-е место', 'place {n}'], step: ['шаг {p}', 'step {p}'], buy: ['купить сразу {p}', 'buy now {p}'],
  s_planned: ['запланирован', 'planned'], s_starting: ['запускается', 'starting'], s_stuck: ['не может начаться', 'cannot start'], s_rejected: ['не одобрен', 'not approved'], s_approval: ['на проверке', 'being approved'], s_running: ['идёт', 'running'], s_closing: ['подводим итог', 'closing'],
  s_won: ['ждём покупателя', 'waiting for the buyer'], s_late: ['срок кода вышел', 'code has run out'], s_offered: ['предложен следующему', 'offered to the next one'], s_decide: ['победитель не пришёл', 'the winner dropped out'],
  s_sold: ['продан', 'sold'], s_unsold: ['не выкуплен', 'not collected'], s_nobids: ['без ставок', 'no bids'], s_withdrawn: ['снят', 'taken off'], s_gone: ['снят: товар продан в магазине', 'taken off: sold in the store'], s_blocked: ['заблокирован OnlineAjurd', 'blocked by OnlineAjurd'], s_failed: ['не начался', 'did not start'],
  d_late: ['Срок кода вышел {t}, а выдача не отмечена. Покупатель приходил?', 'The code ran out {t} and nothing was marked. Did the buyer come?'], b_issued: ['Да, товар выдан', 'Yes, handed over'], b_noshow: ['Нет, не пришёл', 'No, nobody came'],
  q_issued: ['Товар выдан и оплачен: {p}? Отменить это нельзя.', 'Handed over and paid: {p}? This cannot be undone.'], q_noshow: ['Покупатель не пришёл? Код закроется. Если есть другие участники, товар можно будет предложить следующему.', 'Nobody came? The code is closed. If there are other bidders, the product can be offered to the next one.'],
  d_noshow: ['Покупатель не пришёл ({p}).', 'The buyer did not come ({p}).'], d_refused: ['Покупатель отказался ({p}).', 'The buyer said no ({p}).'], d_offer: ['Следующий участник: {name}, {n}-е место, ставка {p}. Предложить товар ему?', 'The next bidder: {name}, place {n}, bid {p}. Offer it to them?'], d_until: ['Решите до {t}: потом аукцион закроется без продажи.', 'Decide until {t}: after that the auction ends without a sale.'],
  d_wait: ['Узнаём, кто следующий участник…', 'Finding out who the next bidder is…'], b_offer: ['Предложить', 'Offer'], b_skip: ['Не предлагать', 'Do not offer'], q_skip: ['Не предлагать товар другим участникам? Аукцион закроется без продажи.', 'Do not offer it to the other bidders? The auction ends without a sale.'], hours: ['на {n} ч', 'for {n} h'],
  d_short: ['Товара больше нет в Access, а на аукционе есть ставки. Оставьте одну штуку для победителя. Если это невозможно, напишите в поддержку OnlineAjurd: аукцион со ставками может снять только она.', 'Access has no more pieces, but there are bids. Keep one for the winner. If that is impossible, write to the support of OnlineAjurd: only they can take off an auction with bids.'],
  d_rejected: ['Модератор OnlineAjurd не одобрил аукцион. Причина видна в кабинете магазина на OnlineAjurd. Исправьте товар и отправьте снова.', 'A moderator of OnlineAjurd did not approve the auction. The reason is in the shop account there. Correct the product and send it again.'], d_stuck: ['Аукцион должен был начаться {t}. Пробуем каждую минуту в течение суток.', 'The auction should have started {t}. We try every minute for a day.'],
  b_again: ['Попробовать сейчас', 'Try now'], b_now: ['Начать сейчас', 'Start now'], b_edit: ['Изменить условия', 'Change the terms'], b_rounds: ['Изменить повтор', 'Change the repeats'], b_del: ['Удалить', 'Delete'], b_off: ['Снять с аукциона', 'Take off'], b_repeat: ['Повторить', 'Again'],
  q_del: ['Удалить этот аукцион?', 'Delete this auction?'], q_off: ['Снять аукцион с OnlineAjurd? Ставок ещё нет.', 'Take the auction off OnlineAjurd? There are no bids yet.'], q_now: ['Начать аукцион сейчас?', 'Start the auction now?'],
  how: ['Как это работает', 'How it works'],
  h1: ['Вы выбираете товары, начальную цену и срок. Фото и описание берутся из карточки товара.', 'You choose products, a start price and a time. Photos and texts come from the product card.'], h2: ['Аукцион появляется на OnlineAjurd. Одна штука откладывается для победителя, поэтому там по обычной цене её уже не купят.', 'The auction appears on OnlineAjurd. One piece is kept for the winner, so nobody can buy it there at the usual price.'],
  h3: ['Победитель получает код и приходит в магазин. Проверьте код и отметьте выдачу во вкладке «Выдача», а продажу запишите в Access.', 'The winner gets a code and comes to the store. Check the code and mark it as handed over in "Pickup desk", and enter the sale in Access.'],
  h4: ['Победитель не пришёл: товар можно предложить следующему участнику. Ставок не было: аукцион повторится сам, если вы это включили.', 'The winner did not come: the product can be offered to the next bidder. Nobody bid: the auction repeats by itself if you asked for it.'],
  h5: ['Товар продали в магазине раньше: аукцион без ставок снимется сам, а о ставках мы вас спросим.', 'The store sold it earlier: an auction without bids is taken off by itself; if there are bids, we ask you.'],
  search: ['Название или код…', 'Name or code…'], open: ['Открыть на OnlineAjurd ↗', 'Open on OnlineAjurd ↗'], card: ['Карточка товара', 'Product card'], back: ['Аукционы', 'Auctions'], gone: ['Такого аукциона нет: возможно, его удалили.', 'No such auction: it may have been deleted.'], desk: ['К выдаче →', 'To the pickup desk →'],
  bidList: ['История ставок', 'Bids'], auto: ['автоставка', 'automatic bid'], leads: ['лидер', 'leads'], noList: ['OnlineAjurd не ответил, список ставок появится позже.', 'OnlineAjurd did not answer; the bids appear later.'], noBids: ['Ставок пока нет.', 'No bids yet.'],
  chain: ['Круги', 'Rounds'], codes: ['Коды победителей', "Winners' codes"], c_active: ['ждём', 'expected'], c_offered: ['ждём ответа', 'asked'], c_expired: ['срок вышел', 'ran out'], c_issued: ['выдан', 'handed over'], c_closed: ['закрыт', 'closed'], log: ['Кто что делал', 'Who did what'],
  a_created: ['аукцион создан', 'auction made'], a_updated: ['изменено', 'changed'], a_deleted: ['аукцион снят', 'taken off'], again: ['Если ставок не будет', 'If nobody bids'], againNo: ['не повторять', 'no repeat'], tillEnd: ['До конца', 'To the end'], started: ['Начался', 'Started'], codeH: ['Победитель может прийти', 'The winner can come'], hrs: ['{n} ч', '{n} h'], buyers: ['{n} чел.', '{n} people'], pcs: ['{n} шт · в среднем {p} % от цены сайта', '{n} · {p} % of the site price on average'], byHand: ['Этот аукцион создан в кабинете OnlineAjurd, поэтому изменить его можно только там.', 'This auction was made in the OnlineAjurd account and can only be changed there.'],
} as const;
type K = keyof typeof TX;
const TONE: Record<string, string> = { running: ' ok', sold: ' ok', planned: ' info', starting: ' info', approval: ' info', closing: ' info', won: ' warn', offered: ' warn', stuck: ' bad', rejected: ' bad', late: ' bad', decide: ' bad', blocked: ' bad', failed: ' bad' };
const TAB: Record<string, Tab> = { running: 'run', approval: 'run', closing: 'run', planned: 'plan', starting: 'plan', stuck: 'plan', rejected: 'plan', won: 'wait', late: 'wait', offered: 'wait', decide: 'wait', sold: 'wait' };
const needs = (x: Line) => ['stuck', 'rejected', 'late', 'decide'].includes(x.s) || (x.short && x.bids > 0 && x.s === 'running');
const bidsText = (n: number, ru: boolean) => (ru ? many(n, 'ставка', 'ставки', 'ставок') : `${n} bid${n === 1 ? '' : 's'}`);
const pctOf = (a: number | null | undefined, b: number | null) => (a && b ? Math.round((a / b) * 100) : null);
const Photo = ({ src }: { src: string | null }) => (src ? <img src={src} alt="" loading="lazy" /> : <i />);

type Act = (f: () => Promise<unknown>, question?: string) => void;
const post = (path: string, body?: unknown) => api(`/admin/onlineajurd/${path}`, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
/** One click = one request; the page is read again afterwards, also when they said no. */
function useAct(again: () => void) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), oaError = useOaError();
  const act: Act = (f, question) => { if (question && !confirm(question)) return; setBusy(true); setErr(''); void f().catch((e) => setErr(oaError((e as Error).message))).finally(() => { setBusy(false); again(); }); };
  return { busy, err, act };
}

const State = ({ x }: { x: Line }) => { const tx = useTx(TX); return <span className={`tag${TONE[x.s] ?? ' plain'}`}>{`s_${x.s}` in TX ? tx(`s_${x.s}` as K) : x.s}</span>; };
const Marks = ({ x }: { x: Line }) => { const tx = useTx(TX); return <>{x.run > 1 && <span className="tag info">{tx('round', { n: x.run })}</span>}{!x.own && <span className="tag">{tx('hand')}</span>}</>; };

/** What a person has to decide, with the buttons for it. */
function Decide({ x, act, busy }: { x: Line; act: Act; busy: boolean }) {
  const tx = useTx(TX), whyText = useWhy(), [hours, setHours] = useState(0), o = x.offer, h = hours || o?.codeValidHours || 48;
  if (x.s === 'late' && x.buyer) {
    const c = encodeURIComponent(x.buyer.code), p = money(x.buyer.amount);
    return <><p>{tx('d_late', { t: x.buyer.until ? time(x.buyer.until) : '' })} <b><span className="oau-code">{x.buyer.code}</span> · {p}</b></p>
      <div className="oau-row"><button disabled={busy} onClick={() => act(() => post(`desk/${c}/issue`), tx('q_issued', { p }))}>{tx('b_issued')}</button><button className="secondary" disabled={busy} onClick={() => act(() => post(`desk/${c}/no-show`), tx('q_noshow'))}>{tx('b_noshow')}</button></div></>;
  }
  if (x.s === 'decide') return !o ? <p className="muted">{tx('d_wait')}</p> : <>
    <p>{o.dropped && `${tx(o.dropped.status === 'refused' || o.dropped.status.includes('buyer') || o.dropped.status.includes('declined') ? 'd_refused' : 'd_noshow', { p: money(o.dropped.amount) })} `}<b>{tx('d_offer', { name: o.bidderName, n: o.place, p: money(o.amount) })}</b></p>
    <p className="small muted">{tx('d_until', { t: time(o.decideBy) })}</p>
    <div className="oau-row"><button disabled={busy} onClick={() => act(() => post(`auctions/${x.id}/offer`, { yes: true, codeHours: h }))}>{tx('b_offer')}</button>
      <select aria-label={tx('hours', { n: h })} value={h} onChange={(e) => setHours(Number(e.target.value))}>{[...new Set([24, 48, 72, h])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{tx('hours', { n })}</option>)}</select>
      <button className="secondary" disabled={busy} onClick={() => act(() => post(`auctions/${x.id}/offer`, { yes: false }), tx('q_skip'))}>{tx('b_skip')}</button></div></>;
  if (x.s === 'stuck' || x.s === 'rejected') return <>
    <p>{tx(x.s === 'stuck' ? 'd_stuck' : 'd_rejected', { t: time(x.startAt) })}</p>{whyText(x.why, x.trouble).map((w) => <p key={w} className="oau-bad">{w}</p>)}
    <div className="oau-row"><button disabled={busy} onClick={() => act(() => post(`auctions/${x.id}/start`))}>{tx('b_again')}</button>{x.productId && <Link className="oau-btn" to={`/products/${x.productId}`}>{tx('card')}</Link>}
      <button className="secondary oau-del" disabled={busy} onClick={() => act(() => api(`/admin/onlineajurd/auctions/${x.id}`, { method: 'DELETE' }), tx('q_del'))}>{tx('b_del')}</button></div></>;
  return <p>{tx('d_short')}</p>;
}

/** Now with bids or "from …", and how that compares with the site. */
function Price({ x, sum }: { x: Line; sum?: number | null }) {
  const tx = useTx(TX), v = sum ?? (x.bids ? x.price : null), p = pctOf(v ?? x.terms.start, x.sitePrice);
  return <span className="oau-p">{v ? <b>{money(v)}</b> : <span>{tx('from', { p: money(x.terms.start) })}</span>}{p !== null && <small className="muted">{tx('ofSite', { n: p })}</small>}</span>;
}

function How({ open }: { open?: boolean }) {
  const tx = useTx(TX), l = <ol>{(['h1', 'h2', 'h3', 'h4', 'h5'] as const).map((k) => <li key={k}>{tx(k)}</li>)}</ol>;
  return open ? l : <details className="oau-how"><summary>{tx('how')}</summary>{l}</details>;
}

export function AuctionsPage() {
  const tx = useTx(TX), ru = useI18n().lang === 'ru', nav = useNavigate(), whyText = useWhy(), [params, setParams] = useSearchParams(), [fast, setFast] = useState(false);
  const { data: d, error, again } = usePoll<View>('/admin/onlineajurd/auctions', fast ? 4000 : 10_000), { busy, err, act } = useAct(again);
  const [q, setQ] = useState(''), [find, setFind] = useState(''), [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setFind(q.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setClock(d?.now); setFast(!!d?.items?.some((x) => ['starting', 'closing'].includes(x.s) || (x.s === 'running' && x.endsAt && Date.parse(x.endsAt) - Date.parse(d.now) < 600_000))); }, [d]);
  const items = d?.items ?? [], of = (t: Tab) => items.filter((x) => TAB[x.s] === t), run = of('run'), wait = of('wait'), n: Record<Tab, number> = { run: run.length, plan: of('plan').length, wait: wait.length, over: d?.over ?? 0 };
  const asked = params.get('tab') as Tab | null, tab: Tab = asked && asked in n ? asked : (['run', 'wait', 'plan', 'over'] as const).find((t) => n[t]) ?? 'run';
  const { data: past } = usePoll<{ total: number; items: Line[] }>(d?.key && tab === 'over' ? `/admin/onlineajurd/auctions/history?q=${encodeURIComponent(find)}&page=${page}` : null, 30_000);
  if (d && !d.key) return <OaNoKey />;
  if (!d) return <><OaHead />{error && <div className="error">{error}</div>}</>;

  const need = items.filter(needs), list = tab === 'over' ? past?.items ?? [] : of(tab), any = items.length + d.over > 0, bid = run.filter((x) => x.bids), sumOf = (l: Line[], f: (x: Line) => number) => l.reduce((s, x) => s + f(x), 0);
  const repeat = (x: Line) => nav('/onlineajurd/auctions/new', { state: { codes: [x.code!], prevId: x.id, terms: x.terms } satisfies NewAuction });
  const stat = (label: string, big: string, small?: string) => <div className="card"><span className="small muted">{label}</span><b>{big}</b>{small && <span className="small muted">{small}</span>}</div>;
  const head: Record<Tab, K[]> = { run: ['price', 'bids', 'ends', 'state'], plan: ['terms', 'starts', 'ends', 'state'], wait: ['sum', 'until', 'state'], over: ['price', 'bids', 'when', 'state'] };
  const cells = (x: Line): [K, ReactNode][] => (tab === 'run' ? [
    ['price', <Price x={x} />], ['bids', <span className="oau-p"><span>{x.bids ? bidsText(x.bids, ru) : tx('none')}</span><small className="muted">{[x.bidders ? tx('people', { n: x.bidders }) : '', x.hearts ? tx('hearts', { n: x.hearts }) : ''].filter(Boolean).join(' · ')}</small></span>],
    ['ends', x.endsAt && x.s !== 'approval' ? <span className="oau-p"><Left until={x.endsAt} /><small className="muted">{time(x.endsAt)}</small></span> : '—'], ['state', <State x={x} />]]
    : tab === 'plan' ? [
      ['terms', <span className="oau-p"><Price x={x} /><small className="muted">{[tx('step', { p: money(x.terms.step) }), x.terms.buyNow ? tx('buy', { p: money(x.terms.buyNow) }) : ''].filter(Boolean).join(' · ')}</small></span>], ['starts', time(x.startAt)],
      ['ends', time(endOf(Math.max(Date.parse(x.startAt), Date.now()), x.terms.days, x.terms.hour))], ['state', <span className="oau-p"><State x={x} />{x.s === 'planned' && whyText(x.why).map((w) => <small key={w} className="oau-warn">{w}</small>)}</span>]]
      : tab === 'wait' ? [
        ['sum', <Price x={x} sum={x.buyer?.amount ?? x.price} />], ['until', x.buyer?.until && x.s === 'won' ? <span className="oau-p"><Left until={x.buyer.until} /><small className="muted">{time(x.buyer.until)}</small></span> : '—'],
        ['state', <span className="oau-p"><State x={x} /><small className="muted">{x.buyer?.place && x.buyer.place > 1 ? tx('place', { n: x.buyer.place }) : ''}</small>{x.s === 'won' && <Link className="small" to="/onlineajurd/desk">{tx('desk')}</Link>}</span>]]
        : [['price', <Price x={x} sum={x.s === 'sold' ? x.buyer?.amount : null} />], ['bids', x.bids ? bidsText(x.bids, ru) : tx('none')], ['when', x.overAt ? time(x.overAt) : '—'],
          ['state', <span className="oau-p"><State x={x} />{x.code && x.own && x.s !== 'sold' && <button type="button" className="link-btn small" onClick={() => repeat(x)}>{tx('b_repeat')}</button>}</span>]]);

  return (
    <>
      <OaHead shop={d.shop} />
      <p className="muted small oaj-note">{tx('note')}</p>
      {(err || error) && <div className="error">{err || error}</div>}
      <OaTrouble link={d.link} /><OaRights lack={d.lack} />
      {!any ? <section className="card oau-empty"><h2>{tx('how')}</h2><How open /><button type="button" disabled={!!d.lack?.length} onClick={() => nav('/onlineajurd/auctions/new')}>{tx('first')}</button></section> : <>
        <div className="oau-stats">
          {stat(tx('q_run'), String(run.length), bidsText(sumOf(run, (x) => x.bids), ru))}{stat(tx('q_bid'), money(sumOf(bid, (x) => x.price ?? 0)), bid.length && pctOf(sumOf(bid, (x) => x.price ?? 0), sumOf(bid, (x) => x.sitePrice ?? 0)) ? tx('ofSite', { n: pctOf(sumOf(bid, (x) => x.price ?? 0), sumOf(bid, (x) => x.sitePrice ?? 0))! }) : undefined)}
          {stat(tx('q_wait'), money(sumOf(wait, (x) => x.buyer?.amount ?? 0)), tx('buyers', { n: wait.filter((x) => x.buyer).length }))}{stat(tx('q_sold'), money(d.sold.sum), d.sold.n ? tx('pcs', { n: d.sold.n, p: d.sold.pct ?? '—' }) : undefined)}
        </div>
        {!!need.length && <section className="oau-need"><h2>{tx('need')} <b>{need.length}</b></h2>{need.map((x) => (
          <article key={x.id} className="card"><Photo src={x.photo} /><div><Link to={`/onlineajurd/auctions/${x.id}`}>{x.name}</Link>{x.code && <span className="muted small"> #{x.code}</span>}<Decide x={x} act={act} busy={busy} /></div></article>
        ))}</section>}
        <div className="oaj-tabs">
          {(['run', 'plan', 'wait', 'over'] as const).map((t) => <button key={t} type="button" className={`ghost${tab === t ? ' on' : ''}`} aria-pressed={tab === t} onClick={() => { setParams({ tab: t }, { replace: true }); setPage(1); }}>{tx(`t_${t}`)} <b>{n[t]}</b></button>)}
          {tab === 'over' && <input type="search" placeholder={tx('search')} value={q} onChange={(e) => setQ(e.target.value)} />}
          <button type="button" className="oau-add" disabled={!!d.lack?.length} onClick={() => nav('/onlineajurd/auctions/new')}>{tx('add')}</button>
        </div>
        {!list.length ? (tab !== 'over' || past) && <p className="muted">{tab === 'over' && find ? tx('notFound') : tx(`e_${tab}`)}</p> : <div className="table-wrap responsive oaj-list oau-list"><table>
          <thead><tr><th /><th>{tx('product')}</th>{head[tab].map((k) => <th key={k}>{tx(k)}</th>)}</tr></thead>
          <tbody>{list.map((x) => <tr key={x.id}>
            <td className="oaj-ph"><Photo src={x.photo} /></td>
            <td className="title"><Link to={`/onlineajurd/auctions/${x.id}`}>{x.name}</Link>{x.code && <span className="muted small"> #{x.code}</span>}<Marks x={x} /></td>
            {cells(x).map(([k, v]) => <td key={k} data-label={tx(k)}>{v}</td>)}
          </tr>)}</tbody>
        </table></div>}
        {tab === 'over' && !!past && past.total > 50 && <div className="pager"><button className="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>←</button><span>{page} / {Math.ceil(past.total / 50)}</span><button className="ghost" disabled={page * 50 >= past.total} onClick={() => setPage(page + 1)}>→</button></div>}
        <How />
      </>}
    </>
  );
}

export function AuctionPage() {
  const tx = useTx(TX), ru = useI18n().lang === 'ru', nav = useNavigate(), whyText = useWhy(), log = useOaLog(), { id } = useParams(), [edit, setEdit] = useState(false);
  const { data: x, error, again } = usePoll<Detail>(`/admin/onlineajurd/auctions/${id}`, 6000), { busy, err, act } = useAct(again);
  const back = <p className="oau-back"><Link to="/onlineajurd/auctions">← {tx('back')}</Link></p>;
  if (!x) return <><OaHead />{back}{error && <div className="error">{/not found/i.test(error) ? tx('gone') : error}</div>}</>;

  const planned = TAB[x.s] === 'plan', live = x.s === 'running' || x.s === 'approval', over = !(x.s in TAB) || (x.s === 'sold' && !!x.overAt), t = x.terms, winner = x.buyer && ['won', 'offered', 'late', 'sold'].includes(x.s) ? x.buyer : null;
  const row = (k: string, v: ReactNode) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>;
  const terms = (
    <section className="card"><h3>{tx('terms')}</h3><dl>
      {row(log.name('start'), money(t.start))}{!!t.step && row(log.name('step'), money(t.step))}{row(log.name('buyNow'), t.buyNow ? money(t.buyNow) : '—')}
      {row(tx(planned ? 'starts' : 'started'), dayTime(x.startsAt ?? x.startAt, ru))}{(x.endsAt || t.days > 0) && row(tx('ends'), dayTime(x.endsAt ?? endOf(Date.parse(x.startAt), t.days, t.hour), ru))}{!!t.codeHours && row(tx('codeH'), tx('hrs', { n: t.codeHours }))}
      {x.own && !over && row(tx('again'), x.again ? rounds(t.start, x.again).slice(1).map(money).join(' → ') : tx('againNo'))}
    </dl></section>
  );
  return (
    <>
      <OaHead />{back}
      {(err || error) && <div className="error">{err || error}</div>}<OaTrouble link={x.link} /><OaRights lack={x.lack} />
      <section className="card oau-top">
        <Photo src={x.photo} />
        <div className="oau-topb">
          <h2 className="oau-h">{x.name}</h2>
          <p className="small muted">{x.code && <>#{x.code}</>}<State x={x} /><Marks x={x} /></p>
          <div className="oau-now">
            <div><span className="small muted">{tx(winner ? 'sum' : 'price')}</span><Price x={x} sum={winner?.amount} /></div>
            {!planned && <div><span className="small muted">{tx('bids')}</span><span className="oau-p"><b>{x.bids}</b><small className="muted">{[x.bidders ? tx('people', { n: x.bidders }) : '', x.hearts ? tx('hearts', { n: x.hearts }) : ''].filter(Boolean).join(' · ')}</small></span></div>}
            <div><span className="small muted">{planned ? tx('starts') : over ? tx('when') : x.s === 'won' ? tx('until') : tx('tillEnd')}</span><span className="oau-p">
              {planned ? <b>{time(x.startAt)}</b> : over ? <b>{x.overAt ? time(x.overAt) : '—'}</b> : x.s === 'won' && x.buyer?.until ? <><Left until={x.buyer.until} /><small className="muted">{time(x.buyer.until)}</small></> : live && x.endsAt ? <><Left until={x.endsAt} /><small className="muted">{dayTime(x.endsAt, ru)}</small></> : <b>—</b>}</span></div>
          </div>
          {x.s === 'planned' && whyText(x.why).map((w) => <p key={w} className="oau-warn small">{w}</p>)}
          {!x.own && <p className="small muted">{tx('byHand')}</p>}
          <div className="oau-row">
            {x.own && x.s === 'planned' && <button disabled={busy} onClick={() => act(() => post(`auctions/${x.id}/start`), tx('q_now'))}>{tx('b_now')}</button>}
            {x.own && (planned || live) && <button className="secondary" disabled={busy} onClick={() => setEdit(true)}>{tx(x.bids ? 'b_rounds' : 'b_edit')}</button>}
            {x.own && x.s === 'planned' && <button className="secondary oau-del" disabled={busy} onClick={() => act(() => api(`/admin/onlineajurd/auctions/${x.id}`, { method: 'DELETE' }).then(() => nav('/onlineajurd/auctions?tab=plan', { replace: true })), tx('q_del'))}>{tx('b_del')}</button>}
            {x.own && live && !x.bids && <button className="secondary oau-del" disabled={busy} onClick={() => act(() => api(`/admin/onlineajurd/auctions/${x.id}`, { method: 'DELETE' }), tx('q_off'))}>{tx('b_off')}</button>}
            {x.own && over && x.code && <button disabled={busy} onClick={() => nav('/onlineajurd/auctions/new', { state: { codes: [x.code!], prevId: x.id, terms: t } satisfies NewAuction })}>{tx('b_repeat')}</button>}
            {x.s === 'won' && <Link className="oau-btn" to="/onlineajurd/desk">{tx('desk')}</Link>}
            {x.url && !planned && <a href={x.url} target="_blank" rel="noreferrer">{tx('open')}</a>}{x.productId && <Link to={`/products/${x.productId}`}>{tx('card')}</Link>}
          </div>
        </div>
      </section>
      {needs(x) && <section className="oau-need"><article className="card"><div><Decide x={x} act={act} busy={busy} /></div></article></section>}

      <div className="oau-cols">
        <div>
          {!x.bids && terms /* nothing has happened yet: the terms take the wide column */}
          {!!x.bids && <section className="card"><h3>{tx('bidList')}</h3>{!x.bidList ? <p className="muted">{tx('noList')}</p> : <ul className="oau-bids">{x.bidList.map((b, i) => (
            <li key={i} className={b.leading ? 'on' : ''}><b>{money(b.amount)}</b><span>{b.bidderName}{b.leading && <span className="tag ok">{tx('leads')}</span>}{b.isAuto && <span className="muted small"> {tx('auto')}</span>}</span><span className="muted small">{time(b.createdAt)}</span></li>))}</ul>}</section>}
          {!!x.codes.length && <section className="card"><h3>{tx('codes')}</h3><ul className="oau-bids">{x.codes.map((c) => <li key={c.code}><b>{money(c.amount)}</b><span className="mono oau-code">{c.code}{c.place && <span className="muted"> {tx('place', { n: c.place })}</span>}</span><span className="muted small">{`c_${c.status}` in TX ? tx(`c_${c.status}` as K) : c.status} · {time(c.closedAt ?? c.until ?? c.at)}</span></li>)}</ul></section>}
        </div>
        <div>
          {!!x.bids && terms}
          {!!x.chain.length && <section className="card"><h3>{tx('chain')}</h3><ul className="oau-bids">{x.chain.map((c) => <li key={c.id} className={c.id === x.id ? 'on' : ''}><b>{c.id === x.id ? money(c.start) : <Link to={`/onlineajurd/auctions/${c.id}`}>{money(c.start)}</Link>}</b><span>{c.result ? tx(`s_${c.result}` as K) : tx(c.step === 'planned' ? 's_planned' : 's_running')}{!!c.bids && c.price ? ` · ${money(c.price)}` : ''}</span><span className="muted small">{time(c.at)}</span></li>)}</ul></section>}
          {!!x.log.length && <section className="card"><h3>{tx('log')}</h3><ul className="oau-log">{x.log.map((l, i) => { const { by, ...rest } = l.changes || {}; return (
            <li key={i}><span className="muted small">{time(l.at)} · {String(by?.[1] ?? '')}</span><span>{tx(`a_${l.action}` as K)}</span>{Object.entries(rest).filter(([, v]) => Array.isArray(v) && (v[0] ?? v[1] ?? null) !== null).map(([k, v]) => <span key={k} className="small">{log.name(k)}: {(v[0] ?? null) !== null ? `${log.value(k, v[0])} → ` : ''}{log.value(k, v[1])}</span>)}</li>); })}</ul></section>}
        </div>
      </div>
      {edit && <EditTerms x={{ id: x.id, name: x.name, terms: t, again: x.again, tell: x.tell, startAt: x.startAt, bids: x.bids, planned, sitePrice: x.sitePrice }} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); again(); }} />}
    </>
  );
}
