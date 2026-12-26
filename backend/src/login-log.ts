/**
 * Login journal: every successful login of a site customer or an admin user, and failed password tries on a known account.
 * Only the last 10 logins and the last 10 wrong passwords of each person are kept (cleanupLoginLog, daily in log-cleanup.ts).
 * Admin: GET /api/admin/login-log/customer/:id, /api/admin/login-log/admin/:id (super admin).
 */
import { Controller, ForbiddenException, Get, Param, ParseIntPipe, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AdminClaims, JwtGuard, requireAdmin } from './auth';
import { KEEP_LOGINS } from './login-record';


@Controller('admin/login-log')
@UseGuards(JwtGuard)
export class LoginLogController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  @Get(':kind/:id')
  async list(@Param('kind') kind: string, @Param('id', ParseIntPipe) id: number, @Req() req: { user: AdminClaims }) {
    requireAdmin(req);
    if (kind !== 'customer' && kind !== 'admin') throw new ForbiddenException();
    const items = await this.ds.query(`SELECT id, at, ok, method, ip, country, ua, remember FROM (
        SELECT *, row_number() OVER (PARTITION BY ok ORDER BY at DESC, id DESC) n FROM login_log
        WHERE kind = $1 AND subject_id = $2 AND at >= now() - interval '6 months') x
      WHERE n <= ${KEEP_LOGINS} ORDER BY at DESC, id DESC`, [kind, id]);
    return { items };
  }
}
