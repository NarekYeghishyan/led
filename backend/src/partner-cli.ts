/**
 * Partner API: imports the tables of old led.am and the partners' logins. Run inside the api container (README "Partner API"):
 *   docker compose exec api node dist/partner-cli.js /tmp/led_new.sql [/tmp/users.htpasswd]
 * Repeat it with a fresh dump right before api.led.am moves here. AFTER the move never again: products added since then would get other ids
 * on the partners' sites (it refuses when there are such products, --replace = before the move, start again from the dump).
 * --no-sync = only the old data as it is, without today's products (for the comparison in tools/partner-api-test).
 */
import 'reflect-metadata';
import { readFileSync } from 'fs';
import { DataSource } from 'typeorm';
import { parseDump } from './legacy';
import { RESOURCES } from './partner-api';
import { append, FIRST_NEW_ID, LOCK, syncPartnerRows } from './partner-sync';

/** Old led.am was broken into: some names end with hidden links of the attacker ("<font style=…>Php Shell…"). They don't go to partners any more. */
const unspam = (v: string) => v.replace(/\s*<font\b[^>]*(overflow|position|height)[\s\S]*$/i, '');

async function main() {
  const args = process.argv.slice(2), [file, logins] = args.filter((a) => !a.startsWith('--')), replace = args.includes('--replace'), raw = args.includes('--no-sync');
  if (!file || !process.env.DATABASE_URL) throw new Error('Usage: DATABASE_URL=… node dist/partner-cli.js <dump.sql> [users.htpasswd] [--replace]');
  const dump = parseDump(readFileSync(file, 'utf8'), new Set(Object.keys(RESOURCES)));
  const empty = Object.keys(RESOURCES).filter((t) => !dump[t]?.length);
  if (empty.length) throw new Error(`Not in the dump: ${empty.join(', ')}`);
  const ds = await new DataSource({ type: 'postgres', url: process.env.DATABASE_URL }).initialize();
  try {
    await ds.transaction(async (q) => {
      await q.query(`SELECT pg_advisory_xact_lock(${LOCK})`);
      const [{ n }] = await q.query(`SELECT COUNT(*)::int AS n FROM partner_rows WHERE tbl = 's1_product' AND id >= ${FIRST_NEW_ID}`);
      if (n && !replace) throw new Error(`${n} products were already added by this site. Partners may have stored their ids. Before the move of api.led.am: repeat with --replace.`);
      await q.query(`DELETE FROM partner_rows`);
      for (const [t, fields] of Object.entries(RESOURCES)) {
        const missing = fields.filter((f) => !(f in dump[t][0]));
        if (missing.length) throw new Error(`${t}: no column ${missing.join(', ')}`);
        await append(q, t, dump[t].map((r) => ({ id: Number(r.id), vals: fields.map((f) => (r[f] === null ? null : raw ? String(r[f]) : unspam(String(r[f])))) })));
        console.log(t, dump[t].length);
      }
      if (logins) {
        const list = readFileSync(logins, 'utf8').split(/\r?\n/).map((l) => /^([^:\s]+):(\{SHA\}\S+)$/.exec(l.trim())).filter((x) => !!x);
        for (const [, login, hash] of list) await q.query(`INSERT INTO partners (login, hash) VALUES ($1, $2) ON CONFLICT (login) DO NOTHING`, [login, hash]);
        console.log('logins', list.length);
      }
    });
    await ds.query('ANALYZE partner_rows');
    if (!args.includes('--no-sync')) console.log('products now', JSON.stringify(await syncPartnerRows(ds)));
  } finally { await ds.destroy(); }
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
