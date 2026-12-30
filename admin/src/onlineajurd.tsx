/**
 * "OnlineAjurd" (/admin/onlineajurd, super admin only; backend onlineajurd.ts): our products on the marketplace onlineajurd.am. Five products to look
 * at first, then all the rest with one button; what is there, what isn't and why; purchases with a pickup code.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';

interface Why { k: 'hidden' | 'photo' | 'category' | 'skip' | 'spec'; ru?: string; en?: string }
interface Line {
  id: number; code: number; name: string; price: number; stock: number; photo: string | null; url: string | null; at: string | null; s: string;
  why?: Why[]; trouble?: { code: string; fields: Record<string, string>; retry: number | null };
}
interface Sale { code: string; title: string; status: string; amount: number; validUntil: string | null; at: string; productId: number | null; article: number | null }
type Mode = 'off' | 'first' | 'all' | 'clear';
interface View {
  key: boolean; loading: boolean; mode: Mode; was?: Mode; link: { ok: boolean; why: string; text: string; until: number }; n: Record<string, number>; problems: number; minutes: number; scarce: boolean;
  shop: { name: string; url: string } | null; first: Line[]; trial: boolean; codes: Sale[];
}
type Tab = 'problems' | 'live' | 'waiting' | 'skipped';

const TX = {
  note: ['Товары сайта на маркетплейсе onlineajurd.am. Цена, наличие, фото и описание обновляются там сами, каждую минуту.', 'Products of the site on the marketplace onlineajurd.am. Price, stock, photos and description are kept up to date there automatically, every minute.'],
  shop: ['Магазин на OnlineAjurd', 'The shop on OnlineAjurd'],
  noKey: ['Обмен ещё не подключён: на сервере сайта нет ключа OnlineAjurd (OA_KEY).', 'The exchange is not connected yet: the server has no OnlineAjurd key (OA_KEY).'],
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
  pause: ['Поставить на паузу', 'Pause'], pauseQ: ['Поставить обмен на паузу? Товары останутся на OnlineAjurd, но цены и остатки там не будут обновляться.', 'Pause the exchange? The products stay on OnlineAjurd, but prices and stock are not updated there.'], go: ['Продолжить', 'Continue'],
  clear: ['Снять все товары с OnlineAjurd', 'Take all products off OnlineAjurd'], clearQ: ['Снять с OnlineAjurd все наши товары ({n})? Купленные коды останутся действительны. Чтобы вернуть товары, их придётся отправить заново.', 'Take all our products ({n}) off OnlineAjurd? Codes already bought stay valid. To bring the products back they have to be sent again.'],
  clearing: ['Снимаем товары с OnlineAjurd', 'Taking the products off OnlineAjurd'], clearLeft: ['Осталось: {n}.', '{n} left.'],
  t_problems: ['Нужно внимание', 'Need attention'], t_live: ['На OnlineAjurd', 'On OnlineAjurd'], t_waiting: ['Ждут отправки', 'Waiting'], t_skipped: ['Не отправляем', 'Not sent'],
  e_problems: ['Всё в порядке: замечаний нет.', 'All good: nothing needs attention.'], e_live: ['На OnlineAjurd пока нет наших товаров.', 'None of our products is on OnlineAjurd yet.'], e_waiting: ['Ничего не ждёт отправки.', 'Nothing is waiting.'],
  e_skipped: ['Таких товаров нет. Категорию сайта можно отключить для OnlineAjurd в разделе «Категории сайта».', 'No such products. A site category can be switched off for OnlineAjurd in "Site categories".'], notFound: ['Ничего не найдено', 'Nothing found'],
  search: ['Название или код…', 'Name or code…'], product: ['Товар', 'Product'], price: ['Цена', 'Price'], stock: ['Остаток', 'Stock'], state: ['Состояние', 'State'], open: ['Открыть там ↗', 'Open there ↗'], again: ['Отправить снова', 'Send again'],
  s_waiting: ['ждёт отправки', 'waiting'], s_loading: ['проверяется', 'being checked'], s_moderation: ['ждёт одобрения', 'waiting for approval'], s_on_sale: ['в продаже', 'on sale'], s_sold_out: ['нет в наличии', 'out of stock'], s_gone: ['снимается', 'being taken off'],
  s_refused: ['не принят', 'refused'], s_removed: ['удалён на OnlineAjurd', 'removed on OnlineAjurd'], s_rejected: ['отклонён', 'rejected'], s_blocked: ['заблокирован', 'blocked'], s_not_ready: ['не хватает данных', 'data missing'], s_skipped: ['не отправляем', 'not sent'],
  w_hidden: ['скрыт на сайте или убран из прайс-листа', 'hidden on the site or taken out of the price list'], w_photo: ['нет фото', 'no photo'], w_category: ['не выбрана категория OnlineAjurd (раздел «Категории сайта»)', 'no OnlineAjurd category chosen ("Site categories")'],
  w_skip: ['категория сайта отключена для OnlineAjurd', 'the site category is switched off for OnlineAjurd'], w_spec: ['не указано: {l} (карточка товара → «Характеристики»)', 'missing: {l} (product card → "Specs")'],
  h_removed: ['Товар удалили в кабинете OnlineAjurd, поэтому сами мы его не возвращаем.', 'The item was removed in the OnlineAjurd account, so we do not bring it back by ourselves.'],
  h_rejected: ['Модератор OnlineAjurd не одобрил товар. Причина видна в кабинете магазина на OnlineAjurd. Исправьте товар и отправьте снова.', 'A moderator of OnlineAjurd did not approve the item. The reason is in the shop account on OnlineAjurd. Correct the product and send it again.'],
  h_blocked: ['OnlineAjurd заблокировал товар: напишите в поддержку OnlineAjurd.', 'OnlineAjurd has blocked the item: contact the support of OnlineAjurd.'],
  refusedNo: ['OnlineAjurd не принял данные товара', 'OnlineAjurd did not accept the data of the product'], refusedLater: ['OnlineAjurd не ответил. Следующая попытка: {t}', 'OnlineAjurd did not answer. Next try: {t}'], s_later: ['повторим позже', 'will be retried'],
  l_key: ['OnlineAjurd не принимает ключ', 'OnlineAjurd does not accept the key'], l_limit: ['Исчерпан лимит запросов OnlineAjurd. Продолжим сами: {t}', "OnlineAjurd's request limit is used up. Going on automatically: {t}"],
  l_down: ['OnlineAjurd не отвечает. Пробуем снова каждую минуту, ничего не потеряется', 'OnlineAjurd does not answer. Trying again every minute, nothing gets lost'], l_bug: ['Ошибка программы обмена. Пробуем снова каждую минуту', 'An error in the exchange program. Trying again every minute'],
  k_SCOPE_MISSING: ['у ключа не хватает прав. Создайте в кабинете магазина ключ с правами: читать профиль, читать товары на продажу, создавать и менять их, видеть коды получения', 'the key lacks permissions. Create a key in the shop account with the rights to read the shop profile, read, create and change items for sale, and see pickup codes'],
  k_API_KEY_INVALID: ['такого ключа нет. Проверьте OA_KEY на сервере', 'there is no such key. Check OA_KEY on the server'], k_API_KEY_REVOKED: ['ключ отозван в кабинете магазина. Нужен новый ключ', 'the key was revoked in the shop account. A new key is needed'],
  k_IP_NOT_ALLOWED: ['ключ разрешён только для других IP-адресов. Очистите поле «IP» у ключа', 'the key is allowed for other IP addresses only. Empty the "IP" field of the key'], k_SHOP_BLOCKED: ['магазин заблокирован на OnlineAjurd', 'the shop is blocked on OnlineAjurd'],
  k_PARTNER_API_NOT_ENABLED: ['для магазина не включён API. Его включает администратор OnlineAjurd', 'the API is not switched on for the shop. An administrator of OnlineAjurd does it'],
  sales: ['Последние покупки на OnlineAjurd', 'Latest purchases on OnlineAjurd'], salesNote: ['Покупатель приходит в магазин с кодом. Проверить код и отметить выдачу: кабинет магазина на OnlineAjurd. Продажу, как обычно, запишите в Access.', 'The buyer comes to the store with a code. Check the code and mark it as handed over in the shop account on OnlineAjurd. Enter the sale in Access as usual.'],
  c_active: ['ждём до {t}', 'expected until {t}'], c_issued: ['выдан', 'handed over'], c_closed: ['срок истёк или отменён', 'ran out or cancelled'], code: ['Код', 'Code'], when: ['Когда', 'When'], sum: ['Сумма', 'Sum'],
  hours: ['около {h} ч', 'about {h} h'], mins: ['около {m} мин', 'about {m} min'],
} as const;
type K = keyof typeof TX;
const TONE: Record<string, string> = { on_sale: ' ok', moderation: ' info', waiting: ' info', loading: '', sold_out: '', gone: '', skipped: '', not_ready: ' warn', refused: ' bad', removed: ' bad', rejected: ' bad', blocked: ' bad' };
const LIVE = ['moderation', 'on_sale', 'sold_out', 'gone'];
const time = (x: string | number) => new Date(x).toLocaleString('ru-RU', { timeZone: 'Asia/Yerevan', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const money = (n: number) => `${n.toLocaleString('ru-RU')} ֏`;

export function OnlineAjurdPage() {
  const { lang } = useI18n();
  const tx = (k: K, v: Record<string, string | number> = {}) => Object.entries(v).reduce((s, [a, b]) => s.replace(`{${a}}`, String(b)), TX[k][lang === 'ru' ? 0 : 1] as string);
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
  const shopLink = d?.shop && <a href={d.shop.url} target="_blank" rel="noreferrer">{tx('shop')} ↗</a>;
  if (!d) return <><header className="page-head"><h1>OnlineAjurd</h1></header>{err && <div className="error">{err}</div>}</>;
  if (!d.key) return <><header className="page-head"><h1>OnlineAjurd</h1></header><p className="muted small oaj-note">{tx('note')}</p><div className="card">{tx('noKey')}</div></>;

  const n = (...k: string[]) => k.reduce((s, x) => s + (d.n[x] || 0), 0), live = n(...LIVE), left = n('waiting', 'loading'), there = live + n('refused', 'rejected', 'blocked');
  const askAll = () => mode('all', tx('sendAllQ', { n: left })), trialBad = d.first.some((x) => ['refused', 'removed', 'rejected', 'blocked'].includes(x.s)), asked = n('moderation');
  const why = (x: Line) => {
    const spec = (x.why || []).filter((w) => w.k === 'spec').map((w) => (lang === 'ru' ? w.ru : w.en)).join(', ');
    const l = (x.why || []).filter((w) => w.k !== 'spec').map((w) => tx(`w_${w.k}` as K));
    if (spec) l.push(tx('w_spec', { l: spec }));
    if (`h_${x.s}` in TX) l.push(tx(`h_${x.s}` as K));
    if (x.trouble) l.push(x.trouble.retry ? tx('refusedLater', { t: time(x.trouble.retry) }) : `${tx('refusedNo')}: ${[x.trouble.code, ...Object.entries(x.trouble.fields).map(([a, b]) => `${a} ${b}`)].join(', ')}`);
    return l;
  };
  const photo = (x: Line) => (x.photo ? <img src={x.photo} alt="" loading="lazy" /> : <i />);
  const state = (x: Line) => (x.trouble?.retry ? <span className="tag warn">{tx('s_later')}</span> : <span className={`tag${TONE[x.s] ?? ''}`}>{`s_${x.s}` in TX ? tx(`s_${x.s}` as K) : x.s}</span>);
  const trial = <ul className="oaj-first">{d.first.map((x) => (
    <li key={x.id}>{photo(x)}<div><Link to={`/products/${x.id}`}>{x.name}</Link><span className="muted small">#{x.code} · {money(x.price)}</span></div>
      {d.trial && <div className="oaj-st">{state(x)}{x.url && LIVE.includes(x.s) && x.s !== 'moderation' && <a className="small" href={x.url} target="_blank" rel="noreferrer">{tx('open')}</a>}</div>}</li>
  ))}</ul>;
  const pauseBtn = <button className="secondary" disabled={busy} onClick={() => mode('off', tx('pauseQ'))}>{tx('pause')}</button>;
  const linkText = !d.link.ok && (d.link.why === 'key' ? `${tx('l_key')}: ${`k_${d.link.text}` in TX ? tx(`k_${d.link.text}` as K) : d.link.text}.` : `${tx(`l_${d.link.why}` as K, { t: time(d.link.until) })}${d.link.why === 'bug' ? `: ${d.link.text}` : ''}.`);

  return (
    <>
      <header className="page-head"><h1>OnlineAjurd</h1>{shopLink}</header>
      <p className="muted small oaj-note">{tx('note')}</p>
      {err && <div className="error">{err}</div>}
      {linkText && <div className="error">{linkText}</div>}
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
              <td data-label={tx('stock')}>{x.stock}</td>
              <td className="wide" data-label={tx('state')}>{state(x)}{why(x).map((w) => <div key={w} className="small oaj-why">{w}</div>)}</td>
              <td className="oaj-nw">{x.url && ['on_sale', 'sold_out'].includes(x.s) ? <a href={x.url} target="_blank" rel="noreferrer">{tx('open')}</a>
                : ['refused', 'removed', 'rejected'].includes(x.s) ? <button className="secondary" disabled={busy} onClick={() => void run(() => api(`/admin/onlineajurd/items/${x.id}/again`, { method: 'POST' }))}>{tx('again')}</button> : null}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>}
      {!!list && list.total > 50 && <div className="pager"><button className="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>←</button><span>{page} / {Math.ceil(list.total / 50)}</span><button className="ghost" disabled={page * 50 >= list.total} onClick={() => setPage(page + 1)}>→</button></div>}

      {!!d.codes.length && <section className="oaj-sales">
        <h2>{tx('sales')}</h2><p className="muted small oaj-note">{tx('salesNote')}</p>
        <div className="table-wrap responsive"><table>
          <thead><tr><th>{tx('product')}</th><th>{tx('code')}</th><th>{tx('sum')}</th><th>{tx('when')}</th><th>{tx('state')}</th></tr></thead>
          <tbody>{d.codes.map((c) => <tr key={c.code}>
            <td className="title">{c.productId ? <Link to={`/products/${c.productId}`}>{c.title}</Link> : c.title}{c.article ? <span className="muted small"> #{c.article}</span> : null}</td>
            <td data-label={tx('code')} className="mono">{c.code}</td><td data-label={tx('sum')} className="oaj-nw">{money(c.amount)}</td><td data-label={tx('when')} className="oaj-nw">{time(c.at)}</td>
            <td data-label={tx('state')}><span className={`tag${c.status === 'active' ? ' warn' : c.status === 'issued' ? ' ok' : ''}`}>{c.status === 'active' ? tx('c_active', { t: c.validUntil ? time(c.validUntil) : '…' }) : tx(c.status === 'issued' ? 'c_issued' : 'c_closed')}</span></td>
          </tr>)}</tbody>
        </table></div>
      </section>}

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
