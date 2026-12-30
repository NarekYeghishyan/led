/**
 * Admin home (/admin). Built around "what do I do now": an attention list first (orders waiting, payments to check, catalog
 * and setup gaps), then sales KPIs, 14-day chart, orders in work, best sellers, catalog health and staff logins.
 * Data: GET /api/admin/dashboard (backend/src/dashboard.ts) + /api/admin/stats (sync agent), refreshed every 30 s.
 */
import { Link } from 'react-router-dom';
import { me, type Stats } from './api';
import { useI18n } from './i18n';
import { device } from './login-log';
import { SyncBadge, useData } from './pages';

interface Dash {
  orders: Record<'new' | 'confirmed' | 'shipped' | 'newOld' | 'todayN' | 'todaySum' | 'yestN' | 'yestSum' | 'weekN' | 'weekSum' | 'prevWeekSum'
    | 'monthN' | 'monthSum' | 'monthDone' | 'monthCancelled' | 'monthOneclick', number>;
  series: { d: string; n: number; sum: number }[];
  recent: { id: number; number: string; status: string; kind: string | null; total: number; at: string; name: string | null; payStatus: string | null; delivery: string | null; items: number }[];
  top: { code: number | null; name: string; qty: number; sum: number; productId: number | null; stock: number | null; photo: string | null }[];
  catalog: Record<'onSite' | 'inStock' | 'noPhoto' | 'noPrice' | 'notInList' | 'noCategory' | 'onSale' | 'new7' | 'photoReview' | 'catReview', number>;
  customers: Record<'total' | 'new7' | 'newToday' | 'logins24' | 'failed24' | 'adminFailed24', number>;
  staff: { at: string; ok: boolean; ip: string | null; country: string | null; ua: string | null; id: number; name: string | null; email: string }[];
  pay: { review: number; authorized: number };
  /** on OnlineAjurd: waiting for a decision, running */ auctions: { waits: number; run: number };
  setup: { telegram: boolean; mail: boolean; mailDevLog: boolean; orderEmail: boolean; payment: boolean; /** what is wrong with the backups */ backup: string | null };
}

const RU = {
  morning: 'Доброе утро', day: 'Добрый день', evening: 'Добрый вечер', night: 'Доброй ночи',
  attention: 'Требует внимания', allGood: 'Всё в порядке — срочных дел нет', allGoodSub: 'Новые заказы и проблемы появятся здесь сами.',
  newOrders: 'Новые заказы ждут звонка', newOld: 'из них ждут больше часа', confirmed: 'Подтверждены — собрать и отправить',
  shipped: 'В пути — закрыть, когда доставлены', payReview: 'Оплата требует проверки с банком', payAuth: 'Деньги заблокированы — списать при отправке', auctions: 'Аукционы OnlineAjurd ждут решения',
  photoReview: 'AI-фото ждут проверки', catReview: 'AI-категории ждут проверки', noPhoto: 'Товары на сайте без фото',
  noCategory: 'Товары на сайте без категории', noPrice: 'В наличии, но нет цены прайса (не на сайте)', notInList: 'В наличии, но «Прайс-лист = Нет» (не на сайте)',
  adminFailed: 'Неудачные входы в админку за 24 ч', setTelegram: 'Telegram-уведомления о заказах не настроены', setMail: 'Почта (SMTP) не настроена — письма не уходят',
  noBackup: 'Нет свежей резервной копии базы',
  setPay: 'Онлайн-оплата картой выключена (ждём данные ACBA)', setDevLog: 'MAIL_DEV_LOG включён — выключить перед запуском',
  today: 'Сегодня', vsYest: 'вчера', week: '7 дней', vsPrev: 'к прошлой неделе', month: '30 дней', avg: 'средний чек', done: 'выполнено на',
  customers: 'Клиенты', newWeek: 'новых за неделю', logins: 'входили за 24 ч', orders: 'заказов', order: 'заказ',
  chart: 'Продажи за 14 дней', chartSub: 'Заказы сайта без отменённых, ֏', inWork: 'Заказы в работе', allOrders: 'Все заказы →', noneInWork: 'Нет заказов в работе',
  top: 'Хиты продаж · 30 дней', noTop: 'Продаж за 30 дней ещё нет', pcs: 'шт.', stock: 'на складе', catalog: 'Каталог',
  onSite: 'на сайте', inStock: 'в наличии в Access', onSale: 'со скидкой', new7: 'новых за неделю', staff: 'Входы сотрудников', allStaff: 'Сотрудники →',
  s_new: 'Новый', s_confirmed: 'Подтверждён', s_shipped: 'В пути', oneclick: '1 клик', cancelled: 'отменено', oneclickN: 'в 1 клик',
  ago: { m: 'мин', h: 'ч', d: 'дн' }, noStaff: 'Журнал входов ведётся с 18.12.2026 — здесь появятся последние входы сотрудников.', failed: 'неудачно', products: 'Товары →',
};
const EN: typeof RU = {
  morning: 'Good morning', day: 'Good afternoon', evening: 'Good evening', night: 'Good night',
  attention: 'Needs attention', allGood: 'All good — nothing urgent', allGoodSub: 'New orders and problems will show up here by themselves.',
  newOrders: 'New orders waiting for a call', newOld: 'waiting over an hour', confirmed: 'Confirmed — pack and send',
  shipped: 'On the way — close when delivered', payReview: 'Payment needs a check with the bank', payAuth: 'Money blocked — charge when sending', auctions: 'OnlineAjurd auctions need a decision',
  photoReview: 'AI photos to review', catReview: 'AI categories to review', noPhoto: 'Products on the site without a photo',
  noCategory: 'Products on the site without a category', noPrice: 'In stock without a price-list price (not on site)', notInList: 'In stock but "Price list = No" (not on site)',
  adminFailed: 'Failed admin logins in 24 h', setTelegram: 'Telegram order alerts are not set up', setMail: 'E-mail (SMTP) not set up — no e-mails go out',
  noBackup: 'No fresh backup of the database',
  setPay: 'Online card payment is off (waiting for ACBA)', setDevLog: 'MAIL_DEV_LOG is on — turn off before go-live',
  today: 'Today', vsYest: 'yesterday', week: '7 days', vsPrev: 'vs previous week', month: '30 days', avg: 'average order', done: 'done',
  customers: 'Customers', newWeek: 'new this week', logins: 'logged in, 24 h', orders: 'orders', order: 'order',
  chart: 'Sales, last 14 days', chartSub: 'Site orders without cancelled, ֏', inWork: 'Orders in work', allOrders: 'All orders →', noneInWork: 'No orders in work',
  top: 'Best sellers · 30 days', noTop: 'No sales in 30 days yet', pcs: 'pcs', stock: 'in stock', catalog: 'Catalog',
  onSite: 'on the site', inStock: 'in stock in Access', onSale: 'on sale', new7: 'new this week', staff: 'Staff logins', allStaff: 'Staff →',
  s_new: 'New', s_confirmed: 'Confirmed', s_shipped: 'On the way', oneclick: '1 click', cancelled: 'cancelled', oneclickN: 'by 1 click',
  ago: { m: 'min', h: 'h', d: 'd' }, noStaff: 'The login journal starts on 18.12.2026 — recent staff logins will show here.', failed: 'failed', products: 'Products →',
};

const num = (n: number) => Math.round(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ');
const amd = (n: number) => `${num(n)} ֏`;
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));
const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);
const hourYvn = () => Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Yerevan', hour: '2-digit', hour12: false }));

type Item = { n: number; label: string; to: string; tone: 'bad' | 'warn' | 'info'; sub?: string; icon: string };

export function DashboardPage() {
  const { lang } = useI18n();
  const tx = lang === 'ru' ? RU : EN;
  const { data: d, error } = useData<Dash>('/admin/dashboard', 30000);
  const { data: s } = useData<Stats>('/admin/stats', 30000);
  const who = me();
  const h = hourYvn();
  const hello = h < 5 ? tx.night : h < 12 ? tx.morning : h < 18 ? tx.day : tx.evening;
  const today = new Date().toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { timeZone: 'Asia/Yerevan', weekday: 'long', day: 'numeric', month: 'long' });
  const ago = (at: string) => {
    const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
    return m < 60 ? `${m} ${tx.ago.m}` : m < 48 * 60 ? `${Math.round(m / 60)} ${tx.ago.h}` : `${Math.round(m / 1440)} ${tx.ago.d}`;
  };

  const items: Item[] = [];
  if (d) {
    const o = d.orders, c = d.catalog, st = d.setup;
    if (o.new) items.push({ n: o.new, label: tx.newOrders, to: '/orders?status=new', tone: 'bad', icon: '🛒', sub: o.newOld ? `${o.newOld} ${tx.newOld}` : undefined });
    if (d.pay.review) items.push({ n: d.pay.review, label: tx.payReview, to: '/orders?status=all', tone: 'bad', icon: '💳' });
    if (d.auctions.waits) items.push({ n: d.auctions.waits, label: tx.auctions, to: '/onlineajurd/auctions', tone: 'bad', icon: '🔨' });
    if (d.customers.adminFailed24 >= 3) items.push({ n: d.customers.adminFailed24, label: tx.adminFailed, to: '/staff', tone: 'bad', icon: '🔐' });
    if (st.backup) items.push({ n: 0, label: tx.noBackup, to: '/backups', tone: 'bad', icon: '💾' });
    if (o.confirmed) items.push({ n: o.confirmed, label: tx.confirmed, to: '/orders?status=confirmed', tone: 'warn', icon: '📦' });
    if (d.pay.authorized) items.push({ n: d.pay.authorized, label: tx.payAuth, to: '/orders?status=all', tone: 'warn', icon: '🔒' });
    if (o.shipped) items.push({ n: o.shipped, label: tx.shipped, to: '/orders?status=shipped', tone: 'info', icon: '🚚' });
    if (c.photoReview) items.push({ n: c.photoReview, label: tx.photoReview, to: '/photo-batch?v=review', tone: 'info', icon: '🖼️' });
    if (c.catReview) items.push({ n: c.catReview, label: tx.catReview, to: '/product-categories', tone: 'info', icon: '🗂️' });
    if (c.noCategory) items.push({ n: c.noCategory, label: tx.noCategory, to: '/products?stock=in&siteCat=none', tone: 'warn', icon: '❓' });
    if (c.noPhoto) items.push({ n: c.noPhoto, label: tx.noPhoto, to: '/products?stock=in&photos=no', tone: 'info', icon: '📷' });
    if (c.noPrice) items.push({ n: c.noPrice, label: tx.noPrice, to: '/products?stock=in&sort=priceList&dir=asc', tone: 'info', icon: '🏷️' });
    if (c.notInList) items.push({ n: c.notInList, label: tx.notInList, to: '/products?stock=in&pl=no', tone: 'info', icon: '🚫' });
    if (!st.telegram) items.push({ n: 0, label: tx.setTelegram, to: '/telegram', tone: 'info', icon: '✈️' });
    if (!st.mail) items.push({ n: 0, label: tx.setMail, to: '/', tone: 'info', icon: '✉️' });
    if (!st.payment) items.push({ n: 0, label: tx.setPay, to: '/', tone: 'info', icon: '💳' });
    if (st.mailDevLog) items.push({ n: 0, label: tx.setDevLog, to: '/', tone: 'info', icon: '⚙️' });
  }
  const urgent = items.filter((i) => i.tone !== 'info' || i.n > 0);
  const setup = items.filter((i) => i.tone === 'info' && i.n === 0);

  return (
    <div className="db">
      <header className="db-head">
        <div>
          <h1>{hello}{who?.name ? `, ${who.name.split(' ')[0]}` : ''}</h1>
          <p className="muted db-date">{today}</p>
        </div>
        {s && <SyncBadge s={s} />}
      </header>
      {error && <div className="error">{error}</div>}
      {!d && !error && <div className="db-skel" />}
      {d && <>
        <section className="card db-att">
          <h2>{tx.attention}{urgent.length ? <span className="db-count">{urgent.length}</span> : null}</h2>
          {!urgent.length
            ? <div className="db-ok"><span>✓</span><div><b>{tx.allGood}</b><div className="muted small">{tx.allGoodSub}</div></div></div>
            : <div className="db-att-grid">
              {urgent.map((i) => (
                <Link key={i.label} to={i.to} className={`db-a db-a-${i.tone}`}>
                  <span className="db-a-ic" aria-hidden="true">{i.icon}</span>
                  <b className="db-a-n">{i.n ? num(i.n) : '!'}</b>
                  <span className="db-a-l">{i.label}{i.sub && <small>{i.sub}</small>}</span>
                </Link>
              ))}
            </div>}
          {!!setup.length && <div className="db-setup">{setup.map((i) => i.to === '/'
            ? <span key={i.label} className="db-chip"><span aria-hidden="true">{i.icon}</span>{i.label}</span>
            : <Link key={i.label} to={i.to} className="db-chip"><span aria-hidden="true">{i.icon}</span>{i.label}</Link>)}</div>}
        </section>

        <section className="db-kpis">
          <Kpi label={tx.today} value={amd(d.orders.todaySum)} sub={`${d.orders.todayN} ${tx.orders} · ${tx.vsYest} ${amd(d.orders.yestSum)}`} delta={pct(d.orders.todaySum, d.orders.yestSum)} />
          <Kpi label={tx.week} value={amd(d.orders.weekSum)} sub={`${d.orders.weekN} ${tx.orders} · ${tx.vsPrev}`} delta={pct(d.orders.weekSum, d.orders.prevWeekSum)} />
          <Kpi label={tx.month} value={amd(d.orders.monthSum)}
            sub={`${d.orders.monthN} ${tx.orders} · ${tx.avg} ${amd(d.orders.monthN ? d.orders.monthSum / d.orders.monthN : 0)}`}
            foot={`${tx.done} ${amd(d.orders.monthDone)}${d.orders.monthOneclick ? ` · ${d.orders.monthOneclick} ${tx.oneclickN}` : ''}${d.orders.monthCancelled ? ` · ${d.orders.monthCancelled} ${tx.cancelled}` : ''}`} />
          <Kpi label={tx.customers} value={num(d.customers.total)} to="/customers"
            sub={`+${d.customers.new7} ${tx.newWeek}${d.customers.newToday ? ` (${d.customers.newToday} ${tx.today.toLowerCase()})` : ''}`}
            foot={`${d.customers.logins24} ${tx.logins}`} />
        </section>

        <div className="db-row">
          <section className="card db-chart">
            <div className="db-h"><h2>{tx.chart}</h2><span className="muted small">{tx.chartSub}</span></div>
            <Bars series={d.series} lang={lang} tx={tx} />
          </section>
          <section className="card db-work">
            <div className="db-h"><h2>{tx.inWork}</h2><Link to="/orders?status=all" className="small">{tx.allOrders}</Link></div>
            {!d.recent.length && <p className="muted">{tx.noneInWork}</p>}
            <ul className="db-ol">
              {d.recent.map((o) => (
                <li key={o.id}>
                  <Link to={`/orders/${o.id}`}>
                    <span className={`db-st db-st-${o.status}`}>{tx[`s_${o.status}` as 's_new'] || o.status}</span>
                    <span className="db-ol-m"><b>{o.number}</b>{o.kind === 'oneclick' && <em>{tx.oneclick}</em>}
                      <small className="muted">{o.name || '—'} · {o.items} {tx.pcs}</small></span>
                    <span className="db-ol-r"><b>{amd(o.total)}</b><small className={`muted${o.status === 'new' && Date.now() - new Date(o.at).getTime() > 3600e3 ? ' late' : ''}`}>{ago(o.at)}</small></span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="db-row db-row3">
          <section className="card">
            <div className="db-h"><h2>{tx.top}</h2></div>
            {!d.top.length && <p className="muted">{tx.noTop}</p>}
            <ol className="db-top">
              {d.top.map((p, i) => (
                <li key={`${p.code}-${i}`}>
                  <span className="db-top-im">{p.photo ? <img src={p.photo} alt="" loading="lazy" /> : <span>{i + 1}</span>}</span>
                  <span className="db-top-m">
                    {p.productId ? <Link to={`/products/${p.productId}`}>{p.name}</Link> : <span>{p.name}</span>}
                    <small className="muted">{p.qty} {tx.pcs} · {amd(p.sum)}{p.stock != null && <> · <span className={p.stock <= 1 ? 'low' : ''}>{p.stock} {tx.stock}</span></>}</small>
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <section className="card">
            <div className="db-h"><h2>{tx.catalog}</h2><Link to="/products?stock=in" className="small">{tx.products}</Link></div>
            <div className="db-cat">
              <div className="db-cat-big"><b>{num(d.catalog.onSite)}</b><span>{tx.onSite}</span></div>
              <Meter label={tx.inStock} n={d.catalog.inStock} of={d.catalog.inStock} to="/products?stock=in" />
              <Meter label={tx.onSite} n={d.catalog.onSite} of={d.catalog.inStock} to="/products?stock=in&pl=yes" />
              <Meter label={tx.noPhoto} n={d.catalog.noPhoto} of={d.catalog.onSite} to="/products?stock=in&photos=no" warn />
              <Meter label={tx.onSale} n={d.catalog.onSale} of={d.catalog.onSite} to="/products?stock=in&old=yes" />
              <div className="muted small">+{d.catalog.new7} {tx.new7}</div>
            </div>
          </section>
          <section className="card">
            <div className="db-h"><h2>{tx.staff}</h2><Link to="/staff" className="small">{tx.allStaff}</Link></div>
            {!d.staff.length && <p className="muted small">{tx.noStaff}</p>}
            <ul className="db-staff">
              {d.staff.map((l, i) => (
                <li key={i} className={l.ok ? '' : 'bad'}>
                  <span className="db-av" aria-hidden="true">{(l.name || l.email)[0]?.toUpperCase()}</span>
                  <span className="db-top-m"><b>{l.name || l.email}</b><small className="muted">{device(l.ua, { tablet: 'tablet', phone: 'phone', pc: 'PC' } as never)}{l.ip ? ` · ${l.ip}` : ''}</small></span>
                  <span className="db-ol-r"><small className={l.ok ? 'muted' : 'late'}>{l.ok ? '' : `${tx.failed} · `}{ago(l.at)}</small></span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </>}
    </div>
  );
}

function Kpi({ label, value, sub, delta, foot, to }: { label: string; value: string; sub: string; delta?: number | null; foot?: string; to?: string }) {
  const body = <>
    <span className="db-k-l">{label}{delta != null && <span className={`db-delta ${delta >= 0 ? 'up' : 'down'}`}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}%</span>}</span>
    <b className="db-k-v">{value}</b>
    <span className="db-k-s muted small">{sub}</span>
    {foot && <span className="db-k-s muted small">{foot}</span>}
  </>;
  return to ? <Link to={to} className="card db-k">{body}</Link> : <div className="card db-k">{body}</div>;
}

function Meter({ label, n, of, to, warn }: { label: string; n: number; of: number; to: string; warn?: boolean }) {
  const w = of > 0 ? Math.min(100, (n / of) * 100) : 0;
  return (
    <Link to={to} className={`db-m${warn && n ? ' warn' : ''}`}>
      <span className="db-m-t"><span>{label}</span><b>{num(n)}</b></span>
      <span className="db-m-bar"><i style={{ width: `${w}%` }} /></span>
    </Link>
  );
}

function Bars({ series, lang, tx }: { series: Dash['series']; lang: string; tx: typeof RU }) {
  const max = Math.max(1, ...series.map((s) => s.sum));
  const total = series.reduce((a, s) => a + s.sum, 0);
  const dl = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short' });
  const wd = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).getDay();
  return (
    <div className="db-bars-w">
      <div className="db-bars-top"><b>{amd(total)}</b><span className="muted small">{series.reduce((a, s) => a + s.n, 0)} {tx.orders}</span></div>
      <div className="db-bars" role="img" aria-label={tx.chart}>
        {series.map((s, i) => (
          <div key={s.d} className={`db-bar${i === series.length - 1 ? ' now' : ''}${wd(s.d) === 0 ? ' sun' : ''}`} title={`${dl(s.d)}: ${amd(s.sum)} · ${s.n} ${tx.orders}`}>
            <span className="db-bar-v">{s.sum ? short(s.sum) : ''}</span>
            <i style={{ height: s.sum ? `max(3px, calc((100% - 40px) * ${(s.sum / max).toFixed(4)}))` : 0 }} />
            <span className="db-bar-d">{dl(s.d).replace(/\.$/, '')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
