/**
 * Languages and the site chrome texts (top bar, header, catalog popup, footer). Product data comes from the API.
 * URLs: Armenian has no prefix (/catalog/...), Russian /ru/..., English /en/... (docs/PROJECT_PLAN.md section 11).
 */
export const LANGS = ['hy', 'ru', 'en'] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = 'hy';
export const isLang = (v: unknown): v is Lang => (LANGS as readonly string[]).includes(String(v));

/** Path inside the Next.js app for a language: href('ru', '/catalog/laptops') → '/ru/catalog/laptops'. */
export const href = (lang: Lang, path: string) => (lang === DEFAULT_LANG ? path : `/${lang}${path === '/' ? '' : path}`);

/** The API sends names as [ru, hy, en]. */
export const pick = (names: string[] | undefined, lang: Lang) =>
  (names?.[{ ru: 0, hy: 1, en: 2 }[lang]] || names?.[0] || '').trim();

/** 385700 → "385 700 ֏" (non-breaking spaces, like the templates). */
export const money = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ֏`;

const T = {
  store: ['Համակարգչային խանութ Երևանում', 'Компьютерный магазин в Ереване', 'Computer store in Yerevan'],
  credit: ['Ապառիկ', 'Рассрочка', 'Installments'],
  about: ['Մեր մասին', 'О нас', 'About us'],
  help: ['Օգնություն', 'Помощь', 'Help'],
  buy: ['Ինչպես գնել', 'Как купить', 'How to buy'],
  order: ['Ինչպես պատվիրել', 'Как заказать', 'How to order'],
  track: ['Պատվերի կարգավիճակ', 'Отследить заказ', 'Track order'],
  pay: ['Ինչպես վճարել', 'Как оплатить', 'How to pay'],
  delivery: ['Առաքում', 'Доставка', 'Delivery'],
  warranty: ['Երաշխիք', 'Гарантия', 'Warranty'],
  exchange: ['Փոխանակում', 'Обмен и возврат', 'Exchange & returns'],
  contacts: ['Կոնտակտներ', 'Контакты', 'Contacts'],
  language: ['Լեզու', 'Язык', 'Language'],
  catalog: ['Կատալոգ', 'Каталог', 'Catalog'],
  catalogDesc: ['LED Computers-ի կատալոգը՝ համակարգիչներ, նոութբուքեր, համալրող սարքեր, ծայրամասային սարքեր և ցանցային սարքավորումներ Երևանում։', 'Каталог LED Computers: компьютеры, ноутбуки, комплектующие, периферия и сетевое оборудование в Ереване.', 'LED Computers catalog: computers, laptops, components, peripherals and network equipment in Yerevan.'],
  asmDesc: ['Հավաքեք համակարգիչ առկա բաղադրիչներից՝ համատեղելիության ստուգումով։ Հավաքումը և փորձարկումը՝ անվճար։', 'Соберите компьютер из комплектующих в наличии с проверкой совместимости. Сборка и тестирование — бесплатно.', 'Build a PC from in-stock parts with compatibility checks. Assembly and testing are free.'],
  search: ['Որոնել ապրանքներ, բրենդներ և մոդելներ…', 'Поиск товаров, брендов и моделей…', 'Search products, brands and models…'],
  find: ['Որոնել', 'Найти', 'Search'],
  account: ['Անձնական էջ', 'Кабинет', 'Account'],
  compare: ['Համեմատել', 'Сравнение', 'Compare'],
  favorites: ['Ընտրյալներ', 'Избранное', 'Wishlist'],
  cart: ['Զամբյուղ', 'Корзина', 'Cart'],
  allProducts: ['Բոլոր ապրանքները →', 'Все товары →', 'All products →'],
  subcats: ['ենթաբաժին', 'подкатегорий', 'subcategories'],
  offer: ['Առաջարկ', 'Предложение', 'Offer'],
  mpoSale: ['Զեղչ', 'Скидка', 'Discount'], mpoNew: ['Նորույթ', 'Новинка', 'New'],
  view: ['Դիտել', 'Смотреть', 'View'],
  popular: ['Հանրաճանաչ', 'Популярное', 'Popular'],
  brands: ['Բրենդներ', 'Бренды', 'Brands'],
  close: ['Փակել', 'Закрыть', 'Close'],
  call: ['Զանգահարել', 'Позвонить', 'Call us'],
  contact: ['Կապվել', 'Связаться', 'Contact'],
  news: ['Առաջինն իմացեք ակցիաների և զեղչերի մասին', 'Узнавайте об акциях и скидках первыми', 'Be first to hear about deals and discounts'],
  email: ['Ձեր e‑mail‑ը', 'Ваш e‑mail', 'Your e‑mail'],
  subscribe: ['Բաժանորդագրվել', 'Подписаться', 'Subscribe'],
  tagline: ['Համակարգչային տեխնիկա և սարքավորումներ տան, գրասենյակի և բիզնեսի համար Հայաստանում։',
    'Компьютерная техника и оборудование для дома, офиса и бизнеса в Армении.', 'Computers and hardware for home, office and business in Armenia.'],
  customers: ['Գնորդներին', 'Покупателям', 'Customers'],
  deliveryPay: ['Առաքում և վճարում', 'Доставка и оплата', 'Delivery & payment'],
  warrantyRet: ['Երաշխիք և վերադարձ', 'Гарантия и возврат', 'Warranty & returns'],
  contactsH: ['Կապ', 'Контакты', 'Contacts'],
  address: ['Երևան, Կիևյան փ. 11‑34', 'Ереван, ул. Киевяна 11‑34', '11‑34 Kievyan St, Yerevan'],
  hours: ['Երկ–Ուրբ 10:30–19:30, Շբթ 11:00–16:00', 'Пн–Пт 10:30–19:30, Сб 11:00–16:00', 'Mon–Fri 10:30–19:30, Sat 11:00–16:00'],
  legal: ['© 2026 LED Computers։ Բոլոր գները ներառում են ԱԱՀ։', '© 2026 LED Computers. Все цены указаны с НДС.', '© 2026 LED Computers. All prices include VAT.'],
  madeBy: ['Կայքը ստեղծել է', 'Разработка сайта', 'Website by'],
  home: ['Գլխավոր', 'Главная', 'Home'],
  products: ['ապրանք', 'товаров', 'products'],
  inStock: ['առկա է', 'в наличии', 'in stock'],
  notFound: ['Էջը չի գտնվել', 'Страница не найдена', 'Page not found'],
  notFoundText: ['Հնարավոր է՝ հղումը հնացել է։ Փորձեք կատալոգից։', 'Возможно, ссылка устарела. Попробуйте найти в каталоге.',
    'The link may be out of date. Try the catalog.'],
  categories: ['Բաժիններ', 'Категории', 'Categories'],
  filters: ['Ֆիլտրեր', 'Фильтры', 'Filters'],
  reset: ['Մաքրել', 'Сбросить', 'Reset'],
  saleOnly: ['Զեղչեր և հատուկ գներ', 'Скидки и спеццены', 'Discounts and special prices'],
  saleH: ['Ակցիաներ', 'Акции', 'Special offers'],
  saleN: ['{n} {w} զեղչով', '{n} {w} со скидкой', '{n} {w} on sale'],
  saleLead: ['Ապրանքներ, որոնք հիմա սովորականից էժան են', 'Товары, которые сейчас дешевле обычной цены', 'Products that cost less than usual right now'],
  saleNone: ['Հիմա ակցիաներ չկան։ Նայեք կատալոգը՝ այնտեղ ամբողջ տեսականին է։', 'Сейчас акций нет. Загляните в каталог: там весь ассортимент.', 'There are no special offers right now. The catalog has everything we sell.'],
  youSave: ['Խնայում եք', 'Выгода', 'You save'],
  dealDay: ['Օրվա ապրանք', 'Товар дня', 'Deal of the day'],
  specialPrice: ['Հատուկ գին', 'Специальная цена', 'Special price'],
  price: ['Գին, ֏', 'Цена, ֏', 'Price, ֏'],
  priceFrom: ['սկսած', 'от', 'from'],
  priceTo: ['մինչև', 'до', 'to'],
  apply: ['Կիրառել', 'Применить', 'Apply'],
  brandsH: ['Բրենդներ', 'Бренды', 'Brands'],
  brandsP: ['Աշխարհի արտադրողների տեխնիկա, որն առկա է LED Computers-ում։', 'Техника мировых производителей, которая есть в наличии в LED Computers.', 'Products from the world’s makers in stock at LED Computers.'],
  brandFind: ['Գտնել բրենդ', 'Найти бренд', 'Find a brand'],
  allL: ['Բոլորը', 'Все', 'All'],
  brCountry: ['Երկիր', 'Страна', 'Country'], brSince: ['Հիմնադրվել է', 'Основан', 'Founded'],
  brInStock: ['Առկա է', 'В наличии', 'In stock'], brCats: ['Կատեգորիա', 'Категорий', 'Categories'],
  brOther: ['Այլ բրենդներ', 'Другие бренды', 'Other brands'],
  brLead: ['{b}-ի {n} ապրանք առկա է LED Computers-ում՝ առաքումով ամբողջ Հայաստանում։', '{n} товаров {b} в наличии в LED Computers — с доставкой по всей Армении.', '{n} {b} products in stock at LED Computers, with delivery across Armenia.'],
  brTitle: ['{b} — գնել Երևանում', '{b} — купить в Ереване', '{b} — buy in Yerevan'],
  brand: ['Բրենդ', 'Бренд', 'Brand'],
  sortBy: ['Դասավորել՝', 'Сортировка:', 'Sort:'],
  sortDefault: ['Առաջարկվող', 'Рекомендуемые', 'Recommended'],
  sortCheap: ['Նախ՝ էժան', 'Сначала дешевле', 'Price: low to high'],
  sortExpensive: ['Նախ՝ թանկ', 'Сначала дороже', 'Price: high to low'],
  sortNew: ['Նորույթներ', 'Новинки', 'Newest'],
  sortName: ['Ըստ անվանման', 'По названию', 'By name'],
  show: ['Ցույց տալ', 'Показать', 'Show'],
  compareBtn: ['Համեմատել', 'Сравнить', 'Compare'],
  details: ['Մանրամասն', 'Подробнее', 'Details'],
  inStockLong: ['Առկա է', 'В наличии', 'In stock'],
  lastN: ['Մնացել է {n} հատ', 'Осталось {n} шт.', 'Only {n} left'],
  empty: ['Այս ֆիլտրերով ապրանքներ չկան', 'По этим фильтрам товаров нет', 'No products match these filters'],
  emptyCat: ['Այս բաժնում դեռ առկա ապրանքներ չկան', 'В этом разделе пока нет товаров в наличии', 'No products in stock in this category yet'],
  addedCart: ['Ավելացվեց զամբյուղ', 'Добавлено в корзину', 'Added to cart'],
  go: ['Անցնել', 'Перейти', 'View'],
  favOn: ['Ավելացվեց ընտրյալներում', 'Добавлено в избранное', 'Saved to wishlist'],
  favOff: ['Հեռացվեց ընտրյալներից', 'Убрано из избранного', 'Removed from wishlist'],
  cmpOn: ['Ավելացվեց համեմատման', 'Добавлено к сравнению', 'Added to compare'],
  cmpOff: ['Հեռացվեց համեմատումից', 'Убрано из сравнения', 'Removed from compare'],
  inCompare: ['Համեմատման մեջ՝', 'В сравнении:', 'In compare:'],
  pageN: ['էջ {n}', 'страница {n}', 'page {n}'],
  buyIn: ['գնել Երևանում', 'купить в Ереване', 'buy in Yerevan'],
  catDesc: ['{name} LED Computers-ում՝ {n} ապրանք առկա է։ Պաշտոնական երաշխիք, առաքում ամբողջ Հայաստանում, ապառիկ։',
    '{name} в LED Computers: {n} товаров в наличии. Официальная гарантия, доставка по Армении, рассрочка.',
    '{name} at LED Computers: {n} products in stock. Official warranty, delivery across Armenia, installments.'],
  spScreen: ['Էկրան', 'Экран', 'Screen'],
  spCpu: ['Պրոցեսոր', 'Процессор', 'Processor'],
  spRam: ['Հիշողություն', 'Память', 'Memory'],
  spDisk: ['Կուտակիչ', 'Накопитель', 'Storage'],
  spGpu: ['Վիդեոքարտ', 'Видеокарта', 'Graphics'],
  spOs: ['ՕՀ', 'ОС', 'OS'],
  spSocket: ['Սոկետ', 'Сокет', 'Socket'],
  spOther: ['Բնութագիր', 'Характеристика', 'Feature'],
  spBrand: ['Բրենդ', 'Бренд', 'Brand'],
  spCode: ['Կոդ', 'Код', 'Code'],
  addCart: ['Ավելացնել զամբյուղ', 'В корзину', 'Add to cart'],
  oneClick: ['Գնել 1 քայլով', 'Купить в 1 клик', 'Buy in 1 click'],
  callOrder: ['Պատվիրել զանգով', 'Заказать по телефону', 'Order by phone'],
  toFav: ['Ընտրյալներ', 'В избранное', 'Wishlist'],
  inStockN: ['· {n} հատ պահեստում', '· {n} шт. на складе', '· {n} pcs in stock'],
  pkDelivery: ['Առաքում', 'Доставка', 'Delivery'],
  pkDeliveryT: ['Երևանում և ամբողջ Հայաստանում', 'По Еревану и всей Армении', 'In Yerevan and across Armenia'],
  pkPickup: ['Վերցնել խանութից', 'Самовывоз', 'Pick-up'],
  pkPickupT: ['Կիևյան 11‑34, Երկ–Ուրբ 10:30–19:30, Շբթ 11:00–16:00', 'Киевяна 11‑34, Пн–Пт 10:30–19:30, Сб 11:00–16:00', '11‑34 Kievyan St, Mon–Fri 10:30–19:30, Sat 11:00–16:00'],
  pkWarranty: ['Պաշտոնական երաշխիք', 'Официальная гарантия', 'Official warranty'],
  pkWarrantyT: ['Արտադրողի երաշխիք', 'Гарантия производителя', 'Manufacturer warranty'],
  noWarranty: ['Առանց երաշխիքի', 'Без гарантии', 'Without warranty'],
  pkPay: ['Վճարում', 'Оплата', 'Payment'],
  pkPayNoCash: ['Քարտ, Idram, անկանխիկ', 'Карта, Idram, безнал', 'Card, Idram, bank transfer'],
  pkPayT: ['Կանխիկ, քարտ, Idram, անկանխիկ', 'Наличные, карта, Idram, безнал', 'Cash, card, Idram, bank transfer'],
  pkPayInst: [', ապառիկ', ', рассрочка', ', installments'],
  specsH: ['Բնութագրեր', 'Характеристики', 'Specifications'],
  descH: ['Նկարագրություն', 'Описание', 'Description'],
  similarH: ['Նմանատիպ ապրանքներ', 'Похожие товары', 'Similar products'],
  allSimilar: ['Ամբողջ բաժինը →', 'Весь раздел →', 'Whole category →'],
  spBarcode: ['Մոդելի կոդ', 'Артикул', 'Part number'],
  spWeight: ['Քաշ', 'Вес', 'Weight'],
  spUnit: ['Միավոր', 'Единица', 'Unit'],
  prodDesc: ['{name}՝ {price}, առկա է LED Computers-ում։ Պաշտոնական երաշխիք, առաքում Հայաստանում, ապառիկ։',
    '{name} — {price}, в наличии в LED Computers. Официальная гарантия, доставка по Армении, рассрочка.',
    '{name} — {price}, in stock at LED Computers. Official warranty, delivery across Armenia, installments.'],
  yes: ['Այո', 'Да', 'Yes'],
  no: ['Ոչ', 'Нет', 'No'],
  noOs: ['Առանց ՕՀ', 'Без ОС', 'No OS'],
  integrated: ['Ներկառուցված', 'Встроенная', 'Integrated'],
  more: ['Ավելին', 'Ещё', 'More'],
  less: ['Թաքցնել', 'Свернуть', 'Less'],
  gMain: ['Հիմնական', 'Основные', 'General'],
  gCpu: ['Պրոցեսոր', 'Процессор', 'Processor'],
  gDisplay: ['Էկրան', 'Экран', 'Display'],
  gMemory: ['Հիշողություն և կուտակիչ', 'Память и накопитель', 'Memory and storage'],
  gGraphics: ['Գրաֆիկա', 'Графика', 'Graphics'],
  gPorts: ['Կապ և միակցիչներ', 'Связь и разъёмы', 'Connectivity'],
  gPower: ['Սնուցում', 'Питание', 'Power'],
  gBody: ['Իրան և այլն', 'Корпус и прочее', 'Body and other'],
  recent: ['Վերջին որոնումներ', 'Недавние запросы', 'Recent searches'],
  clear: ['Մաքրել', 'Очистить', 'Clear'],
  didYouMean: ['Գուցե նկատի ունեիք՝', 'Возможно, вы имели в виду', 'Did you mean'],
  productsH: ['Ապրանքներ', 'Товары', 'Products'],
  allResults: ['Բոլոր արդյունքները ({n})', 'Все результаты ({n})', 'All results ({n})'],
  nothingFound: ['Ոչինչ չի գտնվել', 'Ничего не найдено', 'Nothing found'],
  searchH: ['Որոնում', 'Поиск', 'Search'],
  searchFor: ['«{q}»', '«{q}»', '“{q}”'],
  searchEmptyQ: ['Մուտքագրեք ապրանքի, բրենդի կամ մոդելի անունը', 'Введите название товара, бренда или модели', 'Type a product, brand or model'],
  searchNone: ['«{q}» հարցմամբ ոչինչ չի գտնվել։ Ստուգեք ուղղագրությունը կամ փորձեք ավելի կարճ հարցում։',
    'По запросу «{q}» ничего не найдено. Проверьте написание или попробуйте запрос короче.',
    'Nothing found for “{q}”. Check the spelling or try a shorter query.'],
  showingFix: ['Ցուցադրվում են «{fix}» արդյունքները', 'Показаны результаты по запросу «{fix}»', 'Showing results for “{fix}”'],
  allCats: ['Բոլորը', 'Все', 'All'],
  goneItems: ['{n} ապրանք այլևս առկա չէ և հեռացվեց', '{n} товар(ов) больше нет в наличии — убраны', '{n} item(s) are no longer available and were removed'],
  lessItems: ['Որոշ ապրանքներից ավելի քիչ է մնացել․ քանակը նվազեցվել է', 'Некоторых товаров осталось меньше: количество уменьшено', 'Fewer pieces are left of some products: the quantity was reduced'],
  allInCart: ['Առկա է ընդամենը {n} հատ․ բոլորն արդեն զամբյուղում են', 'В наличии всего {n} шт. — все уже в корзине', 'Only {n} in stock: all of them are in your cart'],
  partsLess: ['Որոշ մասեր արդեն զամբյուղում են․ ավելին առկա չէ', 'Некоторые детали уже в корзине: больше штук нет в наличии', 'Some parts are already in your cart: no more pieces in stock'],
  priceChanged: ['Որոշ գներ թարմացվել են', 'Некоторые цены обновились', 'Some prices were updated'],
  cartH: ['Զամբյուղ', 'Корзина', 'Cart'],
  favH: ['Ընտրյալներ', 'Избранное', 'Wishlist'],
  cmpH: ['Համեմատում', 'Сравнение', 'Compare'],
  itemsN: ['{n} ապրանք', '{n} товара', '{n} items'],
  step2: ['Ձևակերպում', 'Оформление', 'Checkout'],
  step3: ['Պատրաստ է', 'Готово', 'Done'],
  inFav: ['Ընտրյալներում է', 'В избранном', 'Saved'],
  del: ['Ջնջել', 'Удалить', 'Remove'],
  each: ['հատը', 'за шт.', 'each'],
  dl: ['Ստանալու եղանակը', 'Способ получения', 'Delivery'],
  shipPick: ['Վերցնել խանութից', 'Самовывоз', 'Pick-up'],
  shipPickS: ['Կիևյան 11‑34, Երկ–Ուրբ 10:30–19:30, Շբթ 11:00–16:00', 'Киевяна 11‑34, Пн–Пт 10:30–19:30, Сб 11:00–16:00', '11‑34 Kievyan St, Mon–Fri 10:30–19:30, Sat 11:00–16:00'],
  shipCour: ['Առաքիչ Երևանում', 'Курьер по Еревану', 'Courier, Yerevan'],
  shipCourS: ['Համաձայնեցված օրը', 'В согласованный день', 'On the agreed day'],
  shipReg: ['Ամբողջ Հայաստանով', 'По Армении', 'Across Armenia'],
  shipRegS: ['1–3 օր', '1–3 дня', '1–3 days'],
  shipNote: ['Առաքման արժեքը կհաստատի մենեջերը', 'Стоимость доставки подтвердит менеджер', 'The manager confirms the delivery cost'],
  sumH: ['Ձեր պատվերը', 'Ваш заказ', 'Your order'],
  goodsN: ['Ապրանքներ ({n})', 'Товары ({n})', 'Items ({n})'],
  shipH: ['Առաքում', 'Доставка', 'Delivery'],
  byManager: ['ըստ սակագնի', 'по тарифу', 'by tariff'],
  total: ['Ընդամենը', 'Итого', 'Total'],
  checkout: ['Ձևակերպել պատվերը', 'Оформить заказ', 'Checkout'],
  safe: ['Պաշտոնական երաշխիք և անվտանգ վճարում', 'Официальная гарантия и безопасная оплата', 'Official warranty, secure payment'],
  removed: ['Ապրանքը հեռացվեց', 'Товар удалён', 'Item removed'],
  undo: ['Վերադարձնել', 'Вернуть', 'Undo'],
  emptyCart: ['Զամբյուղը դեռ դատարկ է', 'Корзина пока пуста', 'Your cart is empty'],
  emptyCartP: ['Նայեք կատալոգը․ ապրանքներ՝ երաշխիքով և առաքմամբ ամբողջ Հայաստանում։', 'Загляните в каталог — товары с гарантией и доставкой по Армении.', 'Browse the catalogue — products with warranty and delivery across Armenia.'],
  toCat: ['Անցնել կատալոգ', 'Перейти в каталог', 'Go to catalogue'],
  allCart: ['Բոլորը զամբյուղ', 'Всё в корзину', 'Add all to cart'],
  sAdded: ['Վերջինները', 'Недавние', 'Recent'],
  sCheap: ['Էժան', 'Дешевле', 'Cheapest'],
  sExp: ['Թանկ', 'Дороже', 'Priciest'],
  addedAll: ['Բոլոր ապրանքները զամբյուղում են', 'Все товары в корзине', 'All items added to cart'],
  inCart: ['Զամբյուղում է', 'В корзине', 'In cart'],
  emptyFav: ['Այստեղ կլինեն ձեր սիրելի ապրանքները', 'Здесь будут ваши любимые товары', 'Your favourites will live here'],
  emptyFavP: ['Սեղմեք ♡ ապրանքի քարտի վրա՝ այն պահելու համար։', 'Нажмите ♡ на карточке товара, чтобы сохранить его.', 'Tap ♡ on any product card to save it for later.'],
  favTotal: ['ընդհանուր {sum}', 'на сумму {sum}', 'worth {sum}'],
  onlyDiff: ['Միայն տարբերությունները', 'Только различия', 'Differences only'],
  addP: ['Ավելացնել ապրանք', 'Добавить товар', 'Add product'],
  bestV: ['լավագույն գինը', 'лучшая цена', 'best price'],
  diffL: ['տարբերվող տողերը ընդգծված են', 'строки с различиями подсвечены', 'rows that differ are tinted'],
  emptyCmp: ['Համեմատելու բան դեռ չկա', 'Сравнивать пока нечего', 'Nothing to compare yet'],
  emptyCmpP: ['Ավելացրեք մինչև 4 ապրանք «Համեմատել» կոճակով։', 'Добавьте до 4 товаров кнопкой «Сравнить» на карточке.', 'Add up to 4 products with the “Compare” button.'],
  cleared: ['Համեմատումը մաքրվեց', 'Сравнение очищено', 'Compare list cleared'],
  priceH: ['Գին', 'Цена', 'Price'],
  free: ['Անվճար', 'Бесплатно', 'Free'],
  alsoLike: ['Կարող է հետաքրքրել', 'Вам может понравиться', 'You may also like'],
  heroH1: ['Տեխնիկա, որն աշխատում է ձեզ համար', 'Техника, которая работает на вас', 'Tech that works for you'],
  heroEyebrow: ['LED-ի ընտրությունը', 'Выбор LED', 'LED picks'],
  cfgSmall: ['Համակարգչի կոնֆիգուրատոր', 'Конфигуратор ПК', 'PC configurator'],
  cfgH: ['Իդեալական հավաքում ձեր խնդիրների համար', 'Идеальная сборка под ваши задачи', 'The perfect build for your needs'],
  cfgA: ['Ընտրել մասերը', 'Подобрать комплектующие', 'Choose components'],
  gmH: ['Խաղային համակարգիչներ և պարագաներ', 'Игровые компьютеры и периферия', 'Gaming PCs & gear'],
  gmGo: ['Խաղալ առավելագույնով', 'Играть на максимум', 'Play at max'],
  qkNew: ['Նորույթներ', 'Новинки', 'New'],
  qkNewS: ['Նոր ստացված ապրանքներ', 'Свежие поступления', 'Fresh arrivals'],
  stInStock: ['ապրանք առկա է', 'товаров в наличии', 'products in stock'],
  stBrands: ['բրենդ', 'брендов', 'brands'],
  stCats: ['բաժին', 'разделов', 'categories'],
  tDelivery: ['Առաքում ամբողջ Հայաստանում', 'Доставка по Армении', 'Delivery across Armenia'],
  tDeliveryS: ['Երևանում և մարզերում', 'По Еревану и в регионы', 'Yerevan and the regions'],
  tCredit: ['Վարկ և ապառիկ', 'Кредит и рассрочка', 'Credit & installments'],
  tCreditS: ['Միայն անձնագիր և սոցիալական քարտ', 'Только паспорт и соц. карта', 'Just a passport and social card'],
  tWarranty: ['Պաշտոնական երաշխիք', 'Официальная гарантия', 'Official warranty'],
  tWarrantyS: ['Սպասարկման կենտրոն Երևանում', 'Сервисный центр в Ереване', 'Service centre in Yerevan'],
  tShow: ['Ցուցասրահ՝ Կիևյան 11', 'Шоурум на Киевяна 11', 'Showroom at 11 Kievyan St'],
  tShowS: ['Տեսեք տեխնիկան իրականում', 'Посмотрите технику вживую', 'See the hardware in person'],
  bestH: ['Հանրաճանաչ ապրանքներ', 'Популярные товары', 'Popular products'],
  allIn: ['Ամբողջ բաժինը →', 'Весь раздел →', 'Whole section →'],
  bEyebrow: ['Կոնֆիգուրատոր', 'Конфигуратор', 'Configurator'],
  bH: ['Հավաքեք ձեր համակարգիչը', 'Соберите свой ПК', 'Build your PC'],
  bP: ['Ընտրեք մասերը՝ մենք կստուգենք համատեղելիությունը, կհավաքենք և կփորձարկենք համակարգիչը։', 'Выберите комплектующие — мы проверим совместимость, соберём и протестируем компьютер.', 'Pick your parts — we check compatibility, assemble and test the PC.'],
  b1: ['Հավաքում և թեստ՝ անվճար', 'Сборка и тест бесплатно', 'Free assembly and testing'],
  b2: ['Երաշխիք ամբողջ հավաքմանը', 'Гарантия на всю сборку', 'Warranty on the whole build'],
  b3: ['Պատրաստի համակարգչի առաքում', 'Доставка готового ПК', 'Delivery of the finished PC'],
  bGo: ['Բացել կոնֆիգուրատորը', 'Открыть конфигуратор', 'Open configurator'],
  crEyebrow: ['Վարկ և ապառիկ', 'Кредит и рассрочка', 'Credit & installments'],
  crH: ['Գնեք հիմա՝ վճարեք մաս‑մաս', 'Покупайте сейчас — платите частями', 'Buy now, pay in parts'],
  cr1: ['Ձևակերպում 15 րոպեում՝ հենց խանութում', 'Оформление за 15 минут прямо в магазине', 'Approved in 15 minutes, right in store'],
  cr2: ['Անհրաժեշտ է միայն անձնագիր և սոցիալական քարտ', 'Нужны только паспорт и соц. карта', 'Only a passport and social card needed'],
  cr3: ['Ժամկետը՝ մինչև {n} ամիս', 'Срок до {n} мес.', 'Up to {n} months'],
  moFrom: ['ամսական {sum}-ից', 'от {sum}/мес.', 'from {sum}/month'],
  usdNote: ['Վճարումը կատարվում է միայն դրամով՝ {sum}', 'Оплата только в драмах: {sum}', 'Payment is in Armenian drams only: {sum}'],
  usdNoteS: ['Վճարումը՝ միայն դրամով', 'Оплата только в драмах', 'Payment in drams only'],
  moTip: ['Ապառիկը ձևակերպվում է տեղում՝ միայն անձնագրով և սոցիալական քարտով։', 'Кредит оформляется на месте, нужны только паспорт и социальная карта.', 'Arranged in store; only a passport and a social card are needed.'],
  moCalc: ['Մոտավոր հաշվարկ {n} ամսվա համար։ Ճշգրիտ պայմանները տրամադրում է բանկը։', 'Примерный расчёт на {n} мес. Точные условия даёт банк.', 'Estimate for {n} months. The bank gives the exact terms.'],
  crF3: ['Ժամկետ', 'Срок', 'Term'],
  crCost: ['Գնման արժեքը', 'Стоимость покупки', 'Purchase price'],
  crPay: ['Ամսական վճար', 'Платёж', 'Monthly'],
  crMo: ['ամիս', 'мес.', 'mo.'],
  crGo: ['Իմանալ պայմանները', 'Узнать условия', 'See terms'],
  bzEyebrow: ['Կորպորատիվ հաճախորդներին', 'Корпоративным клиентам', 'For corporate clients'],
  bzH: ['Սարքավորումներ գրասենյակի և բիզնեսի համար', 'Оборудование для офиса и бизнеса', 'Hardware for office and business'],
  bzP: ['Մատակարարումներ ընկերությունների, պետական հաստատությունների և դիլերների համար՝ համակարգիչներ, սերվերներ և ցանցային սարքավորումներ։', 'Поставки для компаний, госучреждений и дилеров: компьютеры, серверы и сетевое оборудование.', 'Supply for companies, public institutions and dealers: computers, servers and networking hardware.'],
  bzGo: ['Ստանալ առևտրային առաջարկ', 'Запросить коммерческое предложение', 'Request a quote'],
  bz1: ['Անկանխիկ վճարում', 'Безналичный расчёт', 'Bank transfer'],
  bz1s: ['Հաշիվ‑ապրանքագիր ԱԱՀ‑ով', 'Счёт‑фактура с НДС', 'VAT invoice'],
  bz2: ['Անձնական մենեջեր', 'Персональный менеджер', 'Personal manager'],
  bz2s: ['Ընտրություն և սպեցիֆիկացիա', 'Подбор и спецификация', 'Selection & specs'],
  bz3: ['Սերվերներ և պահոցներ', 'Серверы и СХД', 'Servers & storage'],
  bz3s: ['Մատակարարում պատվերով', 'Поставка под заказ', 'Supply to order'],
  bz4: ['Դիլերային ծրագիր', 'Дилерская программа', 'Dealer programme'],
  bz4s: ['Հատուկ գներ', 'Специальные цены', 'Special prices'],
  homeTitle: ['LED Computers — համակարգչային խանութ Երևանում', 'LED Computers — компьютерный магазин в Ереване', 'LED Computers — computer store in Yerevan'],
  homeDesc: ['Նոութբուքեր, համակարգիչներ, համալրող սարքեր և պարագաներ Երևանում՝ {n} ապրանք առկա է։ Պաշտոնական երաշխիք, առաքում ամբողջ Հայաստանում, ապառիկ։',
    'Ноутбуки, компьютеры, комплектующие и периферия в Ереване: {n} товаров в наличии. Официальная гарантия, доставка по Армении, рассрочка.',
    'Laptops, PCs, components and peripherals in Yerevan: {n} products in stock. Official warranty, delivery across Armenia, installments.'],
} satisfies Record<string, [string, string, string]>;

export type TKey = keyof typeof T;
const IDX: Record<Lang, number> = { hy: 0, ru: 1, en: 2 };
/** contacts.ts patches texts that name the phone / address / hours (admin "Контакты") */
let over: ((lang: Lang, key: string, s: string) => string) | null = null;
export const setTextOverride = (f: typeof over) => { over = f; };
export const t = (lang: Lang, key: TKey, vars?: Record<string, string | number>) => {
  const s = over ? over(lang, key, T[key][IDX[lang]]) : T[key][IDX[lang]];
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : s;
};

/** Spec value as shown: the API sends yes/no/integrated tokens and language-neutral values (backend/src/specs.ts). */
/** Colour values come from the name in English (specs.ts COLORS): [ru, hy]. */
const COLOR_NAMES: Record<string, [string, string]> = {
  Black: ['Чёрный', 'Սև'], White: ['Белый', 'Սպիտակ'], Silver: ['Серебристый', 'Արծաթագույն'], Gray: ['Серый', 'Մոխրագույն'],
  Blue: ['Синий', 'Կապույտ'], Red: ['Красный', 'Կարմիր'], Green: ['Зелёный', 'Կանաչ'], Pink: ['Розовый', 'Վարդագույն'],
  Gold: ['Золотистый', 'Ոսկեգույն'], Purple: ['Фиолетовый', 'Մանուշակագույն'], Yellow: ['Жёлтый', 'Դեղին'],
  Orange: ['Оранжевый', 'Նարնջագույն'], Graphite: ['Графитовый', 'Գրաֆիտագույն'], Beige: ['Бежевый', 'Բեժ'],
  Brown: ['Коричневый', 'Շագանակագույն'], Rose: ['Розовый', 'Վարդագույն'], Multicolor: ['Разноцветный', 'Բազմագույն'], Transparent: ['Прозрачный', 'Թափանցիկ'],
};

/** Words for the neutral tokens of some keys (backend specs.ts): key → token → [hy, ru, en]. */
const TOKENS: Record<string, Record<string, [string, string, string]>> = {
  gaming: { gaming: ['Խաղային', 'Игровой', 'Gaming'], regular: ['Սովորական', 'Обычный', 'Regular'] },
  wireless: { yes: ['Անլար', 'Без провода', 'Wireless'], no: ['Լարով', 'С проводом', 'Wired'] },
  mic: { yes: ['Խոսափողով', 'С микрофоном', 'With microphone'], no: ['Առանց խոսափողի', 'Без микрофона', 'Without microphone'] },
  power_src: { usb: ['USB-ից', 'От USB', 'USB'], battery: ['Մարտկոցից', 'От аккумуляторов', 'Battery'], mains: ['Էլ. ցանցից', 'От эл. сети', 'Mains'] },
  cool_type: { air: ['Ակտիվ', 'Активное', 'Active (air)'], water: ['Ջրային', 'Водяное', 'Liquid'], passive: ['Պասիվ', 'Пассивное', 'Passive'] },
  cooler_for: { cpu: ['Պրոցեսորի համար', 'Для процессора', 'For CPU'], case: ['Իրանի համար', 'Для корпуса', 'For case'], gpu: ['Վիդեոքարտի համար', 'Для видеокарты', 'For graphics card'], chipset: ['Չիպսեթի համար', 'Для чипсета', 'For chipset'] },
  bag_type: { backpack: ['Ուսապարկ', 'Рюкзак', 'Backpack'], sleeve: ['Պատյան', 'Чехол', 'Sleeve'], bag: ['Պայուսակ', 'Сумка', 'Bag'], camera: ['Ֆոտո-տեսախցիկի համար', 'Для фото-видеокамер', 'For cameras'] },
  printer_type: { laserbw: ['Լազերային սև-սպիտակ', 'Лазерный Ч/Б', 'Mono laser'], laserc: ['Լազերային գունավոր', 'Лазерный цветной', 'Colour laser'], laser3: ['Լազերային 3-ը 1-ում', 'Лазерный 3-в-1', 'Laser 3-in-1'], laser4: ['Լազերային 4-ը 1-ում', 'Лазерный 4-в-1', 'Laser 4-in-1'], laserc3: ['Լազերային գունավոր 3-ը 1-ում', 'Лазерный цветной 3-в-1', 'Colour laser 3-in-1'], ink: ['Շիթային գունավոր', 'Струйный цветной', 'Colour inkjet'], ink3: ['Շիթային 3-ը 1-ում', 'Струйный 3-в-1', 'Inkjet 3-in-1'] },
  router_type: { router: ['Ռոութեր', 'Роутер', 'Router'], ap: ['Մուտքի կետ', 'Точка доступа', 'Access point'] },
  gpu_type: { discrete: ['Առանձին', 'Отдельная', 'Dedicated'] },
  material: { fabric: ['Գործվածք', 'Ткань', 'Fabric'], nylon: ['Նեյլոն', 'Нейлон', 'Nylon'], leatherette: ['Արհեստական կաշի', 'Заменитель кожи', 'Leatherette'], polyester: ['Պոլիեսթեր', 'Полиэстер', 'Polyester'] },
  switch_type: { desktop: ['Սեղանի', 'Настольный', 'Desktop'], kvm: ['KVM', 'KVM', 'KVM'], rack: ['Rackmount', 'Rackmount', 'Rackmount'] },
  placement: { internal: ['Ներքին', 'Внутренний', 'Internal'], external: ['Արտաքին', 'Внешний', 'External'] },
};

export function specValue(lang: Lang, k: string, v: string) {
  const tok = TOKENS[k]?.[v];
  if (tok) return tok[IDX[lang]];
  if (v.startsWith('>')) return `${['Ավելի քան', 'Более', 'Over'][IDX[lang]]} ${v.slice(1)}`;
  if (/^<\d/.test(v)) return `${['Մինչև', 'До', 'Under'][IDX[lang]]} ${v.slice(1)}`;
  if (v === 'yes') return t(lang, 'yes');
  if (v === 'no') return t(lang, k === 'os' ? 'noOs' : 'no');
  if (v === 'integrated') return t(lang, 'integrated');
  if (k === 'color' && lang !== 'en') {
    const c = COLOR_NAMES[v];
    if (c) return lang === 'ru' ? c[0] : c[1];
  }
  return v;
}


/** HY / EN pages: product `name` ← `nameHy` (Access Марка2) / `nameEn` (AI translation), sent by the API, everywhere in an API answer.
 *  The Russian original stays in `nameRu` (name rules in builds/assembly match it). */
export function swapName<T>(d: T, lang: Lang): T {
  if (lang === 'ru') return d;
  const key = lang === 'hy' ? 'nameHy' : 'nameEn';
  const go = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(go);
    if (x && typeof x === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(x)) o[k] = go(v);
      if (typeof o[key] === 'string' && o[key] && typeof o.name === 'string') { o.nameRu = o.name; o.name = o[key]; }
      return o;
    }
    return x;
  };
  return go(d) as T;
}
export const swapHy = <T,>(d: T): T => swapName(d, 'hy');
/** browser: is this an Armenian page (`<html lang="hy">`)? */
export const pageHy = () => typeof document !== 'undefined' && document.documentElement.lang === 'hy';
/** "1 product" / "2 товара" / "5 товаров" — the word after a product count (Armenian has one form) */
export function productsWord(lang: Lang, n: number) {
  if (lang === 'hy') return 'ապրանք';
  if (lang === 'en') return n === 1 ? 'product' : 'products';
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? 'товаров' : b === 1 ? 'товар' : b >= 2 && b <= 4 ? 'товара' : 'товаров';
}
/** browser: product names of the page's language */
export const swapPage = <T,>(d: T): T => {
  const l = typeof document !== 'undefined' ? document.documentElement.lang : 'ru';
  return l === 'hy' || l === 'en' ? swapName(d, l) : d;
};

/** 12 → «12 месяцев», 0 → «Без гарантии» */
export const warrantyText = (lang: Lang, n: number) => {
  if (!n) return t(lang, 'noWarranty');
  if (lang === 'hy') return `${n} ամիս`;
  if (lang === 'en') return `${n} month${n === 1 ? '' : 's'}`;
  const p = new Intl.PluralRules('ru').select(n);
  return `${n} ${p === 'one' ? 'месяц' : p === 'few' ? 'месяца' : 'месяцев'}`;
};
