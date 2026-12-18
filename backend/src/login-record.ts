/** Writing the login journal (no imports of auth.ts: auth.ts uses it, so login-log.ts ↔ auth.ts would be a cycle). */
import { DataSource } from 'typeorm';

export type LoginKind = 'customer' | 'admin';
type Rq = { ip?: string; headers?: Record<string, unknown> };

const head = (req: Rq, k: string) => { const v = req.headers?.[k]; return String(Array.isArray(v) ? v[0] : v ?? '').slice(0, 400); };

/** Never throws: a journal problem must not break a login. */
export async function recordLogin(ds: DataSource, kind: LoginKind, id: number, req: Rq, ok: boolean, method = 'password', remember?: boolean) {
  try {
    // Cloudflare sits in front of the site: its header carries the visitor's address
    const ip = head(req, 'cf-connecting-ip') || req.ip || '';
    const country = head(req, 'cf-ipcountry').slice(0, 2) || null;
    await ds.query(`INSERT INTO login_log (kind, subject_id, ok, method, ip, country, ua, remember) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [kind, id, ok, method, ip.slice(0, 64), country, head(req, 'user-agent') || null, remember ?? null]);
  } catch { /* ignore */ }
}

/** Deletes rows older than 6 months that are not among the last 10 of their person. */
export async function cleanupLoginLog(ds: DataSource) {
  const r = await ds.query(`DELETE FROM login_log l WHERE l.at < now() - interval '6 months'
    AND l.id NOT IN (SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY kind, subject_id ORDER BY at DESC) n FROM login_log) x WHERE n <= 10)`);
  return Array.isArray(r) ? Number(r[1] ?? 0) : 0;
}

