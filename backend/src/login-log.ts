/**
 * Login journal: every successful login of a site customer or an admin user, and failed password tries on a known account.
 * Kept for 6 months, but the last 10 of each person are always kept (cleanup in log-cleanup.ts).
 * Admin: GET /api/admin/login-log/customer/:id, /api/admin/login-log/admin/:id (super admin).
 */
import { Controller, ForbiddenException, Get, Param, ParseIntPipe, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AdminClaims, JwtGuard, requireAdmin } from './auth';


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
