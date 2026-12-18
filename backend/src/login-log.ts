/**
 * Login journal: every successful login of a site customer or an admin user, and failed password tries on a known account.
 * Kept for 6 months, but the last 10 of each person are always kept (cleanup in log-cleanup.ts).
 * Admin: GET /api/admin/login-log/customer/:id, /api/admin/login-log/admin/:id (super admin).
 */
import { Controller, ForbiddenException, Get, Param, ParseIntPipe, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AdminClaims, JwtGuard, requireAdmin } from './auth';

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

@Controller('admin/login-log')
@UseGuards(JwtGuard)
export class LoginLogController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  @Get(':kind/:id')
  async list(@Param('kind') kind: string, @Param('id', ParseIntPipe) id: number, @Req() req: { user: AdminClaims }) {
    requireAdmin(req);
    if (kind !== 'customer' && kind !== 'admin') throw new ForbiddenException();
    const items = await this.ds.query(`SELECT id, at, ok, method, ip, country, ua, remember FROM login_log
      WHERE kind = $1 AND subject_id = $2 AND (at >= now() - interval '6 months' OR id IN (
        SELECT id FROM login_log WHERE kind = $1 AND subject_id = $2 ORDER BY at DESC LIMIT 10))
      ORDER BY at DESC LIMIT 300`, [kind, id]);
    const [s] = await this.ds.query(`SELECT COUNT(*) FILTER (WHERE ok)::int AS ok, COUNT(*) FILTER (WHERE NOT ok)::int AS failed,
      COUNT(DISTINCT ip) FILTER (WHERE ok)::int AS ips FROM login_log WHERE kind = $1 AND subject_id = $2 AND at >= now() - interval '6 months'`, [kind, id]);
    return { items, stats: s };
  }
}
