/**
 * Admin "Unparsed specs" report — GET /api/admin/spec-report
 * In-stock (sellable) products whose name has bracket parts the spec parser (specs.ts) did not take: that text is shown on the
 * product page only as one "Feature" row and is not filterable. The report groups the leftover parts (normalised) with counts,
 * so new name patterns show up early → add a parser rule in specs.ts, or fix single products in the product card.
 * A product whose "_other" row was corrected / hidden in the admin (spec_edit._other) counts as handled and is left out.
 * No AI, no DB writes. Admin role only (not in WORKER_PATHS).
 */
import { Controller, Get, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtGuard } from './auth';
import { otherOf, parseSpecs } from './specs';

const VISIBLE = `p.deleted_at IS NULL AND p.is_visible AND NOT p.discontinued AND p.price > 0 AND p.quantity > 0`;

/** "16GB" / "16 Gb" / "16 GB" → one group; digits become # so "Wi-Fi 6" and "Wi-Fi 7" stay apart only by their words. */
const pattern = (x: string) => x.trim().replace(/\s+/g, ' ').toLowerCase().replace(/\d+([.,]\d+)?/g, '#');

@Controller('admin/spec-report')
@UseGuards(JwtGuard)
export class SpecReportController {
  constructor(@InjectDataSource() private ds: DataSource) {}

  @Get()
  async report() {
    const rows: { id: number; code: string; name: string; edited: boolean; sid: number | null; sname: string | null }[] = await this.ds.query(`
      WITH RECURSIVE up AS (
        SELECT id, id AS root FROM site_categories WHERE parent_id IS NULL
        UNION ALL SELECT c.id, up.root FROM site_categories c JOIN up ON c.parent_id = up.id)
      SELECT p.id, p.external_id::text AS code, p.name, (p.spec_edit ? '_other') AS edited,
        s.id AS sid, s.name_ru AS sname
      FROM products p
      LEFT JOIN LATERAL (
        SELECT up.root FROM product_site_categories x JOIN up ON up.id = x.site_category_id
        WHERE x.product_id = p.id ORDER BY x.site_category_id LIMIT 1) r ON true
      LEFT JOIN site_categories s ON s.id = r.root
      WHERE ${VISIBLE}
      ORDER BY p.id DESC`);

    const sections = new Map<string, { id: number | null; name: string; total: number; left: number }>();
    const parts = new Map<string, { pattern: string; samples: Set<string>; count: number; sections: Set<string>; ids: number[] }>();
    const products: { id: number; code: string; name: string; other: string; section: string }[] = [];
    let handled = 0;
    for (const r of rows) {
      const sec = r.sname || '—';
      const s = sections.get(sec) || { id: r.sid, name: sec, total: 0, left: 0 };
      s.total++;
      sections.set(sec, s);
      const other = otherOf(r.name, parseSpecs(r.name));
      if (!other) continue;
      if (r.edited) { handled++; continue; }
      s.left++;
      products.push({ id: r.id, code: r.code, name: r.name, other, section: sec });
      for (const piece of other.split(/\s*,\s*/).filter(Boolean)) {
        const k = pattern(piece);
        const g = parts.get(k) || { pattern: k, samples: new Set<string>(), count: 0, sections: new Set<string>(), ids: [] };
        g.count++;
        if (g.samples.size < 5) g.samples.add(piece.trim());
        g.sections.add(sec);
        if (g.ids.length < 200) g.ids.push(r.id);
        parts.set(k, g);
      }
    }
    return {
      inStock: rows.length,
      withLeftover: products.length,
      handled,
      sections: [...sections.values()].sort((a, b) => b.left - a.left || a.name.localeCompare(b.name)),
      parts: [...parts.values()].sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern))
        .map((g) => ({ pattern: g.pattern, count: g.count, samples: [...g.samples], sections: [...g.sections], ids: g.ids })),
      products,
    };
  }
}
