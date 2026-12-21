/**
 * English product names for /en pages. Access names are Russian ("Шкаф настенный LANBERG …"); the client's OpenAI key
 * translates them once into product_names_en (src = the Access name it was made from). Every 10 min: products on the site
 * (in stock) with no English name or renamed in Access since → translated, 40 names per request. Nothing else is sent to the AI.
 * AI_NAMES=off (or no OPENAI_API_KEY) stops it; the site then falls back to the Access name.
 */
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { openai } from './photos';
import { revalidateSite } from './revalidate';

const off = () => (process.env.AI_NAMES || '').toLowerCase() === 'off' || !process.env.OPENAI_API_KEY;
const BATCH = 40, MAX_RUN = 400;

@Injectable()
export class NamesEnService implements OnModuleInit {
  private busy = false;
  constructor(@InjectDataSource() private ds: DataSource) {}
  onModuleInit() {
    const run = () => this.fill().catch((e) => console.error('[names-en]', e.message));
    setTimeout(run, 120_000);
    setInterval(run, 10 * 60_000);
  }
  async fill(): Promise<number> {
    if (this.busy || off()) return 0;
    this.busy = true;
    let n = 0;
    try {
      const rows: { id: number; name: string }[] = await this.ds.query(
        `SELECT p.id, p.name FROM products p LEFT JOIN product_names_en e ON e.product_id = p.id
         WHERE p.deleted_at IS NULL AND p.quantity > 0 AND (e.product_id IS NULL OR (e.src <> p.name AND e.by = 'ai'))
         ORDER BY p.id DESC LIMIT ${MAX_RUN}`);
      for (let i = 0; i < rows.length; i += BATCH) {
        const part = rows.slice(i, i + BATCH);
        const prompt = `Translate these product names of a computer store from Russian to English.
Rules: translate only the Russian words (product type, colour, descriptive words: "Шкаф настенный" → "Wall-mounted cabinet", "Мышь" → "Mouse",
"Ноутбук" → "Laptop", "черный" → "Black"). Keep brands, model names, part numbers, sizes, units and the order of the parts exactly as written; keep brackets and punctuation.
If a name has no Russian words, return it unchanged. Natural English shop wording, no extra words.
Answer with JSON only: {"names":{"<id>":"<english name>", ...}}
${JSON.stringify(Object.fromEntries(part.map((r) => [r.id, r.name])))}`;
        const r = await openai({ input: prompt, text: { format: { type: 'json_object' } } }, 120000);
        let d: { names?: Record<string, unknown> };
        try { d = JSON.parse(r.text); } catch { continue; }
        for (const p of part) {
          const en = String(d.names?.[p.id] ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
          if (!en || /[а-яё]/i.test(en)) continue; // not translated → try again next run
          await this.ds.query(
            `INSERT INTO product_names_en (product_id, src, name) VALUES ($1, $2, $3)
             ON CONFLICT (product_id) DO UPDATE SET src = $2, name = $3, by = 'ai', updated_at = now()`, [p.id, p.name, en]);
          n++;
        }
      }
      if (n) { console.log(`[names-en] translated ${n}`); revalidateSite(['products']); }
      return n;
    } finally { this.busy = false; }
  }
}
