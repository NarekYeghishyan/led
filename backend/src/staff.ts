/**
 * Admin users ("Сотрудники", super admin only): super admins and store workers.
 *   GET    /api/admin/users            list (no password hashes)
 *   POST   /api/admin/users            { email, name, password, role }      role: 'admin' | 'orders'
 *   PATCH  /api/admin/users/:id        { name?, role?, active?, password? }  role / active / password → token_version + 1
 *   DELETE /api/admin/users/:id
 * You can't disable, demote or delete yourself, and at least one active super admin always stays.
 * Every change goes to change_log (entity 'admin_user', never the password).
 */
import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { AdminUser } from './entities';
import { type AdminClaims, type AdminRole, forgetAdminUser, JwtGuard, requireAdmin } from './auth';

const ROLES: AdminRole[] = ['admin', 'orders'];
type Req_ = { user?: AdminClaims };
const view = (u: AdminUser) => ({ id: u.id, email: u.email, name: u.name, role: u.role, active: u.active, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt });

function checkPassword(p: unknown) {
  const s = String(p ?? '');
  if (s.length < 8 || s.length > 200) throw new BadRequestException('Password: at least 8 characters');
  return s;
}

@Controller('admin/users')
@UseGuards(JwtGuard)
export class StaffController {
  constructor(@InjectRepository(AdminUser) private users: Repository<AdminUser>) {}

  private async log(action: string, name: string, changes: Record<string, [unknown, unknown]>, req: Req_) {
    await this.users.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('admin_user', $1, $2, $3)`,
      [action, name, JSON.stringify({ ...changes, by: [null, req.user?.email ?? 'admin'] })]);
  }

  private async activeAdmins(exceptId?: number) {
    return (await this.users.find({ where: { role: 'admin', active: true } })).filter((u) => u.id !== exceptId).length;
  }

  @Get()
  async list(@Req() req: Req_) {
    requireAdmin(req);
    return (await this.users.find({ order: { id: 'ASC' } })).map(view);
  }

  @Post()
  async create(@Body() b: { email?: string; name?: string; password?: string; role?: string }, @Req() req: Req_) {
    requireAdmin(req);
    const email = String(b?.email ?? '').toLowerCase().trim();
    if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 160) throw new BadRequestException('E-mail is wrong');
    if (await this.users.findOneBy({ email })) throw new BadRequestException('This e-mail already has an account');
    const role = ROLES.includes(b?.role as AdminRole) ? (b!.role as AdminRole) : 'orders';
    const name = String(b?.name ?? '').trim().slice(0, 120) || null;
    const u = await this.users.save(this.users.create({ email, name, role, active: true, passwordHash: await bcrypt.hash(checkPassword(b?.password), 10) }));
    await this.log('created', email, { role: [null, role], name: [null, name] }, req);
    return view(u);
  }

  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() b: { name?: string; role?: string; active?: boolean; password?: string }, @Req() req: Req_) {
    requireAdmin(req);
    const u = await this.users.findOneBy({ id });
    if (!u) throw new NotFoundException();
    const self = u.id === req.user?.sub;
    const changes: Record<string, [unknown, unknown]> = {};
    let bump = false;
    if (b?.name !== undefined) {
      const name = String(b.name ?? '').trim().slice(0, 120) || null;
      if (name !== u.name) { changes.name = [u.name, name]; u.name = name; }
    }
    if (b?.role !== undefined && b.role !== u.role) {
      if (!ROLES.includes(b.role as AdminRole)) throw new BadRequestException('Unknown role');
      if (self) throw new BadRequestException('You cannot change your own role');
      if (u.role === 'admin' && u.active && (await this.activeAdmins(u.id)) < 1) throw new BadRequestException('At least one super admin must stay');
      changes.role = [u.role, b.role]; u.role = b.role as AdminRole; bump = true;
    }
    if (b?.active !== undefined && !!b.active !== u.active) {
      if (self) throw new BadRequestException('You cannot disable yourself');
      if (!b.active && u.role === 'admin' && (await this.activeAdmins(u.id)) < 1) throw new BadRequestException('At least one super admin must stay');
      changes.active = [u.active, !!b.active]; u.active = !!b.active; bump = true;
    }
    if (b?.password) {
      u.passwordHash = await bcrypt.hash(checkPassword(b.password), 10);
      changes.password = ['…', 'changed']; bump = !self || bump; // your own password: keep this session
    }
    if (!Object.keys(changes).length) return view(u);
    if (bump) u.tokenVersion += 1;
    await this.users.save(u);
    forgetAdminUser(u.id);
    await this.log('updated', u.email, changes, req);
    return view(u);
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req: Req_) {
    requireAdmin(req);
    const u = await this.users.findOneBy({ id });
    if (!u) throw new NotFoundException();
    if (u.id === req.user?.sub) throw new BadRequestException('You cannot delete yourself');
    if (u.role === 'admin' && u.active && (await this.activeAdmins(u.id)) < 1) throw new BadRequestException('At least one super admin must stay');
    await this.users.delete(id);
    forgetAdminUser(id);
    await this.log('deleted', u.email, { role: [u.role, null] }, req);
    return { ok: true };
  }
}
