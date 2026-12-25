/** Admin API of "Товар дня": /api/admin/deal (super admin). Rules in deal.ts; kept apart so deal.ts ↔ discounts.ts don't import each other. */
import { BadRequestException, Body, Controller, Get, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { candidates, check, cleanDeal, dealsNow, type DealSettings, problem, settingsOf, TODAY } from './deal';
import { DiscountsService } from './discounts';
import { revalidateSite } from './revalidate';
import { SELLABLE, STOCK } from './price';

type Req = { user?: { email?: string } };

@Controller('admin/deal')
@UseGuards(JwtGuard)
export class DealController {
  constructor(@InjectDataSource() private ds: DataSource, private discounts: DiscountsService) {}

  /** Settings, the chosen product (mode 'item') and what is on the site now. */
  @Get()
  async get() {
    const settings = await settingsOf(this.ds), now = await dealsNow(this.ds);
    const today = await this.ds.query(`SELECT p.external_id AS code, p.name, p.images->>0 AS image, x.price::float AS price, x.was::float AS was, ${STOCK}::float AS quantity
      FROM deals x JOIN products p ON p.id = x.product_id WHERE x.active AND x.day = ${TODAY} AND p.id = ANY($1::int[]) ORDER BY x.id`, [[...(now?.ids || [])]]);
    const over = await this.ds.query(`SELECT p.external_id AS code, p.name, p.images->>0 AS image, x.price::float AS price, x.was::float AS was, ${STOCK}::float AS quantity
      FROM deals x JOIN products p ON p.id = x.product_id WHERE x.active AND x.day = ${TODAY} AND NOT (${SELLABLE}) ORDER BY x.id`);
    return { settings, until: now?.until ?? null, today, over, item: settings.code ? await this.check(String(settings.code)) : null };
  }

  /** Draft settings → how many products the random choice has. Saves nothing. */
  @Post('preview')
  async preview(@Body() b: Record<string, unknown>) {
    return { count: (await candidates(this.ds, cleanDeal(b))).length };
  }

  @Get('check')
  async check(@Query('code') code: string) {
    const c = await check(this.ds, parseInt(code, 10) || 0);
    return { product: c, problem: problem(c) };
  }

  /** Saves and applies at once: today's products that still fit stay, the rest is chosen again. */
  @Put()
  async put(@Body() b: Record<string, unknown>, @Req() req: Req) {
    const old = await settingsOf(this.ds), data = cleanDeal(b), by = req.user?.email || null;
    if (data.on && data.mode === 'cats' && !data.categoryIds.length) throw new BadRequestException('Выберите хотя бы одну категорию');
    if (data.on && data.mode === 'item') {
      if (!data.code) throw new BadRequestException('Выберите товар');
      const bad = problem(await check(this.ds, data.code));
      if (bad) throw new BadRequestException(bad);
    }
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('deal', $1::jsonb, now(), $2)
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by`, [JSON.stringify(data), by]);
    const diff = Object.fromEntries((Object.keys(data) as (keyof DealSettings)[]).filter((k) => JSON.stringify(old[k]) !== JSON.stringify(data[k])).map((k) => [k, [old[k], data[k]]]));
    if (Object.keys(diff).length) await this.ds.query(`INSERT INTO change_log (entity, action, name, changes) VALUES ('deal', 'updated', 'Товар дня: настройки', $1)`, [JSON.stringify({ by: [null, by], ...diff })]);
    // today's random products below the new minimum stock go too (refresh chooses others); a sold-out one stays: its deal is over for today
    if (data.mode !== 'item') await this.ds.query(`UPDATE deals SET active = false WHERE active AND day = ${TODAY} AND product_id IN (SELECT p.id FROM products p WHERE ${SELLABLE} AND ${STOCK} < $1)`, [data.minQty]);
    await this.discounts.refresh();
    revalidateSite(['products']);
    return this.get();
  }
}
