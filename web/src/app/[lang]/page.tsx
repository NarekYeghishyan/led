/**
 * Home page: / (hy), /ru, /en — layout and look of Design/site/index.html (styles/home.css + site.css), real data only:
 * - Slider: the products on sale (most drams saved first); none → one in-stock product with a photo from each catalog section
 *   (the API's default order puts photos first). The admin's hand-picked slides go before both.
 * - Quick links: gaming PCs + "Special offers" (→ /sale) while something is on sale, else New arrivals. The product of the day has its own
 *   card, so it alone doesn't switch these two on.
 * - Product of the day (home/DealOfDay.tsx, only when it is on), stats = real counts (in stock, brands, categories).
 * - "Best offers": New (newest Access codes) + a tab per section. No invented discounts, old prices or monthly payments.
 * - Brands: the brands with most products in stock, template logos where they exist (components/home/art.ts).
 * Old /?lang=ru links → 301 /ru (web/src/proxy.ts).
 */
import { intl, mainPhone } from '@/lib/contacts';
import type { Metadata } from 'next';
import { getContacts, getByCodes, getCategories, getCredit, getDeal, getHomeBlocks, getProducts, type HomeBlocks, type CatNode, type ProductCard as Card, type ProductList } from '@/lib/api';
import { href, pick, t, type Lang, productsWord } from '@/lib/i18n';
import { ProductCard, splitName } from '@/components/ProductCard';
import { Icon } from '@/components/Icon';
import { pageUrl } from '@/lib/pages';
import { BestTabs, CreditCalc, TopBuilds, GamingCard, HeroSlider, type Slide } from '@/components/home/HomeClient';
import { SaleCard } from '@/components/home/SaleCard';
import { getSale, offPct, salePct } from '@/lib/sale';
import { DealOfDay, type DealItem } from '@/components/home/DealOfDay';
import { IMG_LOGOS } from '@/components/brand/BrandLogo';
import { BRAND_LOGOS, CHAIN, GM_ICON, QK_NEW, QK_SALE } from '@/components/home/art';
import { getBuilds } from '@/lib/builds';
import { brandSlug } from '@/lib/brands';
import '@/styles/home.css';

type P = { params: Promise<{ lang: string }> };
const SITE = process.env.SITE_URL ?? 'https://led.creativeweb.am';
const INDEXABLE = process.env.SITE_INDEX === '1';

const safe = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
const EMPTY: ProductList = { items: [], total: 0, page: 1, pages: 1, limit: 0, sort: 'default', facets: { brands: [], price: { min: 0, max: 0 }, specs: [] }, category: null };

async function load() {
  const cats = await safe(getCategories(), [] as CatNode[]);
  const [all, fresh, sale, ...bySection] = await Promise.all([
    safe(getProducts({ limit: 1 }), EMPTY),
    safe(getProducts({ sort: 'new', limit: 10 }), EMPTY),
    safe(getSale(), EMPTY),
    ...cats.map((c) => safe(getProducts({ cat: c.s, limit: 10 }), EMPTY)),
  ]);
  const blocks = await safe(getHomeBlocks(), null as HomeBlocks | null);
  const manual = blocks?.slides.mode === 'manual' && blocks.slides.items.length
    ? (await safe(getByCodes(blocks.slides.items.map((x) => x.code)), { items: [] as Card[] })).items : [];
  return { cats, all, fresh, sale, bySection, blocks, manual };
}

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const lang = (await params).lang as Lang;
  const all = await safe(getProducts({ limit: 1 }), EMPTY);
  const langs = { hy: '/', ru: '/ru', en: '/en' };
  return {
    title: { absolute: t(lang, 'homeTitle') },
    description: t(lang, 'homeDesc', { n: all.total }),
    alternates: { canonical: langs[lang], languages: { ...langs, 'x-default': '/' } },
    robots: INDEXABLE ? undefined : { index: false, follow: true },
  };
}

const countLeaves = (n: CatNode[]): number => n.reduce((s, c) => s + (c.c?.length ? countLeaves(c.c) : 1), 0);

export default async function Home({ params }: P) {
  const lang = (await params).lang as Lang;
  const [{ cats, all, fresh, sale, bySection, blocks, manual }, credit, deal] = await Promise.all([load(), getCredit(), safe(getDeal(), { items: [] as Card[], next: undefined }), getContacts()]);
  const builds = await getBuilds(blocks?.builds).catch(() => []);
  const url = (p: Card) => href(lang, `/product/${p.slug}`);
  const img = (p: Card) => p.image || `/img/placeholder/${p.section || 'default'}.svg`;

  const show = (id: string) => !blocks?.hide.includes(id);
  const tx = (v: { hy?: string; ru?: string; en?: string } | undefined) => v?.[lang] || v?.hy || v?.ru || v?.en || '';
  const slideOf = (p: Card, tag: string): Slide => {
    const { title, spec } = splitName(p.name);
    return { sale: p.oldPrice ? { old: p.oldPrice, pct: offPct(p), deal: !!p.deal, left: p.stock.qty <= 5 ? p.stock.qty : undefined } : undefined, tag, title, spec, price: p.price, img: img(p), url: url(p), item: { id: `p${p.code}`, code: p.code, t: p.name, img: img(p), spec, p: p.price, max: p.stock.qty, sale: !!p.oldPrice, url: url(p) } };
  };
  // slider: the admin's hand-picked in-stock products, else the first product with a photo in each section (max 5)
  const sectionName = (p: Card) => { const c = cats.find((x) => x.s === p.section); return c ? pick(c.n, lang) : ''; };
  const picked: Slide[] = blocks?.slides.mode === 'manual'
    ? blocks.slides.items.flatMap((x) => { const p = manual.find((m) => m.code === x.code); return p ? [slideOf(p, tx(x.tag) || sectionName(p))] : []; }) : [];
  // on sale now: the product of the day last (it has its own card below); when nothing else is on sale, everything stays as without a sale
  const dealShown = show('deal') && deal.items.length > 0;
  const saleOn = sale.items.some((p) => p.oldPrice && !(p.deal && dealShown));
  const promos = saleOn ? sale.items.filter((p) => p.oldPrice) : [];
  const kinds = new Map<string, number>(); // at most two slides of one kind of product (first word of the name)
  const promoSlides = [...promos].sort((a, b) => Number(!!a.deal) - Number(!!b.deal)).filter((p) => {
    const k = p.name.split(' ')[0], n = kinds.get(k) ?? 0;
    if (!p.image || n > 1) return false;
    kinds.set(k, n + 1);
    return true;
  }).slice(0, 6).map((p) => slideOf(p, sectionName(p)));
  const usual: Slide[] = cats.flatMap((c, i) => {
    const p = bySection[i].items.find((x) => x.image);
    return p ? [slideOf(p, pick(c.n, lang))] : [];
  }).slice(0, 5);
  const slides = picked.length ? picked : promoSlides.length ? promoSlides : usual;

  const find = (path: string[]) => {
    let list = cats, node: CatNode | undefined;
    for (const s of path) { node = list.find((c) => c.s === s); list = node?.c ?? []; }
    return node;
  };
  const gaming = find(['computers', 'gaming']);
  // product(s) of the day: on the left of the quick links; sold out for today → when the next one starts; switched off → nothing
  const deals: DealItem[] = deal.items.flatMap((p) => (p.deal ? [{ code: p.code, ...splitName(p.name), img: img(p), url: url(p), price: p.price, old: p.oldPrice ?? null, qty: p.stock.qty, until: p.deal }] : []));
  const dealOn = show('deal') && (deals.length > 0 || !!deal.next);
  const quickN = !show('quick') ? 0 : blocks?.quick.mode === 'manual' && blocks.quick.items.length ? blocks.quick.items.length : gaming ? 2 : 1;
  const brands = all.facets.brands.filter((b) => b.v !== 'LED Computers').slice(0, 12); // own builds are not a partner brand (owner)

  // "Best offers" tabs: the admin's order ('new' + section slugs), else New + every section
  const tabKeys = (blocks?.tabs.length ? blocks.tabs : ['new', ...cats.map((c) => c.s)]).filter((k) => k === 'new' || cats.some((c) => c.s === k));
  const tabs = tabKeys.map((k) => (k === 'new' ? t(lang, 'qkNew') : pick(cats.find((c) => c.s === k)!.n, lang)));
  const lists = tabKeys.map((k) => (k === 'new' ? fresh : bySection[cats.findIndex((c) => c.s === k)]));
  const allLinks = tabKeys.map((k) => (k === 'new' ? { href: href(lang, '/catalog'), label: `${t(lang, 'catalog')} →` } : { href: href(lang, `/${k}`), label: t(lang, 'allIn') }));
  // "Special offers" is the first tab while something is on sale; it opens by itself only when it fills a row of cards
  if (promos.length) {
    tabs.unshift(t(lang, 'saleH'));
    lists.unshift({ ...sale, items: promos });
    allLinks.unshift({ href: href(lang, '/sale'), label: `${t(lang, 'saleH')} →` });
  }
  const orgLd = { '@context': 'https://schema.org', '@type': 'ComputerStore', name: 'LED Computers', url: SITE + href(lang, '/'),
    logo: `${SITE}/img/logo.png`, telephone: '+' + intl(mainPhone()), priceRange: '֏֏',
    address: { '@type': 'PostalAddress', streetAddress: 'Kievyan 11-34', addressLocality: 'Yerevan', addressCountry: 'AM' } };

  return (
    <main className="wrap home">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(orgLd).replace(/</g, '\\u003c') }} />
      <div className="hero">
        <HeroSlider lang={lang} slides={slides} />
        <div className="hside">
      {show('cfgPromo') ? (<>
          <a className="promo b" href={href(lang, '/assembly')}>
            <div className="ic"><Icon name="cpu" /></div>
            <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: CHAIN }} />
            <small>{t(lang, 'cfgSmall')}</small><h3>{t(lang, 'cfgH')}</h3>
            <span className="cfg-go">{t(lang, 'cfgA')} <Icon name="arrow" style={{ width: 16 }} /></span>
          </a>
      </>) : null}
          {show('gaming') ? <GamingCard lang={lang} url={href(lang, gaming ? '/computers/gaming' : '/computers')} /> : null}
        </div>
      </div>

      {dealOn || show('quick') || show('stats') ? (
      <div className={`qk${dealOn ? ' dd' : ''}${promos.length ? ' slq' : ''}`} style={{ ['--n' as string]: quickN || 1, ['--m' as string]: Math.min(2, quickN || 1) }}>
        {dealOn ? <DealOfDay lang={lang} items={deals} next={deal.next} /> : null}
        {(() => { const cards = <>
        {!show('quick') ? null : blocks?.quick.mode === 'manual' && blocks.quick.items.length ? blocks.quick.items.map((q, n) => (
          <a key={n} className={`qk-c ${q.style}`} href={q.url.startsWith('/') ? href(lang, q.url) : q.url || '#'}>
            {q.style === 'srv' ? <i className="qi"><Icon name="server" /></i> : <i className="qi" dangerouslySetInnerHTML={{ __html: q.style === 'sale' ? QK_SALE : QK_NEW }} />}
            <div className="qx"><b>{tx(q.title)}</b><span>{tx(q.sub)}</span></div>
            <i className="qa"><Icon name="arrow" /></i>
          </a>
        )) : <>
        {gaming ? (
          <a className="qk-c sale" href={href(lang, '/computers/gaming')}>
            <i className="qi" dangerouslySetInnerHTML={{ __html: GM_ICON.replace(/^<div class="ic">|<\/div>$/g, '') }} />
            <div className="qx"><b>{pick(gaming.n, lang)}</b><span>{gaming.k ?? 0} {productsWord(lang, gaming.k ?? 0)}</span></div>
            <i className="qa"><Icon name="arrow" /></i>
          </a>
        ) : null}
        {promos.length ? <SaleCard lang={lang} list={sale} /> : <a className="qk-c new" href="#best">
          <i className="qi" dangerouslySetInnerHTML={{ __html: QK_NEW }} />
          <div className="qx"><b>{t(lang, 'qkNew')}</b><span>{t(lang, 'qkNewS')}</span></div>
          <i className="qa"><Icon name="arrow" /></i>
        </a>}
        </>}
        {show('stats') ? (
        <div className="qk-st">
          <div><b>{all.total.toLocaleString('ru-RU').replace(/ /g, ' ')}</b><span>{t(lang, 'stInStock')}</span></div>
          <div><b>{all.facets.brands.length}</b><span>{t(lang, 'stBrands')}</span></div>
          <div><b>{countLeaves(cats)}</b><span>{t(lang, 'stCats')}</span></div>
        </div>
        ) : null}
        </>; return dealOn ? (show('quick') || show('stats') ? <div className="qk-r">{cards}</div> : null) : cards; })()}
      </div>
      ) : null}

      {show('trust') ? (<>
      <div className="trust">
        {([['truck', 'tDelivery', 'tDeliveryS'], ['card', 'tCredit', 'tCreditS'], ['shield', 'tWarranty', 'tWarrantyS'], ['store', 'tShow', 'tShowS']] as const).map(([ic, b, s]) => (
          <div className="t" key={b}><div className="ic"><Icon name={ic} /></div><div><b>{t(lang, b)}</b><span>{t(lang, s)}</span></div></div>
        ))}
      </div>
      </>) : null}

      {show('best') ? (<>
      <BestTabs title={t(lang, 'bestH')} tabs={tabs} all={allLinks} promo={promos.length ? salePct(sale).max : 0} start={promos.length > 0 && promos.length < 5 && tabs.length > 1 ? 1 : 0}>
        {lists.map((l, i) => l.items.slice(0, 10).map((p) => <ProductCard key={`${i}-${p.code}`} p={p} lang={lang} />))}
      </BestTabs>
      </>) : null}

      {show('build') || show('credit') ? (
      <section className="band">
        {show('build') ? (
        <div className="build">
          <div className="bl">
            <span className="eyebrow">{t(lang, 'bEyebrow')}</span>
            <h3>{t(lang, 'bH')}</h3>
            <p>{t(lang, 'bP')}</p>
            <ul className="perks">{(['b1', 'b2', 'b3'] as const).map((k) => <li key={k}><Icon name="check" /><span>{t(lang, k)}</span></li>)}</ul>
            <div className="btns"><a className="btn p" href={href(lang, '/assembly')}>{t(lang, 'bGo')} <Icon name="arrow" /></a></div>
          </div>
          <TopBuilds lang={lang} builds={builds} cfgUrl={href(lang, '/assembly')} />
        </div>
        ) : null}
        {show('credit') ? (
        <div className="credit">
          <span className="eyebrow">{t(lang, 'crEyebrow')}</span>
          <h3>{t(lang, 'crH')}</h3>
          <ul>{(['cr1', 'cr2', 'cr3'] as const).map((k) => <li key={k}><Icon name="check" />{t(lang, k, { n: credit.months })}</li>)}</ul>
          <a className="btn p" href={pageUrl(lang, 'credit')}>{t(lang, 'crGo')}</a>
          <CreditCalc lang={lang} credit={credit} price={credit.sum || ([...picked, ...usual].find((x) => x.price >= 200000) ?? usual[0])?.price || 300000} />
        </div>
        ) : null}
      </section>
      ) : null}

      {show('b2b') ? (<>
      <section className="b2b">
        <div>
          <span className="eyebrow">{t(lang, 'bzEyebrow')}</span>
          <h3>{t(lang, 'bzH')}</h3>
          <p>{t(lang, 'bzP')}</p>
          <div className="btns"><a className="btn p" href={pageUrl(lang, 'contacts')}>{t(lang, 'bzGo')}</a></div>
        </div>
        <div className="feats">
          {([['doc', 'bz1', 'bz1s'], ['users', 'bz2', 'bz2s'], ['server', 'bz3', 'bz3s'], ['store', 'bz4', 'bz4s']] as const).map(([ic, b, s]) => (
            <div key={b}><Icon name={ic} /><div><b>{t(lang, b)}</b><span>{t(lang, s)}</span></div></div>
          ))}
        </div>
      </section>
      </>) : null}

      {brands.length && show('brands') ? (
        <section>
          <div className="sh"><h2>{t(lang, 'brands')}</h2><a href={href(lang, '/brands')}>{t(lang, 'allL')} →</a></div>
          <div className="brands">
            {brands.map((b) => {
              const logo = BRAND_LOGOS[b.v.toLowerCase()];
              return (
                <a key={b.v} href={href(lang, `/brand/${brandSlug(b.v)}`)} style={{ ['--bc' as string]: logo?.[0] ?? '#16243B' }} title={`${b.v} · ${b.n}`}>
                  {logo ? <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: logo[1] }} />
                    : IMG_LOGOS[b.v.toLowerCase()] ? <img className={`br-img${IMG_LOGOS[b.v.toLowerCase()][1] ? ' w' : ''}`} src={`/brand-logos/${IMG_LOGOS[b.v.toLowerCase()][0]}`} alt={b.v} loading="lazy" />
                    : <b className="br-txt">{b.v}</b>}
                  <span>{b.v}</span>
                </a>
              );
            })}
          </div>
        </section>
      ) : null}
    </main>
  );
}
