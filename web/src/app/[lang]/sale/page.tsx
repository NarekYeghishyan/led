/**
 * Special offers: /sale (+ /ru, /en) — every in-stock product below its crossed-out price (special price, discount rule, old price,
 * product of the day): category chips, filters, sort, pages, like the search page. Nothing on sale → a short text and the catalog link.
 * SEO: indexable while there are offers; filtered pages are not.
 */
import type { Metadata } from 'next';
import { getProducts } from '@/lib/api';
import { getSale } from '@/lib/sale';
import { href, money, pick, productsWord, specValue, t, type Lang } from '@/lib/i18n';
import { ProductCard } from '@/components/ProductCard';
import { SaleSeal } from '@/components/home/SaleCard';
import { Filters, FiltersButton } from '@/components/catalog/Filters';
import { Grid, Toolbar } from '@/components/catalog/Toolbar';
import { Pager } from '@/components/catalog/Pager';
import { parseQuery, toSearch, withSpec, type CatQuery } from '@/components/catalog/query';

type P = { params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const PER_PAGE = 24;
const INDEXABLE = process.env.SITE_INDEX === '1';

export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  const lang = (await params).lang as Lang;
  const plain = toSearch({ ...parseQuery(await searchParams), q: undefined, sale: undefined }) === '';
  const n = await getSale().then((d) => d.total, () => 0);
  return {
    title: t(lang, 'saleH'), description: t(lang, 'saleLead'),
    alternates: { canonical: href(lang, '/sale'), languages: { hy: '/sale', ru: '/ru/sale', en: '/en/sale', 'x-default': '/sale' } },
    robots: INDEXABLE && plain && n ? undefined : { index: false, follow: true },
  };
}

export default async function SalePage({ params, searchParams }: P) {
  const lang = (await params).lang as Lang;
  const q: CatQuery = { ...parseQuery(await searchParams), q: undefined, sale: undefined };
  const base = href(lang, '/sale');
  const specs = Object.fromEntries(Object.entries(q.specs).map(([k, v]) => [k, v.join(',')]));
  const [data, all] = await Promise.all([
    getProducts({ ...specs, sale: 1, cat: q.cat, brand: q.brand.join(','), min: q.min, max: q.max, sort: q.sort ?? 'saving', page: q.page, limit: PER_PAGE }),
    getSale(),
  ]).catch(() => [null, null]);
  const crumbs = <nav className="crumbs" aria-label="breadcrumb"><a href={href(lang, '/')}>{t(lang, 'home')}</a><span>/</span><b>{t(lang, 'saleH')}</b></nav>;
  if (!data || !all || !all.total) {
    return (
      <main className="wrap catpage">{crumbs}
        <div className="cat-head"><div><h1>{t(lang, 'saleH')}</h1></div></div>
        <div className="cat-empty"><p>{t(lang, 'saleNone')}</p><a className="btn p" href={href(lang, '/catalog')}>{t(lang, 'catalog')}</a></div>
      </main>
    );
  }
  const chips: { label: string; change: Partial<CatQuery> }[] = [
    ...q.brand.map((b) => ({ label: b, change: { brand: q.brand.filter((x) => x !== b) } })),
    ...Object.entries(q.specs).flatMap(([k, vs]) => {
      const f = data.facets.specs?.find((x) => x.k === k);
      return vs.map((v) => ({ label: `${f ? `${pick(f.names, lang)}: ` : ''}${specValue(lang, k, v)}`, change: withSpec(q, k, v) }));
    }),
    ...(q.min || q.max ? [{ label: `${q.min ? money(q.min) : '0'} — ${q.max ? money(q.max) : '∞'}`, change: { min: undefined, max: undefined } }] : []),
  ];
  const cats = all.facets.cats || [];
  return (
    <main className="wrap catpage">
      {crumbs}
      <div className="slp">
        <div><h1>{t(lang, 'saleH')}</h1><p>{t(lang, 'saleLead')}</p><span>{t(lang, 'saleN', { n: all.total, w: productsWord(lang, all.total) })}</span></div>
        <SaleSeal lang={lang} list={all} />
      </div>
      {cats.length > 1 || q.cat ? (
        <div className="sr-cats">
          <a href={base} className={!q.cat ? 'on' : undefined}>{t(lang, 'allCats')}</a>
          {cats.map((c) => <a key={c.path} href={base + toSearch({ brand: [], specs: {}, cat: c.path, sort: q.sort })} className={q.cat === c.path ? 'on' : undefined}>{pick(c.name, lang)} <em>{c.n}</em></a>)}
        </div>
      ) : null}
      <div className="cat-body">
        <Filters lang={lang} base={base} q={q} brands={data.facets.brands} price={data.facets.price} specs={data.facets.specs} total={data.total} />
        <div className="results">
          <Toolbar lang={lang} base={base} q={q} chips={chips} />
          <FiltersButton lang={lang} count={chips.length} />
          {data.items.length ? <Grid>{data.items.map((p) => <ProductCard key={p.code} p={p} lang={lang} />)}</Grid>
            : <div className="cat-empty"><p>{t(lang, 'nothingFound')}</p></div>}
          <Pager base={base} q={q} page={data.page} pages={data.pages} />
        </div>
      </div>
    </main>
  );
}
