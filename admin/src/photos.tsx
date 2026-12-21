import { useEffect, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { api, apiUpload } from './api';
import { useT } from './pages';
import type { TKey } from './i18n';

type Kind = 'product' | 'box' | 'infographic' | 'lifestyle' | 'logo' | 'other';
export interface Candidate {
  url: string; preview: string; page: string | null; source: string; width: number; height: number; bytes: number;
  match: number | null; quality: number | null; kind: Kind | null; reason: string | null; best: boolean; gallery: boolean; official?: boolean; shop?: boolean;
}
export interface SearchResult {
  query: string; candidates: Candidate[]; best: number; errors: string[]; ms: number; rankedBy?: string | null;
  ident?: { brand: string | null; model: string; code: string | null; gtin: string | null };
}

export const MAX_PHOTOS = 12;
const MAX_UPLOAD = 16 * 1024 * 1024; // = MAX_IMAGE on the server
const UPLOAD_TYPES = 'image/jpeg,image/png,image/webp,image/avif,image/gif';
const host =(u: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, '') : ''; } catch { return ''; } };

/** Search summary line: brand, query, time, which AI rated. */
export function ResultInfo({ res }: { res: SearchResult }) {
  const { t } = useT();
  const bestC = res.best >= 0 ? res.candidates[res.best] : null;
  return (
    <>
      <p className="small muted">
        {res.ident?.brand && <>{t('photo.brand')}: <b>{res.ident.brand}</b> · </>}«{res.query}» · {(res.ms / 1000).toFixed(0)} s
        {res.rankedBy && <> · AI: {res.rankedBy}</>}
      </p>
      {res.errors.length > 0 && <p className="small muted">⚠ {res.errors.join('; ')}</p>}
      {!res.candidates.length && <p className="muted">{t('photo.nothing')}</p>}
      {res.candidates.length > 0 && (
        <p className="small">{bestC ? <><b>{t('photo.aiPick')}:</b> {bestC.reason}</> : <span className="tag">{t('photo.noExact')}</span>}</p>
      )}
    </>
  );
}

/**
 * Found photos as a grid: click to select (click order = order on the product, the first becomes main unless unticked),
 * "+ gallery photos", save. onSave gets the urls not yet saved.
 */
export function CandidatePicker({ res, room, disabled, saved = [], onSave, onRemove, onClear }: {
  res: SearchResult; room: number; disabled?: boolean; saved?: string[];
  onSave: (urls: string[], main: boolean) => Promise<void>;
  /** optional: drop one suggestion / all suggestions (product card) */
  onRemove?: (url: string) => void; onClear?: () => void;
}) {
  const { t } = useT();
  const [sel, setSel] = useState<string[]>(() => (res.best >= 0 && !saved.includes(res.candidates[res.best].url) ? [res.candidates[res.best].url] : []));
  const [asMain, setAsMain] = useState(true);
  const [busy, setBusy] = useState(false);
  const toggle = (u: string) => setSel((s) => (s.includes(u) ? s.filter((x) => x !== u) : [...s, u]));
  const toSave = sel.filter((u) => !saved.includes(u));
  const galleryUrls = res.candidates.filter((c) => c.gallery && !saved.includes(c.url)).map((c) => c.url);
  const kindLabel = (k: Kind | null) => (k && k !== 'product' ? t(`photo.kind.${k}` as TKey) : '');
  const off = disabled || busy;
  const [zoom, setZoom] = useState<number | null>(null);

  async function save() {
    if (!toSave.length) return;
    setBusy(true);
    try { await onSave(toSave, asMain); setSel([]); } finally { setBusy(false); }
  }

  if (!res.candidates.length) return null;
  return (
    <>
      <div className="ph-grid">
        {res.candidates.map((c, ci) => {
          const n = sel.indexOf(c.url);
          const done = saved.includes(c.url);
          return (
            <button type="button" key={c.url} disabled={done || off}
              className={`ph-c${n >= 0 ? ' sel' : ''}${c.best ? ' best' : ''}${done ? ' done' : ''}`}
              onClick={() => toggle(c.url)} title={c.reason || ''}>
              <span className="ph-zoom" title={t('photo.zoom')}
                onClick={(e) => { e.stopPropagation(); setZoom(ci); }}>
                <img src={c.preview || c.url} alt="" loading="lazy" referrerPolicy="no-referrer" />
                <i>🔍</i>
              </span>
              <span className="ph-tags">
                {c.best && <span className="ph-ai">AI ★</span>}
                {c.gallery && <span className="ph-gal">{t('photo.forGallery')}</span>}
                {c.source === 'icecat' ? <span className="ph-src">Icecat</span> : c.official ? <span className="ph-src">{t('photo.official')}</span> : c.shop ? <span className="ph-src shop">{t('photo.shop')}</span> : null}
              </span>
              {onRemove && !done && (
                <span className="ph-rm" role="button" title={t('photo.rmCand')}
                  onClick={(e) => { e.stopPropagation(); setSel((s) => s.filter((x) => x !== c.url)); onRemove(c.url); }}>×</span>
              )}
              <span className="ph-chk">{done ? '✓' : n >= 0 ? (n === 0 && asMain ? '★' : n + 1) : ''}</span>
              <span className="ph-meta">
                {c.match !== null ? <>{t('photo.match')} {c.match}% · {t('photo.quality')} {c.quality}%</> : t('photo.notRated')}
                {kindLabel(c.kind) && <> · <b className="ph-kind">{kindLabel(c.kind)}</b></>}
                <br /><span className={Math.min(c.width, c.height) < 600 ? 'ph-small' : 'muted'}>{c.width}×{c.height}</span>
                <span className="muted"> · {c.source === 'icecat' ? 'icecat.biz' : host(c.page || c.url)}</span>
                {c.reason && <><br /><span className="muted">{c.reason}</span></>}
              </span>
            </button>
          );
        })}
      </div>
      {zoom !== null && <Lightbox images={res.candidates.map((c) => c.url)} start={zoom} onClose={() => setZoom(null)} />}
      <div className="ph-act">
        <button type="button" disabled={off || !toSave.length || toSave.length > room} onClick={save}>
          {busy ? t('photo.saving') : `${t('photo.saveSel')} (${toSave.length})`}
        </button>
        {galleryUrls.some((u) => !sel.includes(u)) && (
          <button type="button" className="ghost" disabled={off}
            onClick={() => setSel((s) => [...s, ...galleryUrls.filter((u) => !s.includes(u))].slice(0, Math.max(room, 1)))}>
            + {t('photo.addGallery')} ({galleryUrls.filter((u) => !sel.includes(u)).length})
          </button>
        )}
        <label className="check small">
          <input type="checkbox" checked={asMain} onChange={(e) => setAsMain(e.target.checked)} /> {t('photo.firstMain')}
        </label>
        {toSave.length > room && <span className="error small">{t('photo.tooMany')} {MAX_PHOTOS}</span>}
        {onClear && (
          <button type="button" className="ghost danger" disabled={off} onClick={() => { if (confirm(t('photo.clearAsk'))) onClear(); }}>
            × {t('photo.clearCands')}
          </button>
        )}
        {saved.length > 0 && <span className="tag ok">✓ {t('photo.saved')}: {saved.length}</span>}
      </div>
    </>
  );
}

/** Product photos card: current photos (make main / remove), upload from the computer (button or drop) + AI photo finder. */
export function ProductPhotos({ id, images: initial }: { id: number; images: string[] }) {
  const { t } = useT();
  const [images, setImages] = useState(initial);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<'' | 'search' | 'edit' | 'upload'>('');
  const [error, setError] = useState('');
  // last AI result per product survives a page refresh (localStorage, 7 days)
  const key = `led-photo-res-${id}`;
  const [stored] = useState(() => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v && Date.now() - v.at < 7 * 864e5 && Array.isArray(v.res?.candidates) && Array.isArray(v.res?.errors) && Array.isArray(v.saved) ? v : null; } catch { return null; } });
  const [res, setRes] = useState<SearchResult | null>(stored?.res ?? null);
  const [saved, setSaved] = useState<string[]>(stored?.saved ?? []);
  useEffect(() => {
    if (jobId) return; // a batch job's result lives on the server
    try { if (res) localStorage.setItem(key, JSON.stringify({ at: res === stored?.res ? stored.at : (res as { at?: number }).at ?? Date.now(), res, saved })); else localStorage.removeItem(key); } catch { /* quota */ }
  }, [res, saved]); // eslint-disable-line react-hooks/exhaustive-deps
  // a batch job waiting for review ("Фото товаров (AI)") — its candidates are shown here too; saving confirms the job
  const [jobId, setJobId] = useState<number | null>(null);
  useEffect(() => {
    if (stored) return;
    api<{ job: { id: number; result: SearchResult; saved: string[] } | null }>(`/admin/photo-batch/product/${id}`)
      .then((r) => {
        if (!r.job || !Array.isArray(r.job.result?.candidates)) return;
        let hide: string[] = []; try { hide = JSON.parse(localStorage.getItem(`led-photo-hide-${id}`) || '[]'); } catch { /* */ }
        const cands = r.job.result.candidates.filter((c) => !hide.includes(c.url));
        if (!cands.length) return;
        const bu = r.job.result.best >= 0 ? r.job.result.candidates[r.job.result.best]?.url : '';
        setJobId(r.job.id); setRes({ ...r.job.result, candidates: cands, best: cands.findIndex((c) => c.url === bu) }); setSaved(r.job.saved || []);
      })
      .catch(() => undefined);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [secs, setSecs] = useState(0);
  const [up, setUp] = useState({ n: 0, of: 0 }); // upload progress: file n of `of`
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const room = MAX_PHOTOS - images.length;

  // the product page reloads every 15 s; only take the server list when we are not in the middle of something
  useEffect(() => { if (!busy) setImages(initial); }, [initial.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (busy !== 'search') return;
    setSecs(0);
    const h = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(h);
  }, [busy]);

  const [view, setView] = useState<number | null>(null);
  async function search() {
    setBusy('search'); setError(''); setRes(null); setSaved([]); setJobId(null);
    try {
      setRes({ ...(await api<SearchResult>(`/admin/products/${id}/photo-search`, { method: 'POST', body: JSON.stringify({ url: url.trim() || undefined }) })), at: Date.now() } as SearchResult);
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  }

  async function save(urls: string[], main: boolean) {
    setError('');
    try {
      const path = jobId ? `/admin/photo-batch/jobs/${jobId}/accept` : `/admin/products/${id}/images`;
      const r = await api<{ images: string[] }>(path, { method: 'POST', body: JSON.stringify({ urls, main }) });
      setImages(r.images); setSaved((s) => [...s, ...urls]);
    } catch (e) { setError((e as Error).message); }
  }

  /** Drops one AI suggestion. Batch-job suggestions come from the server, so the hidden ones are remembered in the browser. */
  const hideKey = `led-photo-hide-${id}`;
  function removeCand(u: string) {
    if (!res) return;
    const left = res.candidates.filter((c) => c.url !== u);
    if (jobId) { try { const h = JSON.parse(localStorage.getItem(hideKey) || '[]'); localStorage.setItem(hideKey, JSON.stringify([...h, u])); } catch { /* quota */ } }
    if (!left.some((c) => !saved.includes(c.url))) { clearCands(); return; }
    const bu = res.best >= 0 ? res.candidates[res.best]?.url : '';
    setRes({ ...res, candidates: left, best: left.findIndex((c) => c.url === bu) });
  }
  /** Drops all suggestions; a batch job waiting for review is marked "skipped" so it leaves the review list. */
  async function clearCands() {
    setError('');
    if (jobId) {
      try { await api(`/admin/photo-batch/jobs/${jobId}/skip`, { method: 'POST' }); localStorage.removeItem(hideKey); }
      catch (e) { setError((e as Error).message); return; }
    }
    setJobId(null); setRes(null); setSaved([]);
  }

  async function update(next: string[]) {
    if (next.length < images.length && !confirm(t('photo.confirmRemove'))) return;
    setBusy('edit'); setError('');
    try { setImages((await api<{ images: string[] }>(`/admin/products/${id}/images`, { method: 'PUT', body: JSON.stringify({ images: next }) })).images); }
    catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  }

  /** Uploads files one request each (the server cleans them like downloaded photos); they go after the current photos. */
  async function upload(files: File[]) {
    if (!files.length || busy) return;
    if (files.length > room) { setError(`${t('photo.tooMany')} ${MAX_PHOTOS}`); return; }
    const big = files.find((f) => f.size > MAX_UPLOAD);
    if (big) { setError(`${big.name}: ${t('photo.tooBig')}`); return; }
    setBusy('upload'); setError('');
    const errors: string[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        setUp({ n: i + 1, of: files.length });
        const form = new FormData();
        form.append('file', files[i]);
        try { setImages((await apiUpload<{ images: string[] }>(`/admin/products/${id}/images/upload`, form)).images); }
        catch (e) { errors.push(`${files[i].name}: ${(e as Error).message}`); }
      }
    } finally { setBusy(''); setError(errors.join(' · ')); }
  }

  const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

  // reordering: drag a photo onto another (it takes that place) or ‹ › — saved with the same PUT
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= images.length) return;
    const next = [...images];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    update(next);
  }

  return (
    <section className={`card ph${drag ? ' ph-drop' : ''}`} data-drop={t('photo.dropHere')}
      onDragOver={(e) => { if (!isFileDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = busy || room <= 0 ? 'none' : 'copy'; setDrag(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false); }}
      onDrop={(e) => { if (!isFileDrag(e)) return; e.preventDefault(); setDrag(false); upload(Array.from(e.dataTransfer.files)); }}>
      <h2>{t('product.images')} <small className="muted">{images.length}</small></h2>

      {images.length > 0 ? (
        <div className="ph-cur">
          {images.map((src, i) => (
            <figure key={src}
              className={[i === 0 ? 'main' : '', dragFrom === i ? 'ph-dragging' : '', dragOver === i && dragFrom !== null && dragFrom !== i ? 'ph-over' : ''].join(' ').trim() || undefined}
              draggable={!busy && images.length > 1}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-led-photo', String(i)); setDragFrom(i); }}
              onDragEnd={() => { setDragFrom(null); setDragOver(null); }}
              onDragOver={(e) => { if (dragFrom === null) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragOver(i); }}
              onDrop={(e) => { if (dragFrom === null) return; e.preventDefault(); e.stopPropagation(); const f = dragFrom; setDragFrom(null); setDragOver(null); move(f, i); }}>
              <div className="ph-img">
                <a href={src} draggable={false} onClick={(e) => { e.preventDefault(); setView(i); }}><img src={src} alt="" loading="lazy" draggable={false} /></a>
                {images.length > 1 && <span className="ph-num">{i + 1}</span>}
                {images.length > 1 && i > 0 && (
                  <button type="button" className="ph-mv l" disabled={!!busy} title={t('photo.left')} aria-label={t('photo.left')} onClick={() => move(i, i - 1)}>
                    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>)}
                {images.length > 1 && i < images.length - 1 && (
                  <button type="button" className="ph-mv r" disabled={!!busy} title={t('photo.right')} aria-label={t('photo.right')} onClick={() => move(i, i + 1)}>
                    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>)}
              </div>
              <figcaption>
                {i === 0 ? <span className="tag ok">★ {t('photo.main')}</span>
                  : <button type="button" className="ghost" disabled={!!busy} onClick={() => update([src, ...images.filter((x) => x !== src)])}>{t('photo.makeMain')}</button>}
                <button type="button" className="ghost bad ph-del" disabled={!!busy} title={t('photo.remove')} aria-label={t('photo.remove')} onClick={() => update(images.filter((x) => x !== src))}>✕</button>
              </figcaption>
            </figure>
          ))}
        </div>
      ) : <p className="muted small">{t('photo.none')}</p>}
      {images.length > 1 && <p className="muted small ph-order">{t('photo.dragHint')}</p>}
      {view !== null && images[view] && <Lightbox images={images} start={view} onClose={() => setView(null)} />}

      <div className="ph-up">
        <button type="button" onClick={() => fileRef.current?.click()} disabled={!!busy || room <= 0}
          title={room <= 0 ? `${t('photo.tooMany')} ${MAX_PHOTOS}` : undefined}>
          {busy === 'upload' ? `${t('photo.uploading')} ${up.n} / ${up.of}…` : `⬆ ${t('photo.upload')}`}
        </button>
        <input ref={fileRef} type="file" accept={UPLOAD_TYPES} multiple hidden
          onChange={(e) => { const files = Array.from(e.target.files || []); e.target.value = ''; upload(files); }} />
        <span className="muted small">{t('photo.uploadHint')}</span>
      </div>

      <div className="ph-find">
        <button type="button" onClick={search} disabled={!!busy}>
          {busy === 'search' ? `${t('photo.searching')} ${secs} s` : `✨ ${t('photo.find')}`}
        </button>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t('photo.urlPh')} disabled={!!busy}
          onKeyDown={(e) => { if (e.key === 'Enter') search(); }} />
      </div>
      <p className="muted small">{busy === 'search' ? t('photo.wait') : t('photo.hint')}</p>
      {error && <div className="error">{error}</div>}

      {res && (
        <div className="ph-res">
          {jobId && <p className="tag warn">{t('photo.fromBatch')}</p>}
          <ResultInfo res={res} />
          <CandidatePicker key={res.ms} res={res} room={MAX_PHOTOS - images.length} disabled={!!busy} saved={saved} onSave={save}
            onRemove={removeCand} onClear={clearCands} />
          {res.candidates.length > 0 && <p className="muted small">{t('photo.selHint')}</p>}
        </div>
      )}
    </section>
  );
}

/** Full-screen photo viewer: ‹ › buttons, ← → keys, swipe, thumbnails, Esc / backdrop closes. */
function Lightbox({ images, start, onClose }: { images: string[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const n = images.length;
  const go = (d: number) => setI((x) => (x + d + n) % n);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); };
    window.addEventListener('keydown', k);
    const o = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = o; };
  }, [n]);
  let x0 = 0;
  return createPortal(
    <div className="lb" onClick={onClose}>
      <button type="button" className="lb-x" onClick={onClose}>✕</button>
      <div className="lb-stage" onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => { x0 = e.touches[0].clientX; }}
        onTouchEnd={(e) => { const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); }}>
        {n > 1 && <button type="button" className="lb-nav prev" onClick={() => go(-1)}>‹</button>}
        <img src={images[i]} alt="" referrerPolicy="no-referrer" />
        {n > 1 && <button type="button" className="lb-nav next" onClick={() => go(1)}>›</button>}
        <div className="lb-n">{i + 1} / {n}</div>
      </div>
      {n > 1 && (
        <div className="lb-th" onClick={(e) => e.stopPropagation()}>
          {images.map((s, j) => <img key={s} src={s} alt="" referrerPolicy="no-referrer" className={j === i ? 'on' : ''} onClick={() => setI(j)} />)}
        </div>
      )}
    </div>, document.body);
}
