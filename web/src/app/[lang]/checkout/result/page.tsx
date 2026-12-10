/** /checkout/result?n=&k= (+ /ru, /en): the bank's card page sends the visitor back here (backend payments.ts → Orders.tsx PayResult). noindex. */
import type { Metadata } from 'next';
import type { Lang } from '@/lib/i18n';
import { PayResult } from '@/components/orders/Orders';
import '@/styles/shop.css';

type P = { params: Promise<{ lang: string }> };
const TITLE: Record<Lang, string> = { hy: 'Վճարում', ru: 'Оплата заказа', en: 'Payment' };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const lang = (await params).lang as Lang;
  return { title: TITLE[lang] ?? TITLE.hy, robots: { index: false, follow: false } };
}

export default async function Page({ params }: P) {
  const lang = (await params).lang as Lang;
  return <main className="wrap sp-page"><PayResult lang={lang} /></main>;
}
