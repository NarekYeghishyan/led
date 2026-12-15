import type { Metadata } from 'next';
import { getCategories } from '@/lib/api';
import { href, isLang, pick, t, type Lang } from '@/lib/i18n';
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

export default async function CatalogPage({ params }: P) {
  const lang = (await params).lang as Lang;
  const cats = await getCategories();
  return (
    <main className="wrap catpage">
      <nav className="crumbs"><a href={href(lang, '/')}>{t(lang, 'home')}</a><span>/</span><b>{t(lang, 'catalog')}</b></nav>
      <div className="sh"><h1 style={{ fontSize: 28 }}>{t(lang, 'catalog')}</h1></div>
      <div className="cgrid cat-sections">
        {cats.map((c) => (
          <a key={c.s} className="c" href={href(lang, `/${c.s}`)}>
            <div className="ic"><Icon name={c.i || 'pc'} /></div>
            <b>{pick(c.n, lang)}</b>
            <span>{c.k ? `${c.k} ${t(lang, 'products')}` : '\u00a0'}</span>
          </a>
        ))}
      </div>
      <div className="cat-groups">
        {cats.map((c) => (
          <section key={c.s} id={`s-${c.s}`} className="cg">
            <a className="cg-h" href={href(lang, `/${c.s}`)}>
              <span className="cg-ic"><Icon name={c.i || 'pc'} /></span>
              <span className="cg-t"><b>{pick(c.n, lang)}</b><small>{c.k ? `${c.k} ${t(lang, 'products')}` : '\u00a0'}</small></span>
              <span className="cg-go" aria-hidden>→</span>
            </a>
            <ul className="cg-l">
              {(c.c ?? []).map((g) => (
                <li key={g.s} className={g.k ? '' : 'z'}>
                  <a className="cg-g" href={href(lang, `/${c.s}/${g.s}`)}>
                    <span>{pick(g.n, lang)}</span>
                    {g.k ? <em>{g.k}</em> : null}
                  </a>
                  {g.c?.length ? (
                    <div className="cg-sub">
                      {g.c.map((x) => (
                        <a key={x.s} className={x.k ? '' : 'z'} href={href(lang, `/${c.s}/${g.s}/${x.s}`)}>{pick(x.n, lang)}{x.k ? <i>{x.k}</i> : null}</a>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
