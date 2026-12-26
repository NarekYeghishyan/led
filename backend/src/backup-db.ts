/**
 * PostgreSQL side of the backups (backup.ts): pg_dump / pg_restore (package postgresql17-client in the image, PG_BIN) and the
 * temporary databases on the same server:
 *   <db>_check    a new copy is really restored here and its rows are counted, then the database is dropped
 *   <db>_restore  a copy opened for "restore": compared with the site, read from, dropped afterwards
 * The Access mirror (mirror_rows: 96 % of the database) is not loaded into them: its data is read from the file to the end and counted.
 */
import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { BACKUP_DIR } from './backup-files';
import { ENTITIES } from './entities';
import { MIGRATIONS } from './migrations';

const url = (db?: string) => { const u = new URL(process.env.DATABASE_URL!); if (db) u.pathname = `/${db}`; return u; };
const MAIN = decodeURIComponent(url().pathname.slice(1));
export const CHECK_DB = `${MAIN}_check`;
export const RESTORE_DB = `${MAIN}_restore`;
/** the big Access mirror: only counted */
const MIRROR = 'mirror_rows';
const LIMIT_MS = 20 * 60_000;

/** Runs a PostgreSQL program. The password goes through the environment, so it is not in the process list. */
function pg(cmd: 'pg_dump' | 'pg_restore', args: string[], onData?: (c: Buffer) => void): Promise<string> {
  const u = url();
  const env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGCONNECT_TIMEOUT: '10' };
  return new Promise((ok, no) => {
    const p = spawn(process.env.PG_BIN ? join(process.env.PG_BIN, cmd) : cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out: Buffer[] = []; let err = '';
    const kill = setTimeout(() => { err += '\ntoo slow, stopped'; p.kill('SIGKILL'); }, LIMIT_MS);
    p.stdout.on('data', (c: Buffer) => (onData ? onData(c) : out.push(c)));
    p.stderr.on('data', (c: Buffer) => { err = (err + c.toString()).slice(-4000); });
    p.on('error', (e) => { clearTimeout(kill); no(new Error(`${cmd}: ${e.message}`)); });
    p.on('close', (code) => { clearTimeout(kill); if (code === 0) ok(Buffer.concat(out).toString('utf8')); else no(new Error(`${cmd}: ${err.trim().split('\n').slice(-3).join(' ') || `exit ${code}`}`)); });
  });
}

const tables = async (q: { query: (s: string) => Promise<{ t: string }[]> }) =>
  (await q.query(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).map((r) => r.t);
const countAll = async (q: { query: (s: string) => Promise<any[]> }, list: string[]) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await q.query(list.map((t) => `SELECT '${t}' AS t, COUNT(*)::int AS n FROM "${t}"`).join(' UNION ALL '));
  return Object.fromEntries(r.map((x: { t: string; n: number }) => [x.t, x.n])) as Record<string, number>;
};

/** Dumps the whole database and reads `extra` + the rows of every table from the very same moment (one snapshot). */
export async function dump<T>(ds: DataSource, file: string, extra: (q: { query: (s: string) => Promise<any[]> }) => Promise<T>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const q = ds.createQueryRunner();
  await q.connect();
  try {
    await q.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const [{ id }] = await q.query('SELECT pg_export_snapshot() AS id');
    await writeFile(file, '', { mode: 0o600 }); // pg_dump keeps the rights of a file that exists
    await pg('pg_dump', ['-Fc', `--snapshot=${id}`, '-f', file, '-d', MAIN]);
    const rows = await countAll(q, await tables(q));
    return { rows, extra: await extra(q) };
  } finally {
    await q.query('ROLLBACK').catch(() => undefined);
    await q.release();
  }
}

export async function dropSide(ds: DataSource, db: string) { await ds.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`); }

/** Restores a copy into an empty temporary database, without the rows of the Access mirror. Any error stops it. */
export async function loadSide(ds: DataSource, db: string, file: string) {
  await dropSide(ds, db);
  const toc = await pg('pg_restore', ['-l', file]);
  if (!toc.includes(` TABLE DATA public ${MIRROR} `)) throw new Error('this is not a copy of the site database');
  const list = join(BACKUP_DIR, `${db}.lst`);
  await writeFile(list, toc.split(/\r?\n/).map((l) => (l.includes(` TABLE DATA public ${MIRROR} `) ? `;${l}` : l)).join('\n'), { mode: 0o600 });
  try {
    await ds.query(`CREATE DATABASE "${db}" TEMPLATE template0`);
    await pg('pg_restore', ['--no-owner', '--no-privileges', '--exit-on-error', '-j', '4', '-L', list, '-d', db, file]);
  } finally { await rm(list, { force: true }); }
}

/** Rows of the Access mirror inside a copy: the data is unpacked and read to the end, nothing is loaded into the database. */
async function countMirror(file: string) {
  let n = 0, inside = false, len = 0, head = ''; // the current line: its length so far and its first characters
  await pg('pg_restore', ['-a', '-t', MIRROR, '-f', '-', file], (c) => {
    for (let at = 0; at < c.length;) {
      const nl = c.indexOf(10, at), end = nl < 0 ? c.length : nl;
      const need = (inside ? 3 : 60) - head.length;
      if (need > 0) head += c.toString('latin1', at, Math.min(end, at + need));
      len += end - at;
      if (nl < 0) return; // the line goes on in the next piece
      if (!inside) inside = head.startsWith(`COPY public.${MIRROR} `);
      else if (len <= 3 && head.trimEnd() === '\\.') inside = false; // end of the data
      else n++;
      len = 0; head = ''; at = nl + 1;
    }
  });
  return n;
}

/** Proves a new copy: every table is restored into a temporary database and has as many rows as the site had. */
export async function checkCopy(ds: DataSource, file: string, rows: Record<string, number>) {
  try {
    const [mirror] = await Promise.all([countMirror(file), loadSide(ds, CHECK_DB, file)]);
    const side = await new DataSource({ type: 'postgres', url: url(CHECK_DB).href, extra: { max: 1 } }).initialize();
    try {
      const got: Record<string, number> = { ...(await countAll(side, await tables(side))), [MIRROR]: mirror };
      const bad = [...new Set([...Object.keys(rows), ...Object.keys(got)])].filter((t) => rows[t] !== got[t]);
      if (bad.length) throw new Error(`the copy is not complete: ${bad.slice(0, 5).map((t) => `${t} ${got[t] ?? 'missing'} instead of ${rows[t] ?? 'nothing'}`).join(', ')}`);
    } finally { await side.destroy(); }
  } finally { await dropSide(ds, CHECK_DB).catch(() => undefined); }
}

/** Opens a copy next to the site's database, brought to today's structure (a copy can be older than the last update of the site). */
export async function openCopy(ds: DataSource, file: string): Promise<DataSource> {
  await loadSide(ds, RESTORE_DB, file);
  const side = await new DataSource({ type: 'postgres', url: url(RESTORE_DB).href, entities: ENTITIES, migrations: MIGRATIONS, extra: { max: 2 } }).initialize();
  try {
    const known = new Set(MIGRATIONS.map((M) => new M().name));
    const newer = (await side.query('SELECT name FROM migrations')).filter((r: { name: string }) => !known.has(r.name));
    if (newer.length) throw new Error(`the copy was made by a newer version of the site (${newer[0].name})`);
    await side.runMigrations({ transaction: 'each' });
    return side;
  } catch (e) { await side.destroy(); await dropSide(ds, RESTORE_DB).catch(() => undefined); throw e; }
}
