import type { CatNode } from '@/lib/api';
import { contacts, mainPhones, show, tel, tgUrl, vbUrl, waUrl } from '@/lib/contacts';
import { href, pick, t, type Lang } from '@/lib/i18n';
import { Icon } from './Icon';
import { pageUrl } from '@/lib/pages';
import { FooterFx } from './Effects';
import creativeWeb from '@/assets/creativeweb.png';

export function Footer({ lang, cats }: { lang: Lang; cats: CatNode[] }) {
  const help = [['order', pageUrl(lang, 'order')], ['deliveryPay', pageUrl(lang, 'delivery')], ['credit', pageUrl(lang, 'credit')], ['warrantyRet', pageUrl(lang, 'warranty')],
    ['contacts', pageUrl(lang, 'contacts')]] as const;
  const c = contacts();
  return (
    <footer>
      <FooterFx />
      <div className="wrap">
        {/* Newsletter block hidden 2026-12-20 (owner): no subscriber storage yet. Restore when a backend exists.
        <div className="news">
          <h4>{t(lang, 'news')}</h4>
          <form action="#" method="get">
            <input type="email" placeholder={t(lang, 'email')} aria-label={t(lang, 'email')} />
            <button type="button" className="btn p" style={{ border: 0, font: 'inherit', fontWeight: 600 }}>{t(lang, 'subscribe')}</button>
          </form>
        </div> */}
        <div className="fgrid">
          <div>
            <a className="logo" href={href(lang, "/")}><img src="/img/logo.png" alt="LED Computers" width={94} height={48} /></a>
            <p>{t(lang, 'tagline')}</p>
            <div className="soc">
              {/* same profiles as old led.am + the store's WhatsApp / Viber (contacts page) */}
              {c.fb && <a href={c.fb} target="_blank" rel="noopener" aria-label="Facebook"><span>f</span></a>}
              {c.ig && <a href={c.ig} target="_blank" rel="noopener" aria-label="Instagram"><span>ig</span></a>}
              {c.yt && <a href={c.yt} target="_blank" rel="noopener" aria-label="YouTube"><span>yt</span></a>}
              {c.wa && <a href={waUrl(c.wa)} target="_blank" rel="noopener" aria-label="WhatsApp"><span>wa</span></a>}
              {c.vb && <a href={vbUrl(c.vb)} aria-label="Viber"><span>vb</span></a>}
              {c.tg && <a href={tgUrl(c.tg)} target="_blank" rel="noopener" aria-label="Telegram"><span>tg</span></a>}
            </div>
          </div>
          <div><h5>{t(lang, 'catalog')}</h5><ul>
            {cats.map((c) => <li key={c.s}><a href={href(lang, `/${c.s}`)} style={{ color: 'inherit', textDecoration: 'none' }}>{pick(c.n, lang)}</a></li>)}
          </ul></div>
          <div><h5>{t(lang, 'customers')}</h5><ul>
            {help.map(([k, to]) => <li key={k}><a href={to} style={{ color: 'inherit', textDecoration: 'none' }}>{t(lang, k)}</a></li>)}
          </ul></div>
          <div><h5>{t(lang, 'contactsH')}</h5><ul>
            <li className="ci"><Icon name="pin" /><span>{t(lang, 'address')}</span></li>
            <li className="ci" style={{ color: '#fff', fontWeight: 600 }}><Icon name="call" /><span>{mainPhones().map((p, i) => <span key={p.num}>{i > 0 && ' · '}<a href={tel(p.num)} className="ft-l">{show(p.num)}</a></span>)}</span></li>
            <li className="ci"><Icon name="mail" /><span><a href={`mailto:${c.email}`} className="ft-l">{c.email}</a></span></li>
            <li className="ci"><Icon name="clock" /><span>{t(lang, 'hours')}</span></li>
          </ul></div>
        </div>
        <div className="legal"><span>{t(lang, 'legal')}</span>
          <div className="legal-r">
            <div className="pay"><span>ArCa</span><span>VISA</span><span>Mastercard</span><span>Idram</span></div>
            {/* studio credit: the site was made by Creative Web */}
            <a className="madeby" href="https://creativeweb.am/" target="_blank" rel="noopener">
              <span>{t(lang, 'madeBy')}</span><img src={creativeWeb.src} alt="Creative Web" width={105} height={30} loading="lazy" />
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
