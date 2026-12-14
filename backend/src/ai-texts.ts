/**
 * Admin "AI тексты" (/admin/ai-texts): bulk AI description + SEO title + SEO description (HY/RU/EN) for in-stock products.
 * Only products with NO description in any language are touched; existing texts are never overwritten. One background worker
 * in memory (stops on API restart; just press Start again). Each product saved to products.web and logged in change_log
 * (entity 'product_web', by 'AI bulk'). AI gets only name/brand/part number/specs/category (aiTexts in product-web.ts).
 *   GET  /api/admin/ai-texts        → { missing, inStock, run }
 *   POST /api/admin/ai-texts/start  { limit } (1–500)    POST /api/admin/ai-texts/stop
 */
import { BadRequestException, Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { aiTexts } from './product-web';
import { revalidateSite } from './revalidate';

const IN_STOCK = `p.deleted_at IS NULL AND p.is_visible AND NOT p.discontinued AND p.price > 0 AND p.quantity > 0`;
const EMPTY = `COALESCE(p.web->'desc', '{}'::jsonb) = '{}'::jsonb`;

interface Run { total: number; done: number; failed: number; running: boolean; stop: boolean; by: string; started: string;
  last: { id: number; name: string; ok: boolean; error?: string }[] }
let run: Run | null = null;

@Controller('admin/ai-texts')
@UseGuards(JwtGuard)
export class AiTextsController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  @Get()
  async status() {
    const [c] = await this.ds.query(`SELECT COUNT(*)::int AS "inStock", COUNT(*) FILTER (WHERE ${EMPTY})::int AS missing FROM products p WHERE ${IN_STOCK}`);
    return { ...c, run, ai: !!process.env.OPENAI_API_KEY };
  }

  @Post('stop')
  stop() { if (run?.running) run.stop = true; return { ok: true }; }

  @Post('start')
  async start(@Body() b: { limit?: number }, @Req() req: { user?: { email?: string } }) {
    if (run?.running) throw new BadRequestException('Already running');
    if (!process.env.OPENAI_API_KEY) throw new BadRequestException('OPENAI_API_KEY is not set on the server');
    const limit = Math.max(1, Math.min(500, Math.round(Number(b?.limit) || 20)));
    const rows: { id: number }[] = await this.ds.query(
      `SELECT p.id FROM products p WHERE ${IN_STOCK} AND ${EMPTY} ORDER BY p.id DESC LIMIT $1`, [limit]);
    run = { total: rows.length, done: 0, failed: 0, running: true, stop: false, by: req.user?.email || 'admin', started: new Date().toISOString(), last: [] };
    void this.work(rows.map((r) => r.id), run);
    return { ok: true, total: rows.length };
  }

  private async work(ids: number[], r: Run) {
    let saved = 0;
    for (const id of ids) {
      if (r.stop) break;
      const [p] = await this.ds.query(`SELECT external_id, name, web FROM products p WHERE id = $1 AND ${EMPTY}`, [id]);
      if (!p) { r.done++; continue; } // filled by hand meanwhile
      try {
        let out: Record<string, Record<string, string>> | null = null;
        for (let a = 0; a < 3 && !out; a++) {
          try { out = await aiTexts(this.ds, id); } catch (e) {
            if ((e as { status?: number }).status === 429 && a < 2) { await new Promise((s) => setTimeout(s, 60000)); continue; }
            throw e;
          }
        }
        if (!out?.desc) throw new Error('empty AI answer');
        const web = { ...(p.web || {}), ...out };
        await this.ds.query(`UPDATE products SET web = $2::jsonb, updated_at = now() WHERE id = $1 AND ${EMPTY.replace(/p\./g, '')}`, [id, JSON.stringify(web)]);
        await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('product_web', 'updated', $1, $2, $3)`,
          [p.external_id, p.name, JSON.stringify({ web: [p.web || null, web], by: [null, `AI bulk (${r.by})`] })]);
        r.last.unshift({ id, name: p.name, ok: true }); saved++;
        if (saved % 10 === 0) revalidateSite(['products']);
      } catch (e) {
        r.failed++; r.last.unshift({ id, name: p.name, ok: false, error: String((e as Error).message).slice(0, 200) });
        if (/no credit|insufficient_quota|not set/i.test(String((e as Error).message))) { r.done++; break; }
      }
      r.last.length = Math.min(r.last.length, 30);
      r.done++;
    }
    r.running = false;
    if (saved) revalidateSite(['products']);
  }
}
