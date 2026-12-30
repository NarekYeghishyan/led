/**
 * Pickup desk for OnlineAjurd: admin «OnlineAjurd» → «Выдача» (/admin/onlineajurd/desk, super admin). A buyer comes to the store with a code: check it, hand
 * the product over, or note that nobody came. The same as "Winners" in the shop's pages over there, for goods and auctions.
 * Names and phones of buyers are asked for when the page is opened, shown, and never stored here (oa_codes has none).
 */
import { Body as ReqBody, Controller, Get, Injectable, Param, Post, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { type AdminClaims, JwtGuard, requireAdmin } from './auth';
import { OnlineAjurdService } from './onlineajurd';
import { ask } from './onlineajurd-auctions';
import type { OaBuyer, OaCode } from './onlineajurd-api';
import { DAY } from './onlineajurd-rows';

interface Known { code: string; title: string; status: string; amount: number; until: Date | null; at: Date; closedAt: Date | null; auction: boolean; place: number | null; lotId: number }
const nameOf = (b?: OaBuyer) => (b ? { name: [b.firstName, b.lastName].filter(Boolean).join(' '), phone: b.phone, rating: b.rating ?? null, noShow: b.noShowCount ?? (b as { noshowCount?: number }).noshowCount ?? 0 } : null);

@Injectable()
export class OaDeskService {
  constructor(@InjectDataSource() private ds: DataSource, private oa: OnlineAjurdService) {}

  /** Our product and auction of a code. */
  private async ours(codes: { code?: string; lotId: number }[]) {
    const list = await this.ds.query(`SELECT x.code AS key, p.id, p.external_id AS code, p.name, p.images->>0 AS photo, p.quantity::float AS qty, a.id AS auction FROM unnest($1::text[], $2::int[]) x(code, lot)
      LEFT JOIN oa_codes k ON k.code = x.code LEFT JOIN oa_auctions a ON a.lot_id = x.lot LEFT JOIN oa_items i ON i.lot_id = x.lot LEFT JOIN products p ON p.id = COALESCE(a.product_id, k.product_id, i.product_id)`,
      [codes.map((x) => x.code ?? ''), codes.map((x) => x.lotId)]) as { key: string; id: number | null; code: number | null; name: string | null; photo: string | null; qty: number | null; auction: number | null }[];
    return new Map(list.map((x) => [x.key, { product: x.id ? { id: x.id, code: x.code, name: x.name, photo: x.photo, qty: x.qty } : null, auctionId: x.auction }]));
  }

  async list() {
    const { key, link, shop } = this.oa.about();
    if (!key) return { key: false };
    let error = '';
    const open = await ask(() => this.oa.person.list<OaCode>(`/vouchers?status=active,offered,expired&since=${new Date(Date.now() - 45 * DAY).toISOString()}`)).catch((e) => { error = (e as Error).message; return null; });
    const known = await this.ds.query(`SELECT code, title, status, amount, valid_until AS until, created_at AS at, closed_at AS "closedAt", auction, place, lot_id AS "lotId" FROM oa_codes ORDER BY COALESCE(closed_at, created_at) DESC LIMIT 100`) as Known[];
    // no answer: what we know ourselves, without names. A code of an item for sale that ran out is over, one of an auction waits for the store.
    const now = open ? open.filter((c) => c.lot.kind === 'auction' || c.status === 'active').map((c) => ({ code: c.code, title: c.lot.title, status: c.status, amount: c.amount, until: c.validUntil, at: c.createdAt, closedAt: null, auction: c.lot.kind === 'auction', place: c.place, lotId: c.lot.id, buyer: nameOf(c.buyer) }))
      : known.filter((c) => ['active', 'offered', 'expired'].includes(c.status)).map((c) => ({ ...c, buyer: null }));
    const past = known.filter((c) => ['issued', 'closed'].includes(c.status) && !now.some((x) => x.code === c.code)).slice(0, 50).map((c) => ({ ...c, buyer: null }));
    const all = [...now, ...past], ours = await this.ours(all);
    return { key: true, error, link, shop, canIssue: this.oa.can('vouchers:write'), items: all.map((c) => ({ ...c, ...ours.get(c.code) })) };
  }
  async check(code: string) {
    const r = await ask(() => this.oa.person.check(code));
    return { result: r.result, canIssue: !!r.canIssue, code: r.code ?? null, status: r.status ?? null, amount: r.amount ?? null, until: r.validUntil ?? null, closedAt: r.closedAt ?? null, title: r.lot?.title ?? null, auction: r.lot?.kind === 'auction', buyer: nameOf(r.buyer), ...(r.lot ? (await this.ours([{ code: r.code, lotId: r.lot.id }])).get(r.code ?? '') : { product: null, auctionId: null }) };
  }
  /** yes = handed over (and paid), no = nobody came: only after the code has run out */
  async close(code: string, yes: boolean, by: string) {
    const c = await ask(() => (yes ? this.oa.person.issue(code) : this.oa.person.noShow(code)));
    await this.oa.keepCode(yes ? c : { ...c, status: 'closed' });
    await this.ds.query(`UPDATE oa_codes SET told = true WHERE code = $1`, [c.code]);
    const o = (await this.ours([{ code: c.code, lotId: c.lot.id }])).get(c.code);
    await this.ds.query(`INSERT INTO change_log (entity, action, external_id, row_key, name, changes) VALUES ('oa_code', 'updated', $1, $2, $3, $4)`, [o?.product?.code ?? null, c.code, c.lot.title, JSON.stringify({ by: [null, by], status: [null, c.status], amount: [null, c.amount] })]);
    this.oa.kick('auctions'); this.oa.kick();
    return { ok: true, status: c.status, amount: c.amount, title: c.lot.title, product: o?.product ?? null, auctionId: o?.auctionId ?? null };
  }
}

type AdminReq = { user?: AdminClaims };
@Controller('admin/onlineajurd/desk')
@UseGuards(JwtGuard)
export class OaDeskController {
  constructor(private desk: OaDeskService) {}
  @Get() list(@Req() req: AdminReq) { requireAdmin(req); return this.desk.list(); }
  @Post('check') check(@Req() req: AdminReq, @ReqBody() b: { code?: string }) { requireAdmin(req); return this.desk.check(String(b?.code ?? '').trim().slice(0, 20)); }
  @Post(':code/issue') issue(@Req() req: AdminReq, @Param('code') code: string) { requireAdmin(req); return this.desk.close(code.slice(0, 20), true, req.user?.email || 'admin'); }
  @Post(':code/no-show') noShow(@Req() req: AdminReq, @Param('code') code: string) { requireAdmin(req); return this.desk.close(code.slice(0, 20), false, req.user?.email || 'admin'); }
}
