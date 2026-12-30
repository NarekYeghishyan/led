import { StrictMode, useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, auth, me } from './api';
import { I18nProvider, LangSwitch, useI18n } from './i18n';
import { ThemeSwitch } from './theme';
import { DashboardPage } from './dashboard';
import { CategoriesPage, ImportPage, LogsPage, TablePage, TablesPage, ProductPage, ProductByCode, ProductsPage, SyncPage } from './pages';
import { CustomerPage, CustomersPage } from './customers';
import { SiteCategoriesPage } from './site-categories';
import { HomeBlocksPage } from './home-blocks';
import { OrderPage, OrdersPage } from './orders';
import { InfoPagesPage } from './info-pages';
import { ProductCategoriesPage } from './product-categories';
import { SpecsPage } from './specs';
import { PhotoBatchPage } from './photo-batch';
import { AiTextsPage } from './ai-texts';
import { CompatPage } from './compat';
import { StaffPage } from './staff';
import { PartnersPage } from './partners';
import { OnlineAjurdPage } from './onlineajurd';
import { AuctionNewPage } from './oa-auction-form';
import { AuctionPage, AuctionsPage } from './oa-auctions';
import { OaDeskPage } from './oa-desk';
import { TelegramPage } from './telegram';
import { DiscountsPage } from './discounts';
import { DealPage } from './deal';
import { CreditPage } from './credit';
import { ContactsPage } from './contacts';
import { LoyaltyPage } from './loyalty';
import { BackupsPage } from './backups';
import './styles.css';

function Login() {
  const { t } = useI18n();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(() => { try { return localStorage.getItem('led_admin_remember') !== '0'; } catch { return true; } });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ token: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password, remember }) });
      try { localStorage.setItem('led_admin_remember', remember ? '1' : '0'); } catch { /* ignore */ }
      auth.set(r.token, remember);
      nav('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? t('login.wrong') : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <div className="login-head"><h1><img className="login-logo" src="/admin/logo.png" alt="LED Computers" /></h1><div className="switches"><ThemeSwitch /><LangSwitch /></div></div>
        <p className="muted">{t('login.title')}</p>
        <label>{t('login.email')}<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
        <label>{t('login.password')}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
        <label className="login-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>{t('login.remember')}<small>{t(remember ? 'login.rememberOn' : 'login.rememberOff')}</small></span>
        </label>
        {error && <div className="error">{error}</div>}
        <button disabled={busy}>{busy ? t('login.busy') : t('login.submit')}</button>
      </form>
    </div>
  );
}

function Layout() {
  const { t, lang } = useI18n();
  const nav = useNavigate();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);

  // Close the drawer on navigation; Escape closes it; lock page scroll while open.
  const [tools, setTools] = useState(false);
  const toolsActive = /^\/(backups|categories|sync|tables|import)(\/|$)/.test(pathname);
  useEffect(() => { setOpen(false); setTools(false); }, [pathname, search]);
  useEffect(() => {
    if (!tools) return;
    const onDoc = (e: MouseEvent) => { if (!(e.target as Element).closest?.('.tools')) setTools(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [tools]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('no-scroll'); };
  }, [open]);

  if (!auth.token) return <Navigate to="/login" replace />;
  const who = me(), worker = who?.role !== 'admin';
  // store worker: orders only (the server refuses everything else anyway)
  if (worker && !/^\/orders(\/\d+)?\/?$/.test(pathname)) return <Navigate to="/orders" replace />;
  const brand = <NavLink to="/" end className="brand" aria-label="LED Computers"><img src="/admin/logo.png" alt="LED Computers" /></NavLink>;
  return (
    <div className={`layout${open ? ' menu-open' : ''}`}>
      <header className="topbar">
        <button className="burger" aria-label={t('nav.menu')} aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen(true)}>
          <span /><span /><span />
        </button>
        {brand}
      </header>
      <div className="backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
      <aside id="sidebar">
        <div className="aside-head">
          {brand}
          <button className="close" aria-label={t('nav.close')} onClick={() => setOpen(false)}>×</button>
        </div>
        {worker ? <nav>
          <NavLink to="/orders"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0"/></svg>{t('nav.orders')}</NavLink>
        </nav> :
        <nav>
          <NavLink to="/" end><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z"/></svg>{t('nav.dashboard')}</NavLink>
          <NavLink to="/products?stock=in"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/></svg>{t('nav.products')}</NavLink>
          <NavLink to="/orders"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0"/></svg>{t('nav.orders')}</NavLink>
          <NavLink to="/customers"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 0 1 0 8M22 21c0-3-2-5-4-6"/></svg>{t('nav.customers')}</NavLink>
          <NavLink to="/loyalty"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="m12 8 1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z"/></svg>{lang === 'ru' ? 'Статусы клиентов' : 'Customer status'}</NavLink>
          <NavLink to="/home"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6"/></svg>{t('nav.home')}</NavLink>
          <NavLink to="/contacts"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>{lang === 'ru' ? 'Контакты' : 'Contacts'}</NavLink>
          <NavLink to="/pages"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7"/></svg>{t('nav.pages')}</NavLink>
          <NavLink to="/discounts"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/></svg>{lang === 'ru' ? 'Скидки' : 'Discounts'}</NavLink>
          <NavLink to="/deal"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 1-3-1-5 1-9z"/></svg>{lang === 'ru' ? 'Товар дня' : 'Product of the day'}</NavLink>
          <NavLink to="/credit"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v13H3zM3 10h18M7 15h4"/></svg>{lang === 'ru' ? 'Рассрочка' : 'Installments'}</NavLink>
          <NavLink to="/site-categories"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h6v4H4zM14 5h6v4h-6zM14 15h6v4h-6zM7 9v8h7M7 13h7"/></svg>{t('nav.siteCategories')}</NavLink>
          <NavLink to="/product-categories"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>{t('nav.productCategories')}</NavLink>
          <NavLink to="/specs"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10M4 12h7M4 18h10"/><circle cx="17" cy="12" r="3"/><path d="m19.5 14.5 2 2"/></svg>{t('nav.specs')}</NavLink>
          <NavLink to="/compat"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="m9 12 2 2 4-4M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg>{lang === 'ru' ? 'Совместимость (AI)' : 'Compatibility (AI)'}</NavLink>
          <NavLink to="/photo-batch"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 8"/></svg>{t('nav.photoBatch')}</NavLink>
          <NavLink to="/staff"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7M17 3l1.5 1.5L21 2"/></svg>{t('nav.staff')}</NavLink>
          <NavLink to="/partners"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 15 15 9M10 6l2-2a4.2 4.2 0 0 1 6 6l-2 2M14 18l-2 2a4.2 4.2 0 0 1-6-6l2-2"/></svg>{lang === 'ru' ? 'Партнёры (API)' : 'Partners (API)'}</NavLink>
          <NavLink to="/onlineajurd"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v11h16V9M3 9l2-5h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0M10 20v-5h4v5"/></svg>OnlineAjurd</NavLink>
          <NavLink to="/telegram"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 4 3 11l6 2 2 6 3-4 5 4z M9 13l8-6"/></svg>{t('nav.telegram')}</NavLink>
          <NavLink to="/logs"><svg className="ni" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5"/></svg>{t('nav.logs')}</NavLink>
        </nav>}
        {who ? <div className="muted small" style={{ padding: '0 16px 8px' }}>{who.name || who.email}<br />{t(who.role === 'admin' ? 'role.admin' : 'role.orders')}</div> : null}
        <div className="switches"><LangSwitch /><ThemeSwitch />
          {!worker && <div className="tools">
            <button className={`tools-btn${toolsActive ? ' on' : ''}`} title={lang === 'ru' ? 'Служебное' : 'Service'} aria-expanded={tools} onClick={() => setTools((v) => !v)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>
            </button>
            {tools && <div className="tools-pop" role="menu">
              <NavLink to="/backups">{lang === 'ru' ? 'Резервные копии' : 'Backups'}</NavLink>
              <NavLink to="/categories">{t('nav.categories')}</NavLink>
              <NavLink to="/sync">{t('nav.sync')}</NavLink>
              <NavLink to="/tables">{t('nav.tables')}</NavLink>
              <NavLink to="/import">{t('nav.import')}</NavLink>
            </div>}
          </div>}
        </div>
        <button className="link" onClick={() => { auth.set(null); nav('/login'); }}>{t('nav.signout')}</button>
      </aside>
      <main><Outlet /></main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Layout />}>
            <Route index element={<DashboardPage />} />
            <Route path="products" element={<ProductsPage />} />
            <Route path="products/code/:code" element={<ProductByCode />} />
            <Route path="products/:id" element={<ProductPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="orders/:id" element={<OrderPage />} />
            <Route path="customers" element={<CustomersPage />} />
            <Route path="customers/:id" element={<CustomerPage />} />
            <Route path="categories" element={<CategoriesPage />} />
            <Route path="site-categories" element={<SiteCategoriesPage />} />
            <Route path="home" element={<HomeBlocksPage />} />
            <Route path="pages" element={<InfoPagesPage />} />
            <Route path="product-categories" element={<ProductCategoriesPage />} />
            <Route path="specs" element={<SpecsPage />} />
            <Route path="spec-report" element={<Navigate to="/specs?view=unparsed" replace />} />
            <Route path="photo-batch" element={<PhotoBatchPage />} />
            <Route path="compat" element={<CompatPage />} />
            <Route path="ai-texts" element={<AiTextsPage />} />
            <Route path="sync" element={<SyncPage />} />
            <Route path="import" element={<ImportPage />} />
            <Route path="logs" element={<LogsPage />} />
            <Route path="tables" element={<TablesPage />} />
            <Route path="tables/:name" element={<TablePage />} />
            <Route path="staff" element={<StaffPage />} />
            <Route path="partners" element={<PartnersPage />} />
            <Route path="onlineajurd" element={<OnlineAjurdPage />} />
            <Route path="onlineajurd/auctions" element={<AuctionsPage />} />
            <Route path="onlineajurd/auctions/new" element={<AuctionNewPage />} />
            <Route path="onlineajurd/auctions/:id" element={<AuctionPage />} />
            <Route path="onlineajurd/desk" element={<OaDeskPage />} />
            <Route path="telegram" element={<TelegramPage />} />
            <Route path="discounts/:id?" element={<DiscountsPage />} />
            <Route path="deal" element={<DealPage />} />
            <Route path="credit" element={<CreditPage />} />
            <Route path="contacts" element={<ContactsPage />} />
            <Route path="loyalty" element={<LoyaltyPage />} />
            <Route path="backups/:id?" element={<BackupsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </I18nProvider>
  </StrictMode>,
);
