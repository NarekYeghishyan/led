'use client';
/**
 * Real orders (plan step 10): checkout page, 1-click modal, order tracking. Orders go to POST /api/shop/orders, which re-prices
 * every line from the DB (the browser's cart prices are only shown). Layout and classes = the templates (shop_pages.html
 * checkout → styles/shop.css .co-*, oneclick.html .oc-*, track_content.html .tr-* → styles/orders.css), minus demo parts:
 * no delivery fees (the manager confirms them — open client question), no promo code, no installment maths.
 * Online card payment (backend payments.ts, offered only while GET /api/shop/pay/config says so): the order is created first, then the
 * browser posts the signed form to the bank's card page (goPay) — the card is never typed on our site. The bank sends the visitor
 * back to /checkout/result?n=&k= (PayResult); sessionStorage `led-pay` brings a visitor who pressed "back" on the bank's page there too.
 * Idram (pay = 'idram', backend idram.ts) goes the same way: created order → form posted to Idram → /checkout/result, there without n / k (Idram's
 * return address is fixed), so the page takes the order from localStorage `led-pay-last`.
 * Numbers of the visitor's own orders are kept in localStorage `led-my-orders` ([{ n, phone }], last 10) for quick tracking.
 * Tracking when logged in: the account's orders are listed with their status and open without a phone, also orders placed with another
 * phone than the account's (that phone is shown next to the number); number + phone stays for any other order.
 */
import { UsdNote } from '@/components/UsdNote';
import CloseIcon from '@/components/CloseIcon';
import { phoneText, phoneValid } from '@/lib/phone';
import { TelInput } from '@/components/PhoneMask';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { href, money, swapPage, t, type Lang } from '@/lib/i18n';
import { applyStock, codeOf, get, maxOf, set, type StockAnswer, type StoreItem } from '@/lib/store';
import { api, ApiError, regionName, REGIONS } from '@/lib/auth';
import { pageUrl } from '@/lib/pages';
import { creditOk, type Credit } from '@/lib/credit';
import { cashOk } from '@/lib/pay';
import { Icon } from '../Icon';
import { OrderPhone } from './OrderPhone';
import { useQuote } from '@/lib/loyalty';
import { StatusLine } from '../info/Loyalty';
import { loggedIn } from '@/lib/auth';

const LI: Record<Lang, number> = { hy: 0, ru: 1, en: 2 };
type L3 = [string, string, string];
const PHONE = '+37410502802';

/* [hy, ru, en] */
const T = {
  h: ['Պատվերի ձևակերպում', 'Оформление заказа', 'Checkout'],
  cart: ['Զամբյուղ', 'Корзина', 'Cart'], step2: ['Ձևակերպում', 'Оформление', 'Checkout'], step3: ['Պատրաստ է', 'Готово', 'Done'],
  items: ['ապրանք', 'товара', 'items'],
  c1: ['Կոնտակտային տվյալներ', 'Контактные данные', 'Contact details'], have: ['Արդեն գնե՞լ եք մեզանից', 'Уже покупали у нас?', 'Bought from us before?'],
  in: ['Մուտք', 'Войти', 'Log in'], hello: ['Դուք մուտք եք գործել որպես', 'Вы вошли как', 'Logged in as'],
  per: ['Ֆիզիկական անձ', 'Частное лицо', 'Private person'], com: ['Ընկերություն', 'Компания', 'Company'],
  name: ['Անուն, ազգանուն', 'Имя и фамилия', 'Full name'], phone: ['Հեռախոս', 'Телефон', 'Phone'], email: ['Էլ. հասցե', 'E‑mail', 'Email'],
  cname: ['Ընկերության անվանում', 'Название компании', 'Company name'], tax: ['ՀՎՀՀ', 'ИНН (ՀՎՀՀ)', 'Tax code (TIN)'],
  c2: ['Ստանալու եղանակը', 'Способ получения', 'Delivery'],
  pick: ['Վերցնել խանութից', 'Самовывоз', 'Pick-up'], pickS: ['Կիևյան 11‑34', 'Киевяна 11‑34', '11‑34 Kievyan St'],
  cour: ['Առաքիչ Երևանում', 'Курьер по Еревану', 'Courier, Yerevan'], courS: ['Ընտրեք օրը և ժամը', 'Выберите день и время', 'Choose day and time'],
  reg: ['Առաքում մարզեր', 'Доставка по Армении', 'Delivery in Armenia'], regS: ['Մարզեր և քաղաքներ', 'Области и города', 'Provinces and towns'],
  fee: ['արժեքը կհաստատի մենեջերը', 'стоимость подтвердит менеджер', 'cost confirmed by the manager'], free: ['անվճար', 'бесплатно', 'free'],
  city: ['Քաղաք / գյուղ', 'Город / село', 'Town / village'], marz: ['Մարզ', 'Область', 'Province'], adr: ['Փողոց, շենք, բնակարան', 'Улица, дом, квартира', 'Street, building, flat'],
  date: ['Ամսաթիվ', 'Дата', 'Date'], time: ['Ժամ', 'Время', 'Time'], saved: ['Իմ հասցեները', 'Мои адреса', 'My addresses'],
  store: ['LED Computers ցուցասրահ', 'Шоурум LED Computers', 'LED Computers showroom'],
  storeA: ['Կիևյան 11‑34, Երևան · Երկ–Ուրբ 10:30–19:30, Շբթ 11:00–16:00', 'Киевян 11‑34, Ереван · Пн–Пт 10:30–19:30, Сб 11:00–16:00', '11‑34 Kievyan St, Yerevan · Mon–Fri 10:30–19:30, Sat 11:00–16:00'],
  storeR: ['Մենեջերը կզանգի, երբ պատվերը պատրաստ լինի։', 'Менеджер позвонит, когда заказ будет готов.', 'A manager will call you when the order is ready.'],
  c3: ['Վճարման եղանակը', 'Способ оплаты', 'Payment'],
  cash: ['Կանխիկ', 'Наличными', 'Cash'], cashS: ['Ստանալիս՝ խանութում կամ առաքիչին', 'При получении: в магазине или курьеру', 'On receipt: in store or to the courier'],
  card: ['Քարտով ստանալիս', 'Картой при получении', 'Card on receipt'], cardS: ['ArCa, Visa, Mastercard', 'ArCa, Visa, Mastercard', 'ArCa, Visa, Mastercard'],
  inst: ['Ապառիկ', 'Рассрочка', 'Installments'], instS: ['Պայմանները կներկայացնի մենեջերը', 'Условия сообщит менеджер', 'The manager explains the terms'],
  noInst: ['Այս գումարի համար ապառիկ հասանելի չէ։ Ընտրեք վճարման այլ եղանակ։', 'Для этой суммы рассрочка недоступна. Выберите другой способ оплаты.', 'Installments are not available for this amount. Please choose another way to pay.'],
  bank: ['Անկանխիկ փոխանցում', 'Безналичный расчёт', 'Bank transfer'], bankS: ['Հաշիվ-ապրանքագիր ԱԱՀ-ով', 'Счёт для юр. лиц с НДС', 'VAT invoice for companies'],
  online: ['Քարտով առցանց', 'Картой онлайн', 'Card online'],
  onlineS: ['ArCa, Visa, Mastercard · բանկի պաշտպանված էջում', 'ArCa, Visa, Mastercard · на защищённой странице банка', 'ArCa, Visa, Mastercard · on the bank’s secure page'],
  idram: ['Idram', 'Idram', 'Idram'],
  idramS: ['Idram դրամապանակով՝ հավելվածում կամ կայքում', 'Кошелёк Idram: в приложении или на сайте', 'Idram wallet, in the app or on the website'],
  payGo: ['Անցնել վճարման', 'Перейти к оплате', 'Go to payment'],
  payRedir: ['Անցնում ենք բանկի վճարման էջ…', 'Переходим на страницу оплаты банка…', 'Taking you to the bank’s payment page…'],
  payRedirI: ['Անցնում ենք Idram…', 'Переходим в Idram…', 'Taking you to Idram…'],
  payFailI: ['Գումարը չի գանձվել։ Պատվերը պահպանված է․ կարող եք կրկին փորձել կամ վճարել ստանալիս՝ մենեջերը կզանգի։',
    'Деньги не списаны. Заказ сохранён: попробуйте ещё раз или оплатите при получении — менеджер позвонит.',
    'No money was taken. Your order is saved: try again or pay on receipt — a manager will call you.'],
  payWaitI: ['Եթե վճարումն ավարտել եք, կրկին մի՛ վճարեք․ Idram-ի պատասխանը կարող է ուշանալ, մենեջերը կստուգի և կզանգի։',
    'Если вы завершили оплату, не платите повторно: ответ Idram может задержаться, менеджер проверит и позвонит.',
    'If you completed the payment, do not pay again: the answer from Idram may be late, a manager will check and call you.'],
  payRevI: ['Idram-ի պատասխանը պահանջում է ստուգում։ Կրկին մի՛ վճարեք․ մենեջերը կզանգի։', 'Ответ Idram требует проверки. Не платите повторно — менеджер позвонит.',
    'The answer from Idram needs a check. Please do not pay again — a manager will call you.'],
  payOk: ['Վճարումն ընդունված է', 'Оплата прошла', 'Payment received'],
  payFail: ['Վճարումը չի կատարվել', 'Оплата не прошла', 'Payment did not go through'],
  payFailP: ['Գումարը չի գանձվել։ Պատվերը պահպանված է․ կարող եք կրկին փորձել, վճարել այլ քարտով կամ ստանալիս՝ մենեջերը կզանգի։',
    'Деньги не списаны. Заказ сохранён: попробуйте ещё раз, другой картой или оплатите при получении — менеджер позвонит.',
    'No money was taken. Your order is saved: try again, use another card or pay on receipt — a manager will call you.'],
  payWait: ['Ստուգում ենք վճարումը…', 'Проверяем оплату…', 'Checking the payment…'],
  payWaitH: ['Վճարումը դեռ հաստատված չէ', 'Оплата ещё не подтверждена', 'Payment not confirmed yet'],
  payWaitP: ['Եթե վճարումն ավարտել եք, կրկին մի՛ վճարեք․ բանկի պատասխանը կարող է ուշանալ, մենեջերը կստուգի և կզանգի։',
    'Если вы завершили оплату, не платите повторно: ответ банка может задержаться, менеджер проверит и позвонит.',
    'If you completed the payment, do not pay again: the bank’s answer may be late, a manager will check and call you.'],
  payRevH: ['Վճարումը ստուգվում է', 'Проверяем оплату', 'We are checking the payment'],
  payRevP: ['Բանկի պատասխանը պահանջում է ստուգում։ Կրկին մի՛ վճարեք․ մենեջերը կզանգի։', 'Ответ банка требует проверки. Не платите повторно — менеджер позвонит.',
    'The bank’s answer needs a check. Please do not pay again — a manager will call you.'],
  payBackH: ['Վճարումը չեղարկված է', 'Оплата отменена', 'Payment cancelled'],
  payBackP: ['Գումարը վերադարձվել է քարտին։ Հարցերի դեպքում զանգահարեք 010 502-802։', 'Деньги возвращены на карту. Вопросы — по телефону 010 502-802.',
    'The money was returned to your card. Questions: call 010 502-802.'],
  payAgain: ['Կրկին վճարել', 'Оплатить ещё раз', 'Try again'], payNow: ['Վճարել առցանց', 'Оплатить онлайн', 'Pay online'],
  payNa: ['Առցանց վճարումը հիմա հասանելի չէ։ Մենեջերը կզանգի՝ վճարման համար։', 'Онлайн-оплата сейчас недоступна. Менеджер позвонит и поможет с оплатой.',
    'Online payment is unavailable right now. A manager will call you about payment.'],
  payDone: ['Պատվերն արդեն վճարված է', 'Заказ уже оплачен', 'This order is already paid'],
  payNf: ['Պատվերը չի գտնվել։ Ստուգեք այն «Հետևել պատվերին» էջում կամ զանգահարեք 010 502-802։', 'Заказ не найден. Проверьте его на странице «Отследить заказ» или позвоните 010 502-802.',
    'Order not found. Check it on the "Track order" page or call 010 502-802.'],
  c4: ['Մեկնաբանություն', 'Комментарий к заказу', 'Order comment'],
  cmt: ['Օրինակ՝ զանգահարեք առաքումից մեկ ժամ առաջ', 'Например: позвоните за час до доставки', 'E.g. call an hour before delivery'],
  call: ['Զանգահարեք ինձ հաստատելու համար', 'Перезвоните мне для подтверждения', 'Call me to confirm'],
  agree: ['Համաձայն եմ', 'Я согласен с', 'I agree to the'], terms: ['գնման և վերադարձի պայմաններին', 'условиями покупки и возврата', 'purchase and return terms'],
  place: ['Հաստատել պատվերը', 'Подтвердить заказ', 'Place order'], sending: ['Ուղարկվում է…', 'Отправляем…', 'Sending…'],
  inOrder: ['Պատվերի ապրանքները', 'Товары в заказе', 'Items in order'], edit: ['Փոխել', 'Изменить', 'Edit'],
  goods: ['Ապրանքներ', 'Товары', 'Goods'], ship: ['Առաքում', 'Доставка', 'Delivery'], total: ['Ընդամենը', 'Итого', 'Total'],
  req: ['Լրացրեք պարտադիր դաշտերը', 'Заполните обязательные поля', 'Please fill in the required fields'],
  agreeReq: ['Հաստատեք պայմանների համաձայնությունը', 'Подтвердите согласие с условиями', 'Please accept the terms'],
  gone: ['Որոշ ապրանքներ այլևս վաճառքում չեն և հանվել են զամբյուղից։ Ստուգեք պատվերը։', 'Некоторых товаров больше нет в продаже, они убраны из корзины. Проверьте заказ.', 'Some items are no longer on sale and were removed from the cart. Please check the order.'],
  err: ['Չհաջողվեց ուղարկել։ Փորձեք կրկին կամ զանգահարեք 010 502-802։', 'Не удалось отправить. Попробуйте ещё раз или позвоните 010 502-802.', 'Could not send. Try again or call 010 502-802.'],
  less: ['Որոշ ապրանքներից ավելի քիչ է մնացել, քան պատվիրել եք․ քանակը նվազեցվել է։ Ստուգեք պատվերը և ուղարկեք նորից։', 'Некоторых товаров осталось меньше, чем в заказе: количество уменьшено. Проверьте заказ и отправьте ещё раз.', 'Fewer pieces are left of some products than you ordered: the quantity was reduced. Check the order and send it again.'],
  many: ['Չափազանց շատ փորձեր։ Զանգահարեք 010 502-802։', 'Слишком много попыток. Позвоните 010 502-802.', 'Too many attempts. Please call 010 502-802.'],
  ok: ['Շնորհակալություն։ Պատվերն ընդունված է', 'Спасибо! Заказ принят', 'Thank you! Your order is placed'], num: ['Պատվերի համար', 'Номер заказа', 'Order number'],
  next: ['Ինչ է լինելու հետո', 'Что дальше', 'What happens next'],
  n1: ['Մենեջերը կզանգի՝ հաստատելու պատվերը և առաքման արժեքը', 'Менеджер позвонит, чтобы подтвердить заказ и стоимость доставки', 'A manager calls to confirm the order and the delivery cost'],
  n2: ['Կհավաքենք և կստուգենք պատվերը', 'Мы соберём и проверим заказ', 'We pack and check your order'],
  n3: ['Կառաքենք կամ կպատրաստենք ինքնատարման համար', 'Доставим или подготовим к самовывозу', 'We deliver it or get it ready for pick-up'],
  track: ['Հետևել պատվերին', 'Отследить заказ', 'Track order'], toAcc: ['Իմ պատվերները', 'Мои заказы', 'My orders'], cont: ['Շարունակել գնումները', 'Продолжить покупки', 'Continue shopping'],
  empty: ['Զամբյուղը դատարկ է', 'Корзина пуста', 'Your cart is empty'], toCat: ['Անցնել կատալոգ', 'В каталог', 'Go to catalog'],
  tomorrow: ['Վաղը', 'Завтра', 'Tomorrow'],
  // 1-click
  ocH: ['Գնել 1 քայլով', 'Купить в 1 клик', 'Buy in 1 click'],
  ocP: ['Թողեք հեռախոսահամարը․ մենեջերը կզանգի և կձևակերպի պատվերը։', 'Оставьте телефон — менеджер перезвонит и оформит заказ.', 'Leave your phone — a manager will call back and place the order.'],
  ocName: ['Անուն', 'Имя', 'Name'], ocCmt: ['Մեկնաբանություն', 'Комментарий', 'Comment'], ocGo: ['Սպասում եմ զանգի', 'Жду звонка', 'Call me back'],
  ocAgree: ['Սեղմելով կոճակը՝ համաձայնում եք', 'Нажимая кнопку, вы соглашаетесь с', 'By clicking you agree to the'],
  ocOk: ['Հայտն ընդունված է։', 'Заявка принята!', 'Request received!'], ocOkP: ['Մենեջերը կզանգի', 'Менеджер перезвонит на', 'A manager will call'],
  ocOkT: ['աշխատանքային ժամերին (Երկ–Ուրբ 10:30–19:30, Շբթ 11:00–16:00)։', 'в рабочее время (Пн–Пт 10:30–19:30, Сб 11:00–16:00).', 'during working hours (Mon–Fri 10:30–19:30, Sat 11:00–16:00).'],
  close: ['Փակել', 'Закрыть', 'Close'], badPhone: ['Մուտքագրեք ճիշտ հեռախոսահամար', 'Введите правильный номер телефона', 'Enter a valid phone number'],
  // tracking
  tn: ['Պատվերի համար', 'Номер заказа', 'Order number'], tgo: ['Հետևել', 'Отследить', 'Track'],
  thint: ['Համարը կա պատվերից հետո բացված էջում և նամակում։ Հեռախոսը՝ այն, որը նշել եք պատվերում, կամ ձեր հաշվի համարը։', 'Номер — на странице после заказа и в письме. Телефон — указанный в заказе или в вашем аккаунте.', 'The number is on the page after ordering and in the e-mail. The phone is the one given in the order or in your account.'],
  tmyP: ['Սեղմեք պատվերի վրա՝ կարգավիճակը տեսնելու համար։', 'Нажмите на заказ, чтобы увидеть его статус.', 'Tap an order to see its status.'],
  tmyO: ['Եթե պատվերում այլ հեռախոս է նշված, այն գրված է համարի կողքին։', 'Если в заказе указан другой телефон, он написан рядом с номером.', 'If an order has another phone, it is shown next to the number.'],
  tall: ['Ցույց տալ բոլորը', 'Показать все', 'Show all'], toth: ['Գտնել այլ պատվեր՝ համարով և հեռախոսով', 'Найти другой заказ по номеру и телефону', 'Find another order by number and phone'],
  tph: ['Հեռախոսը պատվերում', 'Телефон в заказе', 'Phone in the order'],
  tphO: ['Սա ձեր հաշվի համարը չէ․ այս պատվերի հարցով մենեջերը կզանգի այս համարին։', 'Это не номер вашего аккаунта: по этому заказу менеджер позвонит сюда.', 'This is not your account number: the manager calls it about this order.'],
  tmine: ['Իմ վերջին պատվերները՝', 'Мои последние заказы:', 'My recent orders:'],
  tnf: ['Պատվերը չի գտնվել։ Ստուգեք համարը և հեռախոսը կամ զանգահարեք՝ 010 502-802։', 'Заказ не найден. Проверьте номер и телефон или позвоните: 010 502-802.', 'Order not found. Check the number and phone or call 010 502-802.'],
  order: ['Պատվեր', 'Заказ', 'Order'], hist: ['Պատմություն', 'История', 'History'], det: ['Մանրամասներ', 'Детали', 'Details'],
  dl: ['Ստացում', 'Получение', 'Delivery'], pay: ['Վճարում', 'Оплата', 'Payment'], when: ['Օր և ժամ', 'День и время', 'Day and time'],
  callMgr: ['Զանգահարել մենեջերին', 'Позвонить менеджеру', 'Call the manager'], oc: ['1 քայլով հայտ', 'Заявка в 1 клик', '1-click request'],
} satisfies Record<string, L3>;
const S: Record<string, L3> = {
  new: ['Ընդունված', 'Принят', 'Received'], confirmed: ['Հաստատված', 'Подтверждён', 'Confirmed'], shipped: ['Ճանապարհին / պատրաստ', 'В пути / готов', 'On the way / ready'],
  done: ['Ստացված', 'Получен', 'Completed'], cancelled: ['Չեղարկված', 'Отменён', 'Cancelled'],
};
const STEPS = ['new', 'confirmed', 'shipped', 'done'];
const PAYS = ['online', 'idram', 'cash', 'card', 'inst', 'bank'] as const;
/** online payment state of an order (customer_orders.pay_status) */
const PST: Record<string, L3> = {
  pending: ['Սպասում է վճարման', 'Ожидает оплаты', 'Awaiting payment'], authorized: ['Վճարված է', 'Оплачен', 'Paid'], paid: ['Վճարված է', 'Оплачен', 'Paid'],
  failed: ['Վճարումը չի կատարվել', 'Оплата не прошла', 'Payment failed'], review: ['Վճարումը ստուգվում է', 'Оплата проверяется', 'Payment being checked'],
  reversed: ['Գումարը վերադարձվել է', 'Деньги возвращены', 'Refunded'],
};
const SLOTS = ['10:00–13:00', '13:00–16:00', '16:00–19:00'];
const HYM = ['հնվ', 'փտվ', 'մրտ', 'ապր', 'մյս', 'հնս', 'հլս', 'օգս', 'սպտ', 'հկտ', 'նյմ', 'դկտ'];

const tr = (lang: Lang) => (k: keyof typeof T) => T[k][LI[lang]];
const digits = (s: string) => s.replace(/\D/g, '');
const phoneOk = phoneValid;
const user = () => { try { return JSON.parse(localStorage.getItem('led-user') || 'null'); } catch { return null; } };
function dateL(lang: Lang, iso: string | Date, time = false) {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '';
  const hm = time ? ` ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
  if (lang === 'hy') return `${d.getDate()} ${HYM[d.getMonth()]} ${d.getFullYear()}${hm}`;
  return d.toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + hm;
}
function remember(n: string, phone: string) {
  try {
    const l: { n: string; phone: string }[] = JSON.parse(localStorage.getItem('led-my-orders') || '[]');
    localStorage.setItem('led-my-orders', JSON.stringify([{ n, phone }, ...l.filter((x) => x.n !== n)].slice(0, 10)));
  } catch { /* private mode */ }
}
const errText = (lang: Lang, e: unknown) => {
  const L = tr(lang);
  if (e instanceof ApiError) {
    if (e.code === 'too_many') return L('many');
    if (e.code === 'bad_phone') return L('badPhone');
    if (e.code === 'required') return L('req');
    if (e.code === 'gone') return L('gone');
    if (e.code === 'stock') return L('less');
    if (e.code === 'no_inst') return L('noInst');
  }
  return L('err');
};
/** the API refused the order because of the stock: what is sold out / what is left */
const stockAnswer = (e: unknown): StockAnswer | null => (e instanceof ApiError && (e.code === 'gone' || e.code === 'stock') ? (e.data as StockAnswer) || {} : null);
/** paid on the site: the bank's card page or Idram */
const isNet = (p: string) => p === 'online' || p === 'idram';
type PayForm = { url: string; fields: Record<string, string>; k?: string };
/** Browser data the bank's 3-D Secure check may use (payments.ts M_INFO). */
const browserInfo = () => ({ lang: navigator.language, sw: screen.width, sh: screen.height, cd: screen.colorDepth, tz: new Date().getTimezoneOffset() });
const resultUrl = (lang: Lang, n: string, k: string) => `${href(lang, '/checkout/result')}?n=${encodeURIComponent(n)}&k=${encodeURIComponent(k)}`;
/** Posts the request to the bank's card page (the card is entered there, never on our site) or to Idram. */
function goPay(p: PayForm, back?: { lang: Lang; n: string; k: string }) {
  if (back) try {
    sessionStorage.setItem('led-pay', JSON.stringify(back));
    localStorage.setItem('led-pay-last', JSON.stringify({ ...back, at: Date.now() })); // Idram's app may come back in another tab
  } catch { /* private mode */ }
  const f = document.createElement('form');
  f.method = 'POST'; f.action = p.url; f.style.display = 'none';
  for (const [k, v] of Object.entries(p.fields)) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.appendChild(i); }
  document.body.appendChild(f);
  f.submit();
}
async function sendOrder(body: Record<string, unknown>) {
  try {
    return swapPage(await api<{ number: string; total: number; items: { code: number; name: string; price: number; qty: number }[]; k?: string; payment?: PayForm | null }>('/orders', { method: 'POST', body }));
  } catch (e) {
    const a = stockAnswer(e);
    if (a) set('cart', applyStock(get('cart'), a)); // sold out → out of the cart, too many → what is left
    throw e;
  }
}

// ---------------------------------------------------------------- checkout

type Co = { who: 'person' | 'company'; name: string; phone: string; email: string; company: string; tax: string; ship: 'pick' | 'cour' | 'reg';
  region: string; city: string; address: string; day: string; slot: string; pay: (typeof PAYS)[number]; comment: string; call: boolean; agree: boolean };
const CO0: Co = { who: 'person', name: '', phone: '', email: '', company: '', tax: '', ship: 'pick', region: REGIONS[1][0], city: '', address: '', day: '', slot: SLOTS[0],
  pay: 'cash', comment: '', call: true, agree: false };

export function CheckoutPage({ lang, credit }: { lang: Lang; credit: Pick<Credit, 'on' | 'min'> }) {
  const L = tr(lang);
  const [cart, setCart] = useState<StoreItem[] | null>(null);
  const [co, setCo] = useState<Co>(CO0);
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ number: string; total: number; items: { name: string; price: number; qty: number }[]; email: string } | null>(null);
  const [u, setU] = useState<{ fname?: string; login?: string } | null>(null);
  const [adrs, setAdrs] = useState<{ l: string; city: string; a: string }[]>([]);
  const [net, setNet] = useState<Record<string, boolean> | null>(null); // which ways of paying on the site are on; null = not loaded yet
  const [redir, setRedir] = useState(false);
  const [noInst, setNoInst] = useState(false); // the API refused installments (the minimum was changed meanwhile)

  useEffect(() => {
    fetch('/api/shop/pay/config').then((r) => r.json()).then((d) => setNet({ online: !!d?.online, idram: !!d?.idram })).catch(() => setNet({}));
    // back from the bank's page with the "back" button (also from the bfcache): the order exists, its cart is gone → its result page
    const toPay = (e?: PageTransitionEvent) => {
      if (e && !e.persisted) return;
      try {
        const p = JSON.parse(sessionStorage.getItem('led-pay') || 'null');
        if (p?.n && p?.k && !get('cart').length) location.replace(resultUrl(p.lang || lang, p.n, p.k));
      } catch { /* */ }
    };
    toPay();
    addEventListener('pageshow', toPay);
    return () => removeEventListener('pageshow', toPay);
  }, [lang]);
  useEffect(() => { if (net) setCo((c) => (isNet(c.pay) && !net[c.pay] ? { ...c, pay: 'cash' } : c)); }, [net, co.pay]);

  useEffect(() => {
    const r = () => setCart(get('cart').filter((x) => codeOf(x.id) !== null));
    r(); addEventListener('led:store', r); addEventListener('storage', r);
    let saved: Partial<Co> & { ship?: string } = {};
    try { saved = JSON.parse(sessionStorage.getItem('led-co') || '{}'); } catch { /* */ }
    const me = user();
    setU(me);
    try { setAdrs(JSON.parse(localStorage.getItem('led-adr') || '[]') || []); } catch { /* */ }
    const pre: Partial<Co> = me ? { name: me.fname || '', phone: me.phone || '', email: me.email || '',
      ...(me.type === 'dealer' || me.type === 'corporate' ? { who: 'company' as const, company: me.company || me.lawName || '', tax: me.taxcode || '' } : {}),
      address: me.address || '' } : {};
    const ship = ['pick', 'cour', 'reg'].includes(String(saved.ship)) ? saved.ship as Co['ship'] : 'pick';
    setCo({ ...CO0, ...pre, ...Object.fromEntries(Object.entries(saved).filter(([, v]) => v !== '' && v !== undefined)), ship, agree: false });
    return () => { removeEventListener('led:store', r); removeEventListener('storage', r); };
  }, []);
  const upd = (p: Partial<Co>) => setCo((c) => {
    const n = { ...c, ...p };
    if (n.who === 'person' && n.pay === 'bank') n.pay = 'cash';
    try { const { agree: _a, ...keep } = n; sessionStorage.setItem('led-co', JSON.stringify(keep)); } catch { /* */ }
    return n;
  });
  const field = (k: keyof Co) => ({ name: k, value: String(co[k] ?? ''), className: bad.has(k) ? 'bad' : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => { upd({ [k]: e.target.value } as Partial<Co>); setBad((b) => { const n = new Set(b); n.delete(k); return n; }); } });
  const days = useMemo(() => [1, 2, 3, 4, 5].map((i) => { const d = new Date(); d.setDate(d.getDate() + i); return d; }), []);
  const quote = useQuote(cart ? cart.map((x) => ({ code: codeOf(x.id), q: x.q || 1 })) : null);
  const qp = (x: StoreItem) => quote?.lines.find((l) => l.code === codeOf(x.id))?.price ?? x.p;
  const cash = !cart || cashOk(cart.map(qp)); // a product over CASH_MAX → no cash
  useEffect(() => { if (!cash) setCo((c) => (c.pay === 'cash' ? { ...c, pay: 'card' } : c)); }, [cash, co.pay]);
  // installments from the minimum of the admin "Рассрочка" page, counted from the order total
  const inst = !noInst && (!cart?.length || creditOk(quote?.total ?? cart.reduce((s, x) => s + x.p * (x.q || 1), 0), credit));
  useEffect(() => { if (!inst) setCo((c) => (c.pay === 'inst' ? { ...c, pay: 'cash' } : c)); }, [inst, co.pay]);
  const dayVal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  if (done) {
    return (
      <>
        <nav className="crumbs" aria-label="breadcrumb"><a href={href(lang, '/')}>{t(lang, 'home')}</a><span>/</span><b>{L('h')}</b></nav>
        <div className="sp-card co-done">
          <div className="art"><Icon name="check" /></div>
          <h1>{L('ok')}</h1>
          <div className="co-num"><small>{L('num')}</small><b>№ {done.number}</b></div>
          <div className="co-next"><h3>{L('next')}</h3><ol>
            <li><Icon name="call" /><span>{L('n1')}</span></li><li><Icon name="ix-box" /><span>{L('n2')}</span></li><li><Icon name="truck" /><span>{L('n3')}</span></li>
          </ol></div>
          <div className="co-sum2">
            {done.items.map((x, i) => <div key={i}><span>{x.name} × {x.qty}</span><b>{money(x.price * x.qty)}</b></div>)}
            <div className="tt"><span>{L('total')}</span><b>{money(done.total)}</b></div>
          </div>
          <div className="co-btns">
            <a className="sp-b" href={`${href(lang, '/track-order')}?n=${done.number}`}>{L('track')}</a>
            {u ? <a className="sp-b p" href={`${pageUrl(lang, 'account')}#orders`}>{L('toAcc')}</a> : null}
            <a className={`sp-b${u ? '' : ' p'}`} href={href(lang, '/catalog')}>{L('cont')}</a>
          </div>
        </div>
      </>
    );
  }
  if (redir) {
    return <div className="sp-card co-done" style={{ marginTop: 20 }}><div className="art"><Icon name="sp-shield" /></div><h1>{L(co.pay === 'idram' ? 'payRedirI' : 'payRedir')}</h1></div>;
  }
  if (!cart) return <div style={{ minHeight: 400 }} />;
  if (!cart.length) {
    return (
      <div className="sp-card sp-empty" style={{ marginTop: 20 }}>
        <div className="art"><Icon name="cart" /></div><h2>{L('empty')}</h2>
        <a className="sp-b p" href={href(lang, '/catalog')}>{L('toCat')}</a>
      </div>
    );
  }
  const n = cart.reduce((s, x) => s + (x.q || 1), 0);
  const goods = cart.reduce((s, x) => s + x.p * (x.q || 1), 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const b = new Set<string>();
    if (co.name.trim().length < 2) b.add('name');
    if (!phoneOk(co.phone)) b.add('phone');
    if (co.email && !/^\S+@\S+\.\S+$/.test(co.email)) b.add('email');
    if (co.who === 'company') { if (!co.company.trim()) b.add('company'); if (digits(co.tax).length !== 8) b.add('tax'); }
    if (co.ship !== 'pick' && co.address.trim().length < 3) b.add('address');
    if (co.ship === 'reg' && !co.city.trim()) b.add('city');
    setBad(b);
    if (b.size || !co.agree) {
      setErr(b.size ? L('req') : L('agreeReq'));
      setTimeout(() => document.querySelector('.co .bad')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
      return;
    }
    setErr(''); setBusy(true);
    try {
      const r = await sendOrder({ kind: 'checkout', lang, items: cart.map((x) => ({ code: codeOf(x.id), q: x.q || 1 })), name: co.name, phone: co.phone,
        email: co.email, who: co.who, company: co.company, tax: co.tax, ship: co.ship, region: co.ship === 'reg' ? co.region : '', city: co.city,
        address: co.address, day: co.ship === 'cour' ? co.day || dayVal(days[0]) : '', slot: co.slot, pay: co.pay, comment: co.comment, call: co.call,
        ...(co.pay === 'online' ? { browser: browserInfo() } : {}) });
      remember(r.number, co.phone);
      set('cart', []);
      try { sessionStorage.removeItem('led-co'); } catch { /* */ }
      if (isNet(co.pay) && r.k) {
        if (r.payment) { setRedir(true); scrollTo({ top: 0 }); goPay(r.payment, { lang, n: r.number, k: r.k }); return; }
        location.href = resultUrl(lang, r.number, r.k); // no payment form: the result page offers to try again
        return;
      }
      setDone({ ...r, email: co.email });
      scrollTo({ top: 0 });
    } catch (e2) {
      setErr(e2 instanceof ApiError && e2.code === 'pay_off' ? L('payNa') : errText(lang, e2));
      if (e2 instanceof ApiError && e2.code === 'pay_off') setNet((v) => ({ ...v, [co.pay]: false }));
      if (e2 instanceof ApiError && e2.code === 'no_inst') setNoInst(true);
    } finally { setBusy(false); }
  };

  const opt = (name: string, val: string, on: boolean, ic: string, b: string, s: string, onPick: () => void) => (
    <label key={val} className={`sp-opt${on ? ' on' : ''}`}>
      <input type="radio" name={name} value={val} checked={on} onChange={onPick} /><Icon name={ic} /><span><b>{b}</b><small>{s}</small></span>
    </label>
  );
  return (
    <>
      <nav className="crumbs" aria-label="breadcrumb"><a href={href(lang, '/')}>{t(lang, 'home')}</a><span>/</span><a href={href(lang, '/cart')}>{L('cart')}</a><span>/</span><b>{L('h')}</b></nav>
      <div className="sp-head">
        <div><h1><span className="ic"><Icon name="ix-box" /></span>{L('h')}</h1><p>{n} {L('items')} · {money(goods)}</p></div>
        <div className="sp-tools"><div className="sp-steps">
          <a href={href(lang, '/cart')} className="on" style={{ display: 'flex', gap: 6, alignItems: 'center', color: 'inherit', textDecoration: 'none' }}><i>✓</i>{L('cart')}</a><b />
          <span className="on"><i>2</i>{L('step2')}</span><b /><span><i>3</i>{L('step3')}</span>
        </div></div>
      </div>
      <form className="sp-cart co" noValidate data-own-check onSubmit={submit}>
        <div>
          <div className="sp-card co-s"><h3><i>1</i>{L('c1')}</h3>
            {u ? <p className="co-hint"><Icon name="user" />{L('hello')} <b>{u.fname || u.login}</b></p>
              : <p className="co-hint"><Icon name="user" />{L('have')} <a href={pageUrl(lang, 'login')}>{L('in')}</a></p>}
            <div className="co-seg">
              {(['person', 'company'] as const).map((k) => (
                <label key={k} className={co.who === k ? 'on' : undefined}><input type="radio" name="who" value={k} checked={co.who === k} onChange={() => upd({ who: k })} />{L(k === 'person' ? 'per' : 'com')}</label>
              ))}
            </div>
            <div className="co-g">
              <label className="w">{L('name')} *<input {...field('name')} autoComplete="name" required /></label>
              <label>{L('phone')} *<TelInput name="phone" value={co.phone} className={bad.has('phone') ? 'bad' : undefined} required
                onValue={(v) => { upd({ phone: v }); setBad((b) => { const n = new Set(b); n.delete('phone'); return n; }); }} /></label>
              <label>{L('email')}<input {...field('email')} type="email" autoComplete="email" /></label>
              {co.who === 'company' ? <>
                <label>{L('cname')} *<input {...field('company')} autoComplete="organization" required /></label>
                <label>{L('tax')} *<input {...field('tax')} inputMode="numeric" maxLength={8} required /></label>
              </> : null}
            </div>
          </div>

          <div className="sp-card co-s"><h3><i>2</i>{L('c2')}</h3>
            <div className="sp-opts">
              {opt('ship', 'pick', co.ship === 'pick', 'sp-store', L('pick'), `${L('pickS')} · ${L('free')}`, () => upd({ ship: 'pick' }))}
              {opt('ship', 'cour', co.ship === 'cour', 'sp-truck', L('cour'), `${L('courS')} · ${L('fee')}`, () => upd({ ship: 'cour' }))}
              {opt('ship', 'reg', co.ship === 'reg', 'sp-map', L('reg'), `${L('regS')} · ${L('fee')}`, () => upd({ ship: 'reg' }))}
            </div>
            {co.ship === 'pick' ? (
              <div className="co-store"><Icon name="pin" /><div><b>{L('store')}</b><small>{L('storeA')}</small><small>{L('storeR')}</small></div>
                <a href={pageUrl(lang, 'contacts')} target="_blank" rel="noopener" aria-label={L('store')}><Icon name="arrow" /></a></div>
            ) : (
              <>
                {adrs.length ? <div className="co-chips"><small>{L('saved')}:</small>
                  {adrs.map((a, i) => <button type="button" key={i} onClick={() => upd({ address: a.a, ...(co.ship === 'reg' ? { city: a.city } : {}) })}>{a.l}</button>)}</div> : null}
                <div className="co-g">
                  {co.ship === 'reg' ? <>
                    <label>{L('marz')} *<select {...field('region')}>{REGIONS.slice(1).map((r) => <option key={r[0]} value={r[0]}>{regionName(r[0], lang)}</option>)}</select></label>
                    <label>{L('city')} *<input {...field('city')} required /></label>
                  </> : null}
                  <label className="w">{L('adr')} *<input {...field('address')} autoComplete="street-address" required /></label>
                  {co.ship === 'cour' ? <>
                    <label>{L('date')}<select {...field('day')} value={co.day || dayVal(days[0])}>
                      {days.map((d, i) => <option key={i} value={dayVal(d)}>{i === 0 ? L('tomorrow') : dateL(lang, d).replace(/ \d{4}$/, '')}</option>)}</select></label>
                    <label>{L('time')}<select {...field('slot')}>{SLOTS.map((s) => <option key={s}>{s}</option>)}</select></label>
                  </> : null}
                </div>
              </>
            )}
          </div>

          <div className="sp-card co-s"><h3><i>3</i>{L('c3')}</h3>
            <div className="co-pay">
              {PAYS.filter((k) => (k !== 'bank' || co.who === 'company') && (!isNet(k) || !!net?.[k]) && (k !== 'cash' || cash) && (k !== 'inst' || inst)).map((k) =>
                opt('pay', k, co.pay === k, { online: 'sp-shield', idram: 'phone', cash: 'ix-wallet', card: 'card', inst: 'doc', bank: 'store' }[k], L(k), L(`${k}S` as keyof typeof T), () => upd({ pay: k })))}
            </div>
          </div>

          <div className="sp-card co-s"><h3><i>4</i>{L('c4')}</h3>
            <textarea name="comment" placeholder={L('cmt')} value={co.comment} maxLength={1000} onChange={(e) => upd({ comment: e.target.value })} />
            <label className="co-chk"><input type="checkbox" checked={co.call} onChange={(e) => upd({ call: e.target.checked })} />{L('call')}</label>
          </div>
        </div>

        <aside className="sp-card sp-side">
          <h3 style={{ display: 'flex', justifyContent: 'space-between' }}>{L('inOrder')} <a href={href(lang, '/cart')} style={{ fontSize: 13.5, color: 'var(--blue-600)' }}>{L('edit')}</a></h3>
          <div className="co-its">
            {cart.map((x) => <div key={x.id}><span className="im"><img src={x.img || '/img/placeholder/default.svg'} alt={x.t} /><i>{x.q || 1}</i></span><span className="nm">{x.t}</span><b>{qp(x) < x.p ? <><s className="lyw">{money(x.p * (x.q || 1))}</s> </> : null}{money(qp(x) * (x.q || 1))}</b></div>)}
          </div>
          <div className="sp-ln"><span>{L('goods')} ({n})</span><b>{money(goods)}</b></div>
          <StatusLine lang={lang} quote={quote} guest={!u && !loggedIn()} />
          <div className="sp-ln"><span>{L('ship')}</span><b>{co.ship === 'pick' ? L('free') : L('fee')}</b></div>
          <div className="sp-tot"><span>{L('total')}</span><b>{money(quote?.total ?? goods)}</b></div>
          <label className={`co-chk${err === L('agreeReq') && !co.agree ? ' bad' : ''}`}>
            <input type="checkbox" checked={co.agree} onChange={(e) => { upd({ agree: e.target.checked }); if (e.target.checked && err === L('agreeReq')) setErr(''); }} />
            <span>{L('agree')} <a href={pageUrl(lang, 'exchange')} target="_blank" rel="noopener">{L('terms')}</a></span>
          </label>
          <button className="sp-b p big" type="submit" disabled={busy}>{busy ? L('sending') : isNet(co.pay) ? L('payGo') : L('place')}</button>
          <small className="co-err" role="alert">{err}</small>
          <div className="sp-safe"><Icon name="sp-shield" />LED Computers · 010 502-802</div>
        </aside>
      </form>
    </>
  );
}

// ---------------------------------------------------------------- 1-click

/** Opens the 1-click modal (mounted once in the layout). `clear`: empty the cart after a successful request (cart's button). */
export function openOneClick(items: StoreItem[], clear = false) {
  dispatchEvent(new CustomEvent('led:oneclick', { detail: { items, clear } }));
}

export function OneClick({ lang }: { lang: Lang }) {
  const L = tr(lang);
  const [st, setSt] = useState<{ items: StoreItem[]; clear: boolean } | null>(null);
  const [f, setF] = useState({ name: '', phone: '', comment: '' });
  const [bad, setBad] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  useEffect(() => {
    const o = (e: Event) => {
      const d = (e as CustomEvent).detail;
      const me = user();
      setSt({ items: d.items.map((x: StoreItem) => ({ ...x, q: Math.min(x.q || 1, maxOf(x)) })), clear: !!d.clear });
      setF((v) => ({ ...v, name: v.name || me?.fname || '', phone: v.phone || me?.phone || '' }));
      setDone(''); setErr(''); setBad(false);
    };
    addEventListener('led:oneclick', o);
    return () => removeEventListener('led:oneclick', o);
  }, []);
  useEffect(() => {
    if (!st) return;
    document.body.classList.add('oc-lock');
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setSt(null); };
    addEventListener('keydown', k);
    return () => { document.body.classList.remove('oc-lock'); removeEventListener('keydown', k); };
  }, [st]);
  const quote = useQuote(st ? st.items.map((x) => ({ code: codeOf(x.id), q: x.q || 1 })) : null);
  if (!st) return null;
  const tot = quote?.total ?? st.items.reduce((s, x) => s + x.p * (x.q || 1), 0);
  const q = (i: number, d: number) => setSt((s) => s && { ...s, items: s.items.map((x, j) => (j === i ? { ...x, q: Math.max(1, Math.min(maxOf(x), (x.q || 1) + d)) } : x)) });
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!phoneOk(f.phone)) { setBad(true); setErr(L('badPhone')); return; }
    setBusy(true); setErr('');
    try {
      const r = await sendOrder({ kind: 'oneclick', lang, items: st.items.map((x) => ({ code: codeOf(x.id), q: x.q || 1 })), name: f.name, phone: f.phone, comment: f.comment });
      remember(r.number, f.phone);
      if (st.clear) set('cart', []);
      setDone(r.number);
    } catch (e2) {
      const a = stockAnswer(e2);
      if (a) setSt((s) => { const items = s ? applyStock(s.items, a) : []; return s && items.length ? { ...s, items } : s; });
      setErr(errText(lang, e2));
    } finally { setBusy(false); }
  };
  const box = (
    <div className="oc open" role="dialog" aria-modal="true" onMouseDown={(e) => { if (e.target === e.currentTarget) setSt(null); }}>
      <div className="oc-box">
        <button className="oc-x" type="button" aria-label={L('close')} onClick={() => setSt(null)}><CloseIcon /></button>
        {done ? (
          <div className="oc-ok">
            <div className="art"><Icon name="check" /></div>
            <h3>{L('ocOk')}</h3><p>{L('ocOkP')} <b>{f.phone}</b> {L('ocOkT')}</p>
            <div className="n">№ {done}</div>
            <div className="bt">
              <a href={`${href(lang, '/track-order')}?n=${done}`}>{L('tgo')}</a>
              <button type="button" className="p" onClick={() => setSt(null)}>{L('close')}</button>
            </div>
          </div>
        ) : (
          <>
            <div className="oc-hd"><h3><span className="ic"><Icon name="call" /></span>{L('ocH')}</h3><p>{L('ocP')}</p></div>
            <div className="oc-its">
              {st.items.map((x, i) => (
                <div className="oc-it" key={x.id}><img src={x.img || '/img/placeholder/default.svg'} alt={x.t} />
                  <div><span className="nm">{x.t}</span><small>{money(x.p)}</small><br />
                    <span className="oc-q"><button type="button" aria-label="−" disabled={(x.q || 1) <= 1} onClick={() => q(i, -1)}>−</button><span>{x.q || 1}</span><button type="button" aria-label="+" disabled={(x.q || 1) >= maxOf(x)} onClick={() => q(i, 1)}>+</button></span>{x.max !== undefined && (x.q || 1) >= maxOf(x) ? <span className="oc-low">{t(lang, 'lastN', { n: maxOf(x) })}</span> : null}</div>
                  <b>{money(x.p * (x.q || 1))}</b></div>
              ))}
            </div>
            <StatusLine lang={lang} quote={quote} guest={false} />
            <div className="oc-tot"><span>{L('total')}</span><b>{money(tot)}</b></div>
            <UsdNote lang={lang} amd={tot} />
            <form className="oc-f" noValidate data-own-check onSubmit={go}>
              <label>{L('ocName')}<input value={f.name} autoComplete="name" maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
              <label>{L('phone')} *<TelInput className={bad ? 'bad' : undefined} value={f.phone}
                onValue={(v) => { setF((x) => ({ ...x, phone: v })); setBad(false); }} required /></label>
              <label>{L('ocCmt')}<textarea value={f.comment} maxLength={1000} onChange={(e) => setF({ ...f, comment: e.target.value })} /></label>
              <button className="oc-go" type="submit" disabled={busy}><Icon name="call" />{busy ? L('sending') : L('ocGo')}</button>
              {err ? <span className="oc-err" role="alert">{err}</span> : null}
              <small>{L('ocAgree')} <a href={pageUrl(lang, 'exchange')} target="_blank" rel="noopener">{L('terms')}</a></small>
            </form>
          </>
        )}
      </div>
    </div>
  );
  return createPortal(box, document.body);
}

// ---------------------------------------------------------------- online payment result

type PayState = { number: string; status: string; pay: string; payStatus: string; total: number; canPay: boolean; tried: boolean;
  items: { code: number; name: string; price: number; qty: number }[] };

/**
 * /checkout/result?n=&k=: where the bank's page sends the visitor back. Waits up to ~20 s for the bank's answer while "pending".
 * From Idram without n / k (the order = the last one this browser went to pay); fail=1 = Idram said the payment was not made: no waiting.
 */
export function PayResult({ lang }: { lang: Lang }) {
  const L = tr(lang);
  const [d, setD] = useState<PayState | null>(null);
  const [state, setState] = useState<'load' | 'wait' | 'nf' | ''>('load');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [nk, setNk] = useState({ n: '', k: '', fail: false });
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const n = q.get('n') || '', k = q.get('k') || '', fail = q.get('fail') === '1';
    if (!n && !k) {
      let last: { lang?: Lang; n?: string; k?: string; at?: number } = {};
      try { last = JSON.parse(localStorage.getItem('led-pay-last') || '{}') || {}; } catch { /* */ }
      if (last.n && last.k && Date.now() - (last.at || 0) < 86400_000) { location.replace(`${resultUrl(last.lang || lang, last.n, last.k)}${fail ? '&fail=1' : ''}`); return; }
    }
    setNk({ n, k, fail });
    let tries = 0, stop = false, t: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const r = await api<PayState>(`/pay/status?n=${encodeURIComponent(n)}&k=${encodeURIComponent(k)}`);
        if (stop) return;
        setD(swapPage(r));
        if (r.payStatus === 'pending' && r.tried && !fail && ++tries < 8) { setState('wait'); t = setTimeout(load, 2500); return; }
        setState('');
        if (r.payStatus !== 'pending' && r.payStatus !== 'failed') try { sessionStorage.removeItem('led-pay'); } catch { /* */ }
      } catch { if (!stop) { setState('nf'); try { sessionStorage.removeItem('led-pay'); } catch { /* */ } } }
    };
    load();
    return () => { stop = true; clearTimeout(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const again = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      const p = await api<PayForm>('/pay/start', { method: 'POST', body: { n: nk.n, k: nk.k, browser: browserInfo() } });
      goPay(p, { lang, n: nk.n, k: nk.k });
    } catch (e) {
      setErr(e instanceof ApiError ? (e.code === 'paid' ? L('payDone') : e.code === 'pay_off' ? L('payNa') : e.code === 'too_many' ? L('many') : L('err')) : L('err'));
      setBusy(false);
    }
  };
  const crumbs = <nav className="crumbs" aria-label="breadcrumb"><a href={href(lang, '/')}>{t(lang, 'home')}</a><span>/</span><b>{L('pay')}</b></nav>;
  if (state === 'load' || (state === 'wait' && d?.payStatus === 'pending')) {
    return <>{crumbs}<div className="sp-card co-done"><div className="art pay-wait"><Icon name="clock" /></div><h1>{L('payWait')}</h1></div></>;
  }
  if (state === 'nf' || !d) {
    return <>{crumbs}<div className="sp-card co-done"><div className="art pay-bad"><Icon name="ix-alert" /></div><p>{L('payNf')}</p>
      <div className="co-btns"><a className="sp-b p" href={href(lang, '/track-order')}>{L('track')}</a><a className="sp-b" href={`tel:${PHONE}`}>010 502-802</a></div></div></>;
  }
  const ok = d.payStatus === 'paid' || d.payStatus === 'authorized', idram = d.pay === 'idram';
  const failed = d.payStatus === 'failed' || (d.payStatus === 'pending' && idram && nk.fail);
  const [ico, cls, h, p] = ok ? ['check', '', L('payOk'), '']
    : failed ? ['ix-alert', 'pay-bad', L('payFail'), L(idram ? 'payFailI' : 'payFailP')]
    : d.payStatus === 'review' ? ['clock', 'pay-wait', L('payRevH'), L(idram ? 'payRevI' : 'payRevP')]
    : d.payStatus === 'reversed' ? ['ix-ref', 'pay-wait', L('payBackH'), L('payBackP')]
    : !d.tried ? ['sp-shield', 'pay-wait', PST.pending[LI[lang]], d.canPay ? '' : L('payNa')] // the bank's page never opened
    : ['clock', 'pay-wait', L('payWaitH'), d.canPay ? L(idram ? 'payWaitI' : 'payWaitP') : L('payNa')];
  return (
    <>
      {crumbs}
      <div className="sp-card co-done">
        <div className={`art ${cls}`}><Icon name={ico} /></div>
        <h1>{h}</h1>
        <div className="co-num"><small>{L('num')}</small><b>№ {d.number}</b></div>
        {p ? <p className="pay-p">{p}</p> : null}
        {ok ? <div className="co-next"><h3>{L('next')}</h3><ol>
          <li><Icon name="call" /><span>{L('n1')}</span></li><li><Icon name="ix-box" /><span>{L('n2')}</span></li><li><Icon name="truck" /><span>{L('n3')}</span></li>
        </ol></div> : null}
        <div className="co-sum2">
          {d.items.map((x, i) => <div key={i}><span>{x.name} × {x.qty}</span><b>{money(x.price * x.qty)}</b></div>)}
          <div className="tt"><span>{L('total')}</span><b>{money(d.total)}</b></div>
        </div>
        <div className="co-btns">
          {d.canPay ? <button type="button" className="sp-b p" disabled={busy} onClick={again}>{busy ? L(idram ? 'payRedirI' : 'payRedir') : failed ? L('payAgain') : L('payNow')}</button> : null}
          <a className={`sp-b${d.canPay ? '' : ' p'}`} href={`${href(lang, '/track-order')}?n=${d.number}`}>{L('track')}</a>
          {ok ? <a className="sp-b" href={href(lang, '/catalog')}>{L('cont')}</a> : <a className="sp-b" href={`tel:${PHONE}`}>010 502-802</a>}
        </div>
        {err ? <small className="co-err" role="alert">{err}</small> : null}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- tracking

type Tracked = { number: string; status: string; orderedAt: string; updatedAt: string; kind: string; delivery: string | null; pay: string | null;
  payStatus: string | null; canPay: boolean; phone?: string | null; otherPhone?: boolean; // phone: only for the customer's own order
  day: string | null; slot: string | null; total: number; items: { code: number; name: string; price: number; qty: number }[]; history: { status: string; at: string }[] };

/** the logged-in customer's order in the list (GET /me/orders) */
type MyOrder = { number: string | null; status: string; orderedAt: string; total: number | null; contactPhone: string | null; otherPhone?: boolean };
const stCls = (s: string) => (s === 'cancelled' ? 4 : s === 'done' ? 2 : s === 'new' ? 0 : 1);
const MY_N = 5;

export function TrackOrder({ lang }: { lang: Lang }) {
  const L = tr(lang);
  const [n, setN] = useState('');
  const [ph, setPh] = useState('');
  const [mine, setMine] = useState<{ n: string; phone: string }[]>([]);
  const [o, setO] = useState<Tracked | null>(null);
  const [state, setState] = useState<'' | 'load' | 'nf' | 'err'>('');
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState(false);
  const [payErr, setPayErr] = useState('');
  const [acc, setAcc] = useState<MyOrder[]>([]); // empty for guests
  const [all, setAll] = useState(false);
  const [form, setForm] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const payNow = async () => {
    if (!o || paying) return;
    setPaying(true); setPayErr('');
    try {
      const p = await api<PayForm>('/pay/start', { method: 'POST', body: { n: o.number, phone: ph, browser: browserInfo() } });
      goPay(p, p.k ? { lang, n: o.number, k: p.k } : undefined);
    }
    catch (e) { setPayErr(e instanceof ApiError && e.code === 'paid' ? L('payDone') : e instanceof ApiError && e.code === 'pay_off' ? L('payNa') : L('err')); setPaying(false); }
  };
  /** own = an order of the logged-in customer: the session is enough, no phone */
  const find = async (num: string, phone: string, own = false) => {
    const b = new Set<string>();
    if (!/\d{4,}/.test(num)) b.add('n');
    if (!own && !phoneOk(phone)) b.add('ph');
    setBad(b);
    if (b.size) return;
    setState('load'); setO(null);
    try {
      const r = await api<Tracked>(`/orders/track?n=${encodeURIComponent(num)}&phone=${encodeURIComponent(phone)}`);
      setO(swapPage(r)); setState('');
      history.replaceState(null, '', `?n=${r.number}`);
    } catch (e) { setState(e instanceof ApiError && (e.status === 404 || e.status === 400) ? 'nf' : 'err'); }
  };
  useEffect(() => {
    let l: { n: string; phone: string }[] = [];
    try { l = JSON.parse(localStorage.getItem('led-my-orders') || '[]'); } catch { /* */ }
    setMine(l);
    const qn = new URLSearchParams(location.search).get('n') || '';
    const me = user();
    const known = l.find((x) => x.n === qn.toUpperCase());
    const phone = known?.phone || me?.phone || '';
    setN(qn); setPh(phone);
    let live = true;
    (async () => {
      let my: MyOrder[] = [];
      if (me) try { my = (await api<MyOrder[]>('/me/orders')).filter((x) => x.number); } catch { /* the session is over: number + phone still works */ }
      if (!live) return;
      setAcc(my);
      const i = my.findIndex((x) => x.number === numOf(qn));
      if (i >= MY_N) setAll(true);
      if (i >= 0) find(qn, '', true);
      else if (qn && phone) find(qn, phone);
    })();
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const numOf = (s: string) => `LED-${digits(s)}`;
  const isMine = (s: string) => acc.some((x) => x.number === numOf(s));
  const pick = async (x: MyOrder) => {
    setN(x.number!); setForm(false);
    await find(x.number!, '', true);
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const sIdx = o ? (o.status === 'cancelled' ? -1 : STEPS.indexOf(o.status)) : 0;
  const sCls = o ? stCls(o.status) : 0;
  const dl = o ? (o.kind === 'oneclick' ? L('oc') : o.delivery === 'cour' ? L('cour') : o.delivery === 'reg' ? L('reg') : L('pick')) : '';
  const payL = o?.pay && (PAYS as readonly string[]).includes(o.pay) ? `${L(o.pay as 'cash')}${o.payStatus && PST[o.payStatus] ? ` · ${PST[o.payStatus][LI[lang]]}` : ''}` : '';
  const failed = state === 'nf' || state === 'err';
  const other = mine.filter((x) => !isMine(x.n)); // orders placed in this browser that are not in the account
  const search = (
      <div className="ip-card tr-qc">
        {acc.length ? <button type="button" className={`tr-oth${form || failed ? ' on' : ''}`} aria-expanded={form || failed} onClick={() => { setState(''); setForm(!(form || failed)); }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" /></svg>{L('toth')}<svg className="chv" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="m6 9 6 6 6-6" /></svg></button> : null}
        {acc.length && !form && !failed ? null : <>
        <form className="tr-q" noValidate data-own-check onSubmit={(e) => { e.preventDefault(); find(n, ph, isMine(n)); }}>
          <label>{L('tn')}<input value={n} placeholder="LED-105001" className={bad.has('n') ? 'bad' : undefined} onChange={(e) => setN(e.target.value)} /></label>
          <label>{L('phone')}<TelInput value={ph} className={bad.has('ph') ? 'bad' : undefined} onValue={setPh} /></label>
          <button className="btn p" type="submit" disabled={state === 'load'}>{L('tgo')}</button>
        </form>
        <p className="tr-hint">{L('thint')}</p>
        {other.length ? <div className="tr-mine"><small style={{ color: 'var(--muted)', alignSelf: 'center' }}>{L('tmine')}</small>
          {other.map((x) => <button key={x.n} type="button" onClick={() => { setN(x.n); setPh(x.phone); find(x.n, x.phone); }}>{x.n}</button>)}</div> : null}
        {failed ? <div className="tr-nf"><Icon name="ix-box" /><span>{state === 'nf' ? L('tnf') : L('err')}</span></div> : null}
        </>}
      </div>
  );
  const list = acc.length ? (
      <div className="ip-card">
        <h2><span className="ic"><Icon name="ix-box" /></span>{L('toAcc')}</h2>
        <p className="tr-hint">{L('tmyP')}{acc.some((x) => x.otherPhone) ? ` ${L('tmyO')}` : ''}</p>
        <div className="tr-my">
          {(all ? acc : acc.slice(0, MY_N)).map((x) => (
            <button key={x.number} type="button" className={`tr-mo${o?.number === x.number ? ' on' : ''}`} aria-pressed={o?.number === x.number} disabled={state === 'load'} onClick={() => pick(x)}>
              {/* one row on wide screens (.ln = display:contents), two lines on phones */}
              <span className="ln"><span className="nm"><b>{x.number}</b><small>{dateL(lang, x.orderedAt)}</small></span>
                <span className={`tr-st s${stCls(x.status)}`}>{S[x.status]?.[LI[lang]] || x.status}</span></span>
              <span className="ln">{x.otherPhone ? <OrderPhone lang={lang} phone={x.contactPhone} /> : <i />}<b className="sm">{money(x.total || 0)}</b></span>
            </button>
          ))}
        </div>
        {!all && acc.length > MY_N ? <button type="button" className="tr-more" onClick={() => setAll(true)}>{L('tall')} ({acc.length})</button> : null}
      </div>
  ) : null;
  return (
    <div className="tr-app" ref={top}>
      {list ? null : search}
      {o ? (
        <div className="tr-res">
          <div className="ip-card">
            <div className="tr-top">
              <div><h2>{L('order')} № {o.number}</h2><small>{dateL(lang, o.orderedAt, true)}</small></div>
              <span className={`tr-st s${sCls}`}>{S[o.status]?.[LI[lang]] || o.status}</span>
            </div>
            {o.status !== 'cancelled' ? <>
              <div className="tr-bar"><i style={{ width: `${(Math.max(0, sIdx) / (STEPS.length - 1)) * 100}%` }} /></div>
              <div className="tr-steps" style={{ gridTemplateColumns: `repeat(${STEPS.length},minmax(0,1fr))` }}>
                {STEPS.map((s, i) => {
                  const at = o.history.find((h) => h.status === s)?.at;
                  return <div key={s} className={i < sIdx ? 'dn' : i === sIdx ? 'dn cur' : undefined}>
                    <span className="dot">{i <= sIdx ? <Icon name="check" /> : null}</span><b>{S[s][LI[lang]]}</b>{at ? <small>{dateL(lang, at)}</small> : null}</div>;
                })}
              </div>
            </> : null}
            <div className="tr-cols">
              <div>
                <h3>{L('hist')}</h3>
                <ul className="tr-log">{[...o.history].reverse().map((h, i) => <li key={i}>{S[h.status]?.[LI[lang]] || h.status}<small>{dateL(lang, h.at, true)}</small></li>)}</ul>
              </div>
              <div>
                <h3>{L('det')}</h3>
                <div className="tr-info">
                  <span>{L('dl')}</span><b>{dl}</b>
                  {o.day ? <><span>{L('when')}</span><b>{dateL(lang, o.day)}{o.slot ? `, ${o.slot}` : ''}</b></> : null}
                  {payL ? <><span>{L('pay')}</span><b>{payL}</b></> : null}
                  {o.phone ? <><span>{L('tph')}</span><b>{phoneText(o.phone)}</b>{o.otherPhone ? <small>{L('tphO')}</small> : null}</> : null}
                </div>
                {o.canPay ? <div className="tr-pay"><button type="button" className="btn p" disabled={paying} onClick={payNow}><Icon name="sp-shield" />{paying ? L('payRedir') : L('payNow')}</button>
                  {payErr ? <small className="co-err" role="alert">{payErr}</small> : null}</div> : null}
                <div className="tr-cour"><span className="av"><Icon name="call" /></span><div><b>LED Computers</b><small>010 502-802</small></div>
                  <a href={`tel:${PHONE}`} aria-label={L('callMgr')}><Icon name="call" /></a></div>
              </div>
            </div>
          </div>
          <div className="ip-card">
            {o.items.map((x, i) => <div className="tr-it" key={i}><span className="ac-noimg" style={{ width: 52, height: 52 }}><Icon name="ix-box" /></span>
              <div>{x.name}<br /><small>{x.code} · {x.qty} × {money(x.price)}</small></div><b>{money(x.price * x.qty)}</b></div>)}
            <div className="tr-tot"><span>{L('total')}</span><b>{money(o.total)}</b></div>
          </div>
        </div>
      ) : null}
      {list}
      {list ? search : null}
    </div>
  );
}
