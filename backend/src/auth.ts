import {
  Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, HttpException, HttpStatus, Injectable,
  OnApplicationBootstrap, Post, Req, UnauthorizedException, UseGuards, Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { timingSafeEqual } from 'crypto';
import { AdminUser } from './entities';
import { clientIp, recordLogin } from './login-record';

/** Protects /api/sync/* — the store agent sends header X-Api-Key. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const expected = process.env.SYNC_API_KEY || '';
    const got = String(ctx.switchToHttp().getRequest().headers['x-api-key'] || '');
    if (expected.length < 16 || got.length !== expected.length
      || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
      throw new UnauthorizedException('Invalid API key');
    }
    return true;
  }
}

export type AdminRole = 'admin' | 'orders';
export interface AdminClaims { sub: number; email: string; role: AdminRole; name?: string | null; tv?: number }

/**
 * What a store worker (role 'orders') may call: the site orders list, card, status change and "charge a blocked card payment now"
 * (what moving the order to shipped does anyway) — nothing else; refunds are super admin only.
 * Checked here, in the one guard every admin controller uses, so a new admin page is closed to workers by default.
 */
const WORKER_PATHS = [/^\/api\/admin\/orders(\/\d+)?\/?$/, /^\/api\/admin\/orders\/\d+\/payments\/\d+\/complete\/?$/, /^\/api\/auth\/me\/?$/];

/** active / token_version of admin users, re-read at most every 10 s (a disabled worker is out within 10 s) */
const userCache = new Map<number, { at: number; active: boolean; tv: number; role: string }>();
export const forgetAdminUser = (id: number) => userCache.delete(id);

/** Protects /api/admin/* — Authorization: Bearer <jwt>. */
@Injectable()
export class JwtGuard implements CanActivate {
  constructor(private jwt: JwtService, @InjectRepository(AdminUser) private users: Repository<AdminUser>) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const [type, token] = String(req.headers.authorization || '').split(' ');
    if (type !== 'Bearer' || !token) throw new UnauthorizedException();
    let user: AdminClaims & { kind?: string; imp?: unknown };
    try {
      user = this.jwt.verify(token);
      if (user?.kind === 'customer') throw new Error('customer token'); // storefront tokens never open the admin API
    } catch {
      throw new UnauthorizedException();
    }
    if (user.sub > 0) { // sub 0 = a token minted on the server for maintenance scripts
      let u = userCache.get(user.sub);
      if (!u || Date.now() - u.at > 10_000) {
        const row = await this.users.findOneBy({ id: user.sub });
        u = { at: Date.now(), active: !!row?.active, tv: row?.tokenVersion ?? -1, role: row?.role ?? '' };
        userCache.set(user.sub, u);
      }
      if (!u.active || u.tv !== (user.tv ?? 0) || u.role !== user.role) throw new UnauthorizedException();
    }
    if (user.role !== 'admin') {
      const path = String(req.originalUrl || req.url || '').split('?')[0];
      const legacy = /[?&]src=legacy(&|$)/.test(String(req.originalUrl || ''));
      if (user.role !== 'orders' || legacy || !WORKER_PATHS.some((re) => re.test(path))) throw new ForbiddenException('Not allowed for your role');
    }
    req.user = user;
    return true;
  }
}

/** Super admin only (on top of JwtGuard). */
export function requireAdmin(req: { user?: AdminClaims }) {
  if (req.user?.role !== 'admin') throw new ForbiddenException('Super admin only');
}

// Admin login limits (in memory, one API instance): 10 tries / 15 min per real visitor address (clientIp: Cloudflare-aware)
// and 10 WRONG passwords / 15 min per account, so rotating addresses doesn't help guessing one account's password.
const tries = new Map<string, number[]>();
const recent = (key: string, now: number) => (tries.get(key) || []).filter((t) => now - t < 15 * 60_000);
function checkLimit(key: string, max: number) {
  if (recent(key, Date.now()).length >= max) throw new HttpException('Too many attempts, try again in 15 minutes', HttpStatus.TOO_MANY_REQUESTS);
}
function hit(key: string) {
  const now = Date.now(), arr = recent(key, now);
  arr.push(now); tries.set(key, arr);
  if (tries.size > 5000) for (const [k, v] of tries) if (!v.some((t) => now - t < 15 * 60_000)) tries.delete(k);
}

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private log = new Logger('Auth');
  constructor(@InjectRepository(AdminUser) private users: Repository<AdminUser>, private jwt: JwtService) {}

  /** Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD when the table is empty. */
  async onApplicationBootstrap() {
    const email = process.env.ADMIN_EMAIL?.toLowerCase().trim();
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password || (await this.users.count()) > 0) return;
    await this.users.save({ email, passwordHash: await bcrypt.hash(password, 10), role: 'admin' });
    this.log.log(`Created first admin user ${email}`);
  }

  /** remember = "remember me": 30-day token (the admin keeps it in localStorage); else 12 h, kept only for the browser session. */
  async login(email: string, password: string, req: { ip?: string; headers?: Record<string, unknown> }, remember = false) {
    const em = String(email || '').toLowerCase().trim();
    const ipKey = `ip:${clientIp(req)}`, acKey = `acct:${em}`;
    checkLimit(ipKey, 10); checkLimit(acKey, 10);
    hit(ipKey);
    const user = await this.users.findOneBy({ email: em });
    const ds = this.users.manager.connection;
    if (!user || !user.active || !(await bcrypt.compare(String(password || ''), user.passwordHash))) {
      hit(acKey);
      // unknown e-mail: subject 0, so the "many wrong passwords" alert counts these tries too
      await recordLogin(ds, 'admin', user?.id ?? 0, req, false, user ? 'password' : 'unknown', remember);
      throw new UnauthorizedException('Wrong email or password');
    }
    await this.users.update(user.id, { lastLoginAt: new Date() });
    await recordLogin(ds, 'admin', user.id, req, true, 'password', remember);
    const payload: AdminClaims = { sub: user.id, email: user.email, role: user.role, name: user.name, tv: user.tokenVersion };
    return { token: this.jwt.sign(payload, { expiresIn: remember ? '30d' : '12h' }), user: payload, remember };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('login')
  login(@Body() body: { email: string; password: string; remember?: boolean }, @Req() req: { ip?: string; headers?: Record<string, unknown> }) {
    return this.auth.login(body?.email, body?.password, req, body?.remember === true);
  }

  @Get('me')
  @UseGuards(JwtGuard)
  me(@Req() req: { user: unknown }) {
    return req.user;
  }
}
