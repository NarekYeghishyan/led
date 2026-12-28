/**
 * Product page: /product/<slug>-<code> (+ /ru, /en). Data: GET /api/shop/products/<slug> (in-stock only, ֏ price).
 * - Wrong/old slug with a valid code → 301 to the canonical slug; unknown or sold out → /api/shop/resolve (its category) or 404.
 * - SEO: canonical, hreflang, Product + BreadcrumbList JSON-LD. Layout and classes = Design/site/product.html (styles/product.css).
 * - No fake data: no reviews, ratings, options or bundles until the store has them (docs/PROJECT_PLAN.md section 11).
 */
import { DealTimer } from '@/components/DealTimer';
import { MyPrice } from '@/components/MyPrice';
import { intl, mainPhone, show, tel } from '@/lib/contacts';
import type { Metadata } from 'next';
import { brandSlug } from '@/lib/brands';
import { notFound, permanentRedirect } from 'next/navigation';
import { cache } from 'react';
import { getContacts, getCredit, getProduct, NotFound, resolvePath, webText } from '@/lib/api';
import { href, money, pick, specValue, t, warrantyText, type Lang, type TKey } from '@/lib/i18n';
import { ProductCard, splitName } from '@/components/ProductCard';
import { Gallery } from '@/components/product/Gallery';
import { BuyActions } from '@/components/product/BuyBox';
import { creditOk, withoutCredit } from '@/lib/credit';
import { DramNote, MonthlyLine, PayWays } from '@/components/product/MyLines';
import { Icon } from '@/components/Icon';
import { pageUrl } from '@/lib/pages';
import '@/styles/product.css';

type P = { params: Promise<{ lang: string; slug: string }> };
const SITE = process.env.SITE_URL ?? 'https://led.creativeweb.am';
const INDEXABLE = process.env.SITE_INDEX === '1';
/** Spec groups of the table (order, title, icon) — group names come from backend/src/specs.ts. */
const GROUPS: [string, TKey, string][] = [['main', 'gMain', 'doc'], ['cpu', 'gCpu', 'cpu'], ['display', 'gDisplay', 'monitor'],
  ['memory', 'gMemory', 'spark'], ['graphics', 'gGraphics', 'monitor'], ['ports', 'gPorts', 'wifi'], ['power', 'gPower', 'ups'], ['body', 'gBody', 'tool']];
/** Key tiles under the title: first 4 specs in this order. */
const KEY_ORDER = ['cpu_model', 'cpu', 'screen', 'ram', 'storage', 'gpu', 'capacity', 'mem_type', 'socket', 'psu_w', 'sound_w', 'power_w', 'hz', 'resolution', 'ports', 'wifi', 'matrix', 'lumens', 'gaming', 'wireless', 'form', 'read_mb', 'length', 'vram', 'tdp', 'max_capacity', 'channels', 'outlets', 'battery', 'conn', 'fan_mm'];
const KEY_ICON: Record<string, string> = { main: 'doc', cpu: 'cpu', display: 'monitor', memory: 'spark', graphics: 'monitor', ports: 'wifi', power: 'ups', body: 'tool' };
/** Bracket parts of the name the parser didn't turn into a spec ("Height, Pivot") → one "Features" row. */
function leftovers(spec: string, values: string[]) {
  const norm = (x: string) => x.toLowerCase().replace(/["″]/g, '').replace(/\s+/g, '');
  const vals = values.map(norm);
  return spec.split(' · ').filter((p) => p && !/^win(dows)?\s?1[01]/i.test(p) && !vals.some((v) => v && (norm(p).includes(v) || v.includes(norm(p)))));
}

const load = cache(async (lang: Lang, raw: string) => {
  const slug = decodeURIComponent(raw);
  const here = href(lang, `/product/${slug}`);
  try {
    if (!/^[\p{L}\p{N}-]{1,200}$/u.test(slug)) throw new NotFound(slug);
    const p = await getProduct(slug);
    if (p.slug !== slug) permanentRedirect(href(lang, `/product/${p.slug}`));
    return p;
  } catch (e) {
    if (!(e instanceof NotFound)) throw e;
    const to = await resolvePath(here);
    if (to && to !== here && !to.startsWith(`${href(lang, '/product/')}`)) permanentRedirect(to);
    notFound();
  }
});

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { lang: l, slug } = await params;
  const lang = l as Lang;
  const [p, credit] = await Promise.all([load(lang, slug), getCredit()]);
  const text = (s: string) => (creditOk(p.price, credit) ? s : withoutCredit(s));
  const { title } = splitName(p.name);
  // "Official warranty" in the default description only when the admin didn't set "without warranty"
  const auto = t(lang, 'prodDesc', { name: p.name, price: money(p.price) });
  const autoDesc = p.warranty === 0 ? auto.replace(new RegExp(`${t(lang, 'pkWarranty')}, (.)`), (_, c: string) => c.toUpperCase()) : auto;
  const langs = Object.fromEntries((['hy', 'ru', 'en'] as Lang[]).map((x) => [x, href(x, `/product/${p.slug}`)]));
  const img = p.images[0];
  return {
    title: webText(p, 'title', lang, p.seoTitle) || `${title} — ${money(p.price)} — ${t(lang, 'buyIn')}`,
    description: text(webText(p, 'meta', lang, p.seoDescription) || autoDesc),
    alternates: { canonical: langs[lang], languages: { ...langs, 'x-default': langs.hy } },
    openGraph: { type: 'website', title, url: SITE + langs[lang], images: img ? [{ url: img.startsWith('http') ? img : SITE + img }] : undefined },
    robots: INDEXABLE ? undefined : { index: false, follow: true },
  };
}

export default async function ProductPage({ params }: P) {
  const { lang: l, slug } = await params;
  const lang = l as Lang;
  const [p, credit] = await Promise.all([load(lang, slug), getCredit(), getContacts()]);
  const { title, spec } = splitName(p.name);
  const url = href(lang, `/product/${p.slug}`);
  const descAll = webText(p, 'desc', lang, p.description);
  const desc = descAll && !creditOk(p.price, credit) ? withoutCredit(descAll) : descAll;
  const placeholder = `/img/placeholder/${p.section || 'default'}.svg`;
  const keys = KEY_ORDER.map((k) => p.specs.find((x) => x.k === k)).filter((x): x is NonNullable<typeof x> => !!x)
    .filter((x, _, a) => !(x.k === 'cpu' && a.some((y) => y.k === 'cpu_model'))).slice(0, 4);
  const other = p.other !== undefined ? (p.other ? [p.other] : []) : leftovers(spec, p.specs.map((x) => x.v));
  const abs = (u: string) => (u.startsWith('http') ? u : SITE + u);
  const warranty = p.warranty === null || p.warranty === undefined ? null : warrantyText(lang, p.warranty);
  const leaf = p.breadcrumb[p.breadcrumb.length - 1];

  const crumbs = [{ name: t(lang, 'home'), url: href(lang, '/') }, ...p.breadcrumb.map((c) => ({ name: pick(c.name, lang), url: href(lang, `/${c.path}`) }))];
  const jsonLd = [
    { '@context': 'https://schema.org', '@type': 'Product', name: p.name, sku: String(p.code),
      ...(p.barcode ? { gtin: p.barcode } : {}), ...(p.brand ? { brand: { '@type': 'Brand', name: p.brand } } : {}),
      image: (p.images.length ? p.images : [placeholder]).map(abs), ...(desc ? { description: desc.slice(0, 5000) } : {}),
      offers: { '@type': 'Offer', url: SITE + url, priceCurrency: 'AMD', price: String(p.price), ...(p.deal ? { priceValidUntil: p.deal } : {}), availability: 'https://schema.org/InStock',
        itemCondition: 'https://schema.org/NewCondition', seller: { '@type': 'Organization', name: 'LED Computers' },
        ...(p.warranty ? { warranty: { '@type': 'WarrantyPromise', durationOfWarranty: { '@type': 'QuantitativeValue', value: p.warranty, unitCode: 'MON' } } } : {}) } },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [...crumbs, { name: title, url }].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: SITE + c.url })) },
  ];
  const item = { id: `p${p.code}`, code: p.code, t: p.name, img: p.images[0] || placeholder, spec, p: p.price, max: p.stock.qty, sale: !!p.oldPrice, url };

  return (
    <main className="wrap pdpage">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <nav className="crumbs" aria-label="breadcrumb">
        {crumbs.map((c) => <span key={c.url} style={{ display: 'contents' }}><a href={c.url}>{c.name}</a><span>/</span></span>)}
        <b>{title}</b>
      </nav>

      <div className="pdp" id="top">
        <Gallery images={p.images} alt={title} placeholder={placeholder} />

        <div className="pinfo">
          {p.brand ? <a className="brand" href={href(lang, `/brand/${brandSlug(p.brand)}`)}>{p.brand}</a> : null}
          <h1>{p.name}</h1>
          <div className="meta"><span className="sku"><span>{t(lang, 'spCode')}:</span> <b>{p.code}</b></span></div>
          {keys.length ? (
            <div className="keys">
              {keys.map((r) => <div key={r.k}><span className="ki"><Icon name={p.groups?.find((g) => g.k === r.group)?.icon || KEY_ICON[r.group] || 'doc'} /></span><span><small>{pick(r.names, lang)}</small><b>{specValue(lang, r.k, r.v)}</b></span></div>)}
            </div>
          ) : null}
          <a href="#specs" className="allspec"><span>{t(lang, 'specsH')}</span><Icon name="arrow" /></a>
        </div>

        <aside className={`buy${p.deal ? ' dlx' : ''}`}>
          <div>
            {p.deal ? <div className="dlx-box"><b>{t(lang, 'dealDay')}</b><DealTimer lang={lang} until={p.deal} big /></div>
              : p.special && p.oldPrice ? <span className="spec-pr">{t(lang, 'specialPrice')}</span> : null}
            <div className="now"><b>{money(p.price)}</b>{p.oldPrice ? <><s>{money(p.oldPrice)}</s><em>−{Math.round((1 - p.price / p.oldPrice) * 100)}%</em></> : null}</div>
            <MyPrice lang={lang} p={p.price} sale={!!p.oldPrice} note big />
            <DramNote lang={lang} price={p.price} sale={!!p.oldPrice} />
            <MonthlyLine lang={lang} price={p.price} sale={!!p.oldPrice} credit={credit}>
              <p>{credit.tip[lang] || t(lang, 'moTip')} {t(lang, 'moCalc', { n: credit.months })} <a href={pageUrl(lang, 'credit')}>{t(lang, 'crGo')}</a></p>
            </MonthlyLine>
            <div className="avail"><i></i><b>{t(lang, 'inStockLong')}</b>
              <span>{p.stock.state === 'low' ? ` · ${t(lang, 'lastN', { n: p.stock.qty })}` : ` ${t(lang, 'inStockN', { n: p.stock.qty })}`}</span></div>
            <BuyActions lang={lang} item={item} max={p.stock.qty} phone={'+' + intl(mainPhone())} />
          </div>
          <ul className="perks">
            <li><i className="dvi dv-tr"><Icon name="truck" /><em /></i><span><b>{t(lang, 'pkDelivery')}</b><span>{t(lang, 'pkDeliveryT')}</span></span></li>
            <li><i className="dvi dv-st"><Icon name="pin" /><em /></i><span><b>{t(lang, 'pkPickup')}</b><span>{t(lang, 'pkPickupT')}</span></span></li>
            <li><i className="dvi dv-sh"><Icon name="shield" /><em /></i><span><b>{t(lang, warranty ? 'warranty' : 'pkWarranty')}</b><span>{warranty || t(lang, 'pkWarrantyT')}</span></span></li>
            <li><i className="dvi dv-cd"><Icon name="card" /><em /></i><span><b>{t(lang, 'pkPay')}</b><PayWays lang={lang} price={p.price} sale={!!p.oldPrice} credit={credit} /></span></li>
          </ul>
        </aside>
      </div>

      <div className="cols">
        <div>
          <section className="psec" id="specs">
            <h2>{t(lang, 'specsH')}</h2>
            <div className="card">
              <div className="specs">
                {(p.groups?.length ? p.groups.map((g) => [g.k, pick(g.names, lang), g.icon] as const) : GROUPS.map(([g, k, i]) => [g, t(lang, k), i] as const)).map(([g, title, icon]) => {
                  const list = p.specs.filter((x) => x.group === g && !(x.k === 'cpu' && p.specs.some((y) => y.k === 'cpu_model')));
                  const extra = g === 'main' ? [
                    ...(p.brand ? [[t(lang, 'spBrand'), p.brand]] : []),
                    ...(other.length ? [[t(lang, 'spOther'), other.join(', ')]] : []),
                  ] : g === 'body' ? [
                    ...(warranty ? [[t(lang, 'warranty'), warranty]] : []),
                    ...(p.weight ? [[t(lang, 'spWeight'), String(p.weight)]] : []),
                    ...(p.barcode ? [[t(lang, 'spBarcode'), p.barcode]] : []),
                    [t(lang, 'spCode'), String(p.code)],
                  ] : [];
                  if (!list.length && !extra.length) return null;
                  return (
                    <div className="sg" key={g}><h3><Icon name={icon} /><span>{title}</span></h3><dl>
                      {g === 'main' ? extra.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>) : null}
                      {list.map((x) => <div key={x.k}><dt>{pick(x.names, lang)}</dt><dd>{specValue(lang, x.k, x.v)}</dd></div>)}
                      {g !== 'main' ? extra.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>) : null}
                    </dl></div>
                  );
                })}
              </div>
            </div>
          </section>
          {desc ? (
            <section className="psec" id="about">
              <h2>{t(lang, 'descH')}</h2>
              <div className="card desc">{desc.split(/\n{2,}|\r\n\r\n/).map((s, i) => <p key={i}>{s}</p>)}</div>
            </section>
          ) : null}
        </div>
        <div className="side psec">
          <div className="card"><h3>{t(lang, 'deliveryPay')}</h3>
            <div className="ln dv"><i className="dvi dv-tr"><Icon name="truck" /><em /></i><p><span>{t(lang, 'pkDelivery')}</span><b>{t(lang, 'pkDeliveryT')}</b></p></div>
            <div className="ln dv"><i className="dvi dv-st"><Icon name="pin" /><em /></i><p><span>{t(lang, 'pkPickup')}</span><b>{t(lang, 'pkPickupT')}</b></p></div>
            <a className="ln dv cl" href={tel(mainPhone())}><i className="dvi dv-ph"><Icon name="call" /><em /></i><p><span>{t(lang, 'contactsH')}</span><b>{show(mainPhone())}</b></p></a>
          </div>
        </div>
      </div>

      {p.similar.length ? (
        <section className="psec similar" id="similar">
          <div className="sh"><h2>{t(lang, 'similarH')}</h2>{leaf ? <a href={href(lang, `/${leaf.path}`)}>{t(lang, 'allSimilar')}</a> : null}</div>
          <div className="pgrid">{p.similar.slice(0, 10).map((s) => <ProductCard key={s.code} p={s} lang={lang} />)}</div>
        </section>
      ) : null}
    </main>
  );
}
