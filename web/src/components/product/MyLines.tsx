'use client';
/**
 * Lines of the price box that are counted from the price. The page is cached for everyone with the normal price; in the browser of a
 * customer with a status they follow the customer's own price (MyPrice), the one the cart, the checkout and the order use.
 */
import type { ReactNode } from 'react';
import { money, t, type Lang } from '@/lib/i18n';
import { creditOk, monthly, type Credit } from '@/lib/credit';
import { useMyPrice } from '@/lib/loyalty';
import { cashOk } from '@/lib/pay';
import { UsdNote } from '../UsdNote';

type P = { lang: Lang; price: number; sale: boolean };

/** "from 5 600 ֏/month"; the hint (children) opens on tap. Hidden below the minimum price from the admin "Рассрочка" page. */
export function MonthlyLine({ lang, price, sale, credit, children }: P & { credit: Credit; children: ReactNode }) {
  const mine = useMyPrice(price, sale);
  if (!creditOk(mine, credit)) return null;
  return (
    <details className="mo">
      <summary><b>{t(lang, 'moFrom', { sum: money(monthly(mine, credit, credit.months)) })}</b><i aria-hidden="true">i</i></summary>
      {children}
    </details>
  );
}

/** "Payment is in drams only: …" with the exact sum to pay (seen while the $ switch is on). */
export function DramNote({ lang, price, sale }: P) {
  const mine = useMyPrice(price, sale);
  return <UsdNote lang={lang} amd={mine} />;
}

/** Ways to pay: no cash when the product costs more than CASH_MAX — the same rule and the same price as at checkout.
 *  Installments are named only when the monthly line above is shown (same rule: creditOk). */
export function PayWays({ lang, price, sale, credit }: P & { credit: Credit }) {
  const mine = useMyPrice(price, sale);
  return <span>{t(lang, cashOk([mine]) ? 'pkPayT' : 'pkPayNoCash')}{creditOk(mine, credit) ? t(lang, 'pkPayInst') : ''}</span>;
}
