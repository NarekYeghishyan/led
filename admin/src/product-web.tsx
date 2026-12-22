/**
 * Product card → "Website data" editor (plan step 8, backend product-web.ts): show on site, URL slug, old (sale) price,
 * description / SEO title / meta description in HY · RU · EN, corrections of the specs read from the name.
 * Access data stays read-only; only these site fields are saved (PATCH /api/admin/products/:id/web, logged in the journal).
 */
import { useEffect, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { WarrantyField } from './warranty';

type L3 = 'hy' | 'ru' | 'en';
type Web = Partial<Record<'desc' | 'title' | 'meta', Partial<Record<L3, string>>>>;
export interface WebFields { id: number; isVisible: boolean; inPriceList: boolean; slug: string | null; web: Web; oldPrice: number | null; specEdit: Record<string, string>;
  specialPrice: number | null; ownDiscount: number | null; promoFrom: string | null; promoTo: string | null;
  warranty: number | null; categoryWarranty: { months: number; category: string } | null }
interface SpecKey { k: string; names: [string, string, string]; group: string; options?: string[] }
type Auto = Record<'_brand' | '_other' | '_barcode' | '_weight' | '_code', string>;
interface SpecInfo { nameEn?: string; nameEnBy?: string | null; url: string; autoSlug: string; parsed: Record<string, string>; ai?: Record<string, string>; auto: Auto; keys: SpecKey[] }
/** Groups and order of the site's spec table (web product page GROUPS); extra rows = product page rows that are not name specs. */
const GROUPS: [string, string, string][] = [['main', 'Основные', 'General'], ['cpu', 'Процессор', 'Processor'], ['display', 'Экран', 'Display'],
  ['memory', 'Память и накопитель', 'Memory and storage'], ['graphics', 'Графика', 'Graphics'], ['ports', 'Связь и разъёмы', 'Connectivity'],
  ['power', 'Питание', 'Power'], ['body', 'Корпус и прочее', 'Body and other']];
const EXTRA: Record<string, [string, string]> = {
  _brand: ['Бренд', 'Brand'], _other: ['Характеристика (прочее из названия)', 'Feature (rest of the name)'],
  _weight: ['Вес', 'Weight'], _barcode: ['Артикул (код модели)', 'Part number'], _code: ['Код', 'Code'],
};

const TX = {
  title: ['Данные сайта', 'Website data'],
  note: ['Эти поля видит только сайт; данные магазина (Access) не меняются. Пустое поле = текст по умолчанию.', 'Only the website uses these; store data (Access) is not changed. Empty field = default text.'],
  visible: ['Показывать на сайте', 'Show on the website'],
  noList: ['Не показывается на сайте: в Access «Прайс-Лист» = Нет. Включите его в программе магазина — товар вернётся на сайт сам.', 'Not on the website: «Прайс-Лист» is off in Access. Turn it on in the store program and the product comes back by itself.'],
  nameEn: ['Название на английском (страницы /en)', 'English name (/en pages)'],
  nameEnAi: ['перевод AI — можно исправить; пусто = AI переведёт снова', 'AI translation — edit it if needed; empty = the AI translates again'],
  nameEnOwn: ['введено вручную — AI его не меняет', 'typed by hand — the AI keeps it'],
  nameEnNone: ['ещё нет — AI переведёт в течение 10 минут (только товары в наличии)', 'none yet — the AI translates it within 10 min (in-stock products)'],
  slug: ['URL (slug)', 'URL slug'], slugHint: ['пусто = из названия', 'empty = from the name'], slugNow: ['Сейчас на сайте', 'Live link'],
  warHint: ['своё значение важнее, чем у категории', 'the product’s own value wins over the category’s'],
  promo: ['Специальная цена и скидка', 'Special price and discount'],
  special: ['Специальная цена, ֏', 'Special price, ֏'], specialHint: ['цена на сайте вместо обычной; обычная зачёркнута', 'site price instead of the normal one, which is crossed out'],
  specialBad: ['не действует: должна быть меньше обычной цены', 'not used: must be below the normal price'],
  disc: ['Скидка, %', 'Discount, %'], discHint: ['от 1 до 90; важнее скидок из раздела «Скидки»', '1 to 90; wins over the rules on the Discounts page'],
  from: ['Действует с', 'Valid from'], to: ['по (включительно)', 'to (inclusive)'],
  promoNote: ['После последнего дня обычная цена вернётся сама. Без дат — действует постоянно. Если заполнены и цена, и скидка, действует специальная цена.', 'After the last day the normal price returns by itself. No dates = always. If both are filled, the special price is used.'],
  now: ['Обычная цена', 'Normal price'], onSite: ['в период акции', 'during the promo'],
  old: ['Старая цена, ֏ (скидка)', 'Old price, ֏ (sale)'], oldHint: ['показывается зачёркнутой, только если больше текущей цены', 'shown crossed out only when above the current price'],
  desc: ['Описание', 'Description'], seoT: ['SEO заголовок', 'SEO title'], seoD: ['SEO описание', 'SEO description'],
  specs: ['Характеристики', 'Specs'], specsMore: ['Показать все', 'Show all'], specsLess: ['Свернуть ▴', 'Show less ▴'], specsNote: ['Все строки таблицы «Характеристики» на странице товара, в том же порядке. Серым — значение по умолчанию (из названия или из Access). Введите значение, чтобы исправить; «скрыть» убирает строку с сайта.', 'Every row of the product page spec table, in the same order. Grey: the default value (from the name or Access). Type a value to correct it; "hide" removes the row from the site.'],
  codeNote: ['код товара в магазине — не меняется', 'store product code — cannot be changed'],
  hide: ['скрыть', 'hide'], add: ['+ характеристика', '+ spec'], none: ['—', '—'],
  ai: ['✨ Заполнить AI', '✨ Fill with AI'], aiBusy: ['AI пишет… (до минуты)', 'AI is writing… (up to a minute)'],
  aiConfirm: ['AI заменит описание и SEO-поля во всех трёх языках. Продолжить?', 'AI will replace the description and SEO fields in all three languages. Continue?'],
  aiDone: ['AI заполнил поля HY · RU · EN — проверьте текст и нажмите «Сохранить»', 'AI filled HY · RU · EN — check the text and press Save'],
  aiNote: ['AI получает только название, бренд, характеристики и категорию (без цен).', 'The AI gets only the name, brand, specs and category (no prices).'],
  save: ['Сохранить', 'Save'], saving: ['Сохранение…', 'Saving…'], saved: ['Сохранено — сайт обновится через несколько секунд', 'Saved — the website updates in a few seconds'],
} as const;
const num = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const LANGS: [L3, string][] = [['hy', 'HY'], ['ru', 'RU'], ['en', 'EN']];

export function ProductWeb({ p, price, onSaved }: { p: WebFields; price: number | null; onSaved?: () => void }) {
  const { lang } = useI18n();
  const tx = (k: keyof typeof TX) => TX[k][lang === 'ru' ? 0 : 1];
  const [f, setF] = useState(() => ({ warranty: p.warranty, isVisible: p.isVisible, slug: p.slug || '', oldPrice: p.oldPrice ? String(p.oldPrice) : '', web: p.web || {}, specEdit: p.specEdit || {},
    specialPrice: p.specialPrice ? String(p.specialPrice) : '', ownDiscount: p.ownDiscount ? String(p.ownDiscount) : '', promoFrom: p.promoFrom || '', promoTo: p.promoTo || '' }));
  const [tab, setTab] = useState<L3>('hy');
  const [specs, setSpecs] = useState<SpecInfo | null>(null);
  const [extra, setExtra] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [nameEn, setNameEn] = useState<string | null>(null); // null = not touched
  const [specsAll, setSpecsAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(''), [err, setErr] = useState('');
  useEffect(() => { api<SpecInfo>(`/admin/products/${p.id}/web/specs`).then(setSpecs).catch(() => {}); }, [p.id]);

  const setWeb = (k: 'desc' | 'title' | 'meta', v: string) => setF({ ...f, web: { ...f.web, [k]: { ...(f.web[k] || {}), [tab]: v } } });
  const save = async () => {
    setBusy(true); setMsg(''); setErr('');
    try {
      await api(`/admin/products/${p.id}/web`, { method: 'PATCH', body: JSON.stringify({ ...f, oldPrice: f.oldPrice.trim() === '' ? null : Number(f.oldPrice.replace(/\s/g, '')),
        specialPrice: special || null, ownDiscount: disc || null, ...(nameEn !== null ? { nameEn } : {}), promoFrom: f.promoFrom || null, promoTo: f.promoTo || null }) });
      setMsg(tx('saved')); onSaved?.();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const special = Number(f.specialPrice.replace(/\s/g, ''));
  const disc = Number(f.ownDiscount.replace(',', '.'));
  const promoPrice = !price ? null : special > 0 && special < price ? special : disc >= 1 && disc <= 90 ? Math.round(price * (100 - disc) / 10000) * 100 : null;
  const [aiBusy, setAiBusy] = useState(false);
  const fillAi = async () => {
    const has = (['desc', 'title', 'meta'] as const).some((k) => LANGS.some(([l]) => f.web[k]?.[l]));
    if (has && !confirm(tx('aiConfirm'))) return;
    setAiBusy(true); setMsg(''); setErr('');
    try {
      const d = await api<Web>(`/admin/products/${p.id}/web/ai`, { method: 'POST' });
      setF((cur) => ({ ...cur, web: { desc: { ...cur.web.desc, ...d.desc }, title: { ...cur.web.title, ...d.title }, meta: { ...cur.web.meta, ...d.meta } } }));
      setMsg(tx('aiDone'));
    } catch (e) { setErr((e as Error).message); } finally { setAiBusy(false); }
  };
  const name = (k: SpecKey) => (lang === 'ru' ? k.names[0] : k.names[2]);
  const L = lang === 'ru' ? 0 : 1;
  const shown = specs ? specs.keys.filter((k) => specs.parsed[k.k] !== undefined || f.specEdit[k.k] !== undefined) : [];
  /** value options typed in admin "Характеристики" → suggestions (datalist) */
  const opts = (k: string) => specs?.keys.find((x) => x.k === k)?.options || [];
  const setEdit = (k: string, v: string | undefined) => { const e = { ...f.specEdit }; if (v === undefined) delete e[k]; else e[k] = v; setF({ ...f, specEdit: e }); };
  /** one editable row: default value | correction | hide */
  const row = (k: string, label: string, auto: string) => {
    const e = f.specEdit[k], hidden = e === '';
    if (k === '_code') return (
      <tr key={k}><td>{label}</td><td>{auto}</td><td className="muted small" colSpan={2}>{tx('codeNote')}</td></tr>);
    return (
      <tr key={k}>
        <td>{label}</td>
        <td className="muted">{auto || tx('none')}{specs?.ai?.[k] && <> <a className="tag" href={specs.ai[k]} target="_blank" rel="noreferrer" title={specs.ai[k]}>AI ↗</a></>}</td>
        <td>{k === '_other'
          ? <textarea rows={2} value={e ?? ''} disabled={hidden} placeholder={auto} onChange={(ev) => setEdit(k, ev.target.value || undefined)} />
          : <>
            <input value={e ?? ''} disabled={hidden} placeholder={auto} list={opts(k).length ? `so-${k}` : undefined} onChange={(ev) => setEdit(k, ev.target.value || undefined)} />
            {opts(k).length > 0 && <datalist id={`so-${k}`}>{opts(k).map((o) => <option key={o} value={o} />)}</datalist>}
          </>}</td>
        <td><label className="check"><input type="checkbox" checked={hidden} onChange={(ev) => setEdit(k, ev.target.checked ? '' : undefined)} /> {tx('hide')}</label></td>
      </tr>
    );
  };
  const old = Number(f.oldPrice.replace(/\s/g, ''));

  return (
    <form className="card cu-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h2>{tx('title')}</h2>
      <p className="muted small">{tx('note')}</p>
      {err && <div className="error">{err}</div>}
      {msg && <div className="success">{msg}</div>}
      <label className="check"><input type="checkbox" checked={p.inPriceList && f.isVisible} disabled={!p.inPriceList} onChange={(e) => setF({ ...f, isVisible: e.target.checked })} /> {tx('visible')}</label>
      {!p.inPriceList && <p className="small" style={{ margin: '-4px 0 0', color: 'var(--warn, #B45309)' }}>{tx('noList')}</p>}
      <div className="cu-grid">
        <label>{tx('nameEn')}<input lang="en" value={nameEn ?? specs?.nameEn ?? ''} placeholder={specs?.nameEn || ''} onChange={(e) => setNameEn(e.target.value)} />
          {specs && <small className="muted">{(nameEn ?? specs.nameEn) ? (specs.nameEnBy === 'ai' && nameEn === null ? tx('nameEnAi') : tx('nameEnOwn')) : tx('nameEnNone')}</small>}</label>
        <label>{tx('slug')}<input value={f.slug} placeholder={specs?.autoSlug || tx('slugHint')} onChange={(e) => setF({ ...f, slug: e.target.value })} />
          {specs && <small className="muted">{tx('slugNow')}: <a href={specs.url} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all' }}>{location.origin}{specs.url}</a></small>}</label>
        <label>{tx('old')}<input inputMode="numeric" value={f.oldPrice} onChange={(e) => setF({ ...f, oldPrice: e.target.value })} />
          <small className={old && price && old <= price ? 'error' : 'muted'}>{tx('oldHint')}</small></label>
        <WarrantyField value={f.warranty} from={p.categoryWarranty} onChange={(warranty) => setF({ ...f, warranty })} hint={tx('warHint')} />
      </div>
      <h2>{tx('promo')}</h2>
      <div className="cu-grid">
        <label>{tx('special')}<input inputMode="numeric" value={f.specialPrice} onChange={(e) => setF({ ...f, specialPrice: e.target.value.replace(/[^\d\s]/g, '') })} />
          <small className={special && price && special >= price ? 'error' : 'muted'}>{tx(special && price && special >= price ? 'specialBad' : 'specialHint')}</small></label>
        <label>{tx('disc')}<input inputMode="decimal" value={f.ownDiscount} onChange={(e) => setF({ ...f, ownDiscount: e.target.value.replace(/[^\d.,]/g, '') })} />
          <small className="muted">{tx('discHint')}</small></label>
        <label>{tx('from')}<input type="date" value={f.promoFrom} max={f.promoTo || undefined} onChange={(e) => setF({ ...f, promoFrom: e.target.value })} /></label>
        <label>{tx('to')}<input type="date" value={f.promoTo} min={f.promoFrom || undefined} onChange={(e) => setF({ ...f, promoTo: e.target.value })} /></label>
      </div>
      <p className="muted small">{price ? <>{tx('now')}: <b>{num(price)} ֏</b>{promoPrice ? <> → {tx('onSite')} <b>{num(promoPrice)} ֏</b></> : null}. </> : null}{tx('promoNote')}</p>
      <div className="seg" role="tablist" style={{ display: 'flex', gap: 6 }}>
        {LANGS.map(([l, n]) => (
          <button type="button" key={l} className={tab === l ? '' : 'ghost'} onClick={() => setTab(l)}
            style={{ padding: '4px 12px' }}>{n}{f.web.desc?.[l] ? ' ✓' : ''}</button>
        ))}
        <button type="button" className="ghost" disabled={aiBusy || busy} onClick={fillAi} style={{ marginLeft: 'auto', padding: '4px 12px' }}
          title={tx('aiNote')}>{aiBusy ? tx('aiBusy') : tx('ai')}</button>
      </div>
      <label>{tx('desc')} ({tab.toUpperCase()})<textarea rows={8} value={f.web.desc?.[tab] || ''} onChange={(e) => setWeb('desc', e.target.value)} /></label>
      <label>{tx('seoT')} ({tab.toUpperCase()}) <small className="muted">{(f.web.title?.[tab] || '').length}/60</small>
        <input value={f.web.title?.[tab] || ''} maxLength={120} onChange={(e) => setWeb('title', e.target.value)} /></label>
      <label>{tx('seoD')} ({tab.toUpperCase()}) <small className="muted">{(f.web.meta?.[tab] || '').length}/160</small>
        <textarea rows={2} maxLength={300} value={f.web.meta?.[tab] || ''} onChange={(e) => setWeb('meta', e.target.value)} /></label>

      <h2>{tx('specs')}</h2>
      <p className="muted small">{tx('specsNote')}</p>
      {specs && (
        <table className="tbl">
          <tbody>
            {(() => { const all = GROUPS.flatMap(([g, ru, en]) => {
              const extra = g === 'main' ? ['_brand', '_other'] : g === 'body' ? ['_weight', '_barcode', '_code'] : [];
              const list = shown.filter((k) => k.group === g);
              if (!list.length && !extra.length) return null;
              return [
                <tr key={`g-${g}`}><th colSpan={4} style={{ textAlign: 'left', paddingTop: 14 }}>{L ? en : ru}</th></tr>,
                ...(g === 'main' ? extra.map((k) => row(k, EXTRA[k][L], specs.auto[k as keyof Auto])) : []),
                ...list.map((k) => row(k.k, name(k), specs.parsed[k.k] ?? '')),
                ...(g !== 'main' ? extra.map((k) => row(k, EXTRA[k][L], specs.auto[k as keyof Auto])) : []),
              ];
            }).filter(Boolean) as React.ReactElement[]; const nx = all.findIndex((r, i) => i > 0 && String(r.key).startsWith('g-')), LIM = nx < 0 ? all.length : nx;
            return [...(specsAll ? all : all.slice(0, LIM)),
              all.length > LIM ? <tr key="more"><td colSpan={4} style={{ textAlign: 'center' }}>
                <button type="button" className="ghost" onClick={() => setSpecsAll(!specsAll)}>
                  {specsAll ? tx('specsLess') : `${tx('specsMore')} (${all.slice(LIM).filter((r) => !String(r.key).startsWith('g-')).length}) ▾`}</button></td></tr> : null]; })()}
          </tbody>
        </table>
      )}
      {specs && (
        <div className="spec-add" style={{ position: 'relative' }}>
          <input value={extra} placeholder={tx('add') + ' — ' + (navigator.language.startsWith('en') ? 'search…' : 'поиск…')}
            onFocus={() => setAddOpen(true)} onBlur={() => setTimeout(() => setAddOpen(false), 150)}
            onChange={(e) => { setExtra(e.target.value); setAddOpen(true); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { setExtra(''); setAddOpen(false); } }} />
          {addOpen && (() => {
            const q = extra.trim().toLowerCase();
            const list = specs.keys.filter((k) => !shown.includes(k)).filter((k) => !q || name(k).toLowerCase().includes(q) || k.k.toLowerCase().includes(q));
            return <div style={{ position: 'absolute', left: 0, right: 0, bottom: '100%', maxHeight: 280, overflowY: 'auto', background: 'var(--card, #fff)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,.15)', zIndex: 20 }}>
              {list.length ? list.map((k) => <div key={k.k} style={{ padding: '7px 12px', cursor: 'pointer' }}
                onMouseDown={(e) => { e.preventDefault(); setExtra(''); setAddOpen(false); setF({ ...f, specEdit: { ...f.specEdit, [k.k]: f.specEdit[k.k] || ' ' } }); }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(20,104,220,.08)')} onMouseLeave={(e) => (e.currentTarget.style.background = '')}>
                {name(k)}</div>) : <div style={{ padding: '7px 12px', opacity: .6 }}>—</div>}
            </div>; })()}
        </div>
      )}
      <button disabled={busy}>{busy ? tx('saving') : tx('save')}</button>
    </form>
  );
}
