/** What the pages of "OnlineAjurd" share (goods, auctions, pickup desk): the head with its tabs, the state of the connection, their answers in words, formats. */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';

export interface OaLink { ok: boolean; why: string; text: string; until: number }
export interface OaShop { name: string; url: string }
export interface Why { k: 'hidden' | 'photo' | 'category' | 'skip' | 'spec' | 'stock'; ru?: string; en?: string }
export interface Trouble { code: string; fields: Record<string, string>; retry: number | null }

type Texts<K extends string> = Record<K, readonly [ru: string, en: string]>;
export type Tx<K extends string> = (k: K, v?: Record<string, string | number>) => string;
/** Texts [ru, en] → tx('key', { value }). */
export function useTx<K extends string>(texts: Texts<K>): Tx<K> {
  const i = useI18n().lang === 'ru' ? 0 : 1;
  return (k, v = {}) => Object.entries(v).reduce((s, [a, b]) => s.replaceAll(`{${a}}`, String(b)), texts[k][i] as string);
}

const zone = { timeZone: 'Asia/Yerevan' } as const;
export const time = (x: string | number | Date) => new Date(x).toLocaleString('ru-RU', { ...zone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const dayTime = (x: string | number | Date, ru: boolean) => new Date(x).toLocaleString(ru ? 'ru-RU' : 'en-GB', { ...zone, weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
export const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} ֏`;
/** 1 ставка, 2 ставки, 5 ставок */
export const many = (n: number, one: string, few: string, lots: string) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : lots}`;

/** Asked again every `ms`, not in a hidden tab, and at once when somebody comes back to it. */
export function usePoll<T>(path: string | null, ms: number) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), [rev, setRev] = useState(0);
  const again = useCallback(() => setRev((x) => x + 1), []);
  useEffect(() => { setData(null); }, [path]);
  useEffect(() => {
    if (!path) return;
    let on = true;
    api<T>(path).then((x) => { if (on) { setData(x); setError(''); } }).catch((e) => { if (on) setError(e.message); });
    return () => { on = false; };
  }, [path, rev]);
  useEffect(() => {
    const next = () => { if (!document.hidden) again(); }, t = setInterval(next, ms);
    document.addEventListener('visibilitychange', next);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', next); };
  }, [ms, again]);
  return { data, error, again };
}

/** The server's clock: the computer's own may be wrong. */
let skew = 0;
export const setClock = (now: string | undefined) => { if (now) skew = Date.parse(now) - Date.now(); };
export const clock = () => Date.now() + skew;
/** Time left, ticking. */
export function Left({ until }: { until: string }) {
  const ru = useI18n().lang === 'ru', [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.round((Date.parse(until) - clock()) / 1000)), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60, p = (x: number) => String(x).padStart(2, '0');
  return <b className={`oau-left${s < 3600 ? ' hot' : ''}`}>{d ? `${d} ${ru ? 'д' : 'd'} ${h} ${ru ? 'ч' : 'h'}` : h ? `${h} ${ru ? 'ч' : 'h'} ${p(m)} ${ru ? 'мин' : 'min'}` : `${p(m)}:${p(s % 60)}`}</b>;
}

const TX = {
  goods: ['Товары', 'Goods'], auctions: ['Аукционы', 'Auctions'], desk: ['Выдача', 'Pickup desk'], shop: ['Магазин на OnlineAjurd', 'The shop on OnlineAjurd'],
  noKey: ['Обмен ещё не подключён: на сервере сайта нет ключа OnlineAjurd (OA_KEY).', 'The exchange is not connected yet: the server has no OnlineAjurd key (OA_KEY).'],
  l_key: ['OnlineAjurd не принимает ключ', 'OnlineAjurd does not accept the key'], l_limit: ['Исчерпан лимит запросов OnlineAjurd. Продолжим сами: {t}', "OnlineAjurd's request limit is used up. Going on automatically: {t}"],
  l_down: ['OnlineAjurd не отвечает. Пробуем снова каждую минуту, ничего не потеряется', 'OnlineAjurd does not answer. Trying again every minute, nothing gets lost'], l_bug: ['Ошибка программы обмена. Пробуем снова каждую минуту', 'An error in the exchange program. Trying again every minute'],
  k_SCOPE_MISSING: ['у ключа не хватает прав. Нужны: читать профиль магазина, читать, создавать и менять товары на продажу, видеть победителей и коды получения', 'the key lacks permissions. Needed: read the shop profile, read, create and change items for sale, see winners and pickup codes'],
  k_API_KEY_INVALID: ['такого ключа нет. Проверьте OA_KEY на сервере', 'there is no such key. Check OA_KEY on the server'], k_API_KEY_REVOKED: ['ключ отозван в кабинете магазина. Нужен новый ключ', 'the key was revoked in the shop account. A new key is needed'],
  k_IP_NOT_ALLOWED: ['ключ разрешён только для других IP-адресов. Очистите поле «IP» у ключа', 'the key is allowed for other IP addresses only. Empty the "IP" field of the key'], k_SHOP_BLOCKED: ['магазин заблокирован на OnlineAjurd', 'the shop is blocked on OnlineAjurd'],
  k_PARTNER_API_NOT_ENABLED: ['для магазина не включён API. Его включает администратор OnlineAjurd', 'the API is not switched on for the shop. An administrator of OnlineAjurd does it'],
  w_hidden: ['скрыт на сайте или убран из прайс-листа', 'hidden on the site or taken out of the price list'], w_photo: ['нет фото', 'no photo'], w_category: ['не выбрана категория OnlineAjurd (раздел «Категории сайта»)', 'no OnlineAjurd category chosen ("Site categories")'],
  w_skip: ['категория сайта отключена для OnlineAjurd', 'the site category is switched off for OnlineAjurd'], w_spec: ['не указано: {l} (карточка товара → «Характеристики»)', 'missing: {l} (product card → "Specs")'], w_stock: ['нет свободной штуки: товар закончился', 'no free piece: sold out'],
  refused: ['OnlineAjurd не принял данные товара', 'OnlineAjurd did not accept the data of the product'], later: ['OnlineAjurd не ответил. Следующая попытка: {t}', 'OnlineAjurd did not answer. Next try: {t}'],
  rights: ['Ключу OnlineAjurd нужны ещё права', 'The OnlineAjurd key needs more permissions'], rightsNote: ['Без них проводить аукционы и отмечать выдачу из админки нельзя. Это делается один раз:', 'Without them auctions and handing over do not work from here. To be done once:'],
  r1: ['Откройте кабинет магазина на OnlineAjurd:', 'Open the shop account on OnlineAjurd:'], r1a: ['Интеграции → API и вебхуки ↗', 'Integrations → API and webhooks ↗'], r2: ['У ключа, которым пользуется сайт, нажмите «Изменить» (по-армянски «Խմբագրել»).', 'Press "Edit" (in Armenian «Խմբագրել») at the key the site uses.'], r3: ['Отметьте галочками:', 'Tick:'],
  r4: ['Нажмите «Сохранить» («Պահպանել»). Эта страница заметит новые права сама, за несколько секунд.', 'Press "Save" («Պահպանել»). This page notices the new permissions by itself within seconds.'],
} as const;
type K = keyof typeof TX;

/** Their codes and ours (backend: ask() in onlineajurd-auctions.ts) in words; a sentence stays as it is. */
const CODES: Texts<string> = {
  LOT_HAS_BIDS: ['Уже есть ставка: изменить условия или снять аукцион больше нельзя.', 'There is a bid already: the terms can no longer be changed and the auction cannot be taken off.'], AUCTION_OVER: ['Аукцион уже закончился. Обновите страницу.', 'The auction is over already. Refresh the page.'],
  NOT_OURS: ['Этот аукцион создан в кабинете OnlineAjurd: менять его можно только там.', 'This auction was made in the OnlineAjurd account and can only be changed there.'], ENDS_IN_PAST: ['При таком сроке аукцион уже закончился бы. Выберите больше дней или более поздний час.', 'With these terms the auction would be over already. Choose more days or a later hour.'],
  NO_OFFER_PENDING: ['Решение уже принято или срок для него вышел.', 'This has been decided already, or it is too late.'], NO_BIDDER_TO_OFFER: ['Больше некому предложить: других участников нет.', 'There is nobody left to offer it to.'],
  VOUCHER_STATE: ['Этот код уже закрыт.', 'This code is closed already.'], CODE_STILL_VALID: ['Срок кода ещё не вышел: покупатель может прийти.', 'The code is still valid: the buyer may come.'], VOUCHER_NOT_FOUND: ['Такого кода нет.', 'There is no such code.'],
  SALE_CODE_EXPIRED: ['Срок кода вышел, товар снова в продаже. Продайте его как обычно.', 'The code has run out and the item is for sale again. Sell it as usual.'], SALE_NOT_RESERVED: ['Резерв этой покупки снят. Продайте товар как обычно.', 'This purchase is no longer reserved. Sell the item as usual.'],
  VALIDATION: ['OnlineAjurd не принял эти данные. Проверьте цены и сроки.', 'OnlineAjurd did not accept these data. Check the prices and times.'], SCOPE_MISSING: ['Ключу OnlineAjurd не хватает прав (раздел «Аукционы», жёлтая карточка).', 'The OnlineAjurd key lacks permissions ("Auctions", the yellow card).'],
  OA_DOWN: ['OnlineAjurd не отвечает. Попробуйте ещё раз через минуту.', 'OnlineAjurd does not answer. Try again in a minute.'], OA_TIME: ['OnlineAjurd отвечает слишком долго. Попробуйте ещё раз через минуту.', 'OnlineAjurd takes too long to answer. Try again in a minute.'],
  OA_LIMIT: ['Исчерпан лимит запросов OnlineAjurd. Попробуйте ещё раз через минуту.', "OnlineAjurd's request limit is used up. Try again in a minute."], OA_KEY: ['OnlineAjurd не принимает ключ.', 'OnlineAjurd does not accept the key.'], OA_BUG: ['Ошибка программы обмена. Попробуйте ещё раз.', 'An error in the exchange program. Try again.'],
};
export function useOaError() { const i = useI18n().lang === 'ru' ? 0 : 1; return (m: string) => CODES[m]?.[i] ?? m; }

/** What is missing at a product, one sentence each. */
export function useWhy() {
  const tx = useTx<K>(TX), ru = useI18n().lang === 'ru';
  return (why: Why[] = [], trouble?: Trouble) => {
    const spec = why.filter((w) => w.k === 'spec').map((w) => (ru ? w.ru : w.en)).join(', '), l = why.filter((w) => w.k !== 'spec').map((w) => tx(`w_${w.k}` as K));
    if (spec) l.push(tx('w_spec', { l: spec }));
    if (trouble) l.push(trouble.retry ? tx('later', { t: time(trouble.retry) }) : `${tx('refused')}: ${[trouble.code, ...Object.entries(trouble.fields).map(([a, b]) => `${a} ${b}`)].join(', ')}`);
    return l;
  };
}

/** What the journal keeps of auctions and codes (entities oa_auction, oa_code). */
const FIELD: Texts<string> = {
  by: ['кто', 'who'], start: ['начальная цена', 'start price'], step: ['шаг ставки', 'bid step'], buyNow: ['купить сразу', 'buy now'], days: ['сколько дней', 'days'], hour: ['час окончания', 'end hour'], codeHours: ['часов у победителя', 'hours for the winner'],
  startAt: ['начало', 'start'], offer: ['следующему участнику', 'the next bidder'], status: ['код', 'code'], amount: ['сумма', 'sum'],
};
const VALUE: Texts<string> = { skip: ['не предлагать', 'no offer'], issued: ['товар выдан', 'handed over'], no_show: ['покупатель не пришёл', 'the buyer did not come'] };
export function useOaLog() {
  const i = useI18n().lang === 'ru' ? 0 : 1;
  return {
    name: (f: string) => FIELD[f]?.[i] ?? f,
    value: (f: string, v: unknown) => (v === null || v === undefined ? '—' : ['start', 'step', 'buyNow', 'amount'].includes(f) ? money(Number(v)) : f === 'startAt' ? time(String(v))
      : VALUE[String(v)]?.[i] ?? String(v).replace(/^next, (\d+) h$/, i ? 'offered for $1 h' : 'предложено на $1 ч')),
  };
}

/** Title, the shop over there, the three tabs; numbers = what waits for a person. */
export function OaHead({ shop, children }: { shop?: OaShop | null; children?: ReactNode }) {
  const tx = useTx<K>(TX), { data: n } = usePoll<{ waits: number; codes: number }>('/admin/onlineajurd/auctions/tabs', 20_000);
  return (
    <>
      <header className="page-head"><h1>OnlineAjurd</h1>{shop && <a href={shop.url} target="_blank" rel="noreferrer">{tx('shop')} ↗</a>}</header>
      <nav className="oau-nav">
        <NavLink to="/onlineajurd" end>{tx('goods')}</NavLink>
        <NavLink to="/onlineajurd/auctions">{tx('auctions')}{!!n?.waits && <b className="hot">{n.waits}</b>}</NavLink>
        <NavLink to="/onlineajurd/desk">{tx('desk')}{!!n?.codes && <b>{n.codes}</b>}</NavLink>
      </nav>
      {children}
    </>
  );
}
export function OaNoKey() { const tx = useTx<K>(TX); return <><OaHead /><div className="card">{tx('noKey')}</div></>; }

/** The exchange stands still: why. */
export function OaTrouble({ link }: { link: OaLink }) {
  const tx = useTx<K>(TX);
  if (link.ok) return null;
  return <div className="error">{link.why === 'key' ? `${tx('l_key')}: ${`k_${link.text}` in TX ? tx(`k_${link.text}` as K) : link.text}.` : `${tx(`l_${link.why}` as K, { t: time(link.until) })}${link.why === 'bug' ? `: ${link.text}` : ''}.`}</div>;
}

/** As their cabinet names them, in Russian / English and in Armenian: it may be open in either. */
const RIGHTS: Record<string, readonly [string, string, string]> = {
  'lots:read': ['Читать лоты', 'Read lots', 'Կարդալ լոտերը'],
  'lots:write': ['Создавать, менять, публиковать, снимать и удалять аукционные лоты', 'Create, edit, publish, withdraw and delete auction lots', 'Ստեղծել, փոփոխել, հրապարակել, հանել և ջնջել աճուրդային լոտեր'],
  'vouchers:write': ['Проверять коды, отмечать выдачу или неявку, предлагать лот следующему участнику', 'Check codes, mark items issued or no-shows, and offer lots to the next bidder', 'Ստուգել կոդերը, նշել հանձնումը կամ չներկայանալը, առաջարկել հաջորդ մասնակցին'],
};
/** The key may not do this yet: how to allow it, step by step. */
export function OaRights({ lack }: { lack: string[] | null | undefined }) {
  const tx = useTx<K>(TX), i = useI18n().lang === 'ru' ? 0 : 1;
  if (!lack?.length) return null;
  return (
    <section className="card oau-rights">
      <h2>{tx('rights')}</h2><p>{tx('rightsNote')}</p>
      <ol>
        <li>{tx('r1')} <a href="https://onlineajurd.am/shop/integrations?tab=api" target="_blank" rel="noreferrer">{tx('r1a')}</a></li>
        <li>{tx('r2')}</li>
        <li>{tx('r3')}<ul>{lack.map((x) => <li key={x}>{RIGHTS[x]?.[i] ?? x}{RIGHTS[x] && <span className="muted small">{RIGHTS[x][2]}</span>}</li>)}</ul></li>
        <li>{tx('r4')}</li>
      </ol>
    </section>
  );
}
