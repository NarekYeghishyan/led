/** Writing the login journal (no imports of auth.ts: auth.ts uses it, so login-log.ts ↔ auth.ts would be a cycle). */
import { DataSource } from 'typeorm';

export type LoginKind = 'customer' | 'admin';
type Rq = { ip?: string; headers?: Record<string, unknown> };

const head = (req: Rq, k: string) => { const v = req.headers?.[k]; return String(Array.isArray(v) ? v[0] : v ?? '').slice(0, 400); };

// Cloudflare's published edge ranges (https://www.cloudflare.com/ips/, 2026-12). Only a request that really comes
// from one of them may tell us the visitor's address in cf-connecting-ip: the origin is reachable directly too.
const CF4 = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14',
  '172.64.0.0/13', '131.0.72.0/22'];
const CF6 = ['2400:cb00', '2606:4700', '2803:f800', '2405:b500', '2405:8100', '2a06:98c0', '2a06:98c1', '2a06:98c2', '2a06:98c3', '2c0f:f248'];
const v4 = (s: string) => s.split('.').reduce((a, x) => a * 256 + Number(x), 0);
const CF4N = CF4.map((c) => { const [a, b] = c.split('/'); const n = Number(b); return { base: v4(a), size: 2 ** (32 - n) }; });
export function isCloudflare(addr: string): boolean {
  const a = addr.replace(/^::ffff:/i, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) { const n = v4(a); return CF4N.some((r) => n >= r.base && n < r.base + r.size); }
  const l = a.toLowerCase();
  return CF6.some((p) => l.startsWith(p + ':'));
}
/** The visitor's real address: cf-connecting-ip when the request came through Cloudflare, else the connecting address. */
export function clientIp(req: Rq): string {
  const peer = req.ip || '';
  const cf = head(req, 'cf-connecting-ip').trim();
  return (cf && isCloudflare(peer) ? cf : peer).slice(0, 64) || 'unknown';
}

/** Never throws: a journal problem must not break a login. */
export async function recordLogin(ds: DataSource, kind: LoginKind, id: number, req: Rq, ok: boolean, method = 'password', remember?: boolean) {
  try {
    const ip = clientIp(req);
    const country = head(req, 'cf-ipcountry').slice(0, 2) || null;
    await ds.query(`INSERT INTO login_log (kind, subject_id, ok, method, ip, country, ua, remember) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [kind, id, ok, method, ip.slice(0, 64), country, head(req, 'user-agent') || null, remember ?? null]);
  } catch { /* ignore */ }
}

/** Each person's last logins, and separately their last wrong passwords, that are kept (owner, 2026-12-26). */
export const KEEP_LOGINS = 10;
/** Deletes everything beyond the last 10 of each person and whatever is older than 6 months. The last 24 hours stay: the dashboard and the
 *  "many wrong passwords" alert count them. */
export async function cleanupLoginLog(ds: DataSource) {
  const r = await ds.query(`DELETE FROM login_log l USING (SELECT id, row_number() OVER (PARTITION BY kind, subject_id, ok ORDER BY at DESC, id DESC) n FROM login_log) x
    WHERE x.id = l.id AND (l.at < now() - interval '6 months' OR (x.n > ${KEEP_LOGINS} AND l.at < now() - interval '24 hours'))`);
  return Array.isArray(r) ? Number(r[1] ?? 0) : 0;
}

