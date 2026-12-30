/**
 * AI product photo finder (admin only). README "AI product photos".
 *
 *  1. identify(): brand, model and codes are read from the product name (the Access brand column is empty).
 *  2. Candidates: Icecat (official photos, free "Open Icecat" brands) first; if it gives too few, AI web search
 *     (OpenAI, two differently worded searches in parallel) / Google CSE / Brave / Gemini guesses; or a pasted URL.
 *  3. Every candidate is downloaded through safeFetch (public http(s) only, size + type checks, no private IPs),
 *     checked with sharp (size, banner shape, logo URL) and de-duplicated by picture (same photo in two sizes).
 *  4. The AI (Gemini or OpenAI, the other one if the first is busy) sees small thumbnails and rates each:
 *     exact-model match, photo quality, kind (product / box / infographic / lifestyle / logo / other).
 *     The server picks the main photo (match + quality + resolution) and marks good extra photos for the gallery.
 *  5. Saving: the photo is cleaned with sharp (white border trimmed, centred on a white square; any photo ends up square,
 *     never cropped; max 1200 px, WebP)
 *     and stored in MEDIA_DIR, served at /api/media/...
 *     Photos can also be uploaded from the admin's computer (POST images/upload) — same cleaning, no AI, works with AI_PHOTOS=off.
 *
 * AI_PHOTOS=off stops all photo searching (single + batch) so no AI tokens are spent — owner's decision 2026-11-25: our own
 * OpenAI/Gemini keys are not used for photos; turn it back on when the client gives its own API key (OPENAI_API_KEY).
 * Products without a photo show the site's default image (Design/site/img/placeholder/<section>.svg).
 * Env: AI_PHOTOS=off, AI_RANK, AI_PROVIDER, AI_SEARCH, OPENAI_API_KEY, OPENAI_MODEL, GEMINI_API_KEY, GEMINI_MODEL, ICECAT_USER, ICECAT=0,
 *      GOOGLE_CSE_KEY + GOOGLE_CSE_CX, BRAVE_SEARCH_KEY, GEMINI_SEARCH=1 (needs a paid Gemini plan), MEDIA_DIR.
 */
import {
  BadRequestException, Body, Controller, Delete, Get, HttpException, Logger, NotFoundException, Param, ParseIntPipe,
  Post, Put, Req, ServiceUnavailableException, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createHash } from 'crypto';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import sharp from 'sharp';
import { JwtGuard } from './auth';
import { Product } from './entities';

export const MEDIA_DIR = process.env.MEDIA_DIR || '/data/media';
export const MEDIA_URL = '/api/media';
const UA = 'Mozilla/5.0 (compatible; LedComputersAdmin/1.0; +https://led.am)';
const MAX_IMAGE = 16 * 1024 * 1024; // Icecat originals are 3–6 MB
const MAX_HTML = 3 * 1024 * 1024;
const MIN_SIDE = 300;
const MAX_ASPECT = 2.2; // wider/taller than this = banner, not a product photo
const MAX_CANDIDATES = 16;
const MAX_IMAGES_PER_PRODUCT = 12;
const SAVE_SIDE = 1200;
const ICECAT_ENOUGH = 3; // this many Icecat photos = no web search needed

// ------------------------------------------------------------------ safe fetch (SSRF guard)

function privateIp(ip: string): boolean {
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168)
      || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const v = ip.toLowerCase();
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8')
    || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

async function checkUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new BadRequestException('Bad URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new BadRequestException('Only http(s) URLs');
  if (u.username || u.password) throw new BadRequestException('URL with credentials');
  if (u.port && u.port !== '80' && u.port !== '443') throw new BadRequestException('Port not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((r) => r.address);
  if (!ips.length) throw new BadRequestException(`Host not found: ${host}`);
  if (ips.some(privateIp)) throw new BadRequestException('Private address not allowed');
  return u;
}

interface Fetched { url: string; type: string; body: Buffer }

/** GET a public URL: manual redirects (each hop re-checked), timeout, byte limit. */
async function safeFetch(raw: string, maxBytes: number, accept: string, timeoutMs = 10000): Promise<Fetched> {
  let url = raw;
  for (let hop = 0; hop < 5; hop++) {
    const u = await checkUrl(url);
    const res = await fetch(u, {
      redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en,ru;q=0.8' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location')!, u).toString();
      await res.body?.cancel();
      continue;
    }
    if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
    if (Number(res.headers.get('content-length') || 0) > maxBytes) { await res.body?.cancel(); throw new Error('Too large'); }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > maxBytes) throw new Error('Too large');
      chunks.push(Buffer.from(chunk));
    }
    return { url: u.toString(), type: (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), body: Buffer.concat(chunks) };
  }
  throw new Error('Too many redirects');
}

// ------------------------------------------------------------------ image sniffing (quick check before sharp)

interface ImgInfo { mime: string; ext: string; width: number; height: number }

/** Detects JPEG/PNG/WebP/GIF by magic bytes and reads the size. null = not an image we accept. */
export function sniffImage(b: Buffer): ImgInfo | null {
  if (b.length < 32) return null;
  if (b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') {
    return { mime: 'image/png', ext: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.toString('ascii', 0, 3) === 'GIF') return { mime: 'image/gif', ext: 'gif', width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8 ') return { mime: 'image/webp', ext: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return { mime: 'image/webp', ext: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (kind === 'VP8X') return { mime: 'image/webp', ext: 'webp', width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { mime: 'image/jpeg', ext: 'jpg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return null;
  }
  return null;
}

// ------------------------------------------------------------------ image analysis + cleaning (sharp)

const WHITE = { r: 255, g: 255, b: 255 };
const base = (b: Buffer) => sharp(b, { failOn: 'none', limitInputPixels: 80e6 }).rotate().flatten({ background: WHITE });

interface Inspected { width: number; height: number; thumb: Buffer; hash: bigint; whiteBg: boolean }

/** Raster formats we take as product photos (sharp's names). No SVG. */
const PHOTO_FORMATS = ['jpeg', 'png', 'webp', 'avif', 'gif', 'heif'];

/** Real size, a 512 px JPEG thumbnail for the AI, a picture hash (dHash) and whether the background is white. */
async function inspect(b: Buffer): Promise<Inspected | null> {
  const meta = await sharp(b, { failOn: 'none' }).metadata().catch(() => null);
  if (!meta?.width || !meta.height || !PHOTO_FORMATS.includes(meta.format || '')) return null;
  const swap = (meta.orientation || 1) >= 5;
  const width = swap ? meta.height : meta.width, height = swap ? meta.width : meta.height;
  const [thumb, h, border] = await Promise.all([
    base(b).resize(512, 512, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer(),
    base(b).grayscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer(),
    base(b).grayscale().resize(32, 32, { fit: 'fill' }).raw().toBuffer(),
  ]);
  let hash = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) hash = (hash << 1n) | (h[y * 9 + x] > h[y * 9 + x + 1] ? 1n : 0n);
  return { width, height, thumb, hash, whiteBg: isWhiteBorder(border, 32) };
}

/** Border pixels of a small grayscale picture are (almost) all white. */
function isWhiteBorder(g: Buffer, n: number): boolean {
  const px: number[] = [];
  for (let i = 0; i < n; i++) px.push(g[i], g[(n - 1) * n + i], g[i * n], g[i * n + n - 1]);
  const light = px.filter((v) => v >= 238).length;
  return light / px.length >= 0.9;
}

const host = (u: string | null) => { try { return u ? new URL(u).hostname : ''; } catch { return ''; } };
const hamming = (a: bigint, b: bigint) => { let x = a ^ b, n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; };

/** Centres a picture on a square of `bg`; `fill` = share of the square its longer side takes. */
async function toSquare(b: Buffer, w: number, h: number, bg: { r: number; g: number; b: number }, fill: number): Promise<Buffer> {
  const side = Math.round(Math.max(w, h) / fill);
  const top = Math.floor((side - h) / 2), left = Math.floor((side - w) / 2);
  return sharp(b).extend({ top, bottom: side - h - top, left, right: side - w - left, background: bg }).jpeg({ quality: 95 }).toBuffer();
}

/**
 * Colour to extend a photo without a white border into a square: the colour of the two edges the padding touches (top +
 * bottom of a wide photo, left + right of a tall one) when they are one plain colour, else null (→ white with a margin).
 */
async function edgeColour(flat: Buffer, wide: boolean): Promise<{ r: number; g: number; b: number } | null> {
  const n = 64;
  const { data, info } = await sharp(flat).resize(n, n, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  const px: number[][] = [];
  for (let i = 0; i < n; i++) for (const k of wide ? [i, (n - 1) * n + i] : [i * n, i * n + n - 1]) px.push([data[k * ch], data[k * ch + 1], data[k * ch + 2]]);
  const mean = [0, 1, 2].map((c) => px.reduce((s, p) => s + p[c], 0) / px.length);
  const even = px.filter((p) => p.every((v, c) => Math.abs(v - mean[c]) <= 14)).length / px.length >= 0.95;
  return even ? { r: Math.round(mean[0]), g: Math.round(mean[1]), b: Math.round(mean[2]) } : null;
}

/**
 * Shop-ready photo, always a square (the site shows photos in square boxes, so a wide one would be cropped):
 * on a white background the empty border is trimmed and the product is centred on a white square (it fills ~90 %);
 * any other photo is never cropped — its short sides are extended with their own plain background colour, or it is
 * centred on white with a small margin (a product cut out to its edges, e.g. a transparent PNG of an M.2 SSD).
 * Max 1200 px, WebP.
 */
export async function cleanPhoto(b: Buffer): Promise<{ body: Buffer; ext: string }> {
  const flat = await base(b).jpeg({ quality: 95 }).toBuffer();
  const g = await sharp(flat).grayscale().resize(32, 32, { fit: 'fill' }).raw().toBuffer();
  let img = flat;
  if (isWhiteBorder(g, 32)) {
    const t = await sharp(flat).trim({ background: WHITE, threshold: 20 }).jpeg({ quality: 95 }).toBuffer({ resolveWithObject: true }).catch(() => null);
    const src = t && t.info.width >= 40 && t.info.height >= 40 ? t : await sharp(flat).toBuffer({ resolveWithObject: true });
    img = await toSquare(src.data, src.info.width, src.info.height, WHITE, 0.9);
  } else {
    const { width: w = 0, height: h = 0 } = await sharp(flat).metadata();
    if (w && h && Math.abs(w / h - 1) > 0.02) {
      const c = await edgeColour(flat, w > h);
      const bg = c && !(c.r >= 238 && c.g >= 238 && c.b >= 238) ? c : null; // white edges: same look as a white-background photo
      img = await toSquare(flat, w, h, bg || WHITE, bg ? 1 : 0.92);
    }
  }
  const body = await sharp(img).resize(SAVE_SIDE, SAVE_SIDE, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
  return { body, ext: 'webp' };
}

// ------------------------------------------------------------------ what is this product?

/** Brands seen in the store's product names (whole word, any case). The Access brand column is empty. */
const BRANDS = [
  'ASUS', 'Genius', 'HP', 'Intel', 'CrownMicro', 'Crown', 'Lanberg', 'Samsung', 'Patriot', 'LG', 'AMD', 'Gigabyte', 'Acer',
  'Logitech', 'TP-Link', 'Sony', 'Seagate', 'Lenovo', 'ACME', 'Toshiba', 'Dell', 'Genesis', 'D-Link', 'Kingston', 'Ugreen',
  'Thermaltake', 'MSI', 'Canon', 'WD', 'Western Digital', 'AeroCool', 'Sven', 'Orico', 'DeepCool', 'Targus', 'Creative',
  'Emtec', 'Palit', 'Sapphire', 'Manhattan', 'TwinMOS', 'Lightwave', 'Buro', 'ASRock', 'Digma', 'AOC', 'Philips', 'Zotac',
  'ID-Cooling', 'Marvo', 'Gembird', 'ViewSonic', 'Crucial', 'Belkin', 'NEC', 'A-Data', 'ADATA', 'Natec', 'Cactus', 'Zalman',
  'XYZ', 'Kingmax', 'BenQ', 'Bloody', 'A4Tech', 'Arctic', 'Apacer', 'Intex', 'FSP', 'Oklick', 'Linksys', 'Xerox', 'Hitachi',
  'Golla', 'SanDisk', 'Chieftec', 'Pinnacle', 'Fujitsu', 'Microsoft', 'Verbatim', 'Xilence', 'Intellinet', 'Biostar', 'Epson',
  'CoolMate', 'Team', 'TeamGroup', 'MikroTik', 'Cooler Master', 'CoolerMaster', 'Cougar', 'Wacom', 'Panasonic', 'Pioneer',
  'Canyon', 'PowerColor', 'APC', 'Xiaomi', 'Corsair', 'AFOX', 'Defender', 'Apple', 'Transcend', 'Thermal Master', 'Maxtor',
  'Foxconn', 'GeIL', 'OCZ', 'Kreton', 'Huawei', 'Razer', 'HyperX', 'SteelSeries', 'Redragon', '2E', 'Hikvision', 'Ubiquiti',
  'Tenda', 'Mercusys', 'Netis', 'Keenetic', 'Noctua', 'be quiet!', 'NZXT', 'Lian Li', 'Fractal Design', 'Montech', 'Hama',
  'Baseus', 'Anker', 'Trust', 'Edifier', 'Sennheiser', 'JBL', 'Jabra', 'Brother', 'Kyocera', 'Ricoh', 'Eaton', 'Powercom',
  'Ippon', 'Vention', 'Cudy', 'Ruijie', 'Synology', 'QNAP', 'Dahua', 'Ezviz', 'Huion', 'XP-Pen', 'Elgato', 'AverMedia',
  'Sharkoon', 'Fantech', 'Hoco', 'Remax', 'GameMax', '1stPlayer', 'Thermalright', 'Silicon Power', 'Netac', 'Lexar',
  'Hiksemi', 'Goodram', 'iiyama', 'Hisense', 'ZyXEL', 'Cisco', 'Mercury', 'Elitegroup', 'ECS', 'Gamdias', 'Endorfy',
];
const ICECAT_BRAND: Record<string, string> = { wd: 'Western Digital', 'a-data': 'ADATA', team: 'Team Group', teamgroup: 'Team Group', coolermaster: 'Cooler Master', crownmicro: 'CROWN', crown: 'CROWN' };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BRAND_RE = new RegExp(`(?:^|[^A-Za-z0-9])(${[...BRANDS].sort((a, b) => b.length - a.length).map(esc).join('|')})(?=$|[^A-Za-z0-9])`, 'i');
/**
 * Second list, tried only when no brand above is in the name (so it can never change a product that already has one):
 * rarer brands, some of them ordinary words (Formula, Fury, Titan), and spellings that differ from the brand name.
 * A `Noname` product stays without a brand.
 */
const MORE_BRANDS = [
  'ExeGate', 'Arktek', 'Fury', 'Formula', 'PNY', 'Hiper', 'uGo', 'Ice Shark', 'Arm Media', 'AgeStar', 'Acorp', 'Hynix', 'ITK', 'PROFI',
  'IXA', 'RivaCase', 'Titan', 'Mushkin', 'LogiLink', 'Deli', 'Rocketek', 'Optoma', 'Accord', 'Smarterra', 'Innovation IT', 'Lanmaster',
  'Yandex', 'PC Pet', 'Pantum', 'Fenda', 'F&D', 'Seasonic', 'Supermicro', 'Starwind', 'Vivitek', 'XFX', 'STLab', 'Digis', 'Inno3D',
];
/** Our own builds ("Компьютер LED GFirst Monster") and spellings the lists can't catch: [pattern with the brand in group 1, brand]. */
const BRAND_SPELL: [RegExp, string][] = [
  [/^Компьютер (LED)(?= )/i, 'LED Computers'], [/(?:^| )(A4 Tech|A4(?= OP-))/i, 'A4Tech'], [/(?:^| )(Riva)(?= \d{4})/i, 'RivaCase'],
  [/\dVA(Powercom)(?= )/i, 'Powercom'], [/(?:^| )(LC)(?=-25BUB3)/, 'LC-Power'], [/(?:^| )(ANC)(?= Manual Screen)/, 'ANC'],
];
const MORE_RE = new RegExp(`(?:^|[^A-Za-z0-9])(${[...MORE_BRANDS].sort((a, b) => b.length - a.length).map(esc).join('|')})(?=$|[^A-Za-z0-9])`, 'i');
function findBrand(name: string): { m: RegExpExecArray | null; brand: string | null } {
  let m = BRAND_RE.exec(name);
  if (m) return { m, brand: BRANDS.find((b) => b.toLowerCase() === m![1].toLowerCase()) || m[1] };
  for (const [re, brand] of BRAND_SPELL) if ((m = re.exec(name))) return { m, brand };
  m = MORE_RE.exec(name);
  return { m, brand: m ? MORE_BRANDS.find((b) => b.toLowerCase() === m![1].toLowerCase()) || m[1] : null };
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface Ident {
  name: string; brand: string | null; model: string; code: string | null; codeInName: boolean; gtin: string | null; codes: string[];
}

/** "Мышь беспроводная Logitech M330 Silent Plus (USB, Black)" + barcode → brand Logitech, model "M330 Silent Plus", codes. */
export function identify(p: Pick<Product, 'name' | 'brand' | 'barcode'>): Ident {
  const name = (p.name || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const { m, brand: found } = findBrand(name);
  const brand = (p.brand || '').trim() || found;
  let model = m ? name.slice(m.index + m[0].length) : name.replace(/^(?:[А-Яа-яЁё][А-Яа-яЁё.\-]*\s*)+/, '');
  model = model.replace(/\s+/g, ' ').trim().slice(0, 80);
  const raw = (p.barcode || '').trim();
  const gtin = /^\d{8,14}$/.test(raw) ? raw : null;
  const code = !gtin && raw.length >= 3 ? raw : null;
  const codeInName = !!code && norm(name).includes(norm(code));
  // model-like tokens: letters + digits, e.g. TXE70UH, AD-0036-BK, CT240BX500SSD1
  const tokens = model.split(/[\s,/]+/).filter((t) => t.length >= 4 && /\d/.test(t) && /[a-z]/i.test(t) && !/^\d+(gb|tb|mb|w|mhz|ghz|hz|mm|cm|m)$/i.test(t));
  const codes = [...new Set([code, model.length <= 40 && /\d/.test(model) ? model : null, ...tokens.sort((a, b) => b.length - a.length).slice(0, 2)]
    .filter((c): c is string => !!c))];
  return { name: p.name || '', brand, model, code, codeInName, gtin, codes };
}

function describe(id: Ident): string {
  return `"${id.name}"${id.brand ? `, brand ${id.brand}` : ''}${id.model ? `, model ${id.model}` : ''}`
    + (id.code ? (id.codeInName ? `, part number ${id.code}` : `, store code ${id.code} (maybe the manufacturer part number, maybe the store's own code)`) : '')
    + (id.gtin ? `, EAN ${id.gtin}` : '');
}

function searchQuery(id: Ident): string {
  return [id.brand, id.model || id.name, id.code && !id.codeInName ? id.code : ''].filter(Boolean).join(' ').slice(0, 200);
}

// ------------------------------------------------------------------ candidate sources

interface Candidate { url: string; preview?: string; page?: string; source: string; title?: string }
const LOGO = /logo|icon|favicon|sprite|banner|placeholder|badge|twitter-image|og-image-default/i;

/** Open Icecat: official photos for brands that publish there for free (TP-Link, Gigabyte, ASUS, Lenovo, Lanberg…). */
async function icecat(id: Ident): Promise<Candidate[]> {
  if (process.env.ICECAT === '0') return [];
  const user = process.env.ICECAT_USER || 'openIcecat-live';
  const tries: Record<string, string>[] = [];
  if (id.gtin) tries.push({ GTIN: id.gtin });
  if (id.brand) {
    const brand = ICECAT_BRAND[id.brand.toLowerCase()] || id.brand;
    id.codes.slice(0, 3).forEach((c) => tries.push({ Brand: brand, ProductCode: c }));
  }
  type Gal = { Pic?: string; Pic500x500?: string; IsMain?: string; Type?: string; PicWidth?: string | number; PicHeight?: string | number };
  type Data = { GeneralInfo?: { Title?: string; IcecatId?: number }; Image?: { HighPic?: string; Pic500x500?: string }; Gallery?: Gal[] };
  const got = await Promise.all(tries.slice(0, 4).map(async (q) => {
    const u = new URL('https://live.icecat.biz/api/');
    Object.entries({ UserName: user, Language: 'en', ...q }).forEach(([k, v]) => u.searchParams.set(k, v));
    const res = await fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': UA } }).catch(() => null);
    if (!res?.ok) return null;
    const j = await res.json().catch(() => null) as { data?: Data } | null;
    return j?.data?.Gallery?.length || j?.data?.Image?.HighPic ? j.data : null;
  }));
  const d = got.find(Boolean);
  if (!d) return [];
  const gal = (d.Gallery || []).filter((g) => g.Pic && (!g.Type || g.Type === 'ProductImage'))
    .sort((a, b) => (b.IsMain === 'Y' ? 1 : 0) - (a.IsMain === 'Y' ? 1 : 0));
  const list: Candidate[] = gal.map((g) => ({ url: g.Pic!, preview: g.Pic500x500 || g.Pic, title: d.GeneralInfo?.Title, source: 'icecat' }));
  if (!list.length && d.Image?.HighPic) list.push({ url: d.Image.HighPic, preview: d.Image.Pic500x500, title: d.GeneralInfo?.Title, source: 'icecat' });
  return list.slice(0, 8);
}

async function googleCse(q: string): Promise<Candidate[]> {
  const key = process.env.GOOGLE_CSE_KEY, cx = process.env.GOOGLE_CSE_CX;
  if (!key || !cx) return [];
  const u = new URL('https://www.googleapis.com/customsearch/v1');
  Object.entries({ key, cx, q, searchType: 'image', num: '10', imgSize: 'large', safe: 'active' }).forEach(([k, v]) => u.searchParams.set(k, v));
  const res = await fetch(u, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Google search: HTTP ${res.status}`);
  const d = await res.json() as { items?: { link: string; title?: string; image?: { contextLink?: string } }[] };
  return (d.items || []).map((i) => ({ url: i.link, page: i.image?.contextLink, title: i.title, source: 'google' }));
}

async function brave(q: string): Promise<Candidate[]> {
  const key = process.env.BRAVE_SEARCH_KEY;
  if (!key) return [];
  const u = new URL('https://api.search.brave.com/res/v1/images/search');
  u.searchParams.set('q', q); u.searchParams.set('count', '20'); u.searchParams.set('safesearch', 'strict');
  const res = await fetch(u, { headers: { 'X-Subscription-Token': key, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Brave search: HTTP ${res.status}`);
  const d = await res.json() as { results?: { url?: string; title?: string; properties?: { url?: string } }[] };
  return (d.results || []).filter((r) => r.properties?.url)
    .map((r) => ({ url: r.properties!.url!, page: r.url, title: r.title, source: 'brave' }));
}

/** Product images declared by a web page: og:image, twitter:image, JSON-LD Product.image, image_src, gallery imgs with a model code. */
function pageImages(html: string, base: string, codes: string[]): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) { try { out.push(new URL(v.trim().replace(/&amp;/g, '&'), base).toString()); } catch { /* skip */ } }
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === 'object') add((v as { url?: unknown; contentUrl?: unknown }).url ?? (v as { contentUrl?: unknown }).contentUrl);
  };
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (/(?:property|name)\s*=\s*["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["']/i.test(tag)) add(/content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  }
  for (const m of html.matchAll(/<link\b[^>]*rel\s*=\s*["']image_src["'][^>]*>/gi)) add(/href\s*=\s*["']([^"']+)["']/i.exec(m[0])?.[1]);
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object') return;
    const o = n as Record<string, unknown>;
    const t = o['@type'];
    if (t === 'Product' || (Array.isArray(t) && t.includes('Product'))) add(o.image);
    if (o['@graph']) walk(o['@graph']);
  };
  for (const m of html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1])); } catch { /* broken JSON-LD */ }
  }
  // gallery <img> whose address mentions a model code (e.g. .../UB500_01.jpg)
  const cs = codes.map(norm).filter((c) => c.length >= 4);
  if (cs.length) {
    for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
      for (const a of m[0].matchAll(/(?:src|data-src|data-zoom-image|data-large|data-original)\s*=\s*["']([^"']+)["']/gi)) {
        if (!a[1].startsWith('data:') && cs.some((c) => norm(a[1]).includes(c))) add(a[1]);
      }
    }
  }
  return [...new Set(out)].slice(0, 10);
}

/** Every content picture of a page (fallback for a pasted link): <img> src / data-src / srcset + image URLs in the HTML. */
function allPageImages(html: string, base: string): string[] {
  const found: string[] = [];
  const push = (v: string) => { try { found.push(new URL(v.trim().replace(/&amp;/g, '&'), base).toString()); } catch { /* skip */ } };
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    for (const a of m[0].matchAll(/(?:src|data-src|data-zoom-image|data-large|data-original|data-lazy|srcset|data-srcset)\s*=\s*["']([^"']+)["']/gi)) {
      for (const part of a[1].split(',')) { const u = part.trim().split(/\s+/)[0]; if (u && !u.startsWith('data:')) push(u); }
    }
  }
  for (const m of html.matchAll(/["'(]((?:https?:)?\/?[^"'()\s<>]+\.(?:jpe?g|png|webp|avif))(?:\?[^"'()\s<>]*)?["')]/gi)) push(m[1]);
  const all = [...new Set(found)].filter((u) => /^https?:/.test(u) && !/\.(svg|gif)(\?|$)|logo|icon|sprite|flag|langs?\/|avatar|banner|matomo|pixel|analytics|placeholder|loading/i.test(u));
  const full = new Set(all);
  const list = all.filter((u) => !(/_thumb\./i.test(u) && full.has(u.replace(/_thumb\./i, '.'))));
  const score = (u: string) => (/product|goods|gallery|item|detail|catalog|upload/i.test(u) ? 0 : 1) + (/thumb|small|_s\.|mini/i.test(u) ? 1 : 0);
  return list.map((u, i) => ({ u, i })).sort((a, b) => score(a.u) - score(b.u) || a.i - b.i).map((x) => x.u).slice(0, 24);
}

/** A pasted/found URL: an image itself, or a page whose declared images become candidates. */
async function fromUrl(raw: string, codes: string[], timeoutMs = 8000): Promise<Candidate[]> {
  const f = await safeFetch(raw, Math.max(MAX_HTML, MAX_IMAGE), 'text/html,image/*;q=0.9,*/*;q=0.5', timeoutMs);
  if (sniffImage(f.body) || f.type.startsWith('image/')) return [{ url: f.url, source: 'url' }];
  if (!f.type.includes('html')) throw new BadRequestException('URL is neither a web page nor an image');
  const html = f.body.toString('utf8');
  let imgs = pageImages(html, f.url, codes);
  // page declares nothing (no og:image / JSON-LD, file names without the model code, e.g. orico.cc):
  // take every picture of the page, product-looking paths first — size check + AI rating drop menu banners and logos
  if (!imgs.length) imgs = allPageImages(html, f.url);
  if (!imgs.length) throw new BadRequestException('No product images found on that page');
  return imgs.map((url) => ({ url, page: f.url, source: 'url' }));
}

// ------------------------------------------------------------------ Gemini

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
/** Tried in order: a busy (503) or rate-limited (429) model falls through to the next one. */
const models = () => [...new Set([process.env.GEMINI_MODEL || 'gemini-flash-latest', 'gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-flash-lite-latest'])];

type GeminiReply = { text: string; grounding: { web?: { uri?: string; title?: string } }[]; model: string };

export async function gemini(body: unknown, timeoutMs = 90000): Promise<GeminiReply> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new ServiceUnavailableException('GEMINI_API_KEY is not set on the server');
  let last = 'unknown error', lastStatus = 502;
  for (const m of models()) {
    let res: Response;
    try {
      res = await fetch(`${GEMINI}/${m}:generateContent`, {
        method: 'POST', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
      });
    } catch { last = `${m} timed out`; lastStatus = 504; continue; } // slow model: try the next one
    const d = await res.json().catch(() => ({})) as {
      error?: { message?: string };
      candidates?: { content?: { parts?: { text?: string }[] }; groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[];
    };
    if (res.ok) {
      const c = d.candidates?.[0];
      return { text: (c?.content?.parts || []).map((p) => p.text || '').join(''), grounding: c?.groundingMetadata?.groundingChunks || [], model: m };
    }
    last = d.error?.message || res.statusText; lastStatus = res.status;
    if (![404, 429, 500, 503, 504].includes(res.status)) break; // 404 = model retired for this key // bad request / key: another model won't help
  }
  if (lastStatus === 429) throw new HttpException('Gemini: limit reached (free plan). Wait a minute and try again.', 429);
  if (lastStatus >= 500) throw new HttpException('Gemini is busy right now. Try again in a minute.', 503);
  throw new HttpException(`Gemini: ${last}`.slice(0, 300), 502);
}

/** Paid Gemini plans only: Google Search grounding finds product pages; their declared images become candidates. */
async function geminiSearch(id: Ident): Promise<Candidate[]> {
  if (process.env.GEMINI_SEARCH !== '1') return [];
  const r = await gemini({
    contents: [{ role: 'user', parts: [{ text: `Find official manufacturer and large retailer product pages for exactly this product: ${describe(id)}. List the page URLs.` }] }],
    tools: [{ google_search: {} }],
  }, 60000);
  const pages = r.grounding.map((g) => g.web?.uri).filter((u): u is string => !!u).slice(0, 5);
  const lists = await Promise.allSettled(pages.map((u) => fromUrl(u, id.codes)));
  return lists.flatMap((l) => (l.status === 'fulfilled' ? l.value.map((c) => ({ ...c, source: 'gemini' })) : []));
}

/** Free Gemini key (no search tools): Gemini suggests product-page URLs from memory; each is really fetched, wrong ones fail. */
async function geminiGuess(id: Ident): Promise<Candidate[]> {
  const r = await gemini({
    contents: [{ role: 'user', parts: [{ text:
      `Product from a computer store: ${describe(id)}.\n` +
      'Give up to 8 URLs of pages with photos of exactly this model: the manufacturer global English site product page first, ' +
      'then other official/brand sites and international retailers. Do NOT use Russian marketplaces (ozon, wildberries, dns-shop, citilink, ' +
      'yandex market) or amazon - they block servers. Prefer canonical product pages, not search pages. Direct official image URLs are also fine.' }] }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT', properties: { urls: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['urls'] } },
  }, 40000);
  let urls: string[] = [];
  try { urls = (JSON.parse(r.text).urls || []).filter((u: unknown) => typeof u === 'string' && /^https?:\/\//.test(u)).slice(0, 8); } catch { /* bad JSON */ }
  const lists = await Promise.allSettled(urls.map((u) => fromUrl(u, id.codes)));
  const out = lists.flatMap((l) => (l.status === 'fulfilled' ? l.value.map((c) => ({ ...c, source: 'gemini' })) : []));
  if (!out.length) throw new BadRequestException('AI could not find a reachable product page. Paste a product-page link.');
  return out;
}

// ------------------------------------------------------------------ OpenAI

/** AI_PROVIDER=gemini|openai picks the AI that judges photos; unset = OpenAI when its key is set, else Gemini. */
export const useOpenAI = () => {
  const pv = (process.env.AI_PROVIDER || '').toLowerCase();
  return pv === 'openai' || (pv !== 'gemini' && !!process.env.OPENAI_API_KEY);
};
/** AI_SEARCH=openai|gemini picks who searches the web; unset = OpenAI web search whenever OPENAI_API_KEY is set. */
const searchOpenAI = () => !!process.env.OPENAI_API_KEY && (process.env.AI_SEARCH || '').toLowerCase() !== 'gemini';

export async function openai(body: Record<string, unknown>, timeoutMs = 120000): Promise<{ text: string; urls: string[] }> {
  if (!process.env.OPENAI_API_KEY) throw new ServiceUnavailableException('OPENAI_API_KEY is not set on the server');
  let res: Response;
  try {
    res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-5.4-mini', ...body }),
    });
  } catch { throw new HttpException('OpenAI did not answer in time, try again', 504); }
  const d = await res.json().catch(() => ({})) as {
    error?: { message?: string };
    output?: { type: string; content?: { text?: string; annotations?: { url?: string }[] }[] }[];
  };
  if (!res.ok) {
    // 429 = per-minute rate limit, or (code insufficient_quota) no credit left on the account
    if (res.status === 429) throw new HttpException(`OpenAI 429 (rate limit or no credit): ${d.error?.message || ''}`.slice(0, 300), 429);
    throw new HttpException(`OpenAI: ${d.error?.message || res.statusText}`.slice(0, 300), 502);
  }
  const content = (d.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []);
  return {
    text: content.map((c) => c.text || '').join(''),
    urls: content.flatMap((c) => (c.annotations || []).map((a) => a.url || '')).filter(Boolean),
  };
}

async function openaiSearchOnce(id: Ident, prompt: string, only?: (u: string) => boolean, source = 'web'): Promise<Candidate[]> {
  const r = await openai({ tools: [{ type: 'web_search' }], reasoning: { effort: 'low' }, input: prompt }, 75000);
  const found = [...r.urls, ...(r.text.match(/https?:\/\/[^\s)\]>"']+/g) || [])]
    .map((u) => u.replace(/[.,;]+$/, '').replace(/[?&]utm_source=openai$/, ''));
  const pages = [...new Set(found)].filter((u) => !only || only(u)).slice(0, 10);
  const lists = await Promise.allSettled(pages.map((u) => fromUrl(u, id.codes)));
  return lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : [])).map((c) => ({ ...c, source }));
}

/**
 * Trusted shops (admin "Фото товаров (AI)" → «Доверенные магазины», app_settings 'photo_shops', loaded by PhotoBatchService):
 * the client trusts their product photos. Searched only when Icecat + web search gave no photo from the brand's own site.
 */
export const DEFAULT_PHOTO_SHOPS = ['newegg.com', 'citilink.ru', 'computeruniverse.net', 'bhphotovideo.com', 'nix.ru'];
export const photoShops = { on: true, sites: [...DEFAULT_PHOTO_SHOPS] };
export const normShop = (s: string) => {
  const t = String(s || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(t) ? t : '';
};
const onShop = (u: string | null) => {
  const h = host(u).replace(/^www\./, '');
  return !!h && photoShops.sites.some((s) => h === s || h.endsWith('.' + s));
};

async function shopSearch(id: Ident): Promise<Candidate[]> {
  const sites = photoShops.sites;
  return openaiSearchOnce(id, `Product from a computer store: ${describe(id)}.
Find the product page of EXACTLY this model (same model / part number, same colour) on these online shops only: ${sites.join(', ')}.
Search each of these sites by the model / part number (e.g. "site:${sites[0]} <model>"). Give up to 10 product page URLs from these
sites, one per line, URLs only. No other sites, no search or category pages.`, onShop, 'shop');
}

/** OpenAI web search, two differently worded searches at the same time (results vary per run). */
async function openaiSearch(id: Ident): Promise<Candidate[]> {
  const what = describe(id);
  const res = await Promise.allSettled([
    openaiSearchOnce(id, `Product from a computer store: ${what}.
Search the web and give up to 10 URLs, one per line, URLs only:
- direct image file URLs (.jpg/.png/.webp, e.g. the manufacturer's CDN) of official product photos of EXACTLY this model;
- product pages of exactly this model: the official manufacturer page first, then other official brand stores and large retailers.
Avoid Russian marketplaces and Amazon (they block servers).`),
    openaiSearchOnce(id, `Find online shops (any country: Europe, Asia, Middle East, USA) that sell ${what}
and show its product photos on a white background. Search by the model / part number. Give up to 10 product page URLs or direct
product image URLs, one per line, URLs only. Not: Amazon, ozon, wildberries, dns-shop, citilink, yandex market, logos, manuals, FCC pages.`),
  ]);
  const out = res.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (!out.length) {
    const err = res.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
    if (err) throw err.reason;
    throw new BadRequestException('Product pages found by AI could not be read. Paste a product-page link.');
  }
  return out;
}

// ------------------------------------------------------------------ ranking

const KINDS = ['product', 'box', 'infographic', 'lifestyle', 'logo', 'other'] as const;
type Kind = typeof KINDS[number];
interface Ranked { index: number; match: number; quality: number; kind: Kind; reason: string }

function rankPrompt(id: Ident, n: number) {
  return `You check candidate photos for an online computer store product card.
Product: ${describe(id)}.
Below are ${n} candidate images, numbered from 0. For EVERY image give:
- match (0-100): is it this product (same model, version and colour from the name)? Model numbers are often not readable on a
  photo: if the shape, colour and branding fit this product and nothing contradicts it, give 85-95. Give 50-80 only when it may be a
  close relative (e.g. a sibling model that looks different in some detail). A different model or colour, an accessory, a generic
  stock picture, a brand logo = 0-40.
- kind: "product" = the product itself (any angle); "box" = packaging visible (alone or next to the product); "infographic" = added text,
  feature callouts, collage; "lifestyle" = product in use / in a room / with people; "logo" = logo, banner, icon; "other".
- quality (0-100) as a MAIN shop photo: clean white or light plain background, product fills the frame, sharp, no watermark,
  no shop logo, no added text. Any watermark or another shop's logo: max 30. Box, infographic, lifestyle: max 60.
- reason: in Russian, max 12 words.`;
}

function parseRank(text: string, n: number): Ranked[] {
  let j: { items?: Ranked[] };
  try { j = JSON.parse(text); } catch { throw new HttpException('AI returned an unreadable answer, try again', 502); }
  return (Array.isArray(j.items) ? j.items : []).filter((x) => Number.isInteger(x.index) && x.index >= 0 && x.index < n)
    .map((x) => ({ ...x, kind: (KINDS as readonly string[]).includes(x.kind) ? x.kind : 'other' }));
}

const itemSchema = (upper: boolean) => {
  const t = (s: string) => (upper ? s.toUpperCase() : s);
  return {
    type: t('object'), required: ['index', 'match', 'quality', 'kind', 'reason'],
    properties: {
      index: { type: t('integer') }, match: { type: t('integer') }, quality: { type: t('integer') },
      kind: { type: t('string'), enum: [...KINDS], ...(upper ? { format: 'enum' } : {}) }, reason: { type: t('string') },
    },
  };
};

async function rankGemini(id: Ident, thumbs: Buffer[]): Promise<Ranked[]> {
  const parts: unknown[] = [{ text: rankPrompt(id, thumbs.length) }];
  thumbs.forEach((b, i) => { parts.push({ text: `Image ${i}:` }); parts.push({ inline_data: { mime_type: 'image/jpeg', data: b.toString('base64') } }); });
  const r = await gemini({
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0, responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT', required: ['items'], properties: { items: { type: 'ARRAY', items: itemSchema(true) } } },
    },
  }, 30000);
  return parseRank(r.text, thumbs.length);
}

async function rankOpenAI(id: Ident, thumbs: Buffer[]): Promise<Ranked[]> {
  const content: unknown[] = [{ type: 'input_text', text: rankPrompt(id, thumbs.length) }];
  thumbs.forEach((b, i) => {
    content.push({ type: 'input_text', text: `Image ${i}:` });
    content.push({ type: 'input_image', image_url: `data:image/jpeg;base64,${b.toString('base64')}`, detail: 'low' });
  });
  const item = { ...itemSchema(false), additionalProperties: false };
  const r = await openai({
    input: [{ role: 'user', content }], reasoning: { effort: 'low' },
    text: { format: { type: 'json_schema', name: 'photo_rank', strict: true, schema: {
      type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: item } },
    } } },
  }, 40000);
  return parseRank(r.text, thumbs.length);
}

/**
 * AI_RANK=openai|gemini = who rates the photos first; unset = OpenAI when its key is set (≈4 s for 16 photos; the free
 * Gemini key runs out of daily quota and is slow). If the first fails / is busy, the other one is asked. Never throws.
 */
async function rank(id: Ident, thumbs: Buffer[]): Promise<{ items: Ranked[]; by: string; error: string | null }> {
  const pref = (process.env.AI_RANK || (process.env.OPENAI_API_KEY ? 'openai' : 'gemini')).toLowerCase();
  const order = pref === 'gemini' ? ['gemini', 'openai'] : ['openai', 'gemini'];
  const avail = order.filter((x) => (x === 'openai' ? !!process.env.OPENAI_API_KEY : !!process.env.GEMINI_API_KEY));
  let error: string | null = 'No AI key on the server';
  for (const by of avail) {
    try { return { items: await (by === 'openai' ? rankOpenAI(id, thumbs) : rankGemini(id, thumbs)), by, error: null }; }
    catch (e) { error = (e as Error).message; }
  }
  return { items: [], by: '', error };
}

/** Main-photo score: exact match first, then quality, then resolution (300 px → 0 … 1200+ px → 25) and a white background. */
function score(c: { match: number | null; quality: number | null; kind: string | null; width: number; height: number; whiteBg: boolean }) {
  const side = Math.min(c.width, c.height);
  const res = Math.max(0, Math.min(25, ((side - MIN_SIDE) / (1200 - MIN_SIDE)) * 25));
  const kindPenalty = c.kind === 'product' || c.kind === null ? 0 : c.kind === 'lifestyle' ? 30 : 60;
  return (c.match ?? 50) * 1.5 + (c.quality ?? 40) + res + (c.whiteBg ? 8 : 0) - kindPenalty;
}

// ------------------------------------------------------------------ search + save (shared by the product button and the batch)

export interface PhotoCandidate {
  url: string; preview: string; page: string | null; source: string; width: number; height: number; bytes: number;
  match: number | null; quality: number | null; kind: Kind | null; reason: string | null; best: boolean; gallery: boolean;
  /** Icecat or the brand's own site */
  official: boolean;
  /** from one of the client's trusted shops (photoShops) */
  shop?: boolean;
}
export interface PhotoSearchResult {
  query: string; ident: { brand: string | null; model: string; code: string | null; gtin: string | null };
  candidates: PhotoCandidate[]; best: number; errors: string[]; ms: number; rankedBy?: string | null; needsSearchKey: false;
}
const log = new Logger('Photos');

/** Finds candidate photos, the AI rates them, picks the main one + gallery ones. manualUrl = only that page/image. Nothing is saved. */
export const AI_PHOTOS_OFF_MSG = "AI photo search is off (AI_PHOTOS=off): waiting for the client's own API key";
export const aiPhotosOff = () => (process.env.AI_PHOTOS || '').trim().toLowerCase() === 'off';

export async function findPhotos(p: Product, manualUrl?: string): Promise<PhotoSearchResult> {
  if (aiPhotosOff()) throw new ServiceUnavailableException(AI_PHOTOS_OFF_MSG);
  const t0 = Date.now(), lap: string[] = [];
  const mark = (s: string) => lap.push(`${s} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const ident = identify(p);
  const q = searchQuery(ident);
  const manual = String(manualUrl || '').trim();
  const errors: string[] = [];
  const collect = async (sources: Promise<Candidate[]>[]) => {
    const lists = await Promise.allSettled(sources);
    lists.forEach((l) => { if (l.status === 'rejected') errors.push(String((l.reason as Error)?.message || l.reason)); });
    return lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : []));
  };

  let found: Candidate[];
  if (manual) {
    found = await collect([fromUrl(manual, ident.codes, 15000)]);
    if (!found.length) throw new BadRequestException(errors[0] || 'Nothing found at that link');
  } else {
    found = await collect([icecat(ident)]);
    mark(`icecat ${found.length}`);
    if (found.length < ICECAT_ENOUGH) {
      const searchApi = !!(process.env.GOOGLE_CSE_KEY || process.env.BRAVE_SEARCH_KEY || process.env.GEMINI_SEARCH === '1');
      found = [...found, ...await collect(searchOpenAI() ? [openaiSearch(ident), googleCse(q), brave(q)]
        : searchApi ? [googleCse(q), brave(q), geminiSearch(ident)] : [geminiGuess(ident)])];
      mark(`web ${found.length}`);
    }
    // nothing from Icecat or the brand's own site → the client's trusted shops
    const bk = ident.brand ? norm(ident.brand) : '';
    const brandHit = found.some((c) => c.source === 'icecat' || (bk.length >= 3 && [c.page || null, c.url].some((u) => norm(host(u)).includes(bk))));
    if (!brandHit && photoShops.on && photoShops.sites.length && searchOpenAI()) {
      found = [...found, ...await collect([shopSearch(ident)])];
      mark(`shops ${found.length}`);
    }
  }
  const result = (candidates: PhotoCandidate[], rankedBy: string | null = null): PhotoSearchResult => ({
    query: q, ident: { brand: ident.brand, model: ident.model, code: ident.code, gtin: ident.gtin },
    candidates, best: candidates[0]?.best ? 0 : -1, errors, ms: Date.now() - t0, rankedBy, needsSearchKey: false,
  });
  if (!found.length) return result([]);

  // download + check + de-duplicate (same picture in two sizes → keep the bigger one)
  const seenUrl = new Set<string>();
  const uniq = found.filter((c) => !LOGO.test(c.url.split('?')[0]) && !seenUrl.has(c.url) && seenUrl.add(c.url)).slice(0, 40);
  const got = await Promise.allSettled(uniq.map(async (c) => {
    const f = await safeFetch(c.url, MAX_IMAGE, 'image/*');
    const info = await inspect(f.body);
    if (!info) throw new Error('not an image');
    if (Math.min(info.width, info.height) < MIN_SIDE) throw new Error('too small');
    if (Math.max(info.width, info.height) / Math.min(info.width, info.height) > MAX_ASPECT) throw new Error('banner shape');
    return { c, f, info };
  }));
  mark(`download ${uniq.length}`);
  const ok: { c: Candidate; f: Fetched; info: Inspected }[] = [];
  for (const g of got) {
    if (g.status !== 'fulfilled') continue;
    const dup = ok.findIndex((o) => hamming(o.info.hash, g.value.info.hash) <= 5);
    if (dup < 0) ok.push(g.value);
    else if (g.value.info.width * g.value.info.height > ok[dup].info.width * ok[dup].info.height) ok[dup] = g.value;
  }
  const usable = ok.slice(0, MAX_CANDIDATES);
  if (!usable.length) {
    errors.push('No usable images (too small, banners, blocked or not images)');
    return result([]);
  }

  const ranked = await rank(ident, usable.map((g) => g.info.thumb));
  if (ranked.error) errors.push(`AI: ${ranked.error}`);
  mark(`rank ${ranked.by || 'failed'}`);

  // Icecat (looked up by EAN / exact part number) and the brand's own site: the product is right even when the AI
  // can't read the model on the photo
  const brandKey = ident.brand ? norm(ident.brand) : '';
  let candidates: PhotoCandidate[] = usable.map((g, i) => {
    const r = ranked.items.find((x) => x.index === i);
    const official = g.c.source === 'icecat' || (brandKey.length >= 3 && [g.c.page || null, g.f.url].some((u) => norm(host(u)).includes(brandKey)));
    let match = r?.match ?? null;
    if (official && match !== null && match >= 60 && r?.kind !== 'logo') match = Math.max(match, 95);
    return {
      url: g.f.url, preview: g.c.preview || g.f.url, page: g.c.page || null, source: g.c.source,
      width: g.info.width, height: g.info.height, bytes: g.f.body.length,
      match, quality: r?.quality ?? null, kind: r?.kind ?? null, reason: r?.reason ?? null, best: false, gallery: false, official,
      shop: !official && (g.c.source === 'shop' || onShop(g.c.page || null) || onShop(g.f.url)),
    };
  });
  const sc = new Map(candidates.map((c, i) => [c, score({ ...c, whiteBg: usable[i].info.whiteBg })]));
  // rated: hide clear misses (wrong product, logos) unless nothing would be left
  if (ranked.items.length) {
    const keep = candidates.filter((c) => (c.match ?? 0) >= 40 && c.kind !== 'logo');
    if (keep.length) candidates = keep;
  }
  candidates.sort((a, b) => sc.get(b)! - sc.get(a)!);
  const main = candidates.find((c) => (c.match ?? 0) >= 85 && c.kind === 'product' && (c.quality ?? 0) >= 50);
  if (main) {
    main.best = true;
    candidates = [main, ...candidates.filter((c) => c !== main)];
    candidates.filter((c) => !c.best && (c.match ?? 0) >= 85 && (c.kind === 'product' || c.kind === 'lifestyle') && (c.quality ?? 0) >= 55)
      .slice(0, 5).forEach((c) => { c.gallery = true; });
  }
  log.log(`product ${p.id} «${q}»: ${found.length} found, ${usable.length} usable, main=${main ? 'yes' : 'no'}, by=${ranked.by || '-'} | ${lap.join(', ')}`);
  return result(candidates, ranked.by || null);
}

/** Cleans one photo and writes it to MEDIA_DIR; returns its /api/media path. `from` is only for the log. */
async function savePhoto(id: number, body: Buffer, from: string): Promise<string> {
  let out: { body: Buffer; ext: string };
  try { out = await cleanPhoto(body); } catch {
    const info = sniffImage(body); // sharp could not read it: keep the original if it is a plain image
    if (!info) throw new BadRequestException('Not a JPEG/PNG/WebP/GIF image');
    out = { body, ext: info.ext };
  }
  const name = `${createHash('sha1').update(out.body).digest('hex').slice(0, 16)}.${out.ext}`;
  const dir = join(MEDIA_DIR, 'products', String(id));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), out.body);
  log.log(`product ${id}: saved ${name} (${Math.round(out.body.length / 1024)} KB) from ${from}`);
  return `${MEDIA_URL}/products/${id}/${name}`;
}

/** Downloads + cleans one photo, returns its /api/media path. */
async function storePhoto(id: number, url: string): Promise<string> {
  let f: Fetched;
  try { f = await safeFetch(url, MAX_IMAGE, 'image/*', 20000); } catch (e) {
    if (e instanceof HttpException) throw e;
    throw new BadRequestException(`Download failed: ${(e as Error).message}`);
  }
  return savePhoto(id, f.body, f.url);
}

/** The product, or 404; 400 when n more photos would pass the limit. */
async function productWithRoom(ds: DataSource, id: number, n: number): Promise<Product> {
  const p = await ds.getRepository(Product).findOneBy({ id });
  if (!p) throw new NotFoundException();
  if ((p.images || []).length + n > MAX_IMAGES_PER_PRODUCT) throw new BadRequestException(`Max ${MAX_IMAGES_PER_PRODUCT} photos`);
  return p;
}

/** Puts saved photo paths into the product's list: main = the first one becomes the main photo, else they go to the end. */
async function attachPhotos(ds: DataSource, id: number, paths: string[], main: boolean): Promise<{ images: string[]; added: string[] }> {
  const repo = ds.getRepository(Product);
  const fresh = await repo.findOneBy({ id }); // the list may have changed while downloading
  const added = [...new Set(paths)];
  const rest = (fresh?.images || []).filter((x) => !added.includes(x));
  const images = main ? [added[0], ...rest, ...added.slice(1)] : [...rest, ...added];
  await repo.update({ id }, { images });
  return { images, added };
}

/**
 * Downloads, cleans and adds photos to a product. main = the first one becomes the main photo (the others follow it);
 * false = all go to the end. Returns the new image list and the added paths.
 */
export async function addPhotos(ds: DataSource, id: number, rawUrls: string[], main = true): Promise<{ images: string[]; added: string[] }> {
  const urls = [...new Set(rawUrls.map((u) => String(u || '').trim()).filter(Boolean))];
  if (!urls.length) throw new BadRequestException('No URL');
  await productWithRoom(ds, id, urls.length);
  const paths: string[] = [];
  for (const u of urls) paths.push(await storePhoto(id, u)); // one by one: small server, big images
  return attachPhotos(ds, id, paths, main);
}

/**
 * Adds one photo uploaded from the admin's computer (same cleaning as a downloaded one). Only raster photos sharp can
 * read: SVG, PDF, iPhone HEIC (no HEVC decoder in sharp) etc. are refused with a clear message.
 */
export async function addUploadedPhoto(ds: DataSource, id: number, body: Buffer, fileName: string, main = false): Promise<{ images: string[]; added: string[] }> {
  await productWithRoom(ds, id, 1);
  const meta = await sharp(body, { failOn: 'none' }).metadata().catch(() => null);
  if (meta?.format === 'heif' && meta.compression !== 'av1') throw new BadRequestException('HEIC photos (iPhone) cannot be read here: save the photo as JPEG or PNG first');
  if (!meta?.width || !meta.height || !PHOTO_FORMATS.includes(meta.format || '')) throw new BadRequestException('Not a photo: upload a JPEG, PNG, WebP, AVIF or GIF file');
  const path = await savePhoto(id, body, `upload «${fileName.replace(/[\r\n]/g, ' ').slice(0, 80)}»`);
  return attachPhotos(ds, id, [path], main);
}

/** Deletes saved photo files of a product (only our own hashed file names). */
export async function removePhotoFiles(id: number, paths: string[]) {
  const prefix = `${MEDIA_URL}/products/${id}/`;
  for (const x of paths) {
    const name = x.startsWith(prefix) ? x.slice(prefix.length) : '';
    if (/^[a-f0-9]{16}\.(jpg|png|webp|gif)$/.test(name)) await unlink(join(MEDIA_DIR, 'products', String(id), name)).catch(() => undefined);
  }
}

// ------------------------------------------------------------------ controller (product card)

@Controller('admin/products/:id')
@UseGuards(JwtGuard)
export class PhotosController {
  private busy = new Set<number>();
  constructor(@InjectDataSource() private ds: DataSource) {}

  private async product(id: number) {
    const p = await this.ds.getRepository(Product).findOneBy({ id });
    if (!p) throw new NotFoundException();
    return p;
  }

  /** Photo changes → change_log (entity 'product_photos'), shown in the product card's history and the journal. */
  private async logPhotos(id: number, before: string[], after: string[], how: string, req?: { user?: { email?: string } }) {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const [p] = await this.ds.query(`SELECT external_id, name FROM products WHERE id = $1`, [id]);
    if (!p) return;
    const added = after.filter((x) => !before.includes(x)).length, removed = before.filter((x) => !after.includes(x)).length;
    const changes: Record<string, [unknown, unknown]> = { photos: [before.length, after.length], how: [null, how], by: [null, req?.user?.email ?? 'admin'] };
    if (added) changes.added = [null, added];
    if (removed) changes.removed = [null, removed];
    if (!added && !removed) changes.order = [null, 'изменён порядок'];
    else if (before[0] !== after[0]) changes.main = [null, 'новое главное фото'];
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('product_photos', 'updated', $1, $2, $3)`,
      [p.external_id, p.name, JSON.stringify(changes)]).catch(() => undefined);
  }

  /**
   * Everything logged about one product, newest first: Access sync (products, the Товары row), site data, site
   * categories, photos, auctions on OnlineAjurd. ?limit= (default 200, max 500).
   */
  @Get('history')
  async history(@Param('id', ParseIntPipe) id: number, @Req() req: { query?: Record<string, string> }) {
    const p = await this.product(id);
    const limit = Math.min(500, Math.max(1, Number(req.query?.limit) || 200));
    const items = await this.ds.query(
      `SELECT id, at, entity, action, changes FROM change_log
       WHERE (external_id = $1 AND entity IN ('product_web', 'product_site_category', 'product_photos', 'product_compat', 'oa_auction', 'oa_code'))
          OR (external_id = $1 AND entity = 'products' AND action <> 'updated') -- updates are also in the Товары row, with all columns
          OR (entity = 't:Товары' AND row_key = $2)
       ORDER BY id DESC LIMIT $3`, [p.externalId, String(p.externalId), limit]);
    return { items };
  }

  /** Finds candidate photos, the AI rates them, the server picks the main one + gallery ones. Body: { url? }. Nothing is saved. */
  @Post('photo-search')
  async search(@Param('id', ParseIntPipe) id: number, @Body() body: { url?: string }) {
    const p = await this.product(id);
    if (this.busy.has(id)) throw new HttpException('Search for this product is already running', 409);
    this.busy.add(id);
    try { return await findPhotos(p, body?.url); } finally { this.busy.delete(id); }
  }

  /** Adds photos. Body: { url } or { urls: [...] }, main?: true (default) = the first one becomes the main photo. */
  @Post('images')
  async add(@Param('id', ParseIntPipe) id: number, @Body() body: { url?: string; urls?: string[]; main?: boolean }, @Req() req: { user?: { email?: string } }) {
    const before = (await this.product(id)).images || [];
    const { images } = await addPhotos(this.ds, id, Array.isArray(body?.urls) ? body.urls : [String(body?.url || '')], body?.main !== false);
    await this.logPhotos(id, before, images, 'по ссылке', req);
    return { images };
  }

  /**
   * Uploads one photo from the admin's computer: multipart field "file" (max 16 MB), field main=true → it becomes the main
   * photo, otherwise it goes to the end. The admin page sends several files one request at a time (small server, big photos).
   * Not gated by AI_PHOTOS (no AI involved); admin role only (JwtGuard: not in WORKER_PATHS).
   */
  @Post('images/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE, files: 1 } }))
  async upload(@Param('id', ParseIntPipe) id: number, @UploadedFile() file?: { buffer?: Buffer; originalname?: string }, @Body() body?: { main?: string }, @Req() req?: { user?: { email?: string } }) {
    if (!file?.buffer?.length) throw new BadRequestException('No file uploaded');
    const main = body?.main === 'true' || body?.main === '1';
    const before = (await this.product(id)).images || [];
    const { images } = await addUploadedPhoto(this.ds, id, file.buffer, String(file.originalname || ''), main);
    await this.logPhotos(id, before, images, 'загрузка с компьютера', req);
    return { images };
  }

  /** Reorder / remove. Body: { images: string[] } — must be a subset of the current list. */
  @Put('images')
  async set(@Param('id', ParseIntPipe) id: number, @Body() body: { images?: string[] }, @Req() req: { user?: { email?: string } }) {
    const p = await this.product(id);
    const cur = p.images || [];
    const next = Array.isArray(body?.images) ? [...new Set(body.images.map(String))] : null;
    if (!next || next.some((x) => !cur.includes(x))) throw new BadRequestException('images must be a subset of the current list');
    await this.ds.getRepository(Product).update({ id }, { images: next });
    await removePhotoFiles(id, cur.filter((x) => !next.includes(x)));
    await this.logPhotos(id, cur, next, 'в карточке товара', req);
    return { images: next };
  }

  @Delete('images')
  async clear(@Param('id', ParseIntPipe) id: number, @Req() req: { user?: { email?: string } }) {
    const p = await this.product(id);
    await this.ds.getRepository(Product).update({ id }, { images: [] });
    await removePhotoFiles(id, p.images || []);
    await this.logPhotos(id, p.images || [], [], 'удалены все', req);
    return { images: [] };
  }
}
