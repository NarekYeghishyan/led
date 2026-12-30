/**
 * "OnlineAjurd" → «Выдача» (/admin/onlineajurd/desk, super admin; backend onlineajurd-desk.ts): a buyer of OnlineAjurd comes to the store with a code, for an item
 * bought at its price or won at an auction. Check the code, hand the product over, or note that nobody came. Names and phones are shown, never stored here.
 */
import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { Left, money, OaHead, type OaLink, OaNoKey, OaRights, type OaShop, OaTrouble, time, useOaError, usePoll, useTx } from './oa-common';

interface Buyer { name: string; phone: string | null; rating: number | null; noShow: number }
interface Product { id: number; code: number; name: string; photo: string | null; qty: number }
interface Code { code: string; title: string; status: string; amount: number; until: string | null; closedAt: string | null; auction: boolean; place: number | null; buyer: Buyer | null; product: Product | null; auctionId: number | null }
interface Desk { key: boolean; error: string; link: OaLink; shop: OaShop | null; canIssue: boolean; items: Code[] }
interface Check extends Omit<Code, 'code' | 'title' | 'status' | 'amount' | 'place'> { result: 'valid' | 'expired' | 'used' | 'closed' | 'not_found'; canIssue: boolean; code: string | null; title: string | null; status: string | null; amount: number | null }

const TX = {
  note: ['Покупатель с OnlineAjurd приходит в магазин с кодом. Проверьте код, возьмите оплату, отдайте товар и отметьте выдачу здесь. Продажу, как обычно, запишите в Access.', 'A buyer from OnlineAjurd comes to the store with a code. Check it, take the payment, hand the product over and mark it here. Enter the sale in Access as usual.'],
  code: ['Код покупателя', "The buyer's code"], check: ['Проверить', 'Check'], clear: ['Очистить', 'Clear'],
  r_valid: ['Код действителен', 'The code is valid'], r_expired: ['Срок кода вышел', 'The code has run out'], r_used: ['Этот код уже использован', 'This code has been used'], r_closed: ['Этот код закрыт', 'This code is closed'], r_not_found: ['Такого кода нет. Проверьте буквы и цифры.', 'There is no such code. Check the letters and digits.'],
  n_expired: ['Покупатель опоздал. Если товар ещё у вас, его можно выдать.', 'The buyer is late. If you still have the product, you can hand it over.'], n_sale: ['Срок покупки вышел, товар снова в продаже. Продайте его как обычно.', 'The purchase has run out and the item is for sale again. Sell it as usual.'],
  pay: ['К оплате', 'To pay'], until: ['до {t}', 'until {t}'], stock: ['в наличии {n} шт', '{n} in stock'], auction: ['аукцион', 'auction'], sale: ['покупка', 'purchase'], place: ['{n}-е место', 'place {n}'], noShow: ['не приходил раньше: {n}', 'did not come before: {n}'],
  issue: ['Товар выдан', 'Handed over'], nobody: ['Не пришёл', 'Did not come'], qIssue: ['Товар выдан и оплачен: {p}? Отменить это нельзя.', 'Handed over and paid: {p}? This cannot be undone.'],
  qNobody: ['Покупатель не пришёл? Код закроется. Если есть другие участники, товар можно будет предложить следующему.', 'Nobody came? The code is closed. If there are other bidders, the product can be offered to the next one.'],
  done: ['Выдача отмечена: {t}, {p}. Запишите продажу в Access.', 'Marked as handed over: {t}, {p}. Enter the sale in Access.'], doneNo: ['Отмечено, что покупатель не пришёл: {t}.', 'Marked: the buyer did not come: {t}.'], next: ['Решить, что дальше →', 'Decide what is next →'],
  late: ['Срок вышел: приходил ли покупатель?', 'Run out: did the buyer come?'], wait: ['Ждём покупателей', 'Expected buyers'], asked: ['Предложено следующему участнику, ждём ответа', 'Offered to the next bidder, no answer yet'], past: ['Последние', 'The latest'], none: ['Сейчас никого не ждём.', 'Nobody is expected now.'],
  product: ['Товар', 'Product'], buyer: ['Покупатель', 'Buyer'], sum: ['Сумма', 'Sum'], time: ['Срок', 'Time'], state: ['Состояние', 'State'], c_issued: ['выдан', 'handed over'], c_closed: ['отменён или срок вышел', 'cancelled or ran out'],
  down: ['OnlineAjurd сейчас не отвечает: имена и телефоны появятся, когда связь вернётся.', 'OnlineAjurd does not answer now: names and phones appear when the connection is back.'],
} as const;
type K = keyof typeof TX;
/** OA98GSA4, oa 98gs a4 … → OA-98GS-A4, as it is printed */
const tidy = (s: string) => { const x = s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8), t = x.startsWith('OA') ? x.slice(2) : x; return x.length < 2 || 'OA'.startsWith(x) ? x : `OA${t ? `-${t.slice(0, 4)}` : ''}${t.length > 4 ? `-${t.slice(4, 6)}` : ''}`; };

const Person = ({ b }: { b: Buyer | null }) => { const tx = useTx(TX); return b ? <span className="oau-p"><span>{b.name || '—'}</span>{b.phone && <a href={`tel:${b.phone}`}>{b.phone}</a>}{b.noShow > 0 && <small className="oau-warn">{tx('noShow', { n: b.noShow })}</small>}</span> : <>—</>; };
const Photo = ({ src }: { src?: string | null }) => (src ? <img src={src} alt="" loading="lazy" /> : <i />);

export function OaDeskPage() {
  const tx = useTx(TX), oaError = useOaError(), { data: d, error, again } = usePoll<Desk>('/admin/onlineajurd/desk', 30_000), field = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState(''), [res, setRes] = useState<Check | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [ok, setOk] = useState<{ text: string; auction: number | null } | null>(null);
  if (d && !d.key) return <OaNoKey />;

  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(''); setOk(null); try { await f(); } catch (e) { setErr(oaError((e as Error).message)); } finally { setBusy(false); } };
  const check = (e: FormEvent) => { e.preventDefault(); void run(async () => { setRes(null); setRes(await api<Check>('/admin/onlineajurd/desk/check', { method: 'POST', body: JSON.stringify({ code }) })); }); };
  const close = (c: { code: string; amount: number; title: string; auctionId: number | null }, yes: boolean) => {
    if (!confirm(yes ? tx('qIssue', { p: money(c.amount) }) : tx('qNobody'))) return;
    void run(async () => {
      try { await api(`/admin/onlineajurd/desk/${encodeURIComponent(c.code)}/${yes ? 'issue' : 'no-show'}`, { method: 'POST' }); } finally { again(); }
      setRes(null); setCode(''); setOk({ text: tx(yes ? 'done' : 'doneNo', { t: c.title, p: money(c.amount) }), auction: yes ? null : c.auctionId }); field.current?.focus();
    });
  };
  const items = d?.items ?? [], of = (...s: string[]) => items.filter((x) => s.includes(x.status)), can = !!d?.canIssue;
  const product = (c: { title: string | null; product: Product | null; auctionId: number | null }) => (c.auctionId ? <Link to={`/onlineajurd/auctions/${c.auctionId}`}>{c.product?.name ?? c.title}</Link> : c.product ? <Link to={`/products/${c.product.id}`}>{c.product.name}</Link> : c.title);
  const table = (title: string, list: Code[], open: boolean) => !!list.length && <section className="oau-sec">
    <h2>{title}{open && <b> {list.length}</b>}</h2>
    <div className="table-wrap responsive oaj-list oau-list"><table>
      <thead><tr><th /><th>{tx('product')}</th>{open && <th>{tx('buyer')}</th>}<th>{tx('sum')}</th><th>{tx('time')}</th><th>{open ? '' : tx('state')}</th></tr></thead>
      <tbody>{list.map((c) => <tr key={c.code}>
        <td className="oaj-ph"><Photo src={c.product?.photo} /></td>
        <td className="title">{product(c)}<span className="muted small"> {c.product && `#${c.product.code} · `}<span className="mono oau-code">{c.code}</span></span><span className={`tag${c.auction ? ' info' : ' plain'}`}>{tx(c.auction ? 'auction' : 'sale')}{c.place && c.place > 1 ? `, ${tx('place', { n: c.place })}` : ''}</span></td>
        {open && <td data-label={tx('buyer')}><Person b={c.buyer} /></td>}
        <td data-label={tx('sum')} className="oaj-nw"><b>{money(c.amount)}</b></td>
        <td data-label={tx('time')} className="oaj-nw">{!open ? (c.closedAt ? time(c.closedAt) : '—') : c.status === 'active' && c.until ? <span className="oau-p"><Left until={c.until} /><small className="muted">{tx('until', { t: time(c.until) })}</small></span> : c.until ? time(c.until) : '—'}</td>
        <td data-label={open ? undefined : tx('state')}>{!open ? <span className={`tag${c.status === 'issued' ? ' ok' : ' plain'}`}>{tx(`c_${c.status}` as K)}</span> : c.status !== 'offered' && can && <span className="oau-row">
          <button type="button" className={c.status === 'expired' ? '' : 'secondary'} disabled={busy} onClick={() => close(c, true)}>{tx('issue')}</button>{c.status === 'expired' && <button type="button" className="secondary" disabled={busy} onClick={() => close(c, false)}>{tx('nobody')}</button>}</span>}</td>
      </tr>)}</tbody>
    </table></div>
  </section>;

  return (
    <>
      <OaHead shop={d?.shop} />
      <p className="muted small oaj-note">{tx('note')}</p>
      {error && <div className="error">{error}</div>}
      {d && <><OaTrouble link={d.link} />{d.link.ok && <OaRights lack={d.canIssue ? [] : ['vouchers:write']} />}{d.link.ok && d.error && <div className="card oaj-scarce">{tx('down')}</div>}</>}
      <form className="card oau-check" onSubmit={check}>
        <label><span className="oau-l">{tx('code')}</span><input ref={field} className="mono" value={code} placeholder="OA-XXXX-XX" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => { setCode(tidy(e.target.value)); setRes(null); setErr(''); }} /></label>
        <button disabled={busy || code.length < 10 || !can}>{tx('check')}</button>
        {(res || err || ok) && <div className="oau-res2" role="status">
          {err && <div className="error">{err}</div>}
          {ok && <p className="oau-good">✓ {ok.text}{ok.auction && <> <Link to={`/onlineajurd/auctions/${ok.auction}`}>{tx('next')}</Link></>}</p>}
          {res && <div className={`oau-card ${res.result}`}>
            <h2>{tx(`r_${res.result}`)}{res.closedAt && res.result !== 'valid' ? `, ${time(res.closedAt)}` : ''}</h2>
            {res.result === 'expired' && <p>{tx(res.auction ? 'n_expired' : 'n_sale')}</p>}
            {res.title && <div className="oau-who"><Photo src={res.product?.photo} /><div>{product(res)}<span className="muted small">{res.product && `#${res.product.code} · ${tx('stock', { n: res.product.qty })} · `}{tx(res.auction ? 'auction' : 'sale')}{res.until && res.result === 'valid' ? ` · ${tx('until', { t: time(res.until) })}` : ''}</span></div>
              <Person b={res.buyer} />{res.amount !== null && <div className="oau-p"><span className="small muted">{tx('pay')}</span><b className="big">{money(res.amount)}</b></div>}</div>}
            {res.canIssue && res.code && <div className="oau-row"><button type="button" disabled={busy} onClick={() => close({ code: res.code!, amount: res.amount ?? 0, title: res.title ?? '', auctionId: res.auctionId }, true)}>{tx('issue')}</button>
              {res.result === 'expired' && res.auction && <button type="button" className="secondary" disabled={busy} onClick={() => close({ code: res.code!, amount: res.amount ?? 0, title: res.title ?? '', auctionId: res.auctionId }, false)}>{tx('nobody')}</button>}
              <button type="button" className="ghost" onClick={() => { setRes(null); setCode(''); field.current?.focus(); }}>{tx('clear')}</button></div>}
          </div>}
        </div>}
      </form>
      {table(tx('late'), of('expired'), true)}{table(tx('wait'), of('active'), true)}{table(tx('asked'), of('offered'), true)}
      {d && !of('active', 'expired', 'offered').length && <p className="muted">{tx('none')}</p>}
      {table(tx('past'), of('issued', 'closed'), false)}
    </>
  );
}
