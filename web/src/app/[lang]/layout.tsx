import type { Metadata, Viewport } from 'next';
import { Inter, Noto_Sans_Armenian } from 'next/font/google';
import { Suspense } from 'react';
import { getContacts, getCategories, getMegaExtras, getMenuOffers, type CatNode } from '@/lib/api';
import { isLang, type Lang } from '@/lib/i18n';
import { Sprite } from '@/components/Sprite';
import { ContactsProvider } from '@/components/ContactsProvider';
import { TopBar } from '@/components/TopBar';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { BgFx, Fab, HeaderHeight, HoverFx } from '@/components/Effects';
import { StoreSync } from '@/components/StoreSync';
import { PhoneMask } from '@/components/PhoneMask';
import { OneClick } from '@/components/orders/Orders';
import '@/styles/orders.css';
import '@/styles/site.css';
import '@/styles/app.css';

const inter = Inter({ subsets: ['latin', 'cyrillic'], weight: ['400', '500', '600', '700', '800'], variable: '--font-inter', display: 'swap' });
const armenian = Noto_Sans_Armenian({ subsets: ['armenian'], weight: ['400', '600', '700'], variable: '--font-arm', display: 'swap' });

// No generateStaticParams: pages render on request (API data cached 60 s, refreshed by the API on changes), never at
// build time — the image build must not depend on the live API being up.

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL ?? 'https://led.creativeweb.am'),
  title: { default: 'LED Computers', template: '%s — LED Computers' },
  // test domain: never indexed (nginx also sends X-Robots-Tag). Remove at go-live (step 11).
  robots: process.env.SITE_INDEX === '1' ? undefined : { index: false, follow: false },
  // the logo, made by web/scripts/make_favicon.py; new picture → raise ?v= (also in admin/index.html), browsers keep icons for long
  icons: { icon: [{ url: '/favicon.ico?v=3', sizes: '16x16 32x32 48x48' }, { url: '/icon-192.png?v=3', type: 'image/png', sizes: '192x192' }], apple: '/apple-touch-icon.png?v=3' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0E1A2E' };

export default async function LangLayout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  // no notFound() here: Next re-renders this layout for the 404 page without a valid lang, and a 404 inside the 404
  // gave the bare error document. Unknown values fall back to Armenian (the proxy only lets hy/ru/en through anyway).
  const p = (await params).lang;
  const lang: Lang = isLang(p) ? (p as Lang) : 'hy';
  let cats: CatNode[] = [];
  try { cats = await getCategories(); } catch { /* API down: the page still renders, menus empty */ }
  const [extras, contacts, offers] = await Promise.all([getMegaExtras(cats), getContacts(), getMenuOffers()]);
  return (
    <html lang={lang} className={`${inter.variable} ${armenian.variable}`}>
      <body>
        <ContactsProvider c={contacts}>
        <Sprite cats={cats} />
        <BgFx />
        <Fab lang={lang as Lang} />
        <StoreSync lang={lang as Lang} />
        <PhoneMask />
        <OneClick lang={lang as Lang} />
        <Suspense fallback={null}><TopBar lang={lang as Lang} /></Suspense>
        <Header lang={lang as Lang} cats={cats} extras={extras} offers={offers} />
        {children}
        <Footer lang={lang as Lang} cats={cats} />
        <HoverFx />
        <HeaderHeight />
        </ContactsProvider>
      </body>
    </html>
  );
}
