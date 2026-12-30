import type { Metadata } from 'next';
import { contacts, CONTACTS_DEFAULT } from '@/lib/contacts';
import { getContacts, getByCodes, getCategories, getHomeBlocks, getProducts, type ProductCard as Card, type CatNode, type ProductList } from '@/lib/api';
import { ProductCard } from '@/components/ProductCard';
import { brandSlug } from '@/lib/brands';
import { pageUrl } from '@/lib/pages';
import { href, isLang, pick, t, type Lang, productsWord } from '@/lib/i18n';
import { Icon } from '@/components/Icon';

/** /catalog — every catalog section with its groups (from the admin "Категории сайта"), in-stock counts from the API. */
type P = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { lang } = await params;
  const l = (isLang(lang) ? lang : 'hy') as Lang;
  return {
    title: t(l, 'catalog'),
    description: t(l, 'catalogDesc'),
    robots: process.env.SITE_INDEX === '1' ? undefined : { index: false, follow: true },
    alternates: { canonical: href(l, '/catalog'), languages: { hy: '/catalog', ru: '/ru/catalog', en: '/en/catalog', 'x-default': '/catalog' } },
  };
}

const safe = <T,>(p: Promise<T>, f: T) => p.catch(() => f);
const EMPTY: ProductList = { items: [], total: 0, page: 1, pages: 1, limit: 0, sort: 'default', facets: { brands: [], price: { min: 0, max: 0 }, specs: [] }, category: null };
type L3 = [string, string, string];
const TX: Record<string, L3> = {
  eye: ['LED Computers · 20+ տարի', 'LED Computers · 20+ лет', 'LED Computers · 20+ years'],
  h: ['Ամեն ինչ համակարգչի համար՝ մեկ վայրում', 'Всё для компьютера — в одном месте', 'Everything for your computer, in one place'],
  p: ['Համակարգիչներ, նոութբուքեր, համալրող սարքեր և պարագաներ՝ առկա պահեստում, պաշտոնական երաշխիքով և արագ առաքմամբ Երևանում։', 'Компьютеры, ноутбуки, комплектующие и периферия — в наличии на складе, с официальной гарантией и быстрой доставкой по Еревану.', 'Computers, laptops, components and peripherals — in stock, with official warranty and fast delivery in Yerevan.'],
  inStock: ['ապրանք առկա է', 'товаров в наличии', 'products in stock'],
  brands: ['բրենդ', 'брендов', 'brands'],
  cats: ['կատեգորիա', 'категорий', 'categories'],
  top: ['Լավագույն առաջարկներ', 'Лучшие предложения', 'Top picks'],
  all: ['Բոլորը', 'Смотреть все', 'View all'],
  popBr: ['Հայտնի բրենդներ', 'Популярные бренды', 'Popular brands'],
  sub: ['Ենթաբաժիններ', 'Подкатегории', 'Subcategories'],
  asmH: ['Հավաքեք ձեր իդեալական համակարգիչը', 'Соберите свой идеальный ПК', 'Build your perfect PC'],
  asmP: ['Կոնֆիգուրատորը ստուգում է մասերի համատեղելիությունը և հաշվում գինը։', 'Конфигуратор проверит совместимость деталей и посчитает цену.', 'The configurator checks part compatibility and totals the price.'],
  asmB: ['Բացել կոնֆիգուրատորը', 'Открыть конфигуратор', 'Open configurator'],
  crH: ['Ապառիկ՝ մինչև 36 ամիս', 'Рассрочка до 36 месяцев', 'Installments up to 36 months'],
  crP: ['Ձևակերպում 15 րոպեում, անմիջապես խանութում։', 'Оформление за 15 минут прямо в магазине.', 'Approved in 15 minutes, right in the store.'],
  crB: ['Մանրամասն', 'Подробнее', 'Learn more'],
  t1: ['Առաքում Երևանում', 'Доставка по Еревану', 'Delivery in Yerevan'],
  t2: ['Պաշտոնական երաշխիք', 'Официальная гарантия', 'Official warranty'],
  t3: ['Ապառիկ', 'Рассрочка', 'Installments'],
  t4: ['Ցուցասրահ Կիևյան 11-34', 'Шоурум Киевян 11-34', 'Showroom, Kievyan 11-34'],
};
const tx = (k: string, l: Lang) => (k === 't4' && contacts() !== CONTACTS_DEFAULT ? t(l, 'tShow') : TX[k][l === 'ru' ? 1 : l === 'en' ? 2 : 0]);
const fmt = (n: number) => n.toLocaleString('ru-RU').replace(/\s/g, ' ');

export default async function CatalogPage({ params }: P) {
  const lang = (await params).lang as Lang;
  const [cats] = await Promise.all([getCategories(), getContacts()]);
  const [all, ...per] = await Promise.all([
    safe(getProducts({ limit: 1 }), EMPTY),
    ...cats.map((c) => safe(getProducts({ cat: c.s, limit: 24 }), EMPTY)),
  ]);
  const picks = (await safe(getHomeBlocks(), null))?.catTops ?? {};
  const pickCodes = Object.values(picks).flat();
  const picked = pickCodes.length ? new Map((await safe(getByCodes(pickCodes), { items: [] as Card[] })).items.map((p) => [p.code, p])) : new Map<number, Card>();
  const leaves = cats.reduce((n, c) => n + (c.c ?? []).reduce((m, g) => m + 1 + (g.c?.length ?? 0), 0), 0);
  return (
    <main className="wrap catpage cx">
      <nav className="crumbs"><a href={href(lang, '/')}>{t(lang, 'home')}</a><span>/</span><b>{t(lang, 'catalog')}</b></nav>
      <header className="cx-hero">
        <div className="cx-hero-t">
          <span className="cx-eye">{tx('eye', lang)}</span>
          <h1>{tx('h', lang)}</h1>
          <p>{tx('p', lang)}</p>
          <div className="cx-stats">
            <div><b>{fmt(all.total)}</b><span>{tx('inStock', lang)}</span></div>
            <div><b>{all.facets.brands.length}</b><span>{tx('brands', lang)}</span></div>
            <div><b>{leaves}</b><span>{tx('cats', lang)}</span></div>
          </div>
        </div>
        <nav className="cx-jump">
          {cats.map((c) => (
            <a key={c.s} href={`#s-${c.s}`}><span className="ic"><Icon name={c.i || 'pc'} /></span><b>{pick(c.n, lang)}</b>{c.k ? <small>{c.k}</small> : null}</a>
          ))}
        </nav>
      </header>

      <div className="cx-trust">
        {([['truck', 't1'], ['shield', 't2'], ['card', 't3'], ['store', 't4']] as const).map(([ic, k]) => (
          <div key={k}><Icon name={ic} /><span>{tx(k, lang)}</span></div>
        ))}
      </div>

      {cats.map((c, i) => {
        const list = per[i];
        const own = (picks[c.s] ?? []).map((k) => picked.get(k)).filter((p): p is Card => !!p);
        const rest = [...list.items].sort((a, b) => Number(!!b.image) - Number(!!a.image)).filter((p) => !own.some((o) => o.code === p.code));
        const top = [...own, ...rest].slice(0, 4);
        const brands = list.facets.brands.slice(0, 8);
        return (
          <section key={c.s} id={`s-${c.s}`} className={`cx-sec${i % 2 ? ' alt' : ''}`}>
            <aside className="cg">
              <a className="cg-h" href={href(lang, `/${c.s}`)}>
                <span className="cg-ic"><Icon name={c.i || 'pc'} /></span>
                <span className="cg-t"><b>{pick(c.n, lang)}</b><small>{c.k ? `${c.k} ${productsWord(lang, c.k)}` : ' '}</small></span>
                <span className="cg-go" aria-hidden>→</span>
              </a>
              <ul className="cg-l">
                {(c.c ?? []).map((g) => (
                  <li key={g.s} className={g.k ? '' : 'z'}>
                    <a className="cg-g" href={href(lang, `/${c.s}/${g.s}`)}><span>{pick(g.n, lang)}</span>{g.k ? <em>{g.k}</em> : null}</a>
                    {g.c?.length ? (
                      <div className="cg-sub">
                        {g.c.map((x) => <a key={x.s} className={x.k ? '' : 'z'} href={href(lang, `/${c.s}/${g.s}/${x.s}`)}>{pick(x.n, lang)}{x.k ? <i>{x.k}</i> : null}</a>)}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </aside>
            <div className="cx-main">
              <div className="cx-mh">
                <div><span className="cx-eye">{pick(c.n, lang)}</span><h2>{tx('top', lang)}</h2></div>
                <a className="cx-all" href={href(lang, `/${c.s}`)}>{tx('all', lang)} {c.k ? <em>{c.k}</em> : null} →</a>
              </div>
              {top.length ? <div className="pgrid cx-grid">{top.map((p) => <ProductCard key={p.code} p={p} lang={lang} />)}</div> : null}
              {brands.length ? (
                <div className="cx-br">
                  <span>{tx('popBr', lang)}</span>
                  {brands.map((b) => <a key={b.v} href={href(lang, `/brand/${brandSlug(b.v)}`)}>{b.v}<i>{b.n}</i></a>)}
                </div>
              ) : null}
            </div>
          </section>
        );
      })}

      <div className="cx-cta">
        <a className="cx-c asm" href={href(lang, '/assembly')}>
          <span className="ic"><Icon name="cpu" /></span>
          <div><b>{tx('asmH', lang)}</b><p>{tx('asmP', lang)}</p></div>
          <span className="cx-btn">{tx('asmB', lang)} →</span>
        </a>
        <a className="cx-c cr" href={pageUrl(lang, 'credit')}>
          <span className="ic"><Icon name="card" /></span>
          <div><b>{tx('crH', lang)}</b><p>{tx('crP', lang)}</p></div>
          <span className="cx-btn">{tx('crB', lang)} →</span>
        </a>
      </div>
    </main>
  );
}
