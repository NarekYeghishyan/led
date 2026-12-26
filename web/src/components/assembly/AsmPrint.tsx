'use client';
/**
 * Printable PC build ("Print" on /assembly → browser print / Save as PDF). Rendered into <body> and shown only in print
 * (`.ap-*` in app.css hides the rest of the page): company header with logo and contacts, document number + date,
 * parts table (type, photo, name, code, qty, price, sum), total, compatibility result + recommended PSU, warnings,
 * terms, footer. A4, one column, nothing from the site chrome.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { money, type Lang } from '@/lib/i18n';
import type { Part, RowKey } from '@/lib/compat';
import InfoIcon from '../InfoIcon';
import { addr, hours, mainPhones, show } from '@/lib/contacts';

const T: Record<string, [string, string, string]> = {
  doc: ['Համակարգչի կոնֆիգուրացիա', 'Конфигурация компьютера', 'PC configuration'],
  no: ['Համար', 'Номер', 'No.'], date: ['Ամսաթիվ', 'Дата', 'Date'], valid: ['Գները վավեր են', 'Цены действительны', 'Prices valid'], vd: ['3 օր', '3 дня', '3 days'],
  n: ['№', '№', '#'], type: ['Բաղադրիչ', 'Компонент', 'Component'], name: ['Ապրանք', 'Товар', 'Product'], code: ['Կոդ', 'Код', 'Code'],
  qty: ['Քանակ', 'Кол.', 'Qty'], price: ['Գին', 'Цена', 'Price'], sum: ['Գումար', 'Сумма', 'Amount'],
  parts: ['Բաղադրիչներ', 'Позиций', 'Items'], total: ['Ընդամենը վճարման', 'Итого к оплате', 'Total to pay'],
  asm: ['Հավաքում և փորձարկում', 'Сборка и тестирование', 'Assembly and testing'], free: ['Անվճար', 'Бесплатно', 'Free'],
  comp: ['Համատեղելիություն', 'Совместимость', 'Compatibility'], psu: ['Խորհուրդ տրվող սնուցման հզորություն', 'Рекомендуемая мощность БП', 'Recommended PSU power'],
  terms: ['Նշումներ', 'Примечания', 'Notes'],
  t1: ['Գները ընթացիկ են փաստաթղթի ամսաթվով և կախված են ապրանքի առկայությունից։', 'Цены актуальны на дату документа и зависят от наличия товара.', 'Prices are current on the document date and depend on stock.'],
  t2: ['Հավաքումը, փորձարկումը և օպերացիոն համակարգի ստուգումը՝ անվճար։', 'Сборка, тестирование и проверка системы — бесплатно.', 'Assembly, testing and system check are free of charge.'],
  t3: ['Վերջնական համատեղելիությունը կհաստատի մենեջերը պատվերի ժամանակ։', 'Окончательную совместимость подтвердит менеджер при оформлении заказа.', 'The manager confirms final compatibility when the order is placed.'],
  t4: ['Այս փաստաթուղթը առաջարկ է և հաշիվ-ապրանքագիր չէ։', 'Документ является коммерческим предложением и не является счётом.', 'This document is a quotation, not an invoice.'],
  online: ['Կոնֆիգուրատոր', 'Конфигуратор онлайн', 'Online configurator'],
  firm: ['«Քոմփսթայլ» ՍՊԸ', 'ООО «Компстайл»', 'Compstyle LLC'], // legal name of the store
  sig: ['Մենեջեր', 'Менеджер', 'Manager'], cust: ['Հաճախորդ', 'Клиент', 'Customer'],
};

export type PrintIssue = { kind: string; text: string };

export function AsmPrint({ lang, rows, total, need, status, issues, label }: {
  lang: Lang; rows: [RowKey, Part, number][]; total: number; need: number; status: 'ok' | 'ask' | 'bad'; issues: PrintIssue[];
  label: (k: RowKey) => string;
}) {
  const L = { hy: 0, ru: 1, en: 2 }[lang];
  const tx = (k: string) => T[k][L];
  const [on, setOn] = useState(false);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setOn(true); setNow(new Date());
    const b = () => setNow(new Date());
    window.addEventListener('beforeprint', b); return () => window.removeEventListener('beforeprint', b);
  }, []);
  if (!on || !now) return null;
  const d2 = (n: number) => String(n).padStart(2, '0');
  const date = `${d2(now.getDate())}.${d2(now.getMonth() + 1)}.${now.getFullYear()}`;
  const num = `PC-${String(now.getFullYear()).slice(2)}${d2(now.getMonth() + 1)}${d2(now.getDate())}-${d2(now.getHours())}${d2(now.getMinutes())}`;
  const qty = rows.reduce((a, r) => a + r[2], 0);
  const img = (p: Part) => p.image || `/img/placeholder/${p.section || 'default'}.svg`;
  const STATUS = { ok: ['✓', 'ok'], ask: [<InfoIcon key="i" />, 'ask'], bad: ['⚠', 'bad'] }[status];

  return createPortal(
    <div className="ap-doc" aria-hidden="true">
      <div className="ap-hd">
        <img className="ap-logo" src="/img/logo.png" alt="LED Computers" />
        <div className="ap-co">
          <b>LED Computers</b>
          <span>{addr(lang)}</span>
          <span>{mainPhones().map((p) => show(p.num)).join(' · ')} · {tx('firm')}</span>
          <span>led.am · {hours(lang)}</span>
        </div>
      </div>
      <div className="ap-title">
        <h1>{tx('doc')}</h1>
        <dl>
          <div><dt>{tx('no')}</dt><dd>{num}</dd></div>
          <div><dt>{tx('date')}</dt><dd>{date}</dd></div>
        </dl>
      </div>

      <table className="ap-t">
        <thead><tr><th>{tx('n')}</th><th>{tx('type')}</th><th colSpan={2}>{tx('name')}</th><th>{tx('code')}</th><th className="r">{tx('qty')}</th><th className="r">{tx('price')}</th><th className="r">{tx('sum')}</th></tr></thead>
        <tbody>
          {rows.map(([k, p, q], i) => (
            <tr key={k}>
              <td className="ap-n">{i + 1}</td>
              <td className="ap-k">{label(k)}</td>
              <td className="ap-im"><img src={img(p)} alt="" /></td>
              <td className="ap-nm">{p.name}</td>
              <td className="ap-cd">{p.code}</td>
              <td className="r">{q}</td>
              <td className="r ap-mo">{money(p.price)}</td>
              <td className="r ap-mo b">{money(p.price * q)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="ap-bot">
        <div className="ap-info">
          <div className={`ap-st ${STATUS[1]}`}><b>{STATUS[0]} {tx('comp')}:</b> <span>{statusTextOf(status, L)}</span></div>
          {need ? <p className="ap-psu">{tx('psu')}: <b>{need} W</b></p> : null}
          {issues.length ? <ul className="ap-iss">{issues.map((x, i) => <li key={i} className={x.kind}>{x.kind === 'ask' ? <InfoIcon /> : '⚠'} {x.text}</li>)}</ul> : null}
        </div>
        <table className="ap-sum">
          <tbody>
            <tr><td>{tx('parts')}</td><td className="r">{rows.length} / {qty}</td></tr>
            <tr><td>{tx('asm')}</td><td className="r">{tx('free')}</td></tr>
            <tr className="ap-tot"><td>{tx('total')}</td><td className="r">{money(total)}</td></tr>
          </tbody>
        </table>
      </div>

      <section className="ap-terms">
        <h4>{tx('terms')}</h4>
        <ol><li>{tx('t1')}</li><li>{tx('t2')}</li><li>{tx('t3')}</li><li>{tx('t4')}</li></ol>
      </section>

      <div className="ap-sign"><div><span />{tx('sig')}</div><div><span />{tx('cust')}</div></div>

      <div className="ap-ft">
        <span>LED Computers · led.am</span><span>{tx('online')}: led.am/assembly</span><span>{num}</span>
      </div>
    </div>,
    document.body,
  );
}

function statusTextOf(s: 'ok' | 'ask' | 'bad', L: number) {
  return ({
    ok: ['Բաղադրիչները համատեղելի են', 'Компоненты совместимы', 'Parts are compatible'],
    ask: ['Հակասություններ չկան, մի մասը կճշտի մենեջերը', 'Конфликтов нет, часть данных уточнит менеджер', 'No conflicts, the manager will confirm some details'],
    bad: ['Կան համատեղելիության դիտողություններ', 'Есть замечания по совместимости', 'Compatibility warnings'],
  })[s][L];
}
