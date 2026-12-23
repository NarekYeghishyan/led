/** Admin API of "Товар дня": /api/admin/deal (super admin). Rules in deal.ts; kept apart so deal.ts ↔ discounts.ts don't import each other. */
import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { candidates, check, choose, cleanDeal, dealNow, type DealSettings, problem, settingsOf, start, TODAY } from './deal';
import { dateOrNull, DiscountsService } from './discounts';
import { revalidateSite } from './revalidate';

type Req = { user?: { email?: string } };

@Controller('admin/deal')
@UseGuards(JwtGuard)
export class DealController {
  constructor(@InjectDataSource() private ds: DataSource, private discounts: DiscountsService) {}

  private log(action: string, name: string, changes: unknown, code: number | null = null) {
    return this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('deal', $1, $2, $3, $4)`, [action, code, name, JSON.stringify(changes)]);
  }

  @Get()
  async get() {
    const settings = await settingsOf(this.ds);
    const rows = await this.ds.query(`
      SELECT d.id, d.day::text AS day, d.price::float AS price, d.was::float AS was, d.source, d.by, d.active, p.id AS "productId", p.external_id AS code, p.name,
        p.images->>0 AS image, p.quantity::float AS quantity, (d.day = ${TODAY}) AS today, (d.day > ${TODAY}) AS future
      FROM deals d JOIN products p ON p.id = d.product_id WHERE d.day > ${TODAY} - 60 ORDER BY d.day DESC, d.id DESC`);
    const plan = rows.filter((r: { future: boolean }) => r.future).reverse();
    for (const r of plan) { const c = await check(this.ds, settings, r.code); Object.assign(r, { price: c?.price ?? null, was: c?.was ?? null, problem: problem(c) }); }
    const now = await dealNow(this.ds);
    const [{ d }] = await this.ds.query(`SELECT ${TODAY}::text AS d`);
    return { settings, day: d, until: now?.until ?? null,
      today: rows.find((r: { today: boolean; active: boolean; productId: number }) => r.today && r.active && r.productId === now?.id) || null,
      plan, history: rows.filter((r: { today: boolean; future: boolean; active: boolean; price: number | null }) => !r.future && r.price && !(r.today && r.active)) };
  }

  /** Draft settings → how many products the automatic choice has + examples. Saves nothing. */
  @Post('preview')
  async preview(@Body() b: Record<string, unknown>) {
    const list = await candidates(this.ds, cleanDeal(b));
    return { count: list.length, sample: [...list].sort(() => Math.random() - 0.5).slice(0, 6) };
  }

  @Get('check')
  async check(@Query('code') code: string) {
    const c = await check(this.ds, await settingsOf(this.ds), parseInt(code, 10) || 0);
    return { product: c, problem: problem(c) };
  }

  @Put()
  async put(@Body() b: Record<string, unknown>, @Req() req: Req) {
    const old = await settingsOf(this.ds), data = cleanDeal(b), by = req.user?.email || null;
    await this.ds.query(`INSERT INTO app_settings (key, data, updated_at, updated_by) VALUES ('deal', $1::jsonb, now(), $2)
      ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = EXCLUDED.updated_by`, [JSON.stringify(data), by]);
    const diff = Object.fromEntries((Object.keys(data) as (keyof DealSettings)[]).filter((k) => JSON.stringify(old[k]) !== JSON.stringify(data[k])).map((k) => [k, [old[k], data[k]]]));
    if (Object.keys(diff).length) await this.log('updated', 'Товар дня: настройки', { by: [null, by], ...diff });
    await this.discounts.refresh();
    revalidateSite(['products']);
    return this.get();
  }

  /** { code, day? } → this product on that day (default today: starts at once, replacing the current one). */
  @Post('plan')
  async plan(@Body() b: { code?: unknown; day?: unknown }, @Req() req: Req) {
    const s = await settingsOf(this.ds), by = req.user?.email || null;
    const c = await check(this.ds, s, parseInt(String(b?.code), 10) || 0);
    const bad = problem(c);
    if (bad) throw new BadRequestException(bad);
    const [{ d: today, max }] = await this.ds.query(`SELECT ${TODAY}::text AS d, (${TODAY} + 90)::text AS max`);
    const day = dateOrNull(b?.day) || today;
    if (day < today || day > max) throw new BadRequestException('Дата: от сегодня до 90 дней вперёд');
    if (day === today && !s.on) throw new BadRequestException('Сначала включите «Товар дня»');
    await this.ds.transaction(async (m) => {
      await m.query(day === today ? `UPDATE deals SET active = false WHERE active AND day = $1` : `DELETE FROM deals WHERE day = $1`, [day]);
      await m.query(`INSERT INTO deals (day, product_id, price, was, source, by) VALUES ($1, $2, $3, $4, 'manual', $5)`,
        [day, c!.id, day === today ? c!.price : null, day === today ? c!.was : null, by]);
    });
    await this.log('created', c!.name, { by: [null, by], day: [null, day] }, c!.code);
    await this.discounts.refresh();
    return this.get();
  }

  /** Another automatic product for today, also when the automatic choice is off. */
  @Post('reroll')
  async reroll(@Req() req: Req) {
    const s = await settingsOf(this.ds), by = req.user?.email || null;
    if (!s.on) throw new BadRequestException('Сначала включите «Товар дня»');
    const c = await choose(this.ds, s);
    if (!c) throw new BadRequestException('Нет подходящих товаров — измените условия выбора');
    await this.ds.query(`UPDATE deals SET active = false WHERE active AND day = ${TODAY}`);
    await start(this.ds, c, 'auto', by);
    await this.log('created', c.name, { by: [null, by], reroll: [null, true] }, c.code);
    await this.discounts.refresh();
    return this.get();
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req: Req) {
    const [r] = (await this.ds.query(`DELETE FROM deals d USING products p WHERE d.id = $1 AND d.day > ${TODAY} AND p.id = d.product_id RETURNING p.name, p.external_id AS code, d.day::text AS day`, [id]))[0];
    if (!r) throw new NotFoundException();
    await this.log('deleted', r.name, { by: [null, req.user?.email || null], day: [r.day, null] }, r.code);
    return this.get();
  }
}
