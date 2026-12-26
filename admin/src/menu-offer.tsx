/**
 * "Категории сайта" → a section: the blue block of the "Catalog" popup (backend storefront.ts `menu-offers`).
 * Automatic (deal of the day → discounted → newest with a photo), one chosen product, or an own text with a link.
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';

export interface OfferDraft { promoMode: 'product' | 'text' | null; promoCode: number | null; promoUrl: string | null; promoRu: string | null; promoHy: string | null; promoEn: string | null }
interface Card { code: number; name: string; price: number; image: string | null; oldPrice?: number | null }
interface Offer { kind: 'pick' | 'deal' | 'sale' | 'new' | 'text'; item?: Card; text?: string[]; url?: string }

const TX = {
  title: ['Синий блок в меню «Каталог»', 'Blue block in the "Catalog" popup'],
  note: ['Показывается справа в меню «Каталог» на компьютере (на телефоне и планшете его нет).', 'Shown on the right of the "Catalog" popup on computers (not on phones and tablets).'],
  auto: ['Автоматически', 'Automatic'], product: ['Выбрать товар', 'Pick a product'], text: ['Свой текст и ссылка', 'Own text and link'],
  autoHint: ['Сайт сам берёт товар из этого раздела: сначала товар дня, затем товар с самой большой скидкой, затем самый новый с фото.', 'The site takes a product of this section itself: the deal of the day, then the biggest discount, then the newest one with a photo.'],
  prodHint: ['Если товар закончится или будет снят с продажи, блок покажет товар, выбранный автоматически. Когда товар вернётся, он снова появится здесь.', 'If the product sells out or is taken off sale, the block shows an automatic one. When it is back, it is shown here again.'],
  textHint: ['Наличие и скидки здесь не проверяются: не забудьте убрать текст, когда предложение закончится.', 'Stock and discounts are not checked here: remember to remove the text when the offer ends.'],
  find: ['Название или код товара из этого раздела…', 'Name or code of a product in this section…'], nothing: ['Ничего не найдено среди товаров раздела на сайте', "Nothing found among this section's products on the site"],
  gone: ['сейчас нет на сайте, показывается автоматический товар', 'not on the site now, an automatic product is shown'], del: ['Убрать', 'Remove'],
  link: ['Ссылка кнопки (пусто = весь раздел)', 'Button link (empty = the whole section)'], linkPh: ['/assembly или https://…', '/assembly or https://…'],
  now: ['Сейчас на сайте', 'On the site now'], none: ['в разделе нет товаров на сайте', 'the section has no products on the site'],
  k_pick: ['выбран вами', 'picked by you'], k_deal: ['автоматически: товар дня', 'automatic: deal of the day'], k_sale: ['автоматически: самая большая скидка', 'automatic: the biggest discount'],
  k_new: ['автоматически: самый новый с фото', 'automatic: the newest with a photo'], k_text: ['ваш текст', 'your text'],
} as const;

export function MenuOffer({ sec, saved, draft, set }: { /** saved address of the section, '' for a new one */ sec: string; /** changes after each save: the preview is loaded again */ saved: string; draft: OfferDraft; set: (p: Partial<OfferDraft>) => void }) {
  const { lang } = useI18n();
  const tx = (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
  const [now, setNow] = useState<Offer | null | undefined>(undefined);
  const [card, setCard] = useState<Card | null | undefined>(undefined); // null = not on sale now
  const [q, setQ] = useState(''), [res, setRes] = useState<Card[] | null>(null);
  const code = draft.promoCode;
  useEffect(() => {
    if (sec) api<Record<string, Offer>>(`/shop/menu-offers?r=${encodeURIComponent(saved)}`).then((r) => setNow(r[sec] ?? null)).catch(() => setNow(undefined));
  }, [sec, saved]);
  useEffect(() => {
    if (!code) return;
    let on = true;
    setCard((c) => (c?.code === code ? c : undefined));
    api<{ items: Card[] }>(`/shop/products/by-ids?codes=${code}`).then((r) => { if (on) setCard(r.items[0] ?? null); }).catch(() => {});
    return () => { on = false; };
  }, [code, saved]);
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2 || !sec) { setRes(null); return; }
    let on = true;
    const tm = setTimeout(() => api<{ items: Card[] }>(`/shop/products?cat=${encodeURIComponent(sec)}&limit=8&q=${encodeURIComponent(s)}`)
      .then((r) => { if (on) setRes(r.items); }).catch(() => { if (on) setRes([]); }), 300);
    return () => { on = false; clearTimeout(tm); };
  }, [q, sec]);

  const row = (c: Card) => (
    <>
      {c.image ? <img src={c.image} alt="" /> : <i />}
      <span>#{c.code} {c.name}</span><b>{c.price.toLocaleString('ru-RU')} ֏</b>
    </>
  );
  return (
    <div className="mof">
      <h2>{tx('title')}</h2>
      <p className="muted small">{tx('note')}</p>
      <div className="mof-m" role="radiogroup">
        {([null, 'product', 'text'] as const).map((m) => (
          <label key={m ?? 'auto'} className="check"><input type="radio" name="mof" checked={(draft.promoMode ?? null) === m} onChange={() => set({ promoMode: m })} />{tx(m ?? 'auto')}</label>
        ))}
      </div>
      {!draft.promoMode && <p className="muted small">{tx('autoHint')}</p>}
      {draft.promoMode === 'product' && (
        <>
          <p className="muted small">{tx('prodHint')}</p>
          {code ? (
            <div className="mof-row">
              {card ? row(card) : <><i /><span className={card === null ? 'error' : 'muted'}>#{code}{card === null ? `: ${tx('gone')}` : '…'}</span></>}
              <button type="button" className="ghost" onClick={() => set({ promoCode: null })}>{tx('del')}</button>
            </div>
          ) : null}
          <input placeholder={tx('find')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
          {res && (
            <div className="mof-res">
              {res.map((c) => <button key={c.code} type="button" className="ghost mof-row" onClick={() => { setCard(c); set({ promoCode: c.code }); setQ(''); setRes(null); }}>{row(c)}</button>)}
              {!res.length && <p className="muted small">{tx('nothing')}</p>}
            </div>
          )}
        </>
      )}
      {draft.promoMode === 'text' && (
        <>
          <p className="muted small">{tx('textHint')}</p>
          <div className="cu-grid sc-names">
            <label>RU<input value={draft.promoRu ?? ''} maxLength={90} onChange={(e) => set({ promoRu: e.target.value })} /></label>
            <label>HY<input value={draft.promoHy ?? ''} maxLength={90} onChange={(e) => set({ promoHy: e.target.value })} lang="hy" /></label>
            <label>EN<input value={draft.promoEn ?? ''} maxLength={90} onChange={(e) => set({ promoEn: e.target.value })} lang="en" /></label>
            <label>{tx('link')}<input value={draft.promoUrl ?? ''} placeholder={tx('linkPh')} onChange={(e) => set({ promoUrl: e.target.value })} /></label>
          </div>
        </>
      )}
      {sec && now !== undefined && (
        <div className="mof-now">
          <small className="muted">{tx('now')}{now ? ` · ${tx(`k_${now.kind}`)}` : ''}</small>
          {now?.item ? <div className="mof-row">{row(now.item)}</div> : <div>{now?.text ? now.text[lang === 'ru' ? 0 : 2] : tx('none')}</div>}
        </div>
      )}
    </div>
  );
}
