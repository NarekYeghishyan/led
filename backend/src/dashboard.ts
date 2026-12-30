/**
 * Admin home page (/admin): what needs a person today — orders waiting, payments to check, catalog gaps, setup gaps —
 * plus sales of the last 14 days, best sellers, customers and staff logins. One request, super admin only.
 * Days are Armenian days (Asia/Yerevan). Site orders only (source 'site'); cancelled orders never count as sales.
 */
import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AdminClaims, JwtGuard, requireAdmin } from './auth';
import { BASE_PRICE, ON_SALE, SELLABLE } from './price';
import { egwConfig } from './payments';
import { mailConfigured } from './mailer';
import { BackupService } from './backup';
import { OA_WAITS } from './onlineajurd-auctions';

const DAY = `(o.ordered_at AT TIME ZONE 'Asia/Yerevan')::date`;
const TODAY = `(now() AT TIME ZONE 'Asia/Yerevan')::date`;
const SALE = `o.source = 'site' AND o.status <> 'cancelled'`;

@Controller('admin/dashboard')
@UseGuards(JwtGuard)
export class DashboardController {
  constructor(@InjectDataSource() private ds: DataSource, private backup: BackupService) {}

  @Get()
  async get(@Req() req: { user: AdminClaims }) {
    requireAdmin(req);
    const q = (sql: string, p: unknown[] = []) => this.ds.query(sql, p);
    const [[orders], series, recent, top, [catalog], [cust], staff, [tg], [pay], [auctions]] = await Promise.all([
      q(`SELECT
          COUNT(*) FILTER (WHERE o.status = 'new')::int AS "new",
          COUNT(*) FILTER (WHERE o.status = 'confirmed')::int AS confirmed,
          COUNT(*) FILTER (WHERE o.status = 'shipped')::int AS shipped,
          COUNT(*) FILTER (WHERE o.status = 'new' AND o.ordered_at < now() - interval '1 hour')::int AS "newOld",
          COUNT(*) FILTER (WHERE ${SALE} AND ${DAY} = ${TODAY})::int AS "todayN",
          COALESCE(SUM(o.total) FILTER (WHERE ${SALE} AND ${DAY} = ${TODAY}), 0)::float AS "todaySum",
          COUNT(*) FILTER (WHERE ${SALE} AND ${DAY} = ${TODAY} - 1)::int AS "yestN",
          COALESCE(SUM(o.total) FILTER (WHERE ${SALE} AND ${DAY} = ${TODAY} - 1), 0)::float AS "yestSum",
          COUNT(*) FILTER (WHERE ${SALE} AND ${DAY} > ${TODAY} - 7)::int AS "weekN",
          COALESCE(SUM(o.total) FILTER (WHERE ${SALE} AND ${DAY} > ${TODAY} - 7), 0)::float AS "weekSum",
          COALESCE(SUM(o.total) FILTER (WHERE ${SALE} AND ${DAY} > ${TODAY} - 14 AND ${DAY} <= ${TODAY} - 7), 0)::float AS "prevWeekSum",
          COUNT(*) FILTER (WHERE ${SALE} AND ${DAY} > ${TODAY} - 30)::int AS "monthN",
          COALESCE(SUM(o.total) FILTER (WHERE ${SALE} AND ${DAY} > ${TODAY} - 30), 0)::float AS "monthSum",
          COALESCE(SUM(o.total) FILTER (WHERE o.source = 'site' AND o.status = 'done' AND ${DAY} > ${TODAY} - 30), 0)::float AS "monthDone",
          COUNT(*) FILTER (WHERE o.source = 'site' AND o.status = 'cancelled' AND ${DAY} > ${TODAY} - 30)::int AS "monthCancelled",
          COUNT(*) FILTER (WHERE ${SALE} AND o.kind = 'oneclick' AND ${DAY} > ${TODAY} - 30)::int AS "monthOneclick"
        FROM customer_orders o WHERE o.source = 'site'`),
      q(`SELECT d::date AS d, COUNT(o.id)::int AS n, COALESCE(SUM(o.total), 0)::float AS sum
         FROM generate_series(${TODAY} - 13, ${TODAY}, interval '1 day') d
         LEFT JOIN customer_orders o ON ${SALE} AND ${DAY} = d::date
         GROUP BY d ORDER BY d`),
      q(`SELECT o.id, o.number, o.status, o.kind, o.total::float, o.ordered_at AS "at", o.contact_person AS name, o.pay_status AS "payStatus",
           o.delivery, (SELECT COALESCE(SUM(i.qty), 0)::int FROM customer_order_items i WHERE i.order_id = o.id) AS items
         FROM customer_orders o WHERE o.source = 'site' AND o.status IN ('new', 'confirmed', 'shipped')
         ORDER BY CASE o.status WHEN 'new' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, o.ordered_at LIMIT 8`),
      q(`SELECT i.product_external_id AS code, MAX(i.name) AS name, SUM(i.qty)::int AS qty, SUM(i.total)::float AS sum,
           MAX(p.id) AS "productId", MAX(p.quantity)::int AS stock, MAX(p.images->>0) AS photo
         FROM customer_order_items i JOIN customer_orders o ON o.id = i.order_id
         LEFT JOIN products p ON p.external_id = i.product_external_id AND p.deleted_at IS NULL
         WHERE ${SALE} AND o.ordered_at > now() - interval '30 days'
         GROUP BY i.product_external_id ORDER BY SUM(i.qty) DESC, SUM(i.total) DESC LIMIT 6`),
      q(`SELECT
          COUNT(*) FILTER (WHERE ${SELLABLE})::int AS "onSite",
          COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.quantity > 0)::int AS "inStock",
          COUNT(*) FILTER (WHERE ${SELLABLE} AND jsonb_array_length(COALESCE(p.images, '[]')) = 0)::int AS "noPhoto",
          COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.quantity > 0 AND ${BASE_PRICE} = 0)::int AS "noPrice",
          COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.quantity > 0 AND NOT p.in_price_list)::int AS "notInList",
          COUNT(*) FILTER (WHERE ${SELLABLE} AND NOT EXISTS (SELECT 1 FROM product_site_categories c WHERE c.product_id = p.id))::int AS "noCategory",
          COUNT(*) FILTER (WHERE ${SELLABLE} AND ${ON_SALE})::int AS "onSale",
          COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.created_at > now() - interval '7 days')::int AS "new7",
          (SELECT COUNT(*)::int FROM product_photo_jobs j WHERE j.status = 'review') AS "photoReview",
          (SELECT COUNT(*)::int FROM product_ai_categories a JOIN products x ON x.id = a.product_id WHERE a.status = 'pending' AND x.quantity > 0 AND x.deleted_at IS NULL) AS "catReview"
        FROM products p`),
      q(`SELECT COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE registered_at > now() - interval '7 days')::int AS "new7",
          COUNT(*) FILTER (WHERE (registered_at AT TIME ZONE 'Asia/Yerevan')::date = ${TODAY})::int AS "newToday",
          (SELECT COUNT(DISTINCT subject_id)::int FROM login_log WHERE kind = 'customer' AND ok AND at > now() - interval '24 hours') AS "logins24",
          (SELECT COUNT(*)::int FROM login_log WHERE kind = 'customer' AND NOT ok AND at > now() - interval '24 hours') AS "failed24",
          (SELECT COUNT(*)::int FROM login_log WHERE kind = 'admin' AND NOT ok AND at > now() - interval '24 hours') AS "adminFailed24"
        FROM customers`),
      q(`SELECT l.at, l.ok, l.ip, l.country, l.ua, u.id, u.name, u.email FROM login_log l JOIN admin_users u ON u.id = l.subject_id
         WHERE l.kind = 'admin' ORDER BY l.at DESC LIMIT 6`),
      q(`SELECT (data->>'enabled')::boolean AS enabled, jsonb_array_length(COALESCE(data->'chats', '[]')) AS chats
         FROM app_settings WHERE key = 'telegram'`),
      q(`SELECT COUNT(*) FILTER (WHERE pay_status = 'review')::int AS review,
           COUNT(*) FILTER (WHERE pay_status = 'authorized' AND status <> 'cancelled')::int AS authorized
         FROM customer_orders WHERE source = 'site'`),
      q(`SELECT COUNT(*) FILTER (WHERE ${OA_WAITS})::int AS waits, COUNT(*) FILTER (WHERE a.step = 'live' AND a.status = 'active')::int AS run FROM oa_auctions a WHERE a.step <> 'over'`),
    ]);
    return {
      orders, series, recent, top, catalog, customers: cust, staff, pay, auctions,
      setup: {
        telegram: !!(tg?.enabled && Number(tg?.chats) > 0),
        mail: mailConfigured(),
        mailDevLog: process.env.MAIL_DEV_LOG === '1',
        orderEmail: !!process.env.ORDER_NOTIFY_EMAIL,
        payment: !!egwConfig(),
        /** what is wrong with the backups, null = nothing */ backup: (await this.backup.state()).problem,
      },
    };
  }
}
