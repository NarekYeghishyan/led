/**
 * "Резервные копии" (/admin/backups, super admin; backend backup.ts): the copies of the database, "make a copy now", and "restore".
 * /backups       = state, list, the running job, history.
 * /backups/<id>  = one copy opened: what would come back, area by area; the admin ticks areas, types the password, and the server does the rest.
 * What comes back and what never changes: backend/src/backup-restore.ts. HowItWorks says it in words — keep it in step with that file.
 * The server works by itself: this page only asks how far it is, also over the restart of the API at the end of a restore.
 */
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from './api';
import { useI18n } from './i18n';

type AreaKey = 'catalog' | 'products' | 'prices' | 'pages' | 'settings';
type Step = 'dump' | 'check' | 'photos' | 'open' | 'compare' | 'safety' | 'write' | 'prices' | 'restart';
interface Copy {
  id: string; kind: 'nightly' | 'manual' | 'before'; at: string; by: string | null; sec: number; bytes: number;
  info: { onSite: number; categories: number; orders: number; lastOrder: string | null; customers: number }; photos: { files: number; missing: number };
}
interface Item { what: 'back' | 'change' | 'added'; name: string; id?: number; code?: number; fields?: string[] }
interface Part { key: string; n: number; added: number; items: Item[]; more: number }
interface Area { key: AreaKey; parts: Part[] }
interface Job {
  type: 'copy' | 'open' | 'restore'; copy: string | null; by: string | null; startedAt: string; step: Step; steps: Step[]; doneAt?: string; error?: string;
  result?: { areas: AreaKey[]; changed: number; slugs: number; photosBack: number; photosLost: number; exact: boolean; undo: string };
}
interface Ev { at: string; type: 'failed' | 'restored' | 'downloaded'; photos?: boolean; what?: string; copy: string | null; by: string | null; error?: string; areas?: AreaKey[]; changed?: number; undo?: string }
interface Data {
  at: string | null; problem: string | null; nextAt: string; job: Job | null; items: Copy[]; events: Ev[]; keepDays: Record<Copy['kind'], number>;
  disk: { free: number; copies: number } | null; notCovered: string[];
  preview: { id: string; areas: Area[]; photos: { back: number; lost: number }; kept: Record<'orders' | 'customers', { newer: number; gone: number }> } | null;
}

const TX = {
  title: ['Резервные копии', 'Backups'], make: ['Создать копию сейчас', 'Make a copy now'], loading: ['Загрузка…', 'Loading…'],
  ok: ['Копии делаются каждую ночь', 'A copy is made every night'], bad: ['Свежей копии нет', 'There is no fresh copy'], soon: ['Первая копия будет сделана в ближайшие минуты', 'The first copy will be made within minutes'],
  last: ['Последняя', 'Last'], next: ['следующая', 'next'], size: ['Размер', 'Size'], free: ['свободно на сервере', 'free on the server'], taken: ['Копии занимают', 'The copies take'],
  date: ['Когда', 'When'], kind: ['Вид', 'Type'], inside: ['Что внутри', 'Contents'], none: ['Копий пока нет.', 'No copies yet.'],
  nightly: ['ночная', 'nightly'], manual: ['вручную', 'by hand'], before: ['перед восстановлением', 'before a restore'],
  onSite: ['товаров на сайте', 'products on the site'], cats: ['категорий', 'categories'], orders: ['заказов', 'orders'], lastOrder: ['последний', 'last'], customers: ['клиентов', 'customers'], photos: ['фото', 'photos'],
  restore: ['Восстановить…', 'Restore…'], checked: ['✓ проверена', '✓ checked'], checkedT: ['Копия восстановлена во временную базу, число строк во всех таблицах совпало', 'The copy was restored into a temporary database and all tables had the right number of rows'],
  noPhotos: ['Фото, которых не было на сервере', 'Photos that were not on the server'],
  load: ['Скачать…', 'Download…'], loadT: ['Скачать копию', 'Download the copy'], loadAll: ['База и фото товаров', 'Database and product photos'], loadAllT: ['полная копия, около 200 МБ и больше', 'the full copy, about 200 MB or more'],
  loadDb: ['Только база', 'Database only'], loadGo: ['Скачать', 'Download'], close: ['Закрыть', 'Close'], loadStarted: ['Скачивание началось, размер файла', 'The download has started, file size'], loadWatch: ['Ход скачивания показывает браузер.', 'The browser shows the progress.'],
  loadWarn: ['В файле есть данные клиентов и заказы. Храните его там, куда нет доступа посторонним, и не пересылайте в мессенджерах.', 'The file holds customer data and orders. Keep it where nobody else has access, and don\'t send it through messengers.'],
  loadUse: ['Файл нужен на случай потери сервера: сайт из него восстанавливает разработчик. Чтобы вернуть удалённое в админке, есть кнопка «Восстановить…».', 'The file is for the loss of the server: the developer restores the site from it. To bring back something deleted in the admin, use "Restore…".'],
  downloaded: ['Скачана копия', 'Copy downloaded'],
  history: ['Восстановления, скачивания и ошибки', 'Restores, downloads and failures'], restored: ['Восстановлено из копии', 'Restored from the copy'], failedCopy: ['Копия не сделана', 'The copy was not made'], failedRestore: ['Восстановление не выполнено, данные не изменены', 'The restore failed, nothing was changed'],
  changes: ['изменений', 'changes'], undo: ['Отменить восстановление…', 'Undo the restore…'],
  jobCopy: ['Создаём копию', 'Making a copy'], jobOpen: ['Открываем копию и сравниваем с сайтом', 'Opening the copy and comparing it with the site'], jobRestore: ['Восстанавливаем', 'Restoring'],
  leave: ['Страницу можно закрыть, работа продолжится на сервере.', 'You can close this page, the server goes on with the work.'],
  copyDone: ['Копия готова и проверена', 'The copy is ready and checked'], restoreDone: ['Готово: данные восстановлены', 'Done: the data are restored'],
  resPhotos: ['Фото возвращено', 'Photos returned'], resLost: ['Фото, файлов которых уже нет нигде (пропущены)', 'Photos whose files are nowhere (left out)'], resSlugs: ['Адреса, которые сейчас заняты другим товаром (не изменены)', 'Addresses that belong to another product now (not changed)'],
  back: ['← Все копии', '← All copies'], from: ['Копия:', 'Copy:'], pick: ['Отметьте, что вернуть из копии', 'Tick what to bring back from the copy'], same: ['без изменений', 'no changes'],
  willBack: ['изменится', 'will change'], addedN: ['добавлено после копии', 'added after the copy'], show: ['Показать, что именно', 'Show the details'], all: ['все настройки', 'all settings'], more: ['и ещё', 'and more:'],
  wBack: ['вернётся', 'comes back'], wChange: ['станет как в копии', 'becomes as in the copy'], wStay: ['добавлено позже, останется', 'added later, stays'], wGone: ['добавлено позже, будет убрано', 'added later, will be removed'],
  exact: ['Убрать и то, что добавлено после копии', 'Also remove what was added after the copy'],
  exactT: ['Обычно добавленное остаётся: новые фото, категории, скидки. Отметьте, если нужно сделать точно как в копии.', 'Normally the added things stay: new photos, categories, discounts. Tick this to make it exactly as in the copy.'],
  keepT: ['Что не изменится', 'What does not change'],
  keep: ['Товары, цены и остатки из Access, заказы, клиенты, оплаты, сотрудники и Telegram останутся как сейчас.', 'Products, prices and stock from Access, orders, customers, payments, staff and Telegram stay as they are now.'],
  keepNew: ['После копии появилось: заказов', 'Since the copy: orders'], keepSafe: ['Они сохранятся.', 'They stay.'],
  gone: ['В копии есть записи, которых сейчас нет на сайте', 'The copy has records that are not on the site now'], goneT: ['Эта кнопка заказы и клиентов не возвращает. Обратитесь к разработчику.', 'This button does not bring back orders and customers. Ask the developer.'],
  lost: ['Фото, файлов которых уже нет ни на сайте, ни в архиве (вернуть нельзя)', 'Photos whose files are neither on the site nor in the archive (cannot come back)'],
  pass: ['Ваш пароль от админки', 'Your admin password'], go: ['Восстановить', 'Restore'], nothing: ['Сайт такой же, как в копии: восстанавливать нечего.', 'The site is the same as the copy: nothing to restore.'],
  safe: ['Сначала сервер сохранит текущее состояние, поэтому восстановление можно отменить. В конце сервер сайта перезапустится: 5–10 секунд.', 'First the server saves the present state, so the restore can be undone. At the end the site backend restarts: 5–10 seconds.'],
  wrong: ['Неверный пароль', 'Wrong password'], many: ['Слишком много неверных паролей, подождите 15 минут', 'Too many wrong passwords, wait 15 minutes'], busy: ['Сейчас выполняется другая операция, подождите', 'Another job is running, please wait'], gone404: ['Такой копии уже нет', 'This copy no longer exists'],
  dev: ['Для разработчика: в базе появилось то, о чём восстановление ещё не знает', 'For the developer: the database has things the restore does not know about yet'],
} as const;
const STEPS: Record<Step, readonly [string, string]> = {
  dump: ['Копируем базу данных', 'Copying the database'], check: ['Проверяем: восстанавливаем во временную базу и сверяем', 'Checking: restoring into a temporary database and comparing'], photos: ['Сохраняем фото товаров', 'Saving the product photos'],
  open: ['Открываем копию', 'Opening the copy'], compare: ['Сравниваем с сайтом', 'Comparing with the site'], safety: ['Сохраняем текущее состояние, чтобы можно было отменить', 'Saving the present state for the undo'],
  write: ['Возвращаем данные и сверяем с копией', 'Bringing the data back and comparing with the copy'], prices: ['Пересчитываем цены', 'Counting the prices again'], restart: ['Перезапускаем сервер сайта (5–10 секунд)', 'Restarting the site backend (5–10 seconds)'],
};
const AREAS: Record<AreaKey, readonly [string, string, string, string]> = {
  catalog: ['Каталог', 'Catalog', 'категории сайта, их порядок и фильтры, привязка товаров, иконки', 'site categories, their order and filters, product placement, icons'],
  products: ['Товары: фото и тексты', 'Products: photos and texts', 'фото, описания, SEO, характеристики, показ на сайте, адрес, гарантия', 'photos, descriptions, SEO, specs, visibility, address, warranty'],
  prices: ['Скидки и специальные цены', 'Discounts and special prices', 'правила из «Скидки», старая и специальная цена в карточке товара', 'the rules of "Discounts", old and special prices on the product card'],
  pages: ['Страницы сайта', 'Site pages', 'главная, контакты, рассрочка, тексты страниц, статусы клиентов', 'home, contacts, installments, page texts, customer status'],
  settings: ['Настройки админки', 'Admin settings', 'товар дня, автоматические фото и категории', 'product of the day, automatic photos and categories'],
};
const PARTS: Record<string, readonly [string, string]> = {
  cats: ['Категории', 'Categories'], placed: ['Категории у товаров', 'Categories of products'], icons: ['Иконки', 'Icons'],
  photos: ['Фото', 'Photos'], texts: ['Описания и SEO', 'Descriptions and SEO'], features: ['Характеристики товаров', 'Specs of products'], other: ['Показ на сайте, адрес, гарантия', 'Visibility, address, warranty'], names: ['Английские названия', 'English names'], specs: ['Список характеристик', 'List of specs'],
  discounts: ['Правила скидок', 'Discount rules'], promo: ['Цены в карточке товара', 'Prices on the product card'],
  home: ['Главная страница', 'Home page'], contacts: ['Контакты', 'Contacts'], info: ['Тексты страниц', 'Page texts'], credit: ['Рассрочка', 'Installments'], loyalty: ['Статусы клиентов', 'Customer status'],
  placement: ['Автоматическая привязка товаров', 'Automatic placement'], photo_auto: ['Автоматические AI-фото', 'Automatic AI photos'], photo_shops: ['Магазины для AI-фото', 'Shops for AI photos'], deal: ['Товар дня', 'Product of the day'], compat_auto: ['Совместимость (AI)', 'Compatibility (AI)'],
};
/** The settings are one document each: the names of their fields, `<part>.<field>` first, then `<field>`. */
const FIELDS: Record<string, readonly [string, string]> = {
  name_ru: ['название RU', 'name RU'], name_hy: ['название HY', 'name HY'], name_en: ['название EN', 'name EN'], slug: ['адрес', 'address'], parent_id: ['место в дереве', 'place in the tree'], sort: ['порядок', 'order'], icon: ['иконка', 'icon'],
  promo_ru: ['подпись RU', 'caption RU'], promo_hy: ['подпись HY', 'caption HY'], promo_en: ['подпись EN', 'caption EN'], promo_mode: ['синий блок меню', 'blue menu block'], promo_code: ['товар в меню', 'menu product'], promo_url: ['ссылка в меню', 'menu link'], is_visible: ['показ', 'visibility'], access_category_ids: ['категории Access', 'Access categories'], match_rules: ['правила', 'rules'], filter_keys: ['фильтры', 'filters'], warranty: ['гарантия', 'warranty'],
  name: ['название', 'name'], pct: ['процент', 'percent'], active: ['включена', 'on / off'], date_from: ['начало', 'start'], date_to: ['конец', 'end'], brands: ['бренды', 'brands'], site_category_ids: ['категории', 'categories'], product_codes: ['товары', 'products'], body: ['рисунок', 'drawing'], view_box: ['рисунок', 'drawing'],
  on: ['включение', 'on / off'], months: ['срок', 'months'], count: ['сколько товаров', 'how many products'], minQty: ['минимальный остаток', 'minimum stock'], mode: ['откуда берутся', 'where from'], code: ['товар', 'product'], categoryIds: ['категории', 'categories'],
  slides: ['слайдер', 'slider'], quick: ['быстрые ссылки', 'quick links'], tabs: ['«Популярные товары»', '"Popular products"'], hide: ['показ блоков', 'blocks shown'], builds: ['готовые сборки', 'ready builds'], catTops: ['товары на странице «Каталог»', 'products on the "Catalog" page'], 'home.credit': ['калькулятор рассрочки', 'installment calculator'],
  phones: ['телефоны', 'phones'], wa: ['WhatsApp', 'WhatsApp'], vb: ['Viber', 'Viber'], tg: ['Telegram', 'Telegram'], email: ['e-mail', 'e-mail'], service: ['e-mail сервиса', 'service e-mail'], address: ['адрес', 'address'], hours: ['часы работы', 'opening hours'], fb: ['Facebook', 'Facebook'], ig: ['Instagram', 'Instagram'], yt: ['YouTube', 'YouTube'],
  rate: ['процент', 'rate'], min: ['минимальная цена', 'minimum price'], sum: ['начальная сумма', 'start sum'], tip: ['подсказка', 'hint'], round: ['округление', 'rounding'], tiers: ['статусы', 'tiers'], legacy: ['старые заказы led.am', 'old led.am orders'],
  credit: ['Рассрочка', 'Installments'], about: ['О нас', 'About'], 'how-to-buy': ['Как купить', 'How to buy'], 'how-to-order': ['Как заказать', 'How to order'], 'how-to-pay': ['Как оплатить', 'How to pay'], delivery: ['Доставка', 'Delivery'], 'info.warranty': ['Гарантия', 'Warranty'], exchange: ['Обмен и возврат', 'Exchange'], contacts: ['Контакты', 'Contacts'],
  ai: ['AI', 'AI'], 'placement.rules': ['правила', 'rules'], since: ['начало', 'start'], custom: ['свои характеристики', 'own specs'], over: ['названия и фильтры', 'names and filters'], groups: ['группы', 'groups'], options: ['подсказки значений', 'value suggestions'],
};
const LIMIT = 20;
const mb = (n: number, l: 0 | 1) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} ${['ГБ', 'GB'][l]}` : `${Math.max(1, Math.round(n / 2 ** 20))} ${['МБ', 'MB'][l]}`);
const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Yerevan' });

/** the known errors of the server in the language of the page */
function why(e: string, l: 0 | 1) {
  const gb = /disk space: ([\d.]+)/.exec(e)?.[1];
  const known: [boolean, string, string][] = [
    [!!gb, `Мало места на сервере: свободно ${gb} ГБ`, `Not enough space on the server: ${gb} GB free`],
    [/folder of the copies/.test(e), 'Папка для копий на сервере недоступна', 'The folder for the copies is not available on the server'],
    [/damaged/.test(e), 'Файл копии повреждён', 'The file of the copy is damaged'],
    [/newer version/.test(e), 'Копия сделана более новой версией сайта', 'The copy was made by a newer version of the site'],
    [/not complete/.test(e), 'Копия получилась неполной и удалена', 'The copy was not complete and was deleted'],
    [/no fresh copy/.test(e), 'Новой копии нет больше суток', 'No new copy for more than a day'],
    [/lock timeout|deadlock/.test(e), 'База данных занята, попробуйте ещё раз через минуту', 'The database is busy, try again in a minute'],
  ];
  return known.find((x) => x[0])?.[(l + 1) as 1 | 2] ?? e;
}

export function BackupsPage() {
  const { lang } = useI18n(), L: 0 | 1 = lang === 'ru' ? 0 : 1;
  const tx = (k: keyof typeof TX) => TX[k][L];
  const { id } = useParams(), nav = useNavigate();
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState(''), [away, setAway] = useState(false), [save, setSave] = useState<Copy | null>(null);
  const running = !!d?.job && !d.job.doneAt;

  // asks once a second while the server works (or doesn't answer: it restarts at the end of a restore), else every 20 s
  const live = useRef(true), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const load = useCallback(async () => {
    clearTimeout(timer.current);
    let fast = true;
    try { const r = await api<Data>('/admin/backups'); if (!live.current) return; setD(r); setAway(false); fast = !!r.job && !r.job.doneAt; }
    catch (e) {
      if (!live.current || (e instanceof ApiError && (e.status === 401 || e.status === 403))) return;
      setAway(true);
    }
    timer.current = setTimeout(() => void load(), fast ? 1000 : 20_000);
  }, []);
  useEffect(() => { live.current = true; void load(); return () => { live.current = false; clearTimeout(timer.current); }; }, [load]);

  const when = (s: string) => {
    const x = new Date(s), n = new Date(), time = x.toLocaleTimeString('ru-RU', { timeZone: 'Asia/Yerevan', hour: '2-digit', minute: '2-digit' });
    const name = day(x) === day(n) ? ['сегодня', 'today'][L] : day(x) === day(new Date(n.getTime() - 864e5)) ? ['вчера', 'yesterday'][L] : day(x) === day(new Date(n.getTime() + 864e5)) ? ['завтра', 'tomorrow'][L] : x.toLocaleDateString('ru-RU', { timeZone: 'Asia/Yerevan' });
    return `${name}, ${time}`;
  };
  const act = async (path: string, method: string, body?: unknown) => {
    setErr('');
    try { await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }); await load(); return true; }
    catch (e) {
      const s = e instanceof ApiError ? e.status : 0;
      setErr(s === 403 ? tx('wrong') : s === 429 ? tx('many') : s === 409 ? tx('busy') : s === 404 ? tx('gone404') : (e as Error).message);
      return false;
    }
  };

  // the address of a copy opens it; after the restore the page goes back to the list with the result
  const asked = useRef(''), job = d?.job, ready = !!d;
  useEffect(() => { if (!id) asked.current = ''; setErr(''); }, [id]);
  useEffect(() => {
    if (!id || !ready || running || asked.current === id) return;
    asked.current = id;
    if (d?.preview?.id !== id) void act(`/admin/backups/${id}/preview`, 'POST');
  }, [id, ready, running]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (id && job?.type === 'restore' && job.copy === id && job.doneAt && !job.error && asked.current === id) nav('/backups', { replace: true }); }, [job?.doneAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (x: string | null) => { const c = d?.items.find((y) => y.id === x); return c ? when(c.at) : x ? x.replace(/^led-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d).*/, '$3.$2.$1, $4:$5') : '—'; };
  const areas = (l: AreaKey[]) => l.map((a) => AREAS[a]?.[L] ?? a).join(', ').toLowerCase();
  const note = err && <div className="error" role="alert">{err}</div>;
  if (!d) return <><header className="page-head"><h1>{tx('title')}</h1></header><p className="muted">{tx('loading')}</p></>;

  const progress = running && job && <section className="card bk-run" role="status">
    <h2>{tx(job.type === 'copy' ? 'jobCopy' : job.type === 'open' ? 'jobOpen' : 'jobRestore')}{job.type !== 'copy' && ` · ${at(job.copy)}`}</h2>
    <ol>{job.steps.map((s, i) => { const now = job.steps.indexOf(job.step); return <li key={s} className={i < now ? 'ok' : i === now ? 'now' : ''}>{STEPS[s][L]}</li>; })}</ol>
    <p className="muted small">{tx('leave')}</p>
  </section>;
  const failed = job?.error && !running && <div className="error" role="alert"><b>{tx(job.type === 'copy' ? 'failedCopy' : job.type === 'restore' ? 'failedRestore' : 'jobOpen')}:</b> {why(job.error, L)}</div>;

  if (id) {
    const c = d.items.find((x) => x.id === id);
    return <>
      <header className="page-head"><h1>{tx('from')} {at(id)}</h1><Link to="/backups">{tx('back')}</Link></header>
      {c && <p className="muted bk-in"><Inside c={c} tx={tx} /></p>}
      {note}{progress}{!running && job?.copy === id && failed}
      {!running && d.preview?.id === id && <Restore key={id} d={d} id={id} L={L} tx={tx} go={(b) => act(`/admin/backups/${id}/restore`, 'POST', b)} />}
    </>;
  }

  const res = !running && !job?.error ? job?.result : undefined;
  return <>
    <header className="page-head"><h1>{tx('title')}</h1><button type="button" disabled={running || away || !d.disk} onClick={() => void act('/admin/backups', 'POST')}>{tx('make')}</button></header>
    {note}{progress}{failed}
    {!running && job?.type === 'copy' && !job.error && Date.now() - Date.parse(job.doneAt!) < 6e5 && <p><span className="save-note ok" role="status">✓ {tx('copyDone')}</span></p>}
    {res && <section className="card bk-res" role="status">
      <h2>✓ {tx('restoreDone')}</h2>
      <p>{tx('from')} {at(job!.copy)} · {areas(res.areas)} · {tx('changes')}: {res.changed.toLocaleString('ru-RU')}</p>
      <ul>{res.photosBack > 0 && <li>{tx('resPhotos')}: {res.photosBack}</li>}{res.photosLost > 0 && <li>{tx('resLost')}: {res.photosLost}</li>}{res.slugs > 0 && <li>{tx('resSlugs')}: {res.slugs}</li>}</ul>
      <Link to={`/backups/${res.undo}`}>{tx('undo')}</Link>
    </section>}
    <section className={`card bk-state ${d.problem ? 'bad' : ''}`}>
      <span className="bk-ic" aria-hidden="true">{d.problem ? '!' : '✓'}</span>
      <div>
        <h2>{tx(d.problem ? 'bad' : d.at ? 'ok' : 'soon')}</h2>
        {d.problem && <p>{why(d.problem, L)}</p>}
        {d.at && <p className="muted">{tx('last')}: <b>{when(d.at)}</b> · {tx('next')}: {when(d.nextAt)}</p>}
        {d.disk && <p className="muted small">{d.items.length > 0 && `${tx('taken')} ${mb(d.disk.copies, L)}, `}{tx('free')} {mb(d.disk.free, L)}</p>}
      </div>
    </section>
    <HowItWorks L={L} keep={d.keepDays} />
    {!d.items.length ? <p className="muted">{tx('none')}</p> : <div className="table-wrap responsive bk-list"><table>
      <thead><tr><th>{tx('date')}</th><th>{tx('inside')}</th><th>{tx('kind')}</th><th>{tx('size')}</th><th /></tr></thead>
      <tbody>{d.items.map((c) => <tr key={c.id}>
        <td className="title">{when(c.at)}<small className="bk-ok" title={tx('checkedT')}>{tx('checked')}</small></td>
        <td className="wide" data-label={tx('inside')}><Inside c={c} tx={tx} /></td>
        <td data-label={tx('kind')}><span>{tx(c.kind)}{c.by && <small className="muted bk-by">{c.by}</small>}</span></td>
        <td data-label={tx('size')}>{mb(c.bytes, L)}</td>
        <td className="wide bk-btns"><button type="button" className="secondary" disabled={running || away} onClick={() => nav(`/backups/${c.id}`)}>{tx('restore')}</button>
          <button type="button" className="secondary" disabled={away} onClick={() => setSave(c)}>{tx('load')}</button></td>
      </tr>)}</tbody>
    </table></div>}
    {!!d.events.length && <section className="card bk-hist"><h2>{tx('history')}</h2><ul>{d.events.slice(0, 10).map((e) => <li key={e.at} className={e.type}>
      <span className="muted">{when(e.at)}{e.by ? ` · ${e.by}` : ''}</span>
      {e.type === 'restored' ? <span>{tx('restored')} ({at(e.copy)}): {areas(e.areas || [])} · {tx('changes')}: {(e.changed || 0).toLocaleString('ru-RU')}{' '}
        {e.undo && d.items.some((x) => x.id === e.undo) && <Link to={`/backups/${e.undo}`}>{tx('undo')}</Link>}</span>
        : e.type === 'downloaded' ? <span>{tx('downloaded')} ({at(e.copy)}): {tx(e.photos ? 'loadAll' : 'loadDb').toLowerCase()}</span>
        : <span>{tx(e.what === 'restore' ? 'failedRestore' : 'failedCopy')}: {why(e.error || '', L)}</span>}
    </li>)}</ul></section>}
    {!!d.notCovered.length && <p className="muted small">{tx('dev')}: {d.notCovered.join(', ')} (backend/src/backup-restore.ts)</p>}
    {save && <Download c={save} name={when(save.at)} L={L} tx={tx} onClose={() => { setSave(null); void load(); }} />}
  </>;
}

type Tx = (k: keyof typeof TX) => string;
function Inside({ c, tx }: { c: Copy; tx: Tx }) {
  const n = (x: number) => x.toLocaleString('ru-RU');
  return <>{n(c.info.onSite)} {tx('onSite')}, {n(c.info.categories)} {tx('cats')}, {n(c.photos.files)} {tx('photos')}, {n(c.info.orders)} {tx('orders')}{c.info.lastOrder && ` (${tx('lastOrder')} ${c.info.lastOrder})`}, {n(c.info.customers)} {tx('customers')}
    {c.photos.missing > 0 && <span className="bk-warn"> · {tx('noPhotos')}: {n(c.photos.missing)}</span>}</>;
}

/** What to take, the password, then the browser downloads by itself from an address that works for two minutes. */
function Download({ c, name, L, tx, onClose }: { c: Copy; name: string; L: 0 | 1; tx: Tx; onClose: () => void }) {
  const [photos, setPhotos] = useState(true), [pass, setPass] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [size, setSize] = useState(0);
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); });
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api<{ key: string; bytes: number }>(`/admin/backups/${c.id}/download`, { method: 'POST', body: JSON.stringify({ photos, password: pass }) });
      const a = document.createElement('a'); a.href = `/api/admin/backup-file/${r.key}`; a.download = ''; document.body.append(a); a.click(); a.remove();
      setSize(r.bytes); setPass('');
    } catch (e) {
      const s = e instanceof ApiError ? e.status : 0;
      setErr(s === 403 ? tx('wrong') : s === 429 ? tx('many') : s === 404 ? tx('gone404') : why((e as Error).message, L));
    }
    setBusy(false);
  };
  return <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <form className="modal card bk-load" role="dialog" aria-modal="true" aria-label={tx('loadT')} onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <div className="modal-head"><h2>{tx('loadT')} · {name}</h2><button type="button" className="ghost" onClick={onClose}>{tx('close')}</button></div>
      {size > 0 ? <p role="status"><span className="save-note ok">✓ {tx('loadStarted')} {mb(size, L)}</span><br />{tx('loadWatch')}</p> : <>
        <label className="bk-exact"><input type="radio" name="what" checked={photos} onChange={() => setPhotos(true)} /><span><b>{tx('loadAll')}</b><small className="muted">{tx('loadAllT')}</small></span></label>
        <label className="bk-exact"><input type="radio" name="what" checked={!photos} onChange={() => setPhotos(false)} /><span><b>{tx('loadDb')}</b><small className="muted">{mb(c.bytes, L)}</small></span></label>
        <div className="bk-go"><label>{tx('pass')}<input type="password" autoComplete="current-password" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} /></label>
          <button type="submit" disabled={busy || !pass}>{tx('loadGo')}</button></div>
        {err && <div className="error" role="alert">{err}</div>}
      </>}
      <p className="bk-warn">{tx('loadWarn')}</p><p className="muted small">{tx('loadUse')}</p>
    </form>
  </div>;
}

/** One opened copy: tick the areas, see the details, password, go. */
function Restore({ d, id, L, tx, go }: { d: Data; id: string; L: 0 | 1; tx: Tx; go: (b: { areas: AreaKey[]; exact: boolean; password: string }) => Promise<boolean> }) {
  const v = d.preview!, undo = d.events.find((e) => e.undo === id); // the copy made just before a restore: opened to undo it
  const [on, setOn] = useState<AreaKey[]>(undo?.areas ?? []), [exact, setExact] = useState(!!undo), [pass, setPass] = useState(''), [busy, setBusy] = useState(false);
  const sum = (a: Area, k: 'n' | 'added') => a.parts.reduce((s, p) => s + p[k], 0);
  const any = v.areas.some((a) => sum(a, 'n') || sum(a, 'added')), todo = (a: Area) => sum(a, 'n') + (exact ? sum(a, 'added') : 0);
  const picked = v.areas.filter((a) => on.includes(a.key) && todo(a) > 0).map((a) => a.key), kept = v.kept;
  if (!any) return <p className="card">{tx('nothing')}</p>;
  return <form className="bk-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); if (await go({ areas: picked, exact, password: pass })) setPass(''); setBusy(false); }}>
    <section className="card">
      <h2>{tx('pick')}</h2>
      <div className="bk-areas">{v.areas.map((a) => { const n = sum(a, 'n'), add = sum(a, 'added'), can = todo(a) > 0; return <div key={a.key} className={`bk-area${can && on.includes(a.key) ? ' on' : ''}${can ? '' : ' off'}`}>
        <label><input type="checkbox" disabled={!can} checked={can && on.includes(a.key)} onChange={(e) => setOn(e.target.checked ? [...on, a.key] : on.filter((x) => x !== a.key))} />
          <span><b>{AREAS[a.key][L]}</b><small className="muted">{AREAS[a.key][L ? 3 : 2]}</small>
            <span className="bk-nums">{n > 0 && <span className="tag info">{tx('willBack')}: {n.toLocaleString('ru-RU')}</span>}{add > 0 && <span className="tag">{tx('addedN')}: {add.toLocaleString('ru-RU')}</span>}{!n && !add && <span className="muted small">{tx('same')}</span>}</span></span></label>
        {n + add > 0 && <details><summary>{tx('show')}</summary>{a.parts.filter((p) => p.n || p.added).map((p) => <PartList key={p.key} p={p} exact={exact} L={L} tx={tx} />)}</details>}
      </div>; })}</div>
      <label className="bk-exact"><input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} /><span><b>{tx('exact')}</b><small className="muted">{tx('exactT')}</small></span></label>
      {v.photos.lost > 0 && <p className="bk-warn">{tx('lost')}: {v.photos.lost}</p>}
    </section>
    <section className="card bk-keep">
      <h2>{tx('keepT')}</h2>
      <p>{tx('keep')}{kept.orders.newer + kept.customers.newer > 0 && ` ${tx('keepNew')} ${kept.orders.newer}, ${tx('customers')} ${kept.customers.newer}. ${tx('keepSafe')}`}</p>
      {kept.orders.gone + kept.customers.gone > 0 && <p className="bk-warn">{tx('gone')}: {tx('orders')} {kept.orders.gone}, {tx('customers')} {kept.customers.gone}. {tx('goneT')}</p>}
    </section>
    <section className="card">
      <p>{tx('safe')}</p>
      <div className="bk-go"><label>{tx('pass')}<input type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
        <button type="submit" className="danger" disabled={busy || !picked.length || !pass}>{tx('go')}</button></div>
    </section>
  </form>;
}

function PartList({ p, exact, L, tx }: { p: Part; exact: boolean; L: 0 | 1; tx: Tx }) {
  const [all, setAll] = useState(false), list = all ? p.items : p.items.slice(0, LIMIT), rest = p.items.length + p.more - list.length;
  const doc = p.items.length === 1 && p.items[0].name === p.key; // one settings document: its changed fields instead of its own name again
  const fields = (x: Item) => [...new Set((x.fields || []).map((f) => (FIELDS[`${p.key}.${f}`] ?? FIELDS[f])?.[L] ?? f))].join(', ');
  const title = (x: Item): ReactNode => (x.code ? <a href={`/admin/products/code/${x.code}`} target="_blank" rel="noreferrer">#{x.code} {x.name}</a> : doc ? fields(x) || tx('all') : x.name);
  return <div className="bk-part"><h3>{PARTS[p.key]?.[L] ?? p.key}</h3>
    <ul>{list.map((x, i) => <li key={i}><span>{title(x)}{!doc && !!x.fields?.length && <small className="muted"> {fields(x)}</small>}</span>
      <em className={x.what === 'added' ? (exact ? 'gone' : '') : 'back'}>{x.what === 'back' ? tx('wBack') : x.what === 'change' ? tx('wChange') : exact ? tx('wGone') : tx('wStay')}</em></li>)}</ul>
    {rest > 0 && (p.items.length > list.length ? <button type="button" className="ghost" onClick={() => setAll(true)}>{tx('more')} {rest.toLocaleString('ru-RU')}</button> : <p className="muted small">{tx('more')} {rest.toLocaleString('ru-RU')}</p>)}
  </div>;
}

/** The rules in words, folded. Keep in step with backend/src/backup.ts, backup-files.ts and backup-restore.ts. */
function HowItWorks({ L, keep }: { L: 0 | 1; keep: Data['keepDays'] }) {
  const T: [string, string, string, string, boolean?][] = [
    ['Когда делаются копии', 'When copies are made', `Каждую ночь в 03:30, и в любой момент кнопкой. Ночные хранятся ${keep.nightly} дней, сделанные вручную и перед восстановлением — ${keep.manual}. Старые удаляются только после новой хорошей копии.`, `Every night at 03:30, and at any time by the button. Nightly copies are kept ${keep.nightly} days, the ones made by hand and before a restore ${keep.manual} days. Old ones are deleted only after a new good copy.`],
    ['Как проверяются', 'How they are checked', 'Каждая копия сразу восстанавливается во временную базу, и все таблицы сверяются. Копия, которая не прошла проверку, не сохраняется, а администратору приходит сообщение в Telegram, если хорошей копии нет больше суток.', 'Every copy is restored at once into a temporary database and all tables are compared. A copy that fails the check is not kept, and the administrator gets a Telegram message when there has been no good copy for more than a day.'],
    ['Что внутри', 'What is inside', 'Вся база сайта: каталог, тексты, скидки, настройки, клиенты, заказы, копия Access. Фото товаров сохраняются отдельно, поэтому удалённое фото тоже можно вернуть.', 'The whole database of the site: catalog, texts, discounts, settings, customers, orders, the copy of Access. Product photos are saved separately, so a deleted photo can come back too.'],
    ['Что возвращает кнопка', 'What the button brings back', 'Только то, что ведётся на сайте: каталог, фото и тексты товаров, скидки, страницы, настройки. Перед восстановлением видно, что изменится, и можно выбрать только нужное.', 'Only what is kept on the site: the catalog, product photos and texts, discounts, pages, settings. Before the restore you see what will change and choose only what you need.'],
    ['Почему заказы и остатки не меняются', 'Why orders and stock do not change', 'Магазин работает и после копии: заказы, оплаты и клиенты не должны пропасть, а цены и остатки всегда приходят из Access.', 'The shop goes on after the copy: orders, payments and customers must not disappear, and prices and stock always come from Access.'],
    ['Важно', 'Important', 'Копии лежат на том же сервере, что и сайт. От ошибки в админке они защищают, от потери всего сервера — нет. Поэтому время от времени скачивайте свежую копию и храните её в другом надёжном месте.', 'The copies are on the same server as the site. They protect from a mistake in the admin panel, not from the loss of the whole server. So download a fresh copy from time to time and keep it in another safe place.', true],
  ];
  return <details className="hb-how bk-how"><summary>{['Как это работает', 'How it works'][L]}</summary><dl>{T.map((x) => <div key={x[1]} className={x[4] ? 'warn' : ''}><dt>{x[L]}</dt><dd>{x[(L + 2) as 2 | 3]}</dd></div>)}</dl></details>;
}
