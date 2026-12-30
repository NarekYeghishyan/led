/**
 * "OnlineAjurd" (/admin/onlineajurd, super admin only; backend onlineajurd.ts): our products on the marketplace onlineajurd.am. Five products to look
 * at first, then all the rest with one button; what is there, what isn't and why. Auctions and the pickup desk are the tabs next to it (oa-*.tsx).
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { money, OaHead, type OaLink, OaNoKey, type OaShop, OaTrouble, type Trouble, useTx, useWhy, type Why } from './oa-common';

interface Line {
  id: number; code: number; name: string; price: number; /** for sale there */ stock: number; /** kept aside for auctions */ held: number; photo: string | null; url: string | null; at: string | null; s: string;
  why?: Why[]; trouble?: Trouble;
}
type Mode = 'off' | 'first' | 'all' | 'clear';
interface View {
  key: boolean; loading: boolean; mode: Mode; was?: Mode; link: OaLink; n: Record<string, number>; problems: number; minutes: number; scarce: boolean;
  shop: OaShop | null; first: Line[]; trial: boolean;
}
type Tab = 'problems' | 'live' | 'waiting' | 'skipped';

const TX = {
  note: ['Товары сайта на маркетплейсе onlineajurd.am. Цена, наличие, фото и описание обновляются там сами, каждую минуту.', 'Products of the site on the marketplace onlineajurd.am. Price, stock, photos and description are kept up to date there automatically, every minute.'],
  loading: ['Читаем категории OnlineAjurd и проверяем товары. Обычно это занимает около минуты…', 'Reading the categories of OnlineAjurd and checking the products. This usually takes about a minute…'],
  step1: ['Шаг 1. Пять товаров для проверки', 'Step 1. Five products to look at first'],
  step1Note: ['Сначала отправляем только эти 5 товаров. OnlineAjurd проверит и одобрит их вручную. Посмотрите, как они там выглядят, и после этого отправьте остальные.', 'Only these 5 products are sent first. OnlineAjurd checks and approves them by hand. Look at how they appear there, then send the rest.'],
  send5: ['Отправить эти {n}', 'Send these {n}'],
  step2: ['Шаг 2. Проверьте первые товары', 'Step 2. Look at the first products'],
  step2Wait: ['Ждут одобрения на OnlineAjurd: {n}. Остальные товары лучше отправить после одобрения. Статус обновится здесь сам, в течение минуты.', 'Waiting for approval on OnlineAjurd: {n}. It is better to send the rest after the approval. The state here changes by itself within a minute.'],
  step2Send: ['Товары отправляются…', 'The products are being sent…'],
  step2Ok: ['Первые товары одобрены. Откройте их на OnlineAjurd и проверьте; если всё в порядке, отправьте остальные.', 'The first products are approved. Open them on OnlineAjurd and check; if everything is fine, send the rest.'],
  step2Bad: ['Не все первые товары одобрены: причина показана ниже.', 'Not all of the first products are approved: see the reason below.'],
  sendAll: ['Отправить все остальные ({n})', 'Send all the rest ({n})'], sendAllNote: ['Займёт {t}. Страницу можно закрыть.', 'Takes {t}. You can close this page.'],
  sendAgain: ['Отправить все товары ({n})', 'Send all products ({n})'],
  sendAllQ: ['Отправить на OnlineAjurd ещё {n} товаров? Они сразу появятся там в продаже.', 'Send {n} more products to OnlineAjurd? They will be on sale there at once.'],
  works: ['Обмен работает', 'The exchange is working'], stuck: ['Обмен прерван', 'The exchange is interrupted'], allSent: ['Все готовые товары отправлены. Новые товары, цены и остатки отправляются сами.', 'All products that are ready have been sent. New products, prices and stock are sent automatically.'],
  progress: ['Отправлено {a} из {b}, осталось {t}. Страницу можно закрыть.', '{a} of {b} sent, {t} left. You can close this page.'],
  progressAsk: ['Отправлено {a} из {b}. Ждём, пока OnlineAjurd одобрит первые товары ({n}): после этого остальные отправятся сами.', '{a} of {b} sent. Waiting until OnlineAjurd approves the first products ({n}): the rest is sent automatically after that.'],
  scarce: ['Дневной лимит запросов OnlineAjurd почти исчерпан. Цены и остатки обновляются как обычно, а новые товары, фото и описания отправим позже, в течение суток.', "OnlineAjurd's request limit per day is almost used up. Prices and stock are updated as usual; new products, photos and descriptions are sent later, within a day."],
  paused: ['Пауза', 'Paused'], pausedNote: ['Цены и остатки на OnlineAjurd сейчас не обновляются: там могут купить то, чего уже нет, или по старой цене.', 'Prices and stock on OnlineAjurd are not updated now: somebody may buy what is sold out, or at an old price.'],
  offNote: ['Обмен выключен, наших товаров на OnlineAjurd нет.', 'The exchange is off, none of our products is on OnlineAjurd.'],
  pause: ['Поставить на паузу', 'Pause'], pauseQ: ['Поставить обмен на паузу? Товары останутся на OnlineAjurd, но цены и остатки там не будут обновляться. Аукционы продолжатся.', 'Pause the exchange? The products stay on OnlineAjurd, but prices and stock are not updated there. Auctions go on.'], go: ['Продолжить', 'Continue'],
  clear: ['Снять все товары с OnlineAjurd', 'Take all products off OnlineAjurd'], clearQ: ['Снять с OnlineAjurd все наши товары ({n})? Купленные коды останутся действительны. Аукционы это не затронет: их снимают отдельно. Чтобы вернуть товары, их придётся отправить заново.', 'Take all our products ({n}) off OnlineAjurd? Codes already bought stay valid. Auctions are not affected: they are taken off separately. To bring the products back they have to be sent again.'],
  clearing: ['Снимаем товары с OnlineAjurd', 'Taking the products off OnlineAjurd'], clearLeft: ['Осталось: {n}.', '{n} left.'],
  t_problems: ['Нужно внимание', 'Need attention'], t_live: ['На OnlineAjurd', 'On OnlineAjurd'], t_waiting: ['Ждут отправки', 'Waiting'], t_skipped: ['Не отправляем', 'Not sent'],
  e_problems: ['Всё в порядке: замечаний нет.', 'All good: nothing needs attention.'], e_live: ['На OnlineAjurd пока нет наших товаров.', 'None of our products is on OnlineAjurd yet.'], e_waiting: ['Ничего не ждёт отправки.', 'Nothing is waiting.'],
  e_skipped: ['Таких товаров нет. Категорию сайта можно отключить для OnlineAjurd в разделе «Категории сайта».', 'No such products. A site category can be switched off for OnlineAjurd in "Site categories".'], notFound: ['Ничего не найдено', 'Nothing found'],
  search: ['Название или код…', 'Name or code…'], product: ['Товар', 'Product'], price: ['Цена', 'Price'], stock: ['Остаток', 'Stock'], state: ['Состояние', 'State'], open: ['Открыть там ↗', 'Open there ↗'], again: ['Отправить снова', 'Send again'],
  s_waiting: ['ждёт отправки', 'waiting'], s_loading: ['проверяется', 'being checked'], s_moderation: ['ждёт одобрения', 'waiting for approval'], s_on_sale: ['в продаже', 'on sale'], s_sold_out: ['нет в наличии', 'out of stock'], s_gone: ['снимается', 'being taken off'],
  s_refused: ['не принят', 'refused'], s_removed: ['удалён на OnlineAjurd', 'removed on OnlineAjurd'], s_rejected: ['отклонён', 'rejected'], s_blocked: ['заблокирован', 'blocked'], s_not_ready: ['не хватает данных', 'data missing'], s_skipped: ['не отправляем', 'not sent'],
  h_removed: ['Товар удалили в кабинете OnlineAjurd, поэтому сами мы его не возвращаем.', 'The item was removed in the OnlineAjurd account, so we do not bring it back by ourselves.'],
  h_rejected: ['Модератор OnlineAjurd не одобрил товар. Причина видна в кабинете магазина на OnlineAjurd. Исправьте товар и отправьте снова.', 'A moderator of OnlineAjurd did not approve the item. The reason is in the shop account on OnlineAjurd. Correct the product and send it again.'],
  h_blocked: ['OnlineAjurd заблокировал товар: напишите в поддержку OnlineAjurd.', 'OnlineAjurd has blocked the item: contact the support of OnlineAjurd.'],
  s_later: ['повторим позже', 'will be retried'], held: ['ещё {n} на аукционе', '{n} more at auction'],
  hours: ['около {h} ч', 'about {h} h'], mins: ['около {m} мин', 'about {m} min'],
} as const;
type K = keyof typeof TX;
const TONE: Record<string, string> = { on_sale: ' ok', moderation: ' info', waiting: ' info', loading: '', sold_out: '', gone: '', skipped: '', not_ready: ' warn', refused: ' bad', removed: ' bad', rejected: ' bad', blocked: ' bad' };
const LIVE = ['moderation', 'on_sale', 'sold_out', 'gone'];

export function OnlineAjurdPage() {
  const tx = useTx(TX), whyText = useWhy();
  const [d, setD] = useState<View | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null), [q, setQ] = useState(''), [find, setFind] = useState(''), [page, setPage] = useState(1), [rev, setRev] = useState(0);
  const [list, setList] = useState<{ total: number; items: Line[] } | null>(null);
  const cur: Tab = tab ?? (d?.problems ? 'problems' : 'live'), known = !!d?.key;
  useEffect(() => { let on = true; api<View>('/admin/onlineajurd').then((x) => { if (on) { setD(x); setErr(''); } }).catch((e) => { if (on) setErr(e.message); }); return () => { on = false; }; }, [rev]);
  // also at once when somebody comes back from another tab: usually from OnlineAjurd, where the items are approved
  const soon = !!d?.loading || !!d?.n?.moderation;
  useEffect(() => {
    const next = () => { if (!document.hidden) setRev((x) => x + 1); }, t = setInterval(next, soon ? 3000 : 10_000);
    document.addEventListener('visibilitychange', next);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', next); };
  }, [soon]);
  useEffect(() => { const t = setTimeout(() => { setFind(q.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    if (!known) return;
    let on = true;
    api<{ total: number; items: Line[] }>(`/admin/onlineajurd/items?tab=${cur}&q=${encodeURIComponent(find)}&page=${page}`).then((x) => { if (on) setList(x); }).catch((e) => { if (on) setErr(e.message); });
    return () => { on = false; };
  }, [known, cur, find, page, rev]);

  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await f(); setRev((x) => x + 1); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const mode = (m: string, ask = '', codes?: number[]) => { if (!ask || confirm(ask)) void run(async () => setD(await api<View>('/admin/onlineajurd/mode', { method: 'POST', body: JSON.stringify({ mode: m, codes }) }))); };
  const about = (min: number) => (min >= 90 ? tx('hours', { h: Math.round(min / 60) }) : tx('mins', { m: Math.max(1, min) }));
  if (d && !d.key) return <OaNoKey />;
  if (!d) return <><OaHead />{err && <div className="error">{err}</div>}</>;

  const n = (...k: string[]) => k.reduce((s, x) => s + (d.n[x] || 0), 0), live = n(...LIVE), left = n('waiting', 'loading'), there = live + n('refused', 'rejected', 'blocked');
  const askAll = () => mode('all', tx('sendAllQ', { n: left })), trialBad = d.first.some((x) => ['refused', 'removed', 'rejected', 'blocked'].includes(x.s)), asked = n('moderation');
  const why = (x: Line) => [...whyText(x.why), ...(`h_${x.s}` in TX ? [tx(`h_${x.s}` as K)] : []), ...whyText([], x.trouble)];
  const photo = (x: Line) => (x.photo ? <img src={x.photo} alt="" loading="lazy" /> : <i />);
  const state = (x: Line) => (x.trouble?.retry ? <span className="tag warn">{tx('s_later')}</span> : <span className={`tag${TONE[x.s] ?? ''}`}>{`s_${x.s}` in TX ? tx(`s_${x.s}` as K) : x.s}</span>);
  const trial = <ul className="oaj-first">{d.first.map((x) => (
    <li key={x.id}>{photo(x)}<div><Link to={`/products/${x.id}`}>{x.name}</Link><span className="muted small">#{x.code} · {money(x.price)}</span></div>
      {d.trial && <div className="oaj-st">{state(x)}{x.url && LIVE.includes(x.s) && x.s !== 'moderation' && <a className="small" href={x.url} target="_blank" rel="noreferrer">{tx('open')}</a>}</div>}</li>
  ))}</ul>;
  const pauseBtn = <button className="secondary" disabled={busy} onClick={() => mode('off', tx('pauseQ'))}>{tx('pause')}</button>;

  return (
    <>
      <OaHead shop={d.shop} />
      <p className="muted small oaj-note">{tx('note')}</p>
      {err && <div className="error">{err}</div>}
      <OaTrouble link={d.link} />
      {d.scarce && d.mode !== 'off' && <div className="card oaj-scarce">{tx('scarce')}</div>}

      <section className="card oaj-main">
        {d.mode === 'clear' ? <><h2>{tx('clearing')}</h2><p>{tx('clearLeft', { n: there })}</p></>
          : d.mode === 'off' && d.was ? <>
            <h2><span className="oaj-dot off" />{tx('paused')}</h2><p>{tx('pausedNote')}</p>
            <div className="oaj-act"><button disabled={busy} onClick={() => mode('on')}>{tx('go')}</button></div>
          </> : d.loading ? <><p>{tx('loading')}</p>{d.mode !== 'off' && <div className="oaj-act">{pauseBtn}</div>}</>
          : d.mode === 'first' ? <>
            <h2>{tx('step2')}</h2>
            <p>{trialBad ? tx('step2Bad') : asked ? tx('step2Wait', { n: asked }) : d.first.some((x) => x.s === 'waiting') ? tx('step2Send') : tx('step2Ok')}</p>
            {trial}
            <div className="oaj-act"><button disabled={busy || !left} onClick={askAll}>{tx('sendAll', { n: left })}</button><span className="muted small">{tx('sendAllNote', { t: about(d.minutes) })}</span>{pauseBtn}</div>
          </> : d.mode === 'all' ? <>
            <h2><span className={`oaj-dot${d.link.ok ? '' : ' off'}`} />{tx(d.link.ok ? 'works' : 'stuck')}</h2>
            {!d.link.ok ? <p>{tx('pausedNote')}</p> : left ? <>
              <progress max={live + left} value={live} />
              <p>{asked >= 5 ? tx('progressAsk', { a: live, b: live + left, n: asked }) : tx('progress', { a: live, b: live + left, t: about(d.minutes) })}</p>
            </> : <p>{tx('allSent')}</p>}
            <div className="oaj-act">{pauseBtn}</div>
          </> : d.trial ? <>
            <p>{tx('offNote')}</p>
            <div className="oaj-act"><button disabled={busy || !left} onClick={askAll}>{tx('sendAgain', { n: left })}</button><span className="muted small">{tx('sendAllNote', { t: about(d.minutes) })}</span></div>
          </> : <>
            <h2>{tx('step1')}</h2><p>{tx('step1Note')}</p>{trial}
            <div className="oaj-act"><button disabled={busy || !d.first.length} onClick={() => mode('first', '', d.first.map((x) => x.code))}>{tx('send5', { n: d.first.length })}</button></div>
          </>}
      </section>

      <div className="oaj-tabs">
        {(['problems', 'live', 'waiting', 'skipped'] as const).map((k) => (
          <button key={k} type="button" className={`ghost${cur === k ? ' on' : ''}`} aria-pressed={cur === k} onClick={() => { setTab(k); setPage(1); setList(null); }}>
            {tx(`t_${k}`)} <b>{({ problems: d.problems, live, waiting: left, skipped: n('skipped') })[k]}</b></button>
        ))}
        <input type="search" placeholder={tx('search')} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {list && !list.total && <p className="muted">{find ? tx('notFound') : tx(`e_${cur}`)}</p>}
      {!!list?.total && <div className="table-wrap responsive oaj-list">
        <table>
          <thead><tr><th /><th>{tx('product')}</th><th>{tx('price')}</th><th>{tx('stock')}</th><th>{tx('state')}</th><th /></tr></thead>
          <tbody>{list.items.map((x) => (
            <tr key={x.id}>
              <td className="oaj-ph">{photo(x)}</td>
              <td className="title"><Link to={`/products/${x.id}`}>{x.name}</Link><span className="muted small"> #{x.code}</span></td>
              <td data-label={tx('price')} className="oaj-nw">{money(x.price)}</td>
              <td data-label={tx('stock')}><span>{x.stock}{!!x.held && <Link className="small oaj-held" to="/onlineajurd/auctions">{tx('held', { n: x.held })}</Link>}</span></td>
              <td className="wide" data-label={tx('state')}>{state(x)}{why(x).map((w) => <div key={w} className="small oaj-why">{w}</div>)}</td>
              <td className="oaj-nw">{x.url && ['on_sale', 'sold_out'].includes(x.s) ? <a href={x.url} target="_blank" rel="noreferrer">{tx('open')}</a>
                : ['refused', 'removed', 'rejected'].includes(x.s) ? <button className="secondary" disabled={busy} onClick={() => void run(() => api(`/admin/onlineajurd/items/${x.id}/again`, { method: 'POST' }))}>{tx('again')}</button> : null}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>}
      {!!list && list.total > 50 && <div className="pager"><button className="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>←</button><span>{page} / {Math.ceil(list.total / 50)}</span><button className="ghost" disabled={page * 50 >= list.total} onClick={() => setPage(page + 1)}>→</button></div>}

      {!!there && d.mode !== 'clear' && <p className="oaj-end"><button className="link-btn small" disabled={busy} onClick={() => mode('clear', tx('clearQ', { n: there }))}>{tx('clear')}</button></p>}
    </>
  );
}

/** "Категории сайта" → a category: where its products go on OnlineAjurd. null = as the parent category, '-' = not sent. */
export function OaCategoryField({ value, from, onChange }: { value: string | null; /** the parent's choice */ from: { slug: string; name: string } | null; onChange: (v: string | null) => void }) {
  const { lang } = useI18n(), ru = lang === 'ru', [l, setL] = useState<{ slug: string; ru: string; en: string }[]>([]);
  useEffect(() => { api<typeof l>('/admin/onlineajurd/categories').then(setL).catch(() => {}); }, []);
  if (!l.length) return null; // the exchange isn't connected
  const cut = (x: { ru: string; en: string }) => { const p = (ru ? x.ru : x.en).split(' › '); return { name: p.pop()!, group: p.join(' › ') }; };
  const off = ru ? 'не отправлять на OnlineAjurd' : 'do not send to OnlineAjurd', title = (slug: string) => { const x = l.find((c) => c.slug === slug); return slug === '-' ? off : x ? cut(x).name : slug; };
  const groups = [...new Set(l.map((x) => cut(x).group))];
  return (
    <label>{ru ? 'Категория на OnlineAjurd' : 'Category on OnlineAjurd'}
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{from ? `${ru ? 'Как у' : 'As in'} «${from.name}»: ${title(from.slug)}` : ru ? 'Не выбрана (товары не отправляются)' : 'Not chosen (products are not sent)'}</option>
        <option value="-">{ru ? 'Не отправлять на OnlineAjurd' : 'Do not send to OnlineAjurd'}</option>
        {value && value !== '-' && !l.some((x) => x.slug === value) && <option value={value}>{value}</option>}
        {groups.map((g) => <optgroup key={g} label={g || '—'}>{l.filter((x) => cut(x).group === g).map((x) => <option key={x.slug} value={x.slug}>{cut(x).name}</option>)}</optgroup>)}
      </select>
    </label>
  );
}
