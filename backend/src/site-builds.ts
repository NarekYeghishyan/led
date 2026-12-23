/**
 * AI draft of a home "ready build" (admin «Главная страница» → «Готовые сборки» → "✨ Предложить AI").
 * POST /api/admin/home-builds/ai { k: office|gamer|pro, budget?: ֏, note?: text } → { parts: {role: code}, title: {hy,ru,en}, why: {ru,en}, check }
 *
 * The candidates are the in-stock products the site sells (our own GET /api/shop/products, per configurator category, same filters as
 * web lib/assembly.ts). The AI (client's OpenAI key) gets only their code, Russian name, a few parsed specs and the public site price
 * (needed for the budget) — no cost, stock numbers or customer data. It may answer only with listed codes. The draft is then checked by the
 * storefront's own configurator rules (web route /build-check, lib/compat.ts); on a conflict the AI is asked once more with the remarks.
 * Nothing is saved: the admin looks at the draft and presses "use" + Save.
 */
import { BadRequestException, Body, Controller, HttpException, Logger, Post, UseGuards } from '@nestjs/common';
import { JwtGuard } from './auth';
import { openai } from './photos';

const ROLES: Record<string, { cat: string; ok?: (n: string) => boolean; need: boolean; ru: string }> = {
  cpu: { cat: 'components/processors', ok: (n) => /^Процессор/i.test(n), need: true, ru: 'процессор' },
  mb: { cat: 'components/motherboards', need: true, ru: 'материнская плата' },
  ram: { cat: 'components/memory-modules/for-pc', ok: (n) => /DDR[345]/.test(n), need: true, ru: 'оперативная память' },
  ssd: { cat: 'components/ssd-drives', ok: (n) => /^Накопитель/i.test(n) && !/внешний/i.test(n), need: true, ru: 'SSD' },
  case: { cat: 'components/cases', ok: (n) => /^Корпус/i.test(n), need: true, ru: 'корпус' },
  psu: { cat: 'components/power-supplies/atx', need: true, ru: 'блок питания' },
  gpu: { cat: 'components/graphics-cards', need: false, ru: 'видеокарта' },
  cool: { cat: 'components/cooling/universal-cpu-coolers', need: false, ru: 'кулер процессора' },
};
const KIND: Record<string, string> = {
  office: 'офисный ПК: документы, браузер, 1С, видеозвонки; тихий, надёжный, недорогой; встроенная графика CPU, видеокарта не нужна',
  gamer: 'игровой ПК: современные игры в 1080p/1440p на высоких настройках; сбалансированные CPU и видеокарта',
  pro: 'топовый ПК: игры 4K, стриминг, монтаж видео, 3D; мощные CPU и видеокарта, 32 ГБ+ памяти, быстрый NVMe, качественный БП',
};
type Card = { code: number; name: string; price: number; specs?: { k: string; v: string }[] };
type Issue = { kind: string; key: string; ru: string; arg?: string };
type Check = {
  issues: Issue[]; missing: string[]; gone: unknown[]; price: number;
  /** only when asked with k + gone: is this own build on the home page now, and why not (web lib/builds.ts ownState) */
  site?: { shown: boolean; why: 'gone' | 'noswap' | 'missing' | 'conflict' | null; roles: string[]; issues: Issue[] };
};

const log = new Logger('home-builds-ai');
const self = () => `http://127.0.0.1:${Number(process.env.PORT) || 3000}/api`;

async function candidates(): Promise<Record<string, Card[]>> {
  const out: Record<string, Card[]> = {};
  await Promise.all(Object.entries(ROLES).map(async ([role, r]) => {
    const res = await fetch(`${self()}/shop/products?cat=${r.cat}&sort=cheap&limit=100`, { signal: AbortSignal.timeout(20000) });
    const d = (await res.json().catch(() => ({ items: [] }))) as { items?: Card[] };
    out[role] = (d.items || []).filter((p) => p.price > 0 && (!r.ok || r.ok(p.name)));
  }));
  return out;
}

export const ROLE_NAMES: Record<string, string> = Object.fromEntries(Object.entries(ROLES).map(([k, r]) => [k, r.ru]));

export async function webCheck(parts: Record<string, number>, own: { k?: string; gone?: string } = {}): Promise<Check | null> {
  const origin = process.env.WEB_ORIGIN;
  if (!origin) return null;
  const qs = new URLSearchParams(Object.entries({ ...parts, ...own }).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${origin}/build-check?${qs}`, { signal: AbortSignal.timeout(30000) }).catch(() => null);
  return res?.ok ? ((await res.json()) as Check) : null;
}

@Controller('admin/home-builds')
@UseGuards(JwtGuard)
export class HomeBuildsController {
  @Post('ai')
  async ai(@Body() b: { k?: string; budget?: number; note?: string }) {
    const k = KIND[String(b?.k)] ? String(b.k) : 'gamer';
    const budget = Math.max(0, Math.min(100_000_000, Math.round(Number(b?.budget) || 0)));
    const note = String(b?.note ?? '').trim().slice(0, 500);
    const cand = await candidates();
    for (const [role, r] of Object.entries(ROLES)) if (r.need && !cand[role].length) throw new HttpException(`Нет товаров в наличии: ${r.ru}`, 409);
    const list = Object.entries(cand).map(([role, items]) => `## ${role} (${ROLES[role].ru})\n` + items.map((p) => {
      const sp = (p.specs || []).map((s) => `${s.k}=${s.v}`).join('; ');
      return `${p.code} | ${p.name.slice(0, 120)} | ${p.price} AMD${sp ? ` | ${sp}` : ''}`;
    }).join('\n')).join('\n\n');
    const ask = (extra = '') => `Ты — сборщик ПК в компьютерном магазине в Ереване. Собери ОДНУ готовую конфигурацию из товаров в наличии ниже.
Тип сборки: ${KIND[k]}.
${budget ? `Бюджет: около ${budget} AMD (сумма цен деталей, можно ±10 %).` : 'Бюджет: разумный для этого типа сборки, без переплаты.'}
${note ? `Пожелание администратора: ${note}` : ''}
Правила совместимости: сокет CPU = сокет платы; тип памяти (DDR4/DDR5) = тип платы; кулер под сокет и с запасом по TDP (для TRAY-процессора кулер обязателен);
если у CPU нет встроенной графики (Intel …F, Ryzen без G, кроме 7000/9000) — нужна видеокарта; блок питания с запасом (видеокарта + CPU) × 1.3; форм-фактор платы помещается в корпус;
корпус бери без встроенного блока питания (w/o PSU), блок питания — отдельной деталью.
Роли: cpu, mb, ram, ssd, case, psu — обязательны; gpu и cool — по необходимости (для офиса gpu не ставь, если у CPU есть графика).
Сбалансируй сборку: процессор не должен ограничивать видеокарту; не трать бюджет на лишнее (2 ТБ SSD, 1000 Вт БП), если важнее видеокарта/процессор. Перед ответом сложи цены и проверь бюджет.
Используй ТОЛЬКО коды из списков, каждый код — из списка своей роли. Текст why должен описывать именно выбранные детали (те же модели).${extra}
Ответь JSON: {"parts":{"cpu":код,"mb":код,"ram":код,"ssd":код,"case":код,"psu":код,"gpu":код или null,"cool":код или null},
"title":{"hy":"короткое имя сборки на армянском (до 24 знаков)","ru":"… на русском","en":"… in English"},
"why":{"ru":"2–3 предложения, почему так","en":"the same in English"}}

${list}`;
    const run = async (extra?: string) => {
      const r = await openai({ input: ask(extra), reasoning: { effort: 'medium' }, text: { format: { type: 'json_object' } } }, 170000);
      let j: { parts?: Record<string, unknown>; title?: Record<string, string>; why?: Record<string, string> };
      try { j = JSON.parse(r.text); } catch { throw new HttpException('AI ответил не JSON, попробуйте ещё раз', 502); }
      const parts: Record<string, number> = {};
      for (const role of Object.keys(ROLES)) {
        const code = Math.trunc(Number(j.parts?.[role]));
        if (code > 0 && cand[role].some((p) => p.code === code)) parts[role] = code;
      }
      const s = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
      return { parts, title: { hy: s(j.title?.hy, 40), ru: s(j.title?.ru, 40), en: s(j.title?.en, 40) }, why: { ru: s(j.why?.ru, 600), en: s(j.why?.en, 600) } };
    };
    let d = await run();
    let check = await webCheck(d.parts);
    const bad = (c: Check | null) => (c ? [...c.issues.filter((i) => i.kind !== 'ask').map((i) => `${i.ru}${i.arg ? ` (${i.arg})` : ''}`), ...c.missing.map((m) => `не выбрано: ${m}`),
      ...(budget && (c.price > budget * 1.1 || c.price < budget * 0.75) ? [`сумма ${c.price} AMD не попадает в бюджет ${budget} AMD (±10 %) — поменяй детали, сохранив баланс CPU / видеокарта`] : [])] : []);
    if (bad(check).length) {
      log.log(`retry: ${bad(check).join('; ')}`);
      d = await run(`\nПРЕДЫДУЩИЙ ВАРИАНТ ${JSON.stringify(d.parts)} НЕ ПРОШЁЛ ПРОВЕРКУ: ${bad(check).join('; ')}. Исправь.`);
      check = await webCheck(d.parts);
    }
    if (!Object.keys(d.parts).length) throw new BadRequestException('AI не выбрал ни одного товара из списка');
    return { k, ...d, check };
  }
}
