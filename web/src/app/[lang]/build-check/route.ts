/**
 * GET /build-check?cpu=<code>&mb=…&ram=…&ssd=…&case=…&psu=…&gpu=…&cool=… — a home "ready build" as the site sees it, for the admin
 * «Главная страница» → «Готовые сборки» (and the AI suggestion in backend site-builds.ts): in-stock parts with photo / price, sold-out
 * codes, missing required parts, the configurator's remarks (lib/compat.ts) with RU / EN texts, total, spec chips.
 * GET /build-check?auto=1 — the automatic builds (lib/builds.ts rules) as codes per role.
 * Public data only (the same as the home page and /assembly).
 */
import { autoBuildCodes, checkBuild, ROLES } from '@/lib/builds';
import { ISSUE_TEXT } from '@/lib/compat-text';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const head = { 'Cache-Control': 'no-store' };
  if (q.get('auto')) return Response.json({ builds: await autoBuildCodes() }, { headers: head });
  const codes: Record<string, number> = {};
  for (const r of ROLES) { const n = Math.trunc(Number(q.get(r))); if (n > 0) codes[r] = n; }
  const r = await checkBuild(codes);
  const issues = r.issues.map((i) => ({ ...i, ru: ISSUE_TEXT[i.key]?.[1] ?? i.key, en: ISSUE_TEXT[i.key]?.[2] ?? i.key }));
  return Response.json({ ...r, parts: r.parts.map((p) => ({ ...p, name: p.ru || p.name })), issues }, { headers: head });
}
