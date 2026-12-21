'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';

/** Product photos: thumbnails, main photo with ‹ › and swipe, click → full-screen lightbox (.lb.open). Template classes (product.css). */
export function Gallery({ images, alt, placeholder }: { images: string[]; alt: string; placeholder: string }) {
  const pics = images.length ? images : [placeholder];
  const [i, setI] = useState(0);
  const [lb, setLb] = useState(false);
  const x0 = useRef<number | null>(null);
  const go = (d: number) => setI((v) => (v + d + pics.length) % pics.length);
  useEffect(() => {
    if (!lb) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setLb(false); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
    addEventListener('keydown', k);
    const o = document.body.style.overflow; document.body.style.overflow = 'hidden'; // no page scroll under the lightbox
    return () => { removeEventListener('keydown', k); document.body.style.overflow = o; };
  });
  const many = pics.length > 1;
  // Main photo = a native horizontal scroll track with scroll-snap: the phone's own scrolling does the swipe
  // (works on every browser, no gesture code). Arrows / thumbs scroll the track; the index follows the scroll position.
  const trk = useRef<HTMLDivElement>(null);
  const show = (n: number) => { const t = trk.current; const k = (n + pics.length) % pics.length; setI(k); if (t) t.scrollTo({ left: k * t.clientWidth, behavior: 'smooth' }); };
  const onScroll = () => { const t = trk.current; if (!t || !t.clientWidth) return; const k = Math.round(t.scrollLeft / t.clientWidth); if (k !== i && k >= 0 && k < pics.length) setI(k); };
  const arrow = (d: number) => (e: React.MouseEvent) => { e.stopPropagation(); e.preventDefault(); if (lb) go(d); else show(i + d); };
  // swipe in the full-screen view (one picture there, no track)
  const sw = {
    onTouchStart: (e: React.TouchEvent) => { x0.current = e.touches[0].clientX; },
    onTouchEnd: (e: React.TouchEvent) => { if (x0.current === null) return; const d = e.changedTouches[0].clientX - x0.current; x0.current = null; if (many && Math.abs(d) > 40) { e.preventDefault(); go(d < 0 ? 1 : -1); } },
  };
  // Thumbnail column: never taller than the main photo; scrolls inside, ▲ ▼ appear when photos don't fit.
  const th = useRef<HTMLDivElement>(null);
  const stg = useRef<HTMLDivElement>(null);
  const [tc, setTc] = useState({ h: 0, up: false, dn: false });
  const tcheck = () => { const t = th.current, s = stg.current; if (!t || !s) return; const h = s.offsetHeight; setTc({ h, up: t.scrollTop > 2, dn: t.scrollTop + t.clientHeight < t.scrollHeight - 2 }); };
  useEffect(() => {
    const s = stg.current; if (!s || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(tcheck); ro.observe(s); return () => ro.disconnect();
  }, []);
  useEffect(() => { tcheck(); }, [tc.h, pics.length]); // after the column got its height
  useEffect(() => { // keep the active thumb visible
    const t = th.current; const b = t?.children[i] as HTMLElement | undefined; if (!t || !b) return;
    if (b.offsetTop < t.scrollTop) t.scrollTo({ top: b.offsetTop - 4, behavior: 'smooth' });
    else if (b.offsetTop + b.offsetHeight > t.scrollTop + t.clientHeight) t.scrollTo({ top: b.offsetTop + b.offsetHeight - t.clientHeight + 4, behavior: 'smooth' });
  }, [i]);
  const tscroll = (d: number) => { const t = th.current; if (t) t.scrollBy({ top: d * (t.clientHeight - 60), behavior: 'smooth' }); };
  return (
    <div className="gal">
      <div className="thw" style={tc.h ? { height: tc.h } : undefined}>
        {many && tc.up ? <button className="tha u" aria-label="up" onClick={() => tscroll(-1)}><i><Icon name="chev" /></i></button> : null}
        <div className="thumbs" ref={th} onScroll={tcheck}>
          {many ? pics.map((src, n) => (
            <button key={src} className={n === i ? 'on' : undefined} aria-label={String(n + 1)} onClick={() => show(n)}><img src={src} alt={`${alt} — ${n + 1}`} /></button>
          )) : null}
        </div>
        {many && tc.dn ? <button className="tha d" aria-label="down" onClick={() => tscroll(1)}><i><Icon name="chev" /></i></button> : null}
      </div>
      <div>
        <div ref={stg} className={`stage${images.length ? '' : ' ph'}`}>
          <div className="trk" ref={trk} onScroll={onScroll} onClick={() => { if (images.length) setLb(true); }}>
            {pics.map((src, n) => <img key={src} src={src} alt={n ? `${alt} — ${n + 1}` : alt} draggable={false} loading={n ? 'lazy' : undefined} />)}
          </div>
          {many ? <>
            <button className="nav l" aria-label="prev" onClick={arrow(-1)}><Icon name="chev" /></button>
            <button className="nav r" aria-label="next" onClick={arrow(1)}><Icon name="chev" /></button>
            <span className="cnt">{i + 1} / {pics.length}</span>
          </> : null}
        </div>
        {many ? <div className="dots">{pics.map((src, n) => <i key={src} className={n === i ? 'on' : undefined} />)}</div> : null}
      </div>
      {/* rendered into <body>: inside the gallery the sticky header and the buy box were painted over it */}
      {lb ? createPortal(<div className="lb open" style={{ zIndex: 1000 }} onClick={() => { setLb(false); show(i); }} {...sw}>
        <img src={pics[i]} alt={alt} onClick={(e) => e.stopPropagation()} />
        <button className="x" aria-label="close">×</button>
        {many ? <>
          <button className="pv" aria-label="prev" onClick={arrow(-1)}>‹</button>
          <button className="nx" aria-label="next" onClick={arrow(1)}>›</button>
          <span className="c">{i + 1} / {pics.length}</span>
        </> : null}
      </div>, document.body) : null}
    </div>
  );
}
