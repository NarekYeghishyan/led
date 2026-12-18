/**
 * "Статусы клиентов" (/admin/loyalty, super admin): tiers by purchases over a period → discount % (backend loyalty.ts,
 * settings in site_blocks 'loyalty'). Live card previews, a ladder with how many customers land in each tier for the
 * unsaved draft (POST /admin/loyalty/preview), top customers per tier. Also: CustomerLoyalty block for the customer card
 * (status, progress, hand tier) and the LoyaltyCard look shared with the site's account page (CSS .lc in styles.css).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { useI18n } from './i18n';

type L3 = { hy: string; ru: string; en: string };
const LOOKS = ['bronze', 'silver', 'gold', 'platinum', 'black', 'blue'] as const;
type Look = (typeof LOOKS)[number];
export interface Tier { id: string; name: L3; min: number; pct: number; look: Look; perk: L3 }
interface Loyalty { on: boolean; months: number; legacy: boolean; tiers: Tier[] }
interface Dist { tiers: { id: string; count: number; hand: number; top: { id: number; name: string | null; phone: string | null; spent: number; orders: number; hand: boolean }[] }[]; buyers: number; almost: number }
interface Status { on: boolean; spent: number; months: number; since: string; orders: number; tier: Tier | null; earned: string | null;
  manual: { tier: string; until: string | null; note: string | null } | null; next: Tier | null; toNext: number; progress: number; tiers: Tier[]; card: string; name: string | null }

const TX = {
  title: ['Статусы клиентов', 'Customer status'],
  intro: ['Чем больше клиент покупает за период, тем выше его статус и скидка. Статус — виртуальная карта в личном кабинете; скидка применяется сама при заказе, когда клиент вошёл на сайт. Со скидками и спецценами не суммируется: клиент получает лучшую из двух цен.',
    'The more a customer buys in the period, the higher their status and discount. The status is a virtual card in the account; the discount applies by itself to orders of a logged-in customer. It never stacks with sales: the customer gets the better of the two prices.'],
  rules: ['Правила', 'Rules'], on: ['Программа включена', 'Programme is on'],
  months: ['Период подсчёта, месяцев', 'Counting period, months'],
  monthsN: ['Скользящий: последние N месяцев от сегодняшнего дня. Старые покупки «выходят» из суммы, статус может понизиться.', 'Rolling: the last N months from today. Old purchases drop out, the status can go down.'],
  legacy: ['Учитывать заказы старого сайта led.am', 'Count orders of the old led.am site'],
  legacyN: ['На led.am заказы почти никогда не отмечались выполненными, поэтому считаются все, кроме «в обработке». Заказы нового сайта считаются только в статусе «Выполнен».',
    'led.am almost never marked orders as completed, so all but "in process" count. New-site orders count only when "Done".'],
  tiers: ['Статусы', 'Tiers'], add: ['+ Добавить статус', '+ Add tier'], del: ['Удалить', 'Delete'],
  from: ['Покупки от, ֏', 'Purchases from, ֏'], pct: ['Скидка, %', 'Discount, %'], look: ['Вид карты', 'Card look'],
  perk: ['Привилегия (необязательно)', 'Perk (optional)'], perkPh: ['например: бесплатная доставка', 'e.g. free delivery'],
  name: ['Название', 'Name'],
  ladder: ['Лестница и клиенты', 'Ladder and customers'],
  ladderN: ['Считается по черновику — видно, сколько клиентов попадёт в каждый статус, ещё до сохранения.', 'Counted from the draft — see how many customers land in each tier before saving.'],
  buyers: ['клиентов с покупками за период', 'customers with purchases in the period'],
  almost: ['близко к следующему статусу (≥ 80 %)', 'close to the next tier (≥ 80 %)'],
  people: ['клиентов', 'customers'], byHand: ['вручную', 'by hand'], none: ['Пока никого', 'Nobody yet'],
  save: ['Сохранить', 'Save'], saving: ['Сохранение…', 'Saving…'], saved: ['Сохранено — сайт обновится в течение минуты', 'Saved — the site updates within a minute'],
  noTiers: ['Нет ни одного статуса — скидки не будет.', 'No tiers — no discount.'],
  spent: ['Покупки за', 'Purchases in'], mo: ['мес.', 'mo'], orders: ['заказов', 'orders'],
  toNext: ['до статуса', 'to'], top: ['Максимальный статус', 'Top tier'], noStatus: ['Без статуса', 'No status'],
  hand: ['Статус вручную', 'Hand tier'], handN: ['Например, для тех, кто много покупает в магазине. Клиент получает больший из двух: ручной или заработанный.',
    'E.g. for customers who buy a lot in the store. The customer gets the higher of the two: hand or earned.'],
  handNone: ['— не назначать —', '— none —'], until: ['До (включительно, пусто = бессрочно)', 'Until (inclusive, empty = no end)'], note: ['Причина (видно только в админке)', 'Reason (admin only)'],
  apply: ['Применить', 'Apply'], earned: ['заработан', 'earned'], manualOn: ['назначен вручную', 'given by hand'], off: ['Программа выключена', 'Programme is off'],
  member: ['Участник', 'Member'],
} as const;
type K = keyof typeof TX;
const LOOK_NAMES: Record<Look, [string, string]> = { bronze: ['Бронза', 'Bronze'], silver: ['Серебро', 'Silver'], gold: ['Золото', 'Gold'],
  platinum: ['Платина', 'Platinum'], black: ['Чёрная', 'Black'], blue: ['Фирменная', 'Brand'] };

export const money = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ֏`;
const short = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)} млн` : n >= 1e3 ? `${Math.round(n / 1e3)} тыс` : String(n));
const tname = (t: Tier, ru: boolean) => (ru ? t.name.ru || t.name.hy || t.name.en : t.name.en || t.name.ru);

/** The virtual card (same look as the site's account page). */
export function LoyaltyCard({ tier, number = 'LED 0000 0042', holder = 'ANNA PETROSYAN', ru = true, small = false }: { tier: Tier | null; number?: string; holder?: string; ru?: boolean; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    ref.current!.style.setProperty('--rx', `${(0.5 - y) * 10}deg`); ref.current!.style.setProperty('--ry', `${(x - 0.5) * 14}deg`);
    ref.current!.style.setProperty('--gx', `${x * 100}%`); ref.current!.style.setProperty('--gy', `${y * 100}%`);
  };
  const leave = () => { ['--rx', '--ry'].forEach((v) => ref.current!.style.setProperty(v, '0deg')); };
  return (
    <div ref={ref} className={`lc lc-${tier?.look || 'none'}${small ? ' lc-sm' : ''}`} onPointerMove={move} onPointerLeave={leave}>
      <div className="lc-glare" />
      <div className="lc-top"><b className="lc-brand">LED<span>Computers</span></b><span className="lc-pct">{tier ? `−${tier.pct}%` : '0%'}</span></div>
      <svg className="lc-chip" viewBox="0 0 40 30" aria-hidden="true"><rect x="1" y="1" width="38" height="28" rx="6" /><path d="M1 10h12v10H1M39 10H27v10h12M13 1v28M27 1v28M13 15h14" /></svg>
      <div className="lc-tier">{tier ? tname(tier, ru) : (ru ? 'Без статуса' : 'No status')}</div>
      <div className="lc-bot"><span className="lc-num">{number}</span><span className="lc-holder">{holder}</span></div>
    </div>
  );
}

const blank = (n: number, min: number, pct: number): Tier => ({ id: `t${Date.now().toString(36)}${n}`, name: { hy: '', ru: '', en: '' }, min, pct, look: 'platinum', perk: { hy: '', ru: '', en: '' } });

export function LoyaltyPage() {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  const ru = lang === 'ru', tx = (k: K) => TX[k][ru ? 0 : 1];
  const [f, setF] = useState<Loyalty | null>(null);
  const [dist, setDist] = useState<Dist | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [perr, setPerr] = useState('');
  useEffect(() => { api<{ data: Loyalty }>('/admin/site-blocks/loyalty').then((r) => setF(r.data)).catch((e) => setErr(e.message)); }, []);

  // live preview of the draft (debounced)
  const draft = useMemo(() => (f ? JSON.stringify(f) : ''), [f]);
  useEffect(() => {
    if (!draft) return;
    const h = setTimeout(() => api<Dist>('/admin/loyalty/preview', { method: 'POST', body: draft }).then((d) => { setDist(d); setPerr(''); }).catch((e) => setPerr(e.message)), 400);
    return () => clearTimeout(h);
  }, [draft]);

  if (!f) return err ? <div className="error">{err}</div> : <p className="muted">…</p>;
  const set = (x: Partial<Loyalty>) => { setMsg(''); setF({ ...f, ...x }); };
  const setTier = (i: number, x: Partial<Tier>) => set({ tiers: f.tiers.map((t, k) => (k === i ? { ...t, ...x } : t)) });
  const sorted = [...f.tiers].sort((a, b) => a.min - b.min);
  const maxMin = Math.max(1, ...f.tiers.map((t) => t.min)) * 1.15;

  async function save() {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await api<{ data: Loyalty }>('/admin/site-blocks/loyalty', { method: 'PUT', body: JSON.stringify(f) });
      setF(r.data); setMsg(tx('saved'));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  const selTier = dist?.tiers.find((t) => t.id === sel);

  return (
    <>
      <header className="page-head"><h1>{tx('title')}</h1></header>
      <p className="muted" style={{ maxWidth: 920 }}>{tx('intro')}</p>

      <div className="ly-wrap">
        <div className="ly-main">
          <section className="card">
            <h2>{tx('rules')}</h2>
            <label className="check"><input type="checkbox" checked={f.on} onChange={(e) => set({ on: e.target.checked })} /> {tx('on')}</label>
            <div className="ly-rule">
              <label>{tx('months')}
                <div className="ly-seg">{[3, 6, 12, 24].map((m) => <button key={m} type="button" className={f.months === m ? 'on' : ''} onClick={() => set({ months: m })}>{m}</button>)}
                  <input type="number" min={1} max={60} value={f.months} onChange={(e) => set({ months: Math.max(1, Math.min(60, +e.target.value || 1)) })} /></div>
              </label>
              <p className="muted small">{tx('monthsN')}</p>
            </div>
            <label className="check"><input type="checkbox" checked={f.legacy} onChange={(e) => set({ legacy: e.target.checked })} /> {tx('legacy')}</label>
            <p className="muted small">{tx('legacyN')}</p>
          </section>

          <section className="card" style={{ marginTop: 16 }}>
            <h2>{tx('tiers')}</h2>
            {!f.tiers.length && <p className="muted">{tx('noTiers')}</p>}
            <div className="ly-tiers">
              {f.tiers.map((t, i) => (
                <div key={t.id} className="ly-tier">
                  <LoyaltyCard tier={t} ru={ru} small />
                  <div className="ly-fields">
                    <div className="ly-row3">
                      <label>{tx('name')} RU<input value={t.name.ru} onChange={(e) => setTier(i, { name: { ...t.name, ru: e.target.value } })} /></label>
                      <label>HY<input value={t.name.hy} onChange={(e) => setTier(i, { name: { ...t.name, hy: e.target.value } })} /></label>
                      <label>EN<input value={t.name.en} onChange={(e) => setTier(i, { name: { ...t.name, en: e.target.value } })} /></label>
                    </div>
                    <div className="ly-row2">
                      <label>{tx('from')}<input inputMode="numeric" value={t.min ? String(t.min).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : ''}
                        onChange={(e) => setTier(i, { min: +e.target.value.replace(/\D/g, '') || 0 })} /></label>
                      <label>{tx('pct')}<input type="number" step={0.5} min={0.5} max={50} value={t.pct} onChange={(e) => setTier(i, { pct: +e.target.value })} /></label>
                    </div>
                    <div className="ly-looks" role="radiogroup" aria-label={tx('look')}>
                      {LOOKS.map((l) => <button key={l} type="button" title={LOOK_NAMES[l][ru ? 0 : 1]} aria-checked={t.look === l} role="radio"
                        className={`ly-sw lc-${l}${t.look === l ? ' on' : ''}`} onClick={() => setTier(i, { look: l })} />)}
                    </div>
                    <button type="button" className="link small" onClick={() => setOpen(open === t.id ? null : t.id)}>{tx('perk')} {open === t.id ? '▴' : '▾'}{t.perk.ru ? ` · ${t.perk.ru}` : ''}</button>
                    {open === t.id && <div className="ly-row3">
                      {(['ru', 'hy', 'en'] as const).map((l) => <label key={l}>{l.toUpperCase()}<input placeholder={l === 'ru' ? tx('perkPh') : ''} value={t.perk[l]}
                        onChange={(e) => setTier(i, { perk: { ...t.perk, [l]: e.target.value } })} /></label>)}
                    </div>}
                  </div>
                  <button type="button" className="ly-del" title={tx('del')} onClick={() => set({ tiers: f.tiers.filter((_, k) => k !== i) })}>×</button>
                </div>
              ))}
            </div>
            {f.tiers.length < 8 && <button type="button" onClick={() => {
              const last = sorted[sorted.length - 1];
              set({ tiers: [...f.tiers, blank(f.tiers.length, last ? last.min * 2 : 500000, last ? Math.min(50, last.pct + 2) : 5)] });
            }}>{tx('add')}</button>}
          </section>

          <div className="ly-save">
            <button className="primary" disabled={busy} onClick={save}>{busy ? tx('saving') : tx('save')}</button>
            {msg && <span className="success-inline">✓ {msg}</span>}
            {err && <span className="error-inline">{err}</span>}
          </div>
        </div>

        <aside className="ly-side">
          <section className="card">
            <h2>{tx('ladder')}</h2>
            <p className="muted small">{tx('ladderN')}</p>
            {perr && <div className="error">{perr}</div>}
            <div className="ly-track">
              <div className="ly-line" />
              {sorted.map((t) => {
                const d = dist?.tiers.find((x) => x.id === t.id);
                return (
                  <button key={t.id} type="button" className={`ly-mark${sel === t.id ? ' on' : ''}`} style={{ left: `${(t.min / maxMin) * 100}%` }} onClick={() => setSel(sel === t.id ? null : t.id)}>
                    <i className={`lc-${t.look}`} /><b>{tname(t, ru) || '…'}</b><small>{short(t.min)}</small><em>{d ? d.count : '…'}</em>
                  </button>
                );
              })}
            </div>
            {dist && <div className="ly-kpi">
              <div><b>{dist.buyers}</b><span>{tx('buyers')}</span></div>
              <div><b>{dist.almost}</b><span>{tx('almost')}</span></div>
            </div>}
            <div className="ly-dist">
              {sorted.map((t) => {
                const d = dist?.tiers.find((x) => x.id === t.id);
                return (
                  <button key={t.id} type="button" className={`ly-drow${sel === t.id ? ' on' : ''}`} onClick={() => setSel(sel === t.id ? null : t.id)}>
                    <i className={`lc-${t.look}`} /><span>{tname(t, ru) || '…'} <small className="muted">−{t.pct}%</small></span>
                    <b>{d?.count ?? '…'}</b>{d?.hand ? <small className="muted">{d.hand} {tx('byHand')}</small> : null}
                  </button>
                );
              })}
            </div>
            {selTier && <div className="ly-people">
              {!selTier.top.length ? <p className="muted">{tx('none')}</p> : selTier.top.map((p) => (
                <Link key={p.id} to={`/customers/${p.id}`} className="ly-person">
                  <span>{p.name || p.phone || `#${p.id}`}{p.hand && <span className="tag">{tx('byHand')}</span>}</span>
                  <span className="muted small">{p.orders} {tx('orders')}</span><b>{money(p.spent)}</b>
                </Link>
              ))}
            </div>}
          </section>
        </aside>
      </div>
    </>
  );
}

/** Customer card block: card, progress, hand tier. */
export function CustomerLoyalty({ id }: { id: number }) {
  const { lang } = useI18n() as { lang: 'ru' | 'en' };
  const ru = lang === 'ru', tx = (k: K) => TX[k][ru ? 0 : 1];
  const [s, setS] = useState<Status | null>(null);
  const [h, setH] = useState({ tier: '', until: '', note: '' });
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  const fill = (x: Status) => { setS(x); setH({ tier: x.manual?.tier || '', until: x.manual?.until || '', note: x.manual?.note || '' }); };
  useEffect(() => { api<Status>(`/admin/loyalty/customer/${id}`).then(fill).catch((e) => setErr(e.message)); }, [id]);
  if (!s) return err ? <div className="error">{err}</div> : null;

  async function apply() {
    setBusy(true); setErr(''); setMsg('');
    try { fill(await api<Status>(`/admin/loyalty/customer/${id}`, { method: 'PUT', body: JSON.stringify({ tier: h.tier || null, until: h.until || null, note: h.note }) })); setMsg('✓'); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  const byHand = s.tier && s.earned !== s.tier.id;
  return (
    <section className="card ly-cust">
      <h2>{tx('title')}</h2>
      {!s.on && <p className="tag">{tx('off')}</p>}
      <div className="ly-cust-in">
        <LoyaltyCard tier={s.tier} number={s.card} holder={(s.name || '').toUpperCase()} ru={ru} small />
        <div>
          <div className="ly-big">{s.tier ? `${tname(s.tier, ru)} · −${s.tier.pct}%` : tx('noStatus')}
            {s.tier && <span className="tag">{byHand ? tx('manualOn') : tx('earned')}</span>}</div>
          <div className="muted small">{tx('spent')} {s.months} {tx('mo')}: <b>{money(s.spent)}</b> · {s.orders} {tx('orders')}</div>
          <div className="ly-prog"><i style={{ width: `${s.progress * 100}%` }} /></div>
          <div className="small">{s.next ? <>{money(s.toNext)} {tx('toNext')} «{tname(s.next, ru)}» (−{s.next.pct}%)</> : tx('top')}</div>
        </div>
      </div>
      <h3 className="small" style={{ marginTop: 14 }}>{tx('hand')}</h3>
      <p className="muted small">{tx('handN')}</p>
      <div className="ly-row3">
        <label>{tx('hand')}<select value={h.tier} onChange={(e) => setH({ ...h, tier: e.target.value })}>
          <option value="">{tx('handNone')}</option>{s.tiers.map((t) => <option key={t.id} value={t.id}>{tname(t, ru)} (−{t.pct}%)</option>)}
        </select></label>
        <label>{tx('until')}<input type="date" value={h.until} disabled={!h.tier} onChange={(e) => setH({ ...h, until: e.target.value })} /></label>
        <label>{tx('note')}<input value={h.note} disabled={!h.tier} onChange={(e) => setH({ ...h, note: e.target.value })} /></label>
      </div>
      <div className="ly-save"><button disabled={busy} onClick={apply}>{tx('apply')}</button>{msg && <span className="success-inline">{msg}</span>}{err && <span className="error-inline">{err}</span>}</div>
    </section>
  );
}
