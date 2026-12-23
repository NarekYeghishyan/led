'use client';
/**
 * ֏ / $ switch in the top bar. Prices are ֏ everywhere (API, orders, payment); with $ chosen, every "12 300 ֏" shown on
 * the page is rewritten to "$34" with the latest USD rate from Access `Курсы` (/api/shop/rate). Choice in localStorage `led-cur`.
 * Text nodes only (a MutationObserver follows React updates; the ֏ original is kept to switch back). Not on checkout /
 * tracking pages: the order is paid in ֏. Opt a block out with data-amd. body.cur-usd shows the "payment in drams" notes (UsdNote).
 */
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

const RE = /(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)[ \u00a0\u202f]?֏/g;
const orig = new WeakMap<Text, string>();
let busy = false;

const usd = (amd: number, rate: number) => {
  const v = amd / rate;
  const n = v >= 100 ? Math.round(v) : Math.round(v * 100) / 100;
  return `$${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}`;
};
function conv(node: Text, rate: number) {
  const src = node.nodeValue || '';
  if (!src.includes('֏') || node.parentElement?.closest('[data-amd],script,style,textarea')) return;
  orig.set(node, src);
  busy = true;
  node.nodeValue = src.replace(RE, (_m, d: string) => usd(Number(d.replace(/\D/g, '')), rate));
  busy = false;
}
function walk(root: Node, rate: number) {
  if (root.nodeType === 3) return conv(root as Text, rate);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) conv(n as Text, rate);
}
function restore() {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  busy = true;
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const o = orig.get(n);
    if (o !== undefined) { n.nodeValue = o; orig.delete(n); }
  }
  busy = false;
}

export function Currency() {
  const path = usePathname() || '/';
  const [cur, setCur] = useState<'amd' | 'usd'>('amd');
  const [rate, setRate] = useState<number | null>(null);
  const off = /\/(checkout|track-order)(\/|$)/.test(path);
  useEffect(() => {
    try { if (localStorage.getItem('led-cur') === 'usd') setCur('usd'); } catch { /* private mode */ }
    fetch('/api/shop/rate').then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.usd > 0) setRate(d.usd); }).catch(() => {});
  }, []);
  useEffect(() => {
    if (cur !== 'usd' || !rate || off) return;
    walk(document.body, rate);
    document.body.classList.add('cur-usd');
    const mo = new MutationObserver((ms) => {
      if (busy) return;
      for (const m of ms) {
        if (m.type === 'characterData') conv(m.target as Text, rate);
        else m.addedNodes.forEach((n) => walk(n, rate));
      }
    });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => { mo.disconnect(); document.body.classList.remove('cur-usd'); restore(); };
  }, [cur, rate, off, path]);
  if (!rate) return null;
  const pick = (c: 'amd' | 'usd') => { setCur(c); try { localStorage.setItem('led-cur', c); } catch { /* private mode */ } };
  return (
    <div className="pill cur" role="group" aria-label="Currency" title={`1 $ = ${rate} ֏`} data-amd>
      <button type="button" className={cur === 'amd' || off ? 'on' : undefined} onClick={() => pick('amd')}>֏</button>
      <button type="button" className={cur === 'usd' && !off ? 'on' : undefined} onClick={() => pick('usd')} disabled={off}>$</button>
    </div>
  );
}
