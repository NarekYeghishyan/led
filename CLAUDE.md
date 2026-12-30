# LED Computers — project notes for Claude

Read this first. The project is worked on from **two places**: Claude Code (VS Code, this repo) and
**Claude desktop** (design work). Both must leave notes here so the other side knows what changed.

## What the project is

Website for the LED Computers store (led.am). The store's Access database (`Data.mdb`, Windows Server 2016)
is synced to the site in near real time by a Python agent. Stack: NestJS + PostgreSQL + React admin.
Details: [README.md](README.md), plan and decisions: [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md).

| Folder | What | Tracked in git |
|---|---|---|
| `agent/` | Python sync agent (NSSM service `LedSyncAgent` on the store server) | yes |
| `backend/` | NestJS API + PostgreSQL | yes |
| `admin/` | React admin panel (`/admin`) | yes |
| `deploy/` | docker-compose, nginx config, .env example | yes |
| `docs/` | plan, workflow, changelog of decisions | yes |
| `Design/site/` | **static HTML pages** (generated output, published to the testing domain) | yes |
| `Design/site-src/` | page generator `build_shop.py` + shared snippets (`responsive.html`, `card_fx.html`…) | yes |
| `web/` | **Next.js 16 storefront** (SSR, React 19): pages move here one by one; design imported by `web/scripts/import_design.py` | yes |
| `Design/` (rest) | concepts, drafts | no |
| `Contracts/` | contracts | no |

## Server and test domain: led.creativeweb.am, on the client's server since 2026-12-26

`ssh ledserver` (address in `access.txt`; this repo is public: never write the address here). The same server will run led.am.
It also runs the mail server (mailcow, `/opt/mailcow-dockerized`, nginx `mail.conf`): leave it alone when deploying the site.
The provider blocks port 22 after many quick connections: batch commands into one connection, or go through `ssh -J mynewserver ledserver`.
**Mynewserver (176.118.198.60) is no longer the site's server.** Until the clean-up it only passes requests for this domain on to the new one;
its `/opt/led-computers` is a stopped copy from before the move: never start, deploy or edit it there. Its rules: `D:\Projects\SERVER-mynewserver.md`.

| URL | Served from |
|---|---|
| `/img/*` | static files in `/var/www/led.creativeweb.am/` (only `img/` + `robots.txt` left; template `.html` pages removed 2026-12-06) |
| `/admin/` | container `led-admin` → 127.0.0.1:5000 |
| `/api/` | container `led-api` → 127.0.0.1:5100 |
| `/payment/index.php?method=idram` | the same API (`/api/shop/pay/idram/result`): Idram's callback address from old led.am |
| any path that is **not** a static file (`/laptops/...`, `/product/...`, `/catalog`, `/ru/...`, `/en/...`, old led.am URLs), `/_next/` | **Next.js storefront**, container `led-web` → 127.0.0.1:5200 (`web/`); nginx `try_files $uri $uri/ @web` |

Host nginx: `/etc/nginx/conf.d/led.creativeweb.am.conf` and `00-default.conf` (unknown names and the bare IP get no answer), copies in `deploy/`.
The site sends `noindex`. Host cron (root): `watchdog.sh`. Docker has no log limit of its own there, the limits are in `docker-compose.yml`.

## Working process

### Design (Claude desktop)
1. Edit templates in `D:\Projects\744.Led-Computers\Design\site\` (`index.html`, `category.html`, `img/`).
   Keep relative paths (`img/...`) so files work both locally and on the server.
2. Add a line to "Log" below: date, what changed.
3. Ask Claude Code (or do it yourself) to publish to the testing domain.

### Shared images (`/img/`)
The template pages are not published any more (2026-12-06); only `Design/site/img/` is served.
```powershell
# back up first
ssh ledserver "tar czf /root/led-static-backup-$(date +%Y%m%d-%H%M).tgz -C /var/www led.creativeweb.am"
scp -r Design\site\img\* ledserver:/var/www/led.creativeweb.am/img/
```

### Code (Claude Code)
- Backend/admin/web: commit to `main` → GitHub Actions builds images → `ssh ledserver`, then
  `cd /opt/led-computers && docker compose pull && docker compose up -d`.
- Agent: replace `agent.py` in `D:\python-script\agent\` on the store server, then
  `net stop LedSyncAgent && net start LedSyncAgent`. Never run a second copy by hand.

### Next step: the real storefront (agreed 2026-11-25)
**Next.js 16 + React 19 (SSR)** in `web/` (container `led-web`, 127.0.0.1:5200), fed only by `/api/shop/*` (NestJS +
TypeORM). Plan, decisions (֏ prices, stock, URLs) and the 11 steps: [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) section 11.
Pages move to Next.js one by one. **Once a page lives in `web/`, design changes go into its React components there, not
into `Design/site` / `build_shop.py`** — the static templates are then only references.

## Rules
- Access is read-only, always. Never send cost/margin columns (see README).
- Back up before changing anything on the server; don't touch the mail server there, nor other projects on Mynewserver.
- Update this file (Log + any changed URL/process) at the end of every work session, on either side.
- Customer data (old led.am users, orders) is personal data: dumps (`*.sql`) never go to git or a web folder; on the server only
  `/root`, chmod 600. Back up the DB (`pg_dump`) before every customer import. Site accounts/orders must use the `customers`
  tables and `/api/shop/login` (see docs/PROJECT_PLAN.md "Customers"), never a new user table; customer tokens must never open `/api/admin`.
- Two category trees: **"Категории сайта"** (`site_categories`, edited in the admin) is the **only** catalog the site shows.
  **"Категории"** in the admin = Access `Типы` (`categories`, 362 rows, many legacy, synced, read-only): used only to find which
  products go into a site category, never shown on the site. Storefront code must read categories from `site_categories` only.
- **Backups** (`/root/led-backups`, README "Backups"): a new table, a new site column of `products` or a new setting must be added to the lists at the top of
  `backend/src/backup-restore.ts` (what the restore button does with it). `postgresql17-client` in `backend/Dockerfile` = the major version of the `db` image.
- Product → site category placement runs on the server by itself: manual > name rules > AI (Gemini, in-stock products only,
  ≥ 90 % applied). Never send prices/cost/customer data to the AI, only names/brands/category names. Storefront reads the stored
  `product_site_categories`, never calls the AI. Renaming "Игровые"/"Офисные"/"Для дома" → update the hints in `ask()`.

## Log
- 2026-11-20 — Claude desktop made home (`index.html`) and category (`category.html`) templates in
  `Design/site/`. Claude Code published them to led.creativeweb.am (`/`, `/category.html`, `img/logo.png`);
  backup `/root/led-static-backup-20261120.tgz` on the server. Added this file.
- 2026-11-20 — Client chose v2 (`Design/concept/homepage-v2.html`, the "top-picks" slider) as the home page.
  `Design/site/index.html` = v2 + v1 top menu (icon row) + v1 container width (1280px) + PNG logo; every
  category link (top menu, mega menu, tiles) opens `/category.html`. Old v1 kept as `Design/site/index-v1.html`
  (live at `/v1/`). Admin panel now shows the logo (`admin/public/logo.png`). Backup `led-static-backup-20261120b.tgz`.
  **Edit `Design/site/index.html` from now on, not the concept files.**
- 2026-11-20 — `category.html` uses the same top menu as home: logo → `/`, menu and catalog-menu links open
  `/category.html` (overrides the led.am link map for menu links). Keep the header block identical on both pages.
- 2026-11-20 — Container: 1280px, and 1530px on screens ≥1600px (`@media (min-width:1600px)` rule), on both pages.
  Client confirmed it. Keep this rule.
- 2026-11-20 — Less dark navy: "Կատալոգ" button is brand blue (`--blue-600`) on both pages; home hero slider background is a
  blue gradient (`#1257C4 → #2F7FEA → #6AA8F7`) instead of navy. Active tab buttons (home tabs, catalog subcategories and view toggle) are brand blue too. Published.
- 2026-11-20 — "Կատալոգ" button opens the mega menu on hover (120 ms delay; closes when the mouse leaves the menu/button area,
  same as the top-category hover). A click after a hover keeps it open. Both pages. Backup `led-static-backup-20261120c.tgz`. Published.
- 2026-11-20 — Admin sidebar uses the site palette: navy `#0E1A2E` with a soft blue glow, brand blue `#1468DC` accent and
  active menu item. Logo sits on a white card and links to the dashboard; the "Computers" text next to it is gone.
- 2026-11-20 — Admin login page: same navy + blue glows background, white form card, blue focus ring and button. Deployed.
- 2026-11-20 — Admin dashboard tiles use the site card style (14px radius, soft shadow, tinted icon box, hover lift; green/amber/red
  tones for in stock / out of stock / deleted). Admin light palette = site tokens (`--bg #F3F7FA`, `--line #E3E9F1`). Deployed.
- 2026-11-20 — Added product page `Design/site/product.html` (live at `/product.html`): gallery with zoom/lightbox/swipe,
  options that change the price, sticky buy box (price, instalment calculator, qty, cart, 1-click modal, favourite/compare),
  delivery/warranty perks, sticky section tabs under the header, spec table with search, description, store stock,
  bundle, reviews, similar products, bottom sticky buy bar, Product JSON-LD, RU/HY/EN strings. Category cards' "Подробнее"
  now open `/product.html`. Backup `led-static-backup-20261120d.tgz`. Reviews/ratings are placeholders — the store has no review data yet.
- 2026-11-20 — Catalog menu hover: stays open while the mouse is anywhere over the header or the menu, closes 250 ms after
  it leaves both (was closing on the way from the button to the menu). All three pages. product.html now has the hidden
  `#stubs` block like category.html: the shared script needs those elements, without them the catalog menu never started.
  **Any new page built from category.html must keep `#stubs`.** Backup `led-static-backup-20261120e.tgz`.
- 2026-11-20 — Home: clicking any product card (`.prod`) opens `/product.html` (Ctrl/middle-click → new tab); cart and
  heart buttons keep their own action. Card title turns blue on hover. Backup `led-static-backup-20261120f.tgz`.
- 2026-11-20 — Category: whole product card opens `/product.html`, same as home (cart, heart, compare and checkbox keep
  their own action). Backup `led-static-backup-20261120g.tgz`.
- 2026-11-20 — Product page: removed the "Нужна консультация?" phone block (`.mgr`) under the buy-box perks. Backup `led-static-backup-20261120h.tgz`. Published.
- 2026-11-20 — Product page: description block (text, highlights, "Կոմպլեկտ" list) translated to Armenian. Backup `led-static-backup-20261120i.tgz`. Published.
- 2026-11-20 — Product page sidebar: delivery card values in Armenian; "Для бизнеса" (invoice) card removed. Backup `led-static-backup-20261120j.tgz`. Published.
- 2026-11-20 — Product page: store stock list (addresses, "հատ") in Armenian. Backup `led-static-backup-20261120k.tgz`. Published.
- 2026-11-20 — Product page: spec search + "copy list" hidden (`.spec-tools` display:none — kept in DOM, the script uses `#sq`/`#sCopy`). Backup `led-static-backup-20261120l.tgz`. Published.
- 2026-11-20 — New pages `cart.html` (Զամբյուղ), `favorites.html` (Ընտրյալներ), `compare.html` (Համեմատել), built from category.html's
  header/footer/`#stubs`. A shared store (localStorage `led-cart`/`led-fav`/`led-cmp`, demo seed data) is in all 6 pages: header icons link to
  the pages and show live counts, and card cart/♡/compare buttons on home/category save items. Cart: qty, remove+undo, free-delivery bar,
  delivery options, promo `LED5` (−5%), instalment line, upsell. Favourites: sort, add all to cart, share link (`?ids=`), price-drop badge.
  Compare: up to 4, sticky header, best value ★, "differences only" switch. Generator: `Design/site-src/build_shop.py` (rerun after editing
  category.html's header, then republish). Backup `led-static-backup-20261120m.tgz`. Published.
- 2026-11-20 — Product page "В корзину" buttons (buy box `#addc` and bottom bar `#sAdd`) now add the product to the shared cart with the chosen
  quantity and the current `#price` (follows options); header count updates, message links to `/cart.html`. Backup `led-static-backup-20261120n.tgz`. Published.
- 2026-11-20 — Product page "В избранное" / "Сравнить" (`.sec-act .fv/.cp`) toggle the shared favourites/compare store (state shown on load,
  header counts, compare bar links to `/compare.html`). Script `<!--pdp-store-->` runs on DOMContentLoaded because build_shop.py puts the
  shared store after it. Cart upsell heading → "Միասին հաճախ գնում են". Backup `led-static-backup-20261120o.tgz`. Published.
- 2026-11-20 — New page `assembly.html` (PC configurator, like led.am/ru/assembly.html): 16 component rows in 4 groups (required ones marked *),
  demo parts with prices, qty, compatibility checks (CPU socket ↔ motherboard, DDR4/DDR5, PSU wattage), recommended PSU, progress bar, sticky
  summary with total and cash price (−3%, demo), "Add to cart" puts every part in the shared cart, print, reset. Choices saved in localStorage
  `led-asm`. Built by `build_shop.py` (sources `site-src/assembly_page.html`, `site-src/asm_link.html`). Every "Собрать ПК"/configurator link
  on all pages (top-menu icon, mega menu) opens `/assembly.html`. Backup `led-static-backup-20261120p.tgz`. Published.
- 2026-11-20 — Category price filter: two-handle range slider (`#dRange`, 0–1 500 000 ֏, synced with the min/max inputs; script `<!--dual-range-->`).
  Product 1-click modal text translated (I18N entry). Assembly page follows the site language (HY/RU/EN, re-renders on switch; part units ԳԲ/Վտ…).
  Backup `led-static-backup-20261120q.tgz`. Published.
- 2026-11-20 — Category: price slider/inputs now filter the cards (by `.pr b` price, live; empty-state text; count updates; "Reset" clears it).
  Product page: reviews rating bars renamed `.bars` → `.rbars` — the old name broke the "Կատալոգ" button's hamburger icon.
  **Don't reuse the class `.bars` — it belongs to the catalog button.** Backup `led-static-backup-20261120r.tgz`. Published.
- 2026-11-20 — Category: all filters work on the cards: spec checkboxes in `#dynF` (now carry `data-g`/`data-v` = RU value; OR inside a group,
  AND between groups; matched against card text, ГБ/ТБ/Вт normalised, "Встроенная"/"Без ОС" special-cased), "in stock" and "instalment"
  toggles, price. Counts next to each value are real, toolbar chips show active filters (✕ removes), "Reset" clears all. Demo cards only.
  Backup `led-static-backup-20261120s.tgz`. Published.
- 2026-11-20 — Phone mask on every phone field (`input[inputmode=tel]`/`[type=tel]`, also ones added later): `+374 XX XXX XXX`, accepts
  pasted 0XX…/374…/+374…, a form won't submit until 8 digits are entered (red ring). Source `site-src/phone_mask.html`, added to all 7 pages
  by `build_shop.py` (which now also strips category's `<!--dual-range-->` block from generated pages). Backup `led-static-backup-20261120t.tgz`. Published.
- 2026-11-20 — Button hover system on all 7 pages (`site-src/btn_fx.html`, added by `build_shop.py`): primary blue buttons (`.btn.p`, `.addc`,
  `.sp-b.p`, `.asm-b.p`, card cart, "Подробнее"…) get the catalog-button look — gradient wake + light sweep + glow + lift, plus a cursor
  spotlight, slight magnetic pull and click ripple; secondary buttons a light blue version; header icons bounce. JS adds `.fx` and
  `span.fx-g/.fx-sh` on first hover. Honors reduced-motion. Backup `led-static-backup-20261120u.tgz`. Published.
- 2026-11-20 — Product cards (`.prod`, all pages): cursor spotlight + blue border glow that follows the cursor, light sweep over the photo,
  photo parallax, badge wiggle, price turns darker blue (`site-src/card_fx.html`, added by `build_shop.py`; spans `.pc-g/.pc-b/.pc-sh` added on
  first hover). Backup `led-static-backup-20261120v.tgz`. Published.
- 2026-11-20 — Same hover language extended to tiles (`.t` trust, `.feats>div`, `.brands a`, mega-menu `.mh`, `.c`) and banners (`.promo`,
  `.build`, `.credit`, `.b2b`): spotlight + border glow following the cursor, light sweep (slower on banners), icon/visual parallax; dark
  banners get a white glow. All in `site-src/card_fx.html`. Backup `led-static-backup-20261120w.tgz`. Published.
- 2026-11-20 — Fix: hover-effect spans are now appended at the END of buttons/cards (page scripts use `querySelector('span')`, e.g. product
  "add to cart" wrote ✓ into the effect span). Magnetic pull halved. **Effect markup must never be the first child.** Backup `led-static-backup-20261120x.tgz`. Published.
- 2026-11-20 — Product gallery: main photo (`.stage`) gets spotlight + border glow + slow sweep + slight zoom/parallax (all off while click-zoom
  is on); thumbnails lift, glow and zoom their image; prev/next arrows get the secondary button effect. Fix: `.fx` no longer forces
  `position:relative` (broke absolutely placed buttons). Backup `led-static-backup-20261120y.tgz`. Published.
- 2026-11-20 — Cart page hover effects: item rows (`.sp-row`) spotlight + slide + photo zoom; delivery options (`.sp-opt`) and upsell cards
  (`.sp-mi`) lift + glow; summary, free-delivery bar, delivery block and empty state get the banner spotlight/border glow; qty ± and promo
  "Apply" get the button effect. Also applies on favourites/compare where the same classes appear. Backup `led-static-backup-20261120z.tgz`. Published.
- 2026-11-20 — Assembly page hover effects: component rows spotlight + slide + icon spring + select highlight; summary and progress cards
  get banner glow; qty ± and remove × get the button effect (main buttons already had it). Backup `led-static-backup-20261120za.tgz`. Published.
- 2026-11-20 — Favourites/compare hover effects: favourite cards (`.sp-f`) and compare column heads (`.sp-pc`) use the product-card effect
  (spotlight, border glow, photo sweep/zoom/parallax, title blue, price-drop badge wiggle); "add product" slot lifts and glows; ♡/compare/×
  buttons get the button effect. Backup `led-static-backup-20261120zb.tgz`. Published.
- 2026-11-20 — Header/footer hover effects (CSS in `site-src/card_fx.html`): search box glow on focus, "Найти" gets the primary button effect,
  top-menu icons spring + blue underline grows + soft spotlight ("Акции" flame flickers), header icons tint blue, logo tilt + glow, top-bar
  links underline. Footer: links slide right with blue underline, contact icons spring, social buttons lift in brand colours
  (fb/ig/tg/wa/vb), payment chips lift, newsletter input glow. Backup `led-static-backup-20261120zc.tgz`. Published.
- 2026-11-20 — Top menu = catalog popup: the icon row (12 icons) is replaced by the popup's 6 sections, icon + name (`nav.cats` without
  `.icons`, `data-m=0..5`), plus the wrench (configurator) and "Акции". Names are copied from the popup buttons at runtime (`syncNav` in
  card_fx.html), so they always match in every language. Hovered item no longer turns vertical (`.act` class clash with header icons).
  Mega menu hover effects: section buttons spotlight/slide/icon spring, links slide with underline, popular tiles lift, brand tiles
  lift/glow, promo banner glow+sweep, ✕ rotates. Fix: mega brand logos were empty on category/product pages (hidden `#stubs` → getBBox 0 →
  viewBox "0 0 0 0"); now skipped when 0. Backup `led-static-backup-20261120zd.tgz`. Published.
- 2026-11-20 — Product section tabs (`.ptabs`): underline grows + soft spotlight + lift, count badge turns blue; home tab pills lift/glow.
  Top menu items all the same height on hover (stretch). Fix: banner border glow was offset on `.credit` (its `>*{grid-column:1}` shrank the
  effect layers) — effect layers now `grid-area:auto`. Backup `led-static-backup-20261120ze.tgz`. Published.
- 2026-11-20 — Product spec table: each group (`.sg`) gets the cursor spotlight + heading icon spring; rows fill with a blue wash from the
  left, slide 6px, a blue dot appears before the name. Backup `led-static-backup-20261120zf.tgz`. Published.
- 2026-11-20 — Product reviews hover: each review spotlight + slide, name blue, stars glow; rating summary number/stars pop; rating bars
  thicken and glow. Home side promo "Подобрать комплектующие" (Ընտրել մասերը) now links to `/assembly.html`. Backup `led-static-backup-20261120zg.tgz`. Published.
- 2026-11-20 — Product bundle hover: items (`.bi`) lift + spotlight/border glow, photo springs/parallax, name/price blue, checkbox pops;
  total card (`.bsum`, navy) gets the white banner glow + sweep, total pops; its button gets the primary button effect. Backup `led-static-backup-20261120zh.tgz`. Published.
- 2026-11-20 — Similar products already use the `.prod` card effect (checked live). Section heading links (`.sh>a`, "Все … →") slide with an
  underline on all pages. Published.
- 2026-11-20 — Mega menu group headings: hover no longer widens letter-spacing (made the last word wrap); now slide 4px + underline. **Hover
  effects must not change text size/spacing — use translate/colour/underline only.** Published.
- 2026-11-20 — Category tree hover: group headers spotlight + slide + arrow nudge, branch line turns blue, items slide with a blue wash and
  their count becomes a blue pill; active item gradient + glow. CSS only (tree re-renders). Backup `led-static-backup-20261120zi.tgz`. Published.
- 2026-11-20 — Category filters hover: group titles slide + "+/−" spins blue; options slide with a blue wash, count pill turns blue (also when
  checked), checkbox pops; toggles slide; price inputs glow on focus; slider handles grow with a halo, range bar glows; "Reset" underline;
  active-filter chips lift and ✕ spins. Backup `led-static-backup-20261120zj.tgz`. Published.
- 2026-11-20 — Category toolbar hover: sort button glow ring + chevron nudge, sort options cascade in, slide with blue wash and icon spring;
  grid/list toggle glow + icon pop; pager buttons lift; compare checkbox tint. (Sort/view buttons also have the secondary button effect.)
  Backup `led-static-backup-20261120zk.tgz`. Published.
- 2026-11-20 — Armenian catalog section names = led.am: Համակարգիչներ, նոութբուքեր, սերվերներ · Պլանշետներ, սմարթֆոններ, գաջեթներ ·
  Համալրող սարքեր · Համալրող պարագաներ · Աքսեսուարներ · Ցանցային սարքեր (in `CAT` on index/category/product; top row copies them).
  Backup `led-static-backup-20261120zl.tgz`. Published.
- 2026-11-20 — Mega menu fits the screen: `.mega-in` max-height = viewport minus its top (`--mtop`, set by JS on scroll/hover), only the
  category list (`.mega-g`) scrolls, "Popular"/"Brands" row stays visible at the bottom (`<!--mega-fit-->` in card_fx.html). Backup `led-static-backup-20261120zm.tgz`. Published.
- 2026-11-20 — Compare: column head hover glow no longer hugs the content edge (`.sp-pc.pc` padding 10px + margin -10px). Backup `led-static-backup-20261120zn.tgz`. Published.
- 2026-11-20 — Info pages from old led.am (Armenian text, restyled): `credit.html` (Ապառիկ), `about.html`, `how-to-buy.html`, `how-to-order.html`,
  `how-to-pay.html`, `delivery.html`, `warranty.html`, `exchange.html`, `contacts.html` (cards, Google map, form with department select — demo
  submit). Top bar on every page = Ապառիկ · Մեր մասին · Օգնություն ▾ (6 help pages) · Կոնտակտներ; footer "Покупателям" items and old led.am
  help/contacts links point to the new pages. Sidebar menu + breadcrumb built by JS. Sources `site-src/info_content.html` (bodies, one
  `<!--@key|title|icon|h1|lead-->` block per page) and `site-src/info_shared.html` (CSS/JS, HY/RU/EN for chrome only; page bodies are HY).
  Built by `build_shop.py`. Old-site client/partner logos are 404 on led.am, so not used. Backup `led-static-backup-20261120zo.tgz`. Published.
- 2026-11-20 — Info pages now in HY/RU/EN: page bodies switch with the language buttons (`.ipl[data-l]` blocks, page title follows).
  RU/EN text from old led.am/ru and /en, in `site-src/info_content_i18n.html` (block key `<page>.ru` / `<page>.en`); build asserts all 3 exist.
  Backup `led-static-backup-20261120zp.tgz`. Published.
- 2026-11-20 — Exchange page (HY): added the RU/EN rule that single-use-packaging goods and goods unusable once opened (cartridges, cleaning products) are not exchangeable. Backup `led-static-backup-20261120zq.tgz`. Published.
- 2026-11-20 — Responsive pass, all 16 pages (`site-src/responsive.html`, added last by `build_shop.py`): checked with no horizontal
  overflow at 320/375/414/600/768/900/1024/1280/1600 px. Phones: top bar keeps phone + language (help links are in the footer), header
  is one row (burger, logo, icons), grid tracks `minmax(0,1fr)` (cart/favourites/similar/assembly/contacts overflowed), compare bar
  full width and lifts above the sticky buy bar / call button, catalog menu full screen with a fixed ✕ and page scroll locked.
  **Filters button on category now opens a full-screen drawer** (✕, Esc, "Show (N)") — before, it did nothing. Tablets 761–1000 px:
  search on its own row; top menu wraps instead of overflowing. Backup `led-static-backup-20261120zr.tgz`. Published.
- 2026-11-20 — Git: `Design/site/` and `Design/site-src/` are now tracked (`.gitignore` keeps the rest of `Design/` private; root
  `logo.png` ignored). **Commit both after design changes: edit `site-src`, run `build_shop.py`, commit `site` + `site-src`.**
- 2026-11-20 — New page `registration.html` (Գրանցում, like led.am/ru/users/registration.html), HY/RU/EN: personal info, address, customer
  type (private / dealer → company name / company → name, legal & actual address, tax code, bank account), login/password; repeat email and
  password must match, min 3 chars, demo submit. Info-page layout (sidebar item "Գրանցում"); header "Кабинет" icon links to it. Source
  `site-src/register_content.html` (generated block, read by `build_shop.py`). Backup `led-static-backup-20261120zs.tgz`. Published.
- 2026-11-20 — New page `login.html` (Մուտք), HY/RU/EN: login/email + password, "remember me", "forgot password" panel on the same page
  (`/login.html#forgot`, e-mail → demo "link sent"), card with account benefits + "Register" → `/registration.html`. Header "Кабинет" icon now
  opens `/login.html`; registration page's login/forgot links point here. Source `site-src/login_content.html`. Backup `led-static-backup-20261120zt.tgz`. Published.
- 2026-11-20 — New page `account.html` (Անձնական էջ / Личный кабинет), HY/RU/EN, demo session in localStorage `led-user` (addresses `led-adr`,
  last registration `led-reg`). Login (any login/password) and registration save the session and open the account; not logged in → "please
  log in" card. Tabs (`#ov`, `#orders`, `#profile`, `#adr`, `#pwd`): overview (greeting, bonus points, live counts of orders/favourites/
  compare/cart, 2 recent orders), orders (5 demo orders, status filter, expandable items, progress steps, payment/delivery, repeat order →
  cart, invoice = print), profile edit (saved), addresses (add/edit/delete/make default), password change (match check), logout. Header
  "Кабинет" → account when logged in, else login. Shared form validation is now `window.LEDInfoForm(form)` and fires an `ok` event with the
  form data. Source `site-src/account_content.html` (CSS + JS in the HY block). Backup `led-static-backup-20261120zu.tgz`. Published.
- 2026-11-20 — New page `checkout.html` (Պատվերի ձևակերպում), 4th shop page in `shop_pages.html` (`checkout()`), HY/RU/EN. Cart "Оформить
  заказ" opens it and carries delivery choice + LED5 promo (sessionStorage `led-co`, form values kept there too). Steps: 1 contacts (private /
  company → name + 8-digit TIN; prefilled from `led-user`, "log in" link), 2 delivery (pick-up showroom card / courier with address, date,
  time slot / Armenia with province + city; saved addresses from `led-adr` as chips), 3 payment (cash, card, Idram/TelCell, instalments with
  6/12/24/36-month monthly amount, bank transfer for companies), 4 comment + "call me". Sticky summary with items, totals, terms checkbox.
  Validation marks every missing field (runs before the phone mask). Success screen: order number, next steps, items; order saved to
  localStorage `led-orders` and shown in the account's orders; cart emptied. Demo — nothing is sent. Backup `led-static-backup-20261120zv.tgz`. Published.
- 2026-11-20 — 1-click buy works: shared modal `site-src/oneclick.html` (all pages via `build_shop.py`, `window.LEDOneClick(items,{clear})`),
  HY/RU/EN. Product page "Купить в 1 клик" (`#oneclick`) → this product with current price (follows options) and qty (± in the modal);
  cart "Գնել 1 քայլով" (`#spOne`) → all cart items, cart emptied after. Name prefilled from `led-user`, phone required (+374 mask, 8 digits),
  comment. Success: request number, "manager calls in 10 min"; saved to `led-orders` (shows in account). Esc/✕/backdrop close; bottom
  sheet on phones. The old `#mdl` on product.html is no longer opened. Demo — nothing is sent. Backup `led-static-backup-20261120zw.tgz`. Published.
- 2026-11-20 — Hand cursor on everything clickable (product cards `.prod`, favourites/compare cards, bundle items, all buttons/links,
  radio/checkbox labels, selects) — rule at the top of `card_fx.html`. Mobile fix: button/card hover effects (btn_fx/card_fx) now start
  only for a real mouse (`pointerType==='mouse'`); on phones they added spans on the first touch, so iOS took the first tap as hover and
  buttons (incl. 1-click) needed two taps. 1-click modal item name class `.t` → `.nm` (`.t` is the trust-tile class and got its effect).
  Backup `led-static-backup-20261120zx.tgz`. Published.
- 2026-11-20 — New page `forgot-password.html` (Գաղտնաբառի վերականգնում), HY/RU/EN, 3 steps: e-mail/login → 6-digit code (digits only,
  "resend in 60 s" timer, change e-mail) + new password ×2 with strength bar → done + "Log in". Help card with phones/e-mail. Login and
  registration "forgot" links open it; old `login.html#forgot` redirects; old led.am `users/forgot` links map to it. Source `site-src/forgot_content.html`.
  Phone fixes (`responsive.html`): call button moves above the compare bar (bar now full width) instead of covering its button; compare
  table's sticky product row uses the real header height (`--hdr`, set by JS; phones 127px — was 84px, left a blank strip); prices never wrap
  (֏ on its own line); footer on phones = brand block full width + two equal columns (right column was squeezed). Backup `led-static-backup-20261120zy.tgz`. Published.
- 2026-11-20 — New page `track-order.html` (Պատվերի կարգավիճակ / Отследить заказ), HY/RU/EN, in the Help menu and info sidebar. Order
  number (accepts `104823` or `LED-104823`) + optional phone → status badge, expected date/slot card, 5-step progress bar (pick-up orders:
  "Ready"/"Collected"), history log with times, details (delivery, payment, courier with call button while on the way), items + total,
  "SMS me" toggle, call manager, print. Finds orders from `led-orders` (checkout / 1-click) + 4 demo orders (LED-104823 on the way,
  LED-104511 delivered, LED-104901 processing, LED-103402 cancelled); "not found" message otherwise; `?n=` in the URL. "Track" links on
  account orders, checkout success, 1-click success. Its form runs before the phone mask (phone optional). Armenian dates are formatted by
  hand (browsers lack hy-AM month names) — also in account and checkout. Source `site-src/track_content.html`. Backup `led-static-backup-20261120zz.tgz`. Published.
- 2026-11-21 — Search. Header search box (all pages, `site-src/search_box.html`): Enter/"Найти" → `/search.html?q=…`; live dropdown while
  typing — matching categories with counts, top 5 products with highlighted words and prices, "All results (N)"; empty box shows recent
  searches (localStorage `led-recent`, clear) and popular queries; ↑/↓/Enter/Esc. Demo index of 29 products in 8 categories
  (`window.LEDSearch`, until /api); every word must match title/spec/brand or a RU/HY/EN category word (ноутбук/նոութբուք/laptop…);
  "did you mean" via edit distance (lenvo → lenovo). New page `search.html` (shop page `search()` in shop_pages.html): «query» + count,
  category chips (`&cat=`), filters (brand with counts, price from/to, in stock, on sale, reset; a "Filters" toggle on tablets/phones), sort
  (relevance/cheap/expensive/discount, `&sort=`), product cards like category (cart/♡/compare work, card opens product), nothing-found state
  with suggestion, popular queries and bestsellers. `.search` no longer `overflow:hidden` (clipped the dropdown). Class `.t` must not be used
  inside new widgets (trust-tile effect) — used `.nm`. Account demo orders: `p6.webp` doesn't exist → `p5`. Backup `led-static-backup-20261121a.tgz`. Published.
- 2026-11-21 — New page `brand.html` (shop page `brand()` in shop_pages.html), HY/RU/EN. `?b=lenovo` → brand hero (logo, "official
  partner", text, country/founded/warranty/in-stock facts, service centre), then the same results block as search (`srResults()`: category
  chips, brand/price/stock/sale filters, sort, cards) and "Other brands". No `?b` → all brands A–Z (letter filter, find box, tiles with logo
  and product count). Brand facts in `BI` (shop_pages). Logos: `build_shop.py` copies the 12 SVG logos from index.html's `.brands` tiles into
  `window.LEDBrandLogos` on brand.html; others get a text logo. Home brand tiles, catalog-menu brand tiles and the product page brand chip open
  the brand page (`search_box.html`). Fix: order tracking progress line now runs from the first to the last dot centre and sits under the
  dots (was drawn over the current dot and misaligned). Backup `led-static-backup-20261121b.tgz`. Published.
- 2026-11-21 — Hand cursor on range sliders (`input[type=range]`, e.g. credit/instalment term slider) via the cursor rule in `card_fx.html`. Backup `led-static-backup-20261121c.tgz`. Published.
- 2026-11-21 — Compare: sticky product row `top:0` (its sticky container is the horizontal scroller `.sp-cmpw`; the header offset left a blank strip). Favourites: "Share list" button removed. Backup `led-static-backup-20261121d.tgz`. Published.
- 2026-11-21 — Cart: delete is now a red icon button (`.sp-del`, light red, fills red on hover) left of the qty box (`.sp-ctl` wrapper); no blue button effect on it. Backup `led-static-backup-20261121e.tgz`. Published.
- 2026-11-21 — Cart: promo code box removed. Checkout success total row class `.t` → `.tt` (`.t` got the trust-tile hover box). Backup `led-static-backup-20261121f.tgz`. Published.
- 2026-11-21 — Account orders: "Invoice (PDF)" button removed. Backup `led-static-backup-20261121g.tgz`. Published.
- 2026-11-21 — Search/brand cards: compare button (`.sr-cmp`) moved down to top 60px — gap under the ♡. Backup `led-static-backup-20261121h.tgz`. Published.
- 2026-11-21 — Product page: compare bar lifts above the sticky buy bar on all widths (was phones only; on desktop the buy bar covered it). Backup `led-static-backup-20261121i.tgz`. Published.
- 2026-11-21 — Track order: "Print" button removed. Backup `led-static-backup-20261121j.tgz`. Published.
- 2026-11-21 — Sticky side columns (info/account sidebar `.ip-nav`, cart/checkout summary `.sp-side`) now stick at real header height + 16px (`--hdr`); they slid under the taller header. Backup `led-static-backup-20261121k.tgz`. Published.
- 2026-11-21 — Account page mobile (≤1000px): side menu becomes a compact card — avatar/name row, section tabs as a swipeable pill row
  (`.ac-tabs`), favourites/compare/cart/logout as 4 small icon buttons. Phones (≤600px): tighter cards, stats with icon + number in a row,
  status filters scroll sideways, order header = number/date left, status + sum right (was wrapping), item rows stack the sum, order buttons
  full width. CSS in `site-src/account_content.html`. Backup `led-static-backup-20261121l.tgz`. Published.
- 2026-11-21 — Checkout mobile: steps row scrolls, tighter cards, private/company switch full width, 16px inputs (no iOS zoom), delivery/payment
  options one per row (auto-fit on tablets), address chips scroll, instalment monthly sum on its own line, full-width submit and success
  buttons. Search/brand cards: compare button aligned under the ♡ (`right:22px`, was 14px). Backup `led-static-backup-20261121m.tgz`. Published.
- 2026-11-21 — Cart phones (≤600px): smaller title, item row = photo | name/spec (2 lines) on top, delete+qty and price on one line under it,
  full-width checkout buttons, upsell one per row. Login phones: the help sidebar moves below the form (≤1000px, `.ip:has(.lg-w)`), compact
  hero, big full-width "Log in"/"Register" buttons, 16px inputs on all info forms (no iOS zoom). Backup `led-static-backup-20261121n.tgz`. Published.
- 2026-11-21 — Registration phones: help sidebar below the form (≤1000px), compact hero, section headings separated by lines, bigger
  inputs, full-width "Register" button first in its row. Backup `led-static-backup-20261121o.tgz`. Published.
- 2026-11-21 — Phone pass 2 (`responsive.html`, all pages): info pages (help pages, contacts, credit, track order, forgot password…) show
  the content first and the help sidebar under it (≤1000px; not on account — its menu has `.ac-nav`); compact hero on phones. Assembly rows
  on phones: icon + name (+ price, ×) on top, select + qty under it; empty rows hide qty/price. Product specs: name | value in two columns.
  Compare label column narrower. Checked at 390px with headless Chrome. Backup `led-static-backup-20261121p.tgz`. Published.
- 2026-11-21 — Category cards on phones/touch: compare + "Details" were stacked and squashed to thin strips (column flex with flex:1).
  Now one row: square 40px compare icon button + full-height "Details" button (`responsive.html`). Backup `led-static-backup-20261121q.tgz`. Published.
- 2026-11-21 — Category card buttons on phones, take 2: icon+"Details" in one row cut the Armenian word ("Մանրամ…"). Now two full-width
  38px buttons stacked (Համեմատել, Մանրամասն), arrow hidden ≤420px. Checked at 375px in HY. `build_shop.py` now strips the old
  `<!--responsive-->` block from category's tail before its assert (the build failed once `responsive.html` mentioned `cgrid3`).
  Backup `led-static-backup-20261121r.tgz`. Published.
- 2026-11-21 — Compare on phones: long Armenian labels ("գնահատական") ran past the label column. Label column 112px, labels 12px with word
  wrapping, section headings on one line over the row. Checked at 375px in HY. Backup `led-static-backup-20261121s.tgz`. Published.
- 2026-11-21 — Product page phones (≤560px): the 4 key-spec cards are a 2×2 grid (icon above text) instead of 4 stacked rows; description
  highlights (battery/weight/thickness) 3 in a row; spec labels top-aligned; "Similar products" heading and its link wrap cleanly.
  Backup `led-static-backup-20261121t.tgz`. Published.
- 2026-11-21 — Catalog structure from the client (`Design/Categories.docx`): 7 sections — Компьютеры (AIO, Mini-PC, Для дома, Офисные,
  Дизайнерские, Игровые, Для разработчиков), Ноутбуки (Для дома, Офисные, Игровые, Сумки, Подставки и охладители, Зарядные устройства,
  Блоки питания, Аккумуляторы), Комплектующие, Периферия, Планшеты/смартфоны/гаджеты, Аксессуары, Сетевые устройства (last 5 unchanged).
  Servers removed. `CAT`/`HOT`/`BR` and top menu (`data-m=0..6`, laptop icon) updated in index/category/product, rest rebuilt by
  `build_shop.py`. Backup `led-static-backup-20261121u.tgz`. Published.
- 2026-11-21 — Home: quick-links row under the hero (`.qk`): Акции (orange, HOT), Серверы и сетевое оборудование (navy), Новинки (green) cards +
  stats card (20+ лет / 10 000+ / 0%, number + label). 4 columns; stats full width ≤1200px; one column on phones. Backup `led-static-backup-20261121v.tgz`. Published.
- 2026-11-21 — Home hero side: servers card replaced by a gaming card (`.promo.gm`, links to `/category.html`): dark purple neon gradient, scanlines, RGB
  strip at the bottom, falling neon lines, animated equalizer + "240 FPS"/"RTX 50 · 1 ms" HUD chips, pink gamepad icon. Animations off with reduced motion.
  Backup `led-static-backup-20261121w.tgz`. Published.
- 2026-11-21 — Home configurator block: the right side is now "Top ready builds" (`#topBuilds`) instead of the click-to-swap mini
  configurator. 3 builds (Office / Gaming / Ultra) as tabs that auto-rotate every 7 s (progress line on the tab, pauses on hover); each
  card has an animated glass PC tower (spinning RGB fans, colour per build), badge, 4 spec chips, games/work bars, price + old price +
  monthly, cart button (adds the build to the shared cart) and "Configure" → `/assembly.html` with the build's parts preloaded into
  `led-asm` (ids = assembly_page.html parts). Left buttons now link to `/assembly.html` and `/category.html`. HY/RU/EN.
  Backup `led-static-backup-20261121x.tgz`. Published.
- 2026-11-21 — Home gaming card (`.promo.gm`) redone as a retro game screen: synthwave striped sun, a neon perspective grid floor
  scrolling toward you, stars, scanlines, cyan HUD corner brackets (close in on hover), HUD row (LVL 99, HP/XP bars, live-flickering FPS
  `#gmFps`), bobbing gamepad icon, RGB-split title that glitches on hover, blinking ▶ "press start" link, pink crosshair that follows the
  mouse. Old eq/HUD chips/falling lines removed. Motion off with reduced motion. Backup `led-static-backup-20261121y.tgz`. Published.
- 2026-11-21 — Top menu: wrench and "Акции" removed; the 7 sections are compact tiles (38px tinted icon box above the name, 7 columns,
  4 on ≤1100px; CSS in `card_fx.html`). Hover-opened catalog menu now closes 250 ms after the mouse leaves the menu row / catalog button /
  popup (was the whole header). Backup `led-static-backup-20261121z.tgz`. Published.
- 2026-11-21 — Catalog popup: hover-opened popup now closes when the mouse leaves the visible panel (`.mega-in`), not the full-width `.mega`
  wrapper (empty sides kept it open). Mega links no longer slide on hover (pushed past the edge → horizontal scrollbar); `.mega-g` overflow-x
  hidden. Build fix: `<!--mega-fit-->` block is now stripped before re-adding (was duplicated 122× per page). Backups `led-static-backup-20261121za/zb.tgz`. Published.
- 2026-11-21 — Catalog popup: clicking a section on the left (`.mega-l` button) opens `/category.html` with a mouse; on touch screens a tap still just
  switches the section (no hover there). Backup `led-static-backup-20261121zc.tgz`. Published.
- 2026-11-21 — Catalog popup on phones (≤600px): heading stacks — title, then "All products →" on its own line (it overlapped the title and the arrow wrapped). Backup `led-static-backup-20261121zd.tgz`. Published.
- 2026-11-21 — Home configurator block: "Ready builds" button removed (only "Open configurator" left). Backup `led-static-backup-20261121ze.tgz`. Published.
- 2026-11-21 — Admin **Customers** (`/admin/customers`): 4 251 registered users from the old led.am MySQL dump
  (`Design/led_new.sql`, private, `*.sql` in .gitignore) with 2 457 orders / 4 069 lines (3 648 linked to Access products by code)
  and 787 favourites. List (search name/email/phone/company/tax code, type/status filters, sort by orders/spent), card with
  editable profile + company details, block/unblock with reason, set password, orders with items, favourites, edit history.
  Old MD5 passwords stored wrapped in bcrypt and upgraded on first login (`POST /api/shop/login`, for the future storefront).
  Import is re-runnable — **run it again when the site goes live** (README "Customers from the old led.am site").
  DB backup before import: `/root/led-db-backup-20261121-2002-pre-customers.dump`; dump copy `/root/led_new.sql.gz` (chmod 600).
- 2026-11-21 — Catalog = 6 sections per the client's list: "Планшеты, смартфоны, гаджеты" is no longer a section — Планшеты, Смартфоны,
  Гаджеты are now subcategories at the end of Периферия. Last section renamed "Сетевое оборудование" (Ցանցային սարքավորումներ / Network
  equipment). Top menu 6 tiles (`data-m=0..5`; grid 6 columns, 3 on ≤1100px). Backup `led-static-backup-20261121zf.tgz`. Published.
- 2026-11-21 — **Real customer accounts** (`backend/src/shop.ts`, `/api/shop/*`, site script `site-src/auth.html` on every page).
  Registration = phone (+374 mask) + location (region select) + password only; a phone already in `customers` (also old led.am users,
  matched by last 8 digits) → "log in or reset". Login by phone, e-mail or old login; old led.am passwords still work. Session = httpOnly
  cookie `led_s` (path `/api/shop`, 30 days), `token_version` logs out everywhere (password change/reset, "log out on all devices").
  Password reset: 6-digit code, 15 min, 5 tries — sent by e-mail (`SMTP_*` in `/opt/led-computers/.env`, **not set yet**) or SMS
  (`sendSms()` in `backend/src/mailer.ts`, no provider yet); `MAIL_DEV_LOG=1` (currently ON on the test stand) prints codes to
  `docker compose logs api` — remove it before go-live. Account page: real profile edit, addresses (`customers.addresses`), password,
  order history from `customer_orders` (old led.am orders now; re-import keeps customer edits via `edited_at`). `localStorage led-user/led-adr`
  are only a display cache. Rate limits in memory. Migration `ShopAccounts1764200000000` (`source`, `addresses`, `token_version`,
  `customer_reset_codes`). DB backup `/root/led-db-backup-20261121-2311-pre-shop-accounts.dump`, static `led-static-backup-20261121zg.tgz`. Published.
- 2026-11-21 — Admin **"Log in as customer"** (list row link + button on the customer card): `POST /api/admin/customers/:id/login-as`
  (admin role only, not for blocked customers) sets the site cookie `led_s` in the admin's browser for 2 h (ends with the browser,
  token has `imp` = admin e-mail) and opens `/account.html` in a new tab; the account shows a yellow "viewing as customer" banner
  with "Exit" (logs out, back to `/admin/customers`). Doesn't change the customer's last-login; not logged (since 2026-11-22).
  Backup `led-static-backup-20261121zh.tgz`. Deployed.
- 2026-11-22 — Admin product card (`/admin/products/:id`): rows «Цена прайса» (above «Цена»), «Диллерская цена 1» and «Диллерская цена 2» (below).
  Read from the Access mirror (`mirror_rows`, table `Товары`) in `GET /api/admin/products/:id` — no agent change. Admin only, **never in `/api/shop`**. Deployed.
- 2026-11-22 — "Log in as customer" is no longer written to `change_log` (owner's request); old `login_as` rows deleted (copy in
  `/root/led-changelog-login-as-20261122.csv`). Admin sidebar menu items have line icons (inline SVG, `.ni`). Deployed.
- 2026-11-22 — Admin "Products" menu item, the dashboard "Products" tile and the product card's back link open `/products?stock=in` (in-stock filter by default). Deployed.
- 2026-11-22 — Remaining 3 `login_as` rows removed from the log. Admin filters: "Show deleted" checkbox no longer stretches/wraps (`.check`). Deployed.
- 2026-11-22 — Admin customers list sorts by number of orders (most first) by default. Deployed.
- 2026-11-22 — Admin customers list shows only customers with orders by default ("with orders" checkbox on; unticked = `?orders=0`, all customers). Deployed.
- 2026-11-22 — Admin products list: columns «Цена прайса» and «Диллерская цена 1» after «Цена» (sortable; joined from `mirror_rows` `Товары`, admin only). Deployed.
- 2026-11-22 — Admin customers list default sort back to registration date, newest first (filter "with orders" still on by default). Deployed.
- 2026-11-22 — Admin customers list: "with orders" filter off by default again (all customers, newest registrations first; `?orders=1` = only with orders). Deployed.
- 2026-11-22 — Admin Access tables (`/tables/:name`): dates shown as `21.11.2026` (time only when not midnight); default sort = first key column, newest first. Deployed.
- 2026-11-22 — Admin products: currency shown as a symbol ($ € ₽ ֏) instead of the Access name («Доллары»), list and product card. Deployed.
- 2026-11-22 — Registration: location (Բնակավայր) field removed; `/api/shop/register` no longer requires `city`. Backup `led-static-backup-20261122a.tgz`. Published.
- 2026-11-22 — Auth forms: error box (`.au-err`) full width. Backup `led-static-backup-20261122b.tgz`. Published.
- 2026-11-22 — Admin product card: **AI photo finder** (`backend/src/photos.ts`, `admin/src/photos.tsx`, README "AI product photos").
  "Подобрать фото (AI)" collects candidates, Gemini vision scores exact-model match + photo quality and preselects the best; "Save" stores
  it in the `media` volume (`/api/media/products/<id>/<sha1>.ext`, first in `products.images`); make main / remove. Downloads go through
  an SSRF guard. `GEMINI_API_KEY` is in `/opt/led-computers/.env` (key from `access.txt`, now git-ignored). The key is **free tier**: Google
  Search grounding is not allowed, so web search needs `GOOGLE_CSE_KEY`+`GOOGLE_CSE_CX` or `BRAVE_SEARCH_KEY` (not set yet) or billing +
  `GEMINI_SEARCH=1`; until then paste a product-page/image link and AI picks from it. Server compose now has the `media` volume.
  Backups `/root/led-compose-backup-20261122-0125.yml`, `/root/led-env-backup-20261122-0125`. Deployed.
- 2026-11-22 — AI photos without a search key: Gemini now suggests product-page URLs from memory and the server tries them (`geminiGuess`).
  Tested on 16357 (Ugreen) and 14123 (TP-Link): **no usable page** — guessed URLs are often wrong (404), and Amazon/Newegg/Ugreen/RU shops block
  servers (401/403/429/503). Free Gemini key alone can't search reliably; real search needs `BRAVE_SEARCH_KEY` (Google CSE is closed to new
  customers) or Gemini billing + `GEMINI_SEARCH=1`. Pasting a link still works. Deployed.
- 2026-11-22 — AI photos switched to **OpenAI** (`OPENAI_API_KEY` in `/opt/led-computers/.env`, from `access.txt`; `OPENAI_MODEL` default
  gpt-5.4-mini). OpenAI web search finds product pages + direct official image URLs, OpenAI vision scores them (`rankOpenAI`); Gemini is only a
  fallback when no OpenAI key. Works without a pasted link: 16357 (Ugreen 70601) and 14123 (TP-Link UB500) both got a correct pick in ~11 s.
  Sites that block servers (ugreen.com, Amazon, RU marketplaces) are skipped, not bypassed. Server compose has the new env lines;
  backups `/root/led-env-backup-*`, `/root/led-compose-backup-*`. Deployed.
- 2026-11-22 — AI photos: switch `AI_PROVIDER=gemini|openai` (server `.env` now **gemini**; `OPENAI_API_KEY` kept, set `AI_PROVIDER=openai` to go back).
  `GEMINI_MODEL=gemini-2.5-flash` from access.txt is retired for this key (404) → falls through to gemini-3.8-flash / flash-latest.
  Gemini key is still free tier (Google Search → 429), so without a pasted link it only guesses pages (16357: no correct photo);
  with a pasted link it works (TP-Link UB500: match 100 / quality 95, 16 s). Deployed.
- 2026-11-22 — AI photos **mixed mode**: `AI_SEARCH=openai` (OpenAI web search finds pages/images) + `AI_PROVIDER=gemini` (Gemini judges the
  photos). Both keys in server `.env`. OpenAI results vary per run, so a second, differently worded search runs when the first gives < 3
  usable images; logo/icon/banner URLs are skipped. Test: 16357 ×3 and 14123 ×1 — all 4 picked a correct white-background photo
  (match 100, quality 95–100), 18–30 s. Backups `/root/led-env-backup-*`, `/root/led-compose-backup-*`. Deployed.
- 2026-11-22 — Admin **"Site categories"** (`/admin/site-categories`, `admin/src/site-categories.tsx`, `backend/src/site-categories.ts`): the
  storefront catalog tree in the DB (`site_categories`: section → group → item, max 3 levels, RU/HY/EN names, icon + promo line for sections,
  order, visible, slug, linked Access categories `access_category_ids` for the future product feed). Seeded from the site's `CAT` (index.html)
  — 6 sections, 173 rows. Tree with search, ↑/↓ reorder, hide/show, add child, edit, move to another parent, delete (with children); every
  change in `change_log` (entity `site_category`). Public `GET /api/shop/categories` (visible tree, cache 60 s). **The site's "Catalog" popup
  and top menu now come from it** on every page (`site-src/site_cats.html`, cache `localStorage led-cats`, built-in `CAT` = fallback); page
  scripts expose `window.LEDMega` for it, top-menu hover is delegated (menu re-renders). Category/product popups now list the same groups as
  home. **Edit the catalog in the admin, not in `CAT`.** Not yet driven by it: the category page's left tree (`TREE`) and search's demo index.
  build_shop.py no longer piles up blank lines (pages had ~900). DB backup `/root/led-db-backup-20261122-1218-pre-site-categories.dump`,
  static `led-static-backup-20261122c.tgz`. Deployed + published.
- 2026-11-22 — Category page left tree (`#tree`) now comes from the admin "Site categories" too: section = header, group = link, its
  subcategories nested under the selected group; `?c=section/group[/sub]` (slugs) selects, the URL follows clicks; top-menu tiles link to
  `/category.html?c=<section>`; breadcrumb + page title follow. site_cats.html sets `window.LEDCatsTree` and fires `led:cats`; built-in
  `TREE` = fallback. Filter panel: demo filter set guessed from names (laptops/bags/chargers/PC/gaming/AIO/Mini-PC), brand only elsewhere.
  Counts in the tree = `k` from `/api/shop/categories` (products in linked Access categories), shown only when linked. Known old glitch: a
  raw "price" chip in the category toolbar (`.chips`), not from this change. Backups `led-db-backup-20261122-1227-pre-cat-tree.dump`,
  `led-static-backup-20261122d.tgz`. Deployed + published.
- 2026-11-22 — **Category icons editable in the admin** ("Site categories" → section → Icon "Change…"): picker with previews of the site's
  33 built-in icons (`site_icons.builtin`, read-only, = the static sprite) and **added icons**: upload `.svg` or paste SVG code, options
  "filled" / "single colour" (currentColor → follows site colours + hover), live preview made by the server; rename/replace drawing, delete
  only when no category uses it (`backend/src/site-icons.ts`, `admin/src/site-icons.tsx`, migration `SiteIcons1764400000000`). Uploaded SVG
  is **rebuilt from a whitelist** (shapes + paint attributes only; scripts/styles/links/images/gradients dropped) — never store raw SVG.
  `/api/shop/categories` sends each section's icon as `g: [viewBox, svg]`; site_cats.html adds missing `<symbol>`s to `#ledIcons`.
  Icon keys of added icons start with `ci-`. Changes logged (`site_icon`). Backups `led-db-backup-20261122-1237-pre-site-icons.dump`,
  `led-static-backup-20261122e.tgz`. Deployed + published.
- 2026-11-22 — Catalog popup: the top-menu tile of the section shown in the popup is active (hovering/clicking a `.mega-l` button moves it; closing the popup clears it). MutationObserver in `card_fx.html`, all pages. Backup `led-static-backup-20261122f.tgz`. Published.
- 2026-11-23 — **Products → site categories** (admin "Привязка товаров" `/admin/product-categories`, README "Products → site
  categories"). Order: manual (product card / bulk) > name rules of each site category (`site_categories.match_rules`: starts
  with / contains / not, `/regex/`; edited in "Категории сайта" with a "Проверить" preview; + linked Access categories) > AI
  (only in-stock products without an exact subcategory; ≥ 90 % applied and marked AI, lower → review list; auto every 30 min,
  Gemini per `AI_PROVIDER`, `AI_CATEGORIES=off` / `AI_CATEGORIES_AUTO=0` to stop). Starting rules from real names
  (`category-rules-seed.ts`): 1 092 of 1 149 in-stock products get an exact subcategory by rules alone. Access categories are
  only a hint (often wrong). Products list has a "Категория сайта" column + filter; `/api/shop/categories` `k` = in-stock products
  in the category or below. Tables `product_site_categories`, `product_ai_categories` (migration `ProductSiteCategories1764500000000`).
  **The site tree has no "Сокет 1851"** (Core Ultra CPUs/boards stay in the group) — add it in the admin if wanted.
  After the first AI run on production: 1 115 of 1 149 in stock exact, 15 group only, 19 none (batteries, camera bags…), 10 AI
  suggestions to review. DB backup `/root/led-db-backup-20261123-0229-pre-product-categories.dump`, compose `led-compose-backup-20261123-0229.yml`. Deployed.
- 2026-11-23 — Docs: README "Products → site categories" now says who decides (the server; Claude only wrote the starting rules once),
  what the AI is sent (names, brands, Access category names; never prices/customers), that it may answer only with a listed category,
  the admin tags (вручную / правило / AI 95%), and limits (300 per run, 40 per request). PROJECT_PLAN data-ownership table: site
  catalog + placement owned by the website. New rule above on AI placement.
- 2026-11-23 — **AI photos reworked** (`backend/src/photos.ts`, `admin/src/photos.tsx`, README "AI product photos"). Brand/model/codes read
  from the product name (`identify()`, `BRANDS` list — the Access brand column is empty; add new brands there). **Open Icecat** first
  (official high-res photos, free for TP-Link, Gigabyte, ASUS, Lenovo, Lanberg…; ~0.1 s); web search (2 OpenAI searches in parallel)
  only if Icecat gives < 3. sharp (new backend dependency) checks size ≥ 300 px, banner shape, logo URLs, drops the same picture in two
  sizes, sends 512 px thumbnails to the AI. **Photos are rated by OpenAI first** (`AI_RANK`, ~4 s; the free Gemini key had run out of
  daily quota and took 30–50 s), Gemini as fallback; rating = match / quality / kind (product, box, infographic, lifestyle, logo).
  Server picks the main photo (match + quality + resolution + white background); Icecat and brand-site photos count as exact matches.
  Admin: select several photos (★ = main, numbers = gallery order), "+ gallery photos" button. **Saved photos are cleaned**: white
  border trimmed, product centred on a white square, max 1200 px, WebP. Test on 8 products: 5–42 s per search (was 50–150 s, 2 of 8
  failed with "Gemini busy"); hard cases: Intel tray CPUs (only logos found — paste a link). DB backup `/root/led-db-backup-20261123-1648-pre-photos2.dump`. Deployed.
- 2026-11-23 — Server `.env`: `AI_CATEGORIES=openai` — product → site-category AI now uses OpenAI (the free Gemini key ran out of daily quota). Photos already rate with OpenAI first. Backup `/root/led-env-backup-20261123-*`.
- 2026-11-23 — **Batch AI photos** (admin "Фото товаров (AI)" `/admin/photo-batch`, `backend/src/photo-batch.ts`, table `product_photo_jobs`, migration `PhotoJobs1764600000000`). Start for N in-stock products without photos (newest first, max 300); one background worker; clear cases (Icecat / brand-site photo, match ≥ 95, quality ≥ 80) saved by themselves + up to 3 gallery photos, with "Undo"; the rest "на проверку" (same picker as the product card, retry with a link, skip). First test, 10 products, 4 min: 6 saved by themselves (5 video cards from Icecat, Ugreen adapter from its official site — all checked, correct and clean), 4 to review (2 case panels, Lenovo V15 and Logitech K250 found only on shop sites). DB backup `/root/led-db-backup-20261123-1735-pre-photo-jobs.dump`. Deployed.
- 2026-11-23 — Photo batch run of 20: 13 saved by themselves, 14 to review, then **OpenAI credit ran out** ("You have no credits remaining"). Worker now waits 60 s and retries twice on an AI rate limit; on "no credits" it **pauses the queue** (product back to queued, red line on the page) until Start / Search again. Gemini free quota was also used up that day. 4 laptops (16707, 16712, 16713, 16714) are "ошибка" — press "Искать снова" after topping up OpenAI.
- 2026-11-25 — **Storefront plan agreed**: Next.js 16 + React 19 SSR (`web/`, `led-web`, port 5200) + NestJS/TypeORM API;
  decisions and 11 steps in docs/PROJECT_PLAN.md section 11. **Step 1 done**: public product API (`backend/src/storefront.ts`):
  `GET /api/shop/products?cat=laptops/home&q=&brand=&min=&max=&stock=in|all&sort=default|cheap|expensive|new|name&page=&limit=`
  (facets: brands, price range, stock counts; category path + children), `/api/shop/products/by-ids?codes=` (cart re-check, `gone`),
  `/api/shop/products/<slug>-<code>` (detail, breadcrumb = deepest site category, 12 similar). Prices ֏ = Access price × latest
  `Курсы` rate, rounded to 100 (USD 365). Brand from the name (`identify()`). No `raw`/cost fields. Rollback image id in
  `/root/led-api-image-before-storefront-*.txt`. Deployed.
- 2026-11-25 — Owner: **the site uses in-stock products only for now** (catalog, search, product pages — out of stock → 404, cart re-check
  marks them gone). Which out-of-stock items stay orderable (old vs popular) is an open client question: docs/PROJECT_PLAN.md section 11
  "Open questions". `stock=all` removed from `/api/shop/products`. Deployed.
- 2026-11-25 — **AI photo search off** (`AI_PHOTOS=off` in server `.env` + compose): the owner doesn't want our own OpenAI/Gemini tokens
  spent on photos; the client will give its own API key (then set `OPENAI_API_KEY`, remove `AI_PHOTOS=off`, `docker compose up -d api`).
  Single search and batch answer 503 "AI photo search is off"; queued jobs wait. **Default product images** for products without a photo:
  `Design/site/img/placeholder/<section>.svg` (6 catalog sections + `default`; site style: blue dot grid, section icon on a white tile,
  LED lights, wordmark, no text → all languages), made by `Design/site-src/make_placeholders.py`; product cards from `/api/shop/products`
  now carry `section`. Live at `/img/placeholder/*.svg`. Backups `led-compose-backup-20261125-*`, `led-env-backup-20261125-*`,
  `led-static-backup-20261125a.tgz`. Deployed.
- 2026-11-25 — AI product → site-category placement also off (`AI_CATEGORIES=off` in server `.env`): no own AI tokens at all now;
  new products are placed by the name rules and by hand. Turn back on with the client's key.
- 2026-11-25 — **Storefront step 3 done: Next.js base live** (`web/`, container `led-web` on 127.0.0.1:5200, image built by CI
  `ghcr.io/narekyeghishyan/led-web`). URLs: Armenian without prefix (`/catalog`), `/ru/catalog`, `/en/catalog`; typed `/hy/...` → 301
  (`web/src/proxy.ts` rewrites to `/hy` internally with marker header `x-led-lang-rewrite`, which nginx blanks). Layout = template chrome
  in React (TopBar, Header with catalog popup from `/api/shop/categories` + 3 in-stock products and top brands per section from
  `/api/shop/products`, top menu, Footer, contact button, background/footer canvases, hover effects), self-hosted Inter + Noto Sans
  Armenian (next/font). Design comes from `Design/site/category.html` via `python web/scripts/import_design.py` → `web/src/styles/site.css`
  (generated, don't edit) + `icon-symbols.ts` + `public/img`; Next-only CSS in `web/src/styles/app.css`. First page `/catalog` (sections +
  groups with live counts), localized 404. Pages cached 60 s (fetch tags `categories`/`products`; refresh trigger from NestJS after a
  sync = step 4). nginx: `/_next/` and `^/(hy/|ru/|en/)?(catalog|p)(/|$)` → 5200, rest unchanged (copy in `deploy/`).
  Deploy web: `cd /opt/led-computers && docker compose pull web && docker compose up -d web`. Backups `led-compose-backup-20261125-0214.yml`,
  `led.creativeweb.am.conf.bak-20261125-0214`. Static pages still link to `/category.html` until step 4.
- 2026-11-25 — **Storefront step 4 done: category pages live.** URL scheme (owner): categories `/<section>/<group>/<item>` (no prefix),
  products `/product/<slug>-<code>`, `/ru` `/en` prefixes, `/catalog` = overview page. Category page (`web/src/app/[lang]/[...slug]`):
  tree, brand + price filters with counts, chips, sort, grid/list, pages, phone drawer, cards (cart/♡/compare into the shared localStorage
  store); canonical clean URL (+`?page=N`), filtered = noindex,follow, BreadcrumbList/ItemList JSON-LD, hreflang. **Old led.am indexing
  kept:** `/api/shop/resolve` + `web/src/proxy.ts` 301 every old URL — product `…_<Access code>.html` → `/product/…` (sold out → its
  category), 353 old categories → mapped site category (table `url_redirects`, source `old-led`, made by `tools/old-led-urls/`; rerun at
  go-live), old info/help/user pages → new pages, `/am|/ru|/en` kept. Category renamed/moved/deleted in the admin → automatic 301
  (`url_redirects` source `slug`); reserved words can't be section slugs (`RESERVED_ROOT`). Cache refresh: API → `web:3000/internal/revalidate`
  (secret `REVALIDATE_SECRET` in .env) after product syncs, Курсы, catalog edits; `/internal/` 404 from outside. `/ru`, `/en` home = temporary
  307 to static home until step 7. No build-time prerender (build must not need the API). Product pages (`/product/…`) = step 5 (404 now).
  DB backup `/root/led-db-backup-20261125-0246-pre-url-redirects.dump`, compose/env/nginx backups `*-20261125-0246`. Deployed.
- 2026-11-25 — Category cards: the hover panel (`.more-info`) was empty — now lists brand, up to 5 specs read from the name's brackets with
  labels (screen / processor / memory / storage / graphics / OS / socket, `specRows()` in `web/src/components/ProductCard.tsx`, HY/RU/EN) and
  the code, like the template. Real per-product specs come with plan step 2. Deployed.
- 2026-11-25 — **Storefront step 5 done: product page live** (`web/src/app/[lang]/product/[slug]`, `/product/<slug>-<code>`, `/ru`, `/en`).
  Gallery (thumbs, ‹ ›, swipe, lightbox), brand, name, code, 4 key specs, buy box (֏ price, stock, qty, cart, "order by phone",
  wishlist/compare, phone sticky bar), perks, spec table (from the name + part number + code), description (`web_description`), delivery
  card, up to 10 similar products. Wrong slug with a valid code → permanent redirect to the canonical slug; sold out/unknown →
  `/api/shop/resolve` (category) or 404; old led.am `…/products/category/<name>_<code>.html` → 301 here. Product + BreadcrumbList JSON-LD,
  canonical, hreflang, OG image. No reviews/options/bundles/fake data. 1-click form waits for orders (step 10). Styles: `web/src/styles/product.css`
  (generated from product.html by `import_design.py`). Deployed.
- 2026-11-25 — **Storefront step 2 done: specs and filters.** `backend/src/specs.ts` reads specs from the Access name (CPU, model, socket,
  chipset, screen, resolution, panel, Hz, touch, RAM, storage, capacity, DDR, MHz, form factor, interface, rpm, graphics, OS, PSU W / 80+,
  UPS VA, switch ports / speed / PoE, Wi-Fi, wireless, DPI, cable length, case PSU / window, colour). No AI, no outside service, cached
  in memory. **Add new name patterns / keys there** (labels HY/RU/EN live in `SPECS`, the site has no copy). `/api/shop/products`:
  `?<key>=v1,v2` filters (OR inside a key, AND between), `facets.specs` = keys on ≥ 30 % of the category's products with ≥ 2 values
  (`noFilter` keys like cpu_model only on the product page); cards carry 5 specs (hover panel); product detail carries all specs + group.
  Site: spec filter groups (first 8 values + "More", zero counts disabled), chips, URL keys sorted, filtered = noindex; product page spec
  table grouped (General / Processor / Display / Memory / Graphics / Connectivity / Power / Body), key tiles from specs, unparsed name parts
  in one "Feature" row. Rollback: `/root/led-api-image-before-specs-*.txt`. Deployed.
- 2026-11-25 — **Storefront step 6 done: search, store re-check, account favourites.**
  Search (`backend/src/search.ts`, in memory, no DB extension): every word must match the name, brand or the product's category
  names in RU/HY/EN (so "նոութբուք"/"laptop" work), synonyms (`SYN`: мышка/mouse/մկնիկ…), typo correction to the nearest index or
  synonym word (lenvo → lenovo, monitr → monitor; returned as `fix`), Access code search, relevance sort. `/api/shop/products?q=` uses it
  (+ `facets.cats`), `/api/shop/suggest?q=` feeds the header dropdown. Site: `/search?q=` page (Next.js, category chips, filters, sort,
  pages, noindex; old led.am `/search?term=` → here), header `SearchBox` (live dropdown, recent searches `led-recent`, ↑/↓/Enter/Esc).
  Static templates' header search now also uses `/api/shop/suggest` + `/search` (static `/search.html` no longer linked).
  `StoreSync` (every Next.js page, once): cart / favourites / compare re-checked via `/api/shop/products/by-ids` — price, name, photo,
  URL updated; sold-out/hidden removed with a message; template demo items dropped. Favourites of logged-in customers sync both ways
  with `/api/shop/me/wishlist` (GET, POST {add, remove}; table `customer_wishlist`, migration `Wishlist1764800000000`, 386 old led.am
  favourites of 127 customers copied in; admin "view as customer" can't change it). Static cart/favourites pages don't re-check by
  themselves yet (step 7 moves them to Next.js). DB backup `/root/led-db-backup-20261125-1413-pre-wishlist.dump`, static
  `led-static-backup-20261125b.tgz`, API rollback id `/root/led-api-image-before-search-*.txt`. Deployed + published.
- 2026-11-25 — Product page fix: the sticky buy bar is rendered into `<body>` (portal) — inside the sticky buy box its z-index
  only counted within that box and the similar-products cards were painted over it; call button moves above the bar.
- 2026-11-25 — **Step 7 started: cart, favourites, compare live in Next.js** (`/cart`, `/favorites`, `/compare`, + `/ru`, `/en`;
  `web/src/components/shop/ShopPages.tsx`, styles `web/src/styles/shop.css` + `sp-*` icons imported from cart.html by
  `import_design.py`). Live store with undo on remove; compare rows = real specs (`/api/shop/products/by-ids?full=1`), grouped,
  cheapest marked. No demo numbers: delivery shown without a price (open client question 2 in PROJECT_PLAN), no promo code,
  no instalment maths; checkout still opens static `/checkout.html` (moves with orders, step 10), "order by phone" dials the store.
  All links go to the new pages: Next.js components and the static templates (`shop_shared.html`: `S.URL` getters + `NX()`
  link fixer adds /ru|/en from `led-lang`); template demo cart seed removed. nginx: `/cart.html`, `/favorites.html`,
  `/compare.html`, `/search.html` → 301 to the new page (`?lang=ru|en` → prefix); old led.am `/products/cart|compare` → new pages.
  Backups: nginx `/root/led.creativeweb.am.conf.bak-20261125-*`, static `led-static-backup-20261125c.tgz`. Deployed + published.
- 2026-11-25 — **Step 7: home page live in Next.js** (`web/src/app/[lang]/page.tsx`, `/`, `/ru`, `/en`). Template layout and look;
  CSS `web/src/styles/home.css` = only the index.html rules that site.css lacks (rule-by-rule diff in `import_design.py`);
  decorations (gaming art, configurator chain, quick-link icons) + 12 brand logos generated into `web/src/components/home/art.ts`.
  Real data only: slider = one in-stock product with a photo per section (6 s autoplay, pause, arrows, swipe, tilt); quick links =
  gaming PCs (`/computers/gaming`), network equipment (top 3 brands), New; stats = in-stock products / brands / categories;
  "Best offers" tabs = New + each section; brands = most products in stock (logo or text tile) → `/search?q=<brand>`.
  Removed demo parts: discounts, old prices, monthly payments, "top builds", instalment calculator, "10 000+ products".
  Configurator links still go to static `/assembly.html`. Old `/?lang=ru|en` → 301 `/ru|/en` (proxy.ts); nginx `/` → Next.js,
  `/index.html` → `/`. Static templates link home with the language prefix (`NX()` in shop_shared.html). Backups: nginx
  `/root/led.creativeweb.am.conf.bak-20261125-*`, static `led-static-backup-20261125d.tgz`. Deployed + published.
- 2026-11-25 — **Step 7: account pages live in Next.js**: `/login`, `/registration`, `/forgot-password`, `/account` (+ `/ru`, `/en`).
  Reusable info-page frame `web/src/components/info/InfoPage.tsx` (breadcrumb, side menu, call box, hero) — the info pages
  (about, delivery…) move into it next. Template content blocks (`Design/site-src/*_content*.html`) are imported by
  `import_design.py` into `web/src/content/info.json` (+ `styles/info.css`); **edit the content in site-src and rerun the
  importer**. `web/src/lib/pages.ts` = which pages moved (NEXT map) + link fixing. Forms: `InfoForms.tsx` (template validation,
  `/api/shop` login / register / 3-step reset); account = `Account.tsx` (React port: overview, orders, profile, addresses,
  password, log out everywhere, admin "view as customer" banner); `lib/auth.ts` (API, error texts, `led-user` cache);
  `PhoneMask.tsx` on every page. Header account link → `/account` or `/login`. Static templates link to the new pages
  (`NX_HTML` in shop_shared.html, auth.html header link); nginx 301 `login|registration|forgot-password|account.html`; old
  led.am `/users/login|registration|forgot|profile` → new pages. Checked live: wrong login shows the API error. Backups:
  nginx `/root/led.creativeweb.am.conf.bak-20261125-*`, static `led-static-backup-20261125e.tgz`. Deployed + published.
- 2026-11-25 — Home instalment card: template look restored — text full width of the card, grey facts box (15 min / in store / up to 36 months, no prices) under the button, as in the template's narrow layout. Deployed.
- 2026-11-25 — **Step 7: info pages live in Next.js**: `/credit`, `/about`, `/how-to-buy`, `/how-to-order`, `/how-to-pay`, `/delivery`, `/warranty`, `/exchange`, `/contacts` (+ `/ru`, `/en`, indexable), same InfoPage frame + content/info.json. Top bar, footer, home and the static templates (`P` in info_shared.html, `NX_HTML`) link to them; nginx 301 their `.html`; old led.am help/about/contacts/credit_sale → new pages. Contacts form opens the visitor's mail app (led@led.am / service@led.am) — no server inbox yet. Track order stays static until orders (step 10). Home instalment block back to the template: full width, price of a real in-stock product, term slider 3–36, monthly = template formula (1.2 %/month, to confirm with the client). Backups `led-static-backup-20261125f.tgz`, nginx `.bak-20261125-info`. Deployed + published.
- 2026-11-25 — Home "Top ready builds" panel back (template look: tabs Office / Gaming / Ultra auto-rotating, animated PC, 4 spec chips) but **from real in-stock parts** (`web/src/lib/builds.ts`: LGA1700 CPU + board with matching DDR + RAM + M.2 SSD + cooler + PSU + case + GPU, picked by name rules; tier hidden if a part is missing). Price = sum of real prices, "Parts (8)" list links each product, cart adds all parts. No FPS bars / old prices / "#1 seller" (no data). `.tb` CSS now imported into home.css. Deployed.
- 2026-11-25 — **Step 7: brand pages live in Next.js**: `/brands` (all brands with in-stock products, A–Z letters + find box, logo or word mark, counts) and `/brand/<slug>` (hero: logo, name, in-stock count, categories, country/founded for known makers from `web/src/lib/brands.ts`; category chips, filters, sort, cards, other brands; unknown slug → 404; filtered = noindex). Dropped template claims "official partner", warranty months, service-centre line. API: `facets.cats` now also for `?brand=`. Home brand tiles, product page brand chip and the static search dropdown link to the brand page; nginx `/brand.html?b=x` → 301 `/brand/x`. Backups `led-static-backup-20261125g.tgz`, nginx `.bak-20261125-brand`. Deployed + published.
- 2026-11-25 — Product page: "add to cart" label on one line (Armenian label wrapped). **Step 7: configurator live in Next.js** (`/assembly`, + `/ru`, `/en`): template look (`styles/assembly.css` generated from `site-src/assembly_page.html`), 16 rows filled with **real in-stock products** of their site categories (`web/src/lib/assembly.ts`), checks: CPU socket ↔ board, DDR type ↔ board, PSU watts vs recommended (rule-of-thumb power estimate by CPU/GPU class). Saved in `led-asm` as `{row:{code,q}}`; home "Top builds" → Configure preloads that build. Cart adds every part with qty. Dropped: demo parts, "cash price −3 %". API `MAX_LIMIT` 60 → 100. nginx `assembly.html` → 301; old led.am `/assembly` → `/assembly`. Backups `led-static-backup-20261125h.tgz`, nginx `.bak-20261125-asm`. Deployed + published.
- 2026-11-25 — **Step 8 started: product web fields in the admin** (product card → "Данные сайта", `admin/src/product-web.tsx`, `PATCH /api/admin/products/:id/web` in `backend/src/product-web.ts`): show on site, URL slug, old price ֏ (crossed out + −% badge on cards and the product page, only when above the current price), description / SEO title / SEO description in HY·RU·EN (site falls back hy → ru → en), spec corrections over the name parser (value replaces, "hide" removes; applied in filters, cards, product page, compare — `backend/src/spec-edits.ts`). Access data untouched; every save in change_log (`product_web`) + storefront refresh. Migration `ProductWeb1764900000000` (`products.web`, `old_price`, `spec_edit`). Tested on the server via the admin API on product 17714 (old price, RU text, EN title shown in /api/shop; bad slug 400; no token 401), then restored — 2 test rows by `step8-test@claude` in the journal. DB backup `/root/led-db-backup-20261125-1643-pre-product-web.dump`. Deployed.
- 2026-11-25 — Product page: photo lightbox rendered into `<body>` (opened under the sticky header / buy box), page scroll locked while open. **Step 8 part 2: home page settings** — admin "Главная страница" (`/admin/home`, `admin/src/home-blocks.tsx`; `backend/src/site-blocks.ts`, table `site_blocks`, migration `SiteBlocks1765000000000`): slider automatic or hand-picked in-stock products by Access code (+ label HY/RU/EN), quick-link cards automatic or up to 3 own (colour, title/subtitle HY/RU/EN, link — only `/`, `https://`, `#`), "Best offers" tabs and order, show/hide 10 home blocks. Public `GET /api/shop/blocks/home`; saves logged (`site_block`) and refresh the site at once (fetch tag `blocks`). Tested live via the admin API (manual slides, own card, hidden blocks, bad link 400), then restored to automatic. DB backup `/root/led-db-backup-20261125-1651-pre-site-blocks.dump`. Deployed.
- 2026-11-25 — **Step 8 part 3: per-category filters** — admin "Категории сайта" → category form → "Фильтры на странице категории" (`admin/src/category-filters.tsx`): Automatic (storefront rule: spec on ≥ 30 % of in-stock products, ≥ 2 values; the form lists what it shows now) or Own list (ticked spec keys in ↑↓ order, shown whenever they have a value, `noFilter` keys like CPU model allowed). Subcategories without their own list use the nearest parent's. Brand + price always shown. `site_categories.filter_keys text[]` (migration `CategoryFilters1765100000000`), `GET /api/admin/site-categories/:id/filter-keys` (spec counts per category); storefront `specFacets(…, keys)`. Change shows on the site within ~60 s (API category-tree cache). Tested live on "Ноутбуки" (own list ram/screen/cpu_model → section + "Для дома" show exactly those; unknown key dropped), restored to automatic. Note: automatic shows only "Цвет" on the whole Ноутбуки section (bags/chargers dilute the 30 % rule) — a good first candidate for an own list. DB backup `/root/led-db-backup-20261125-1658-pre-category-filters.dump`. Deployed.
- 2026-11-25 — **Step 8 part 4 (step 8 done): info page texts in the admin** — "Страницы сайта" (`/admin/pages`, `admin/src/info-pages.tsx`): 9 pages (instalments, about, how to buy/order/pay, delivery, warranty, exchange, contacts) × HY/RU/EN: browser title, heading, lead, body HTML; starts from the template text (`GET /info-defaults.json`, web route), only changed fields saved (`site_blocks` key `info`), "as template" resets a field, sandboxed preview. Server cleans HTML by whitelist (`backend/src/html-clean.ts`: formatting tags only, no scripts / on* / javascript: links / forms; iframes only Google Maps); the contact form stays as `[[form]]`. Site: `InfoPage` merges edits over the template (`block()` now async). Tested live (RU about heading/text shown, script/onclick/javascript: link and a non-Google iframe removed, contact form kept, HY untouched), then restored. No DB change. Deployed.
- 2026-11-25 — **Step 9 done (SEO + move from led.am), test site still closed to search engines.** `/sitemap.xml` (Next route, data `GET /api/shop/sitemap`): home, catalog, brands, configurator, info pages, every visible category with in-stock products, every brand and in-stock product × hy/ru/en with hreflang alternates + x-default (3 984 URLs now). `/robots.txt` (Next route, nginx routes both to Next): `SITE_INDEX`≠1 → `Disallow: /` (now); `SITE_INDEX=1` → allow shop, disallow api/admin/search/cart/account/login…/`?sort=`, + Sitemap line. **Go-live switch (step 11): set `SITE_INDEX=1` for the web service, remove nginx `X-Robots-Tag`, delete the static `/var/www/led.creativeweb.am/robots.txt`.** Audit (all page types × 3 languages): canonical, hreflang, title, description, one H1, JSON-LD (ComputerStore / BreadcrumbList+ItemList / Product+Offer) OK; fixed `/catalog` (no H1/description, was nofollow) and `/assembly` (no description). 404s: status 404 + noindex, localized page in the browser (raw HTML is Next's client shell — fine for 404); layout now falls back to hy instead of notFound(). Old led.am test on the live stand: all 353 old category URLs (/am) + 40 ru/en + 40 in-stock and 40 sold-out product URLs + info/user/cart pages → one 301 to a 200 page, no chains. Caching: static 7–30 d, product photos immutable 30 d, API 60 s, pages br/gzip, home TTFB ~0.6 s. Backup nginx `.bak-20261125-seo`. Deployed.
- 2026-11-25 — "Best offers" on home: title on one line, tabs on their own row, one line each, sideways scroll (also on phones). Deployed.
- 2026-11-25 — **Step 10 done: real orders.** `backend/src/orders.ts`: `POST /api/shop/orders` (checkout / 1-click; guests allowed,
  linked to the customer when logged in, not when an admin "views as"; every line re-priced and stock-checked from the DB, in-stock only,
  sold out → 400 `gone`; 10 orders/hour per IP), `GET /api/shop/orders/track?n=&phone=` (phone must match; no name/address returned),
  `/api/admin/orders` (list with status counts and search, card, status change with note, staff note; `change_log` entity `order`).
  Orders live in `customer_orders` (`source='site'`, number `LED-105001…` from a sequence, statuses new → confirmed → shipped → done |
  cancelled, history in `customer_order_events`); migration `SiteOrders1765200000000` (customer_id now nullable). Staff alert e-mail to
  `ORDER_NOTIFY_EMAIL` (comma list, **not set**, needs SMTP too); customer gets a confirmation e-mail if they gave one. Admin **"Заказы"**
  (`/admin/orders`, auto-refresh 60 s). Site: `/checkout` (template look, prefill from the account, saved addresses, courier day/slot,
  company + TIN, cash / card on receipt / instalments / bank for companies), 1-click modal (product page button, cart button; mounted in the
  layout, `openOneClick()`), `/track-order` (number + phone, `led-my-orders` keeps the visitor's last 10), account lists site orders with a
  tracking link. Not shown (open client questions / no gateway): delivery fees ("the manager confirms"), instalment maths, online payment,
  promo code. CSS `web/src/styles/orders.css` (copied once from track_content/oneclick templates). nginx: `checkout.html`, `track-order.html`
  → 301. Tested live (checkout + 1-click created, sold-out / bad phone / missing address refused, tracking with wrong phone 404, admin status
  change shows in tracking, no token 401), test orders deleted (numbers 105001–2 used). DB backup `/root/led-db-backup-20261125-1929-pre-orders.dump`,
  nginx `.bak-20261125-1929-orders`, static `led-static-backup-20261125i.tgz`. Deployed + published.
- 2026-11-25 — **Full test of the test site before go-live** (step 11 itself postponed by the owner): all 3 984 sitemap URLs 200 with title,
  one H1, own canonical, no error pages (median 0.36 s, max 1.07 s); 163 other internal links/images OK (only Cloudflare's
  `/cdn-cgi/l/email-protection`, handled by Cloudflare). Real Chrome: 29 page types × HY/RU/EN × desktop 1366 / phone 390 — no JS errors,
  no failed requests, no broken images, no sideways overflow. Flows: add to cart → cart → checkout (errors, terms) → order → tracking
  (wrong phone = not found) → 1-click from the product page → search dropdown. Fix: phone mask no longer blocks the order forms' own
  check (`data-own-check`), so an empty checkout marks every missing field. Test orders LED-105003…105005 deleted. Deployed.
- 2026-11-25 — Admin "Страницы сайта": **block constructor** instead of raw HTML (`admin/src/page-builder.tsx`). The body is still stored as
  HTML (same `site_blocks` 'info', same server cleaning, no site change); the admin parses it into the site's blocks — numbers row,
  card (icon + heading + paragraphs / subheadings / checklist (✓ or ✗) / steps / icon tiles / icon items / table / labels), two cards
  side by side, note (yellow / blue) — and writes the same markup back (round-trip checked: all 9 pages × 3 languages identical).
  Visual text editor (bold, italic, link), icon picker from the site sprite, ↑↓ / duplicate / delete, "+ add block", copy blocks from
  another language, preview with the site's real CSS and icons. Unknown parts (contacts cards, map, contact form) stay fixed blocks;
  "HTML (для специалиста)" mode kept. Admin orders status tabs: text colour fixed. Deployed.
- 2026-11-25 — `/sitemap.xml` in the plain format: each URL = `<url><loc>…</loc><lastmod>2026-11-25T15:21:03+00:00</lastmod></url>` on its own lines (products: their update time; other pages: newest product update). hreflang alternates removed from the sitemap (they stay in every page head). 3 984 URLs. Deployed.
- 2026-11-25 — Contacts page: WhatsApp / Viber pills now have their icons and brand colours (green / purple, lift on hover). Deployed.
- 2026-11-25 — Admin "Заказы": tab "Старые заказы led.am" (`?src=legacy`) lists the 2 457 imported old orders (number `led.am #<id>`, statuses Получен / В обработке / Выполнен, search, card with items); read-only — PATCH refuses them. Deployed.
- 2026-11-26 — Home slider: the front product photo opens the product reliably (click handled on `.sl-stage`: the 3D tilt moved the card between press and release, so clicks after moving the mouse were lost). Deployed.
- 2026-11-26 — Home slider: side photos also open their product (before: brought it to the front). Deployed.
- 2026-11-26 — **Product photos picked by Claude Code by hand** (no OpenAI/Gemini tokens): 240 in-stock products without photos checked,
  newest first, via Open Icecat (free; tried name codes, barcode, barcode with a leading "9" — Access has ASUS GPU codes without it);
  every candidate viewed before saving through `POST /api/admin/products/:id/images` (normal cleaning to 1200 px WebP).
  Then the rest: all 1 136 in-stock products without photos checked, 418 got photos (718 left: no Icecat data) (1–4 each, ads/lifestyle pictures skipped). Icecat has nothing for Orico, CoolMate, XYZ, Lightwave, Ugreen (mostly), WD, Toshiba, Sven,
  Thermaltake, Crucial, tray CPUs — those need a browser (brand sites block the server). Access names to check: Thermaltake
  "Toughpower XT" PS-TPX-… (only GT / PS-TPT-… exists?), Ugreen 80404 is 3 m not 2 m, D-Link DGS-1100-24V2 is 24-port not 16.
  10 products in the AI batch queue's "review" list still have no photo (Icecat has nothing) — handle them in the batch page.
- 2026-12-06 — Compare: the remove ✕ on each product was under the photo box (`.im` is `position:relative`) — `z-index:3` in `web/src/styles/app.css`.
  Product cards on touch screens / ≤760px: compare + "Details" are two full-width 38px buttons in **every** grid (home, search, brand,
  similar), not only the category `.cgrid3` (they were thin strips). Info pages HY/RU/EN: **the company has one store** — "any of our
  stores / branches" → "our store", contacts heading "Branches and departments" → "Addresses and departments" (`site-src/info_content*.html`,
  importer rerun). Keep the singular in new texts. Web image before: `/root/led-web-image-before-20261206.txt`. Deployed.
  Full search after that (web, site-src, backend, templates): only the static `product.html` store-stock heading was still plural → "Наличие в магазине" /
  "Առկայությունը խանութում" / "Availability in store". Backup `led-static-backup-20261206a.tgz`. Published.
- 2026-12-06 — Product gallery on phones: ‹ › on the main photo didn't react to a tap (hover-only arrows, `opacity:0` until `:hover` → iOS
  takes the first tap as hover and drops the click). Now always visible on touch screens (`app.css`) and the step runs on touchend
  (`Gallery.tsx` `tap()`, preventDefault stops the following click → one step per tap). **Don't make tap targets hover-only.** Deployed.
- 2026-12-06 — **Admin roles + Telegram order alerts.** Roles: `admin` = super admin (everything), `orders` = **store worker**: only
  "Заказы" with site orders (list, card, status, notes; no customers/products/settings/old led.am orders). Enforced in `JwtGuard`
  (`backend/src/auth.ts` `WORKER_PATHS`) — **a new admin API is closed to workers by default; to open one, add its path there.**
  Admin **"Сотрудники"** (`/admin/staff`, `admin/src/staff.tsx`, `backend/src/staff.ts` `/api/admin/users`): add / edit / disable /
  delete, set password; role / password / disable bumps `token_version` → that person is logged out within 10 s; can't remove
  yourself or the last super admin; admin login rate limit 10 / 15 min per IP. Status changes show the worker's name in history.
  Admin **"Telegram"** (`/admin/telegram`, `backend/src/telegram.ts`): bot token from @BotFather (checked with getMe, stored in
  `app_settings` 'telegram', shown masked, never public), "Find chats" (getUpdates — add the bot to the staff group first), choose
  chats, on/off, test. New order → message with status, customer, phone, delivery, payment, items, total, admin link; status change
  edits that message (`order_telegram`) and replies "A → B (who)". No webhook / polling. Not set up yet (needs the client's bot).
  Migration `StaffTelegram1765300000000`. Tested live with a temporary worker (deleted). DB backup
  `/root/led-db-backup-20261206-pre-staff-telegram.dump`, images before `/root/led-api-admin-image-before-20261206.txt`. Deployed.
- 2026-12-06 — **Template pages removed from the server**: `/var/www/led.creativeweb.am` keeps only `img/` and `robots.txt` (all `*.html`,
  `v1/`, `top-picks/` deleted; backup `/root/led-static-backup-20261206-templates.tgz`). nginx 301: `category.html`/`product.html` →
  `/catalog`, `index-v1.html`, `/v1/`, `/top-picks/` → `/` (other `.html` already 301). Page texts (`site-src/*_content*.html` →
  info.json, admin "Страницы сайта" defaults), auth error links and "log in as customer" now use real URLs (`/credit`, `/login`…);
  `fixLinks` adds `/ru`/`/en` to them. **Use real URLs in content, never `.html`.** `Design/site` stays in git as a reference only —
  don't publish it again. nginx backup `.bak-20261206-*`. Deployed.
- 2026-12-06 — New 404 page (`web/src/components/NotFoundBody.tsx`, `.nf*` in `app.css`): "4 [unplugged monitor] 4" — click the plug or the hint and the screen lights up with a glowing "0"; search box + links (home, catalog, configurator, contacts); HY/RU/EN; still status 404 + noindex. Deployed.
- 2026-12-07 — **Phone numbers of any country.** Every phone field (`input[type=tel]`) gets a country button inside the field (searchable list of all countries, names in the page language, top: AM RU GE US FR DE UA IR AE GB), as-you-type formatting and validation (`libphonenumber-js` min metadata, loaded on demand; `web/src/lib/phone.ts`, `components/PhoneMask.tsx`). A pasted `+7…` / `00 33…` switches the country; a local `091 123456` is read as Armenian. React inputs sit in `<span className="tel-f">` (**not `.ph`, `.ph-menu`: those are the header phone menu**). Backend `backend/src/phone.ts` (`parsePhone`, max metadata): stores E.164; matching key = 8 national digits for Armenia (old led.am phones still match), all digits for other countries (`phoneKeySql`). Also: admin order card note fields laid out; registration phone + passwords in one row; hover on "Log in · Forgot password"; track page button border and call icon. An SSR crash (browser global at module level) took the site down ~6 min during the deploy; fixed. API image before: `/root/led-api-image-before-phone-20261207.txt`. Deployed.
- 2026-12-07 — Phone country list: search box 44px tall with a search icon (site input styles had squeezed it). Deployed.
- 2026-12-07 — Phone field: no more digits than the country allows (AM 8, RU/US 10, FR/GE 9 after the code; `formatPhone` trims by `validatePhoneNumberLength`). Deployed.
- 2026-12-07 — Phone fields checked on every page (checkout, 1-click, track order, contacts, registration HY/RU/EN): extra digits cut; +1 numbers drop a repeated trunk "1". Deployed.
- 2026-12-07 — Account profile location: only the site region list (a saved name in RU/HY/EN maps to it; junk text from old rows shows "—" instead of becoming an option); API `/me` and register keep only region keys. Deployed.
- 2026-12-07 — **Product photos by hand, round 2** (no AI tokens; every photo viewed before saving; saved with `POST /api/admin/products/:id/images`,
  normal cleaning). In-stock without photos: 762 → 714 (photo-batch page 749 → 701). (1) Open Icecat again on all 762: 28 hits, **25 saved**
  (80 photos: Lenovo/Acer laptops, TP-Link, APC BV UPS, ASUS B760M, Canon MF3010, BenQ MS560, FSP Hydro K Pro…); skipped 3 where the Access
  data disagrees — **check in Access**: Dell KB216 (13315, code 570-AAIR = MS116 mouse), Lanberg patch cord 14143 (name PCU5 Cat5e, code
  PCU6 Cat6), Lanberg shelf 13664 (name AK-1003-B, code AK-1002-B). (2) Trial from manufacturer sites via Chrome (pages found in the browser,
  the server downloads the official image files itself — ugreen.com/cdn and resource.logitech.com are not blocked): **23 saved** (72 photos):
  Ugreen 15384 + 22 Logitech (R500s, M650 L, Zone Vibe 100, H570e, Z150 ×2, Z623, Z533, C920e, Brio 105, C270, C310, M720, M705, M185,
  M330, M171 ×2, M235, H390, H540, R400). Findings: **Ugreen's own sites don't list old catalogue numbers** (1 of 17 found); Logitech works
  when the store code is the exact part number (page URL `…/shop/p/<slug>.<part>` picks the colour); skipped models with no colour in the
  name (M196, M241), M100 Gray (site shows black only), EOL models (M90, M170, B100, H110, M220/M190 EU…). logitechg.com (G-series) is not
  allowed in the Chrome extension yet. ~2–3 min per found product.
- 2026-12-07 — **Product photos by hand, round 3: Thermaltake, Patriot, Crucial** (same method: page found in Chrome, server downloads the
  official files, every photo viewed on a contact sheet first). **73 products, 227 photos saved.** Thermaltake 26 of 32 (100 photos; new
  Shopify site `thermaltake.com/products/<handle>`, files `thermaltake.com/cdn/shop/files/…`; P/N checked on each page; photos of other
  wattages, boxes, lifestyle and other-model accessories left out). Not found: Versa J26 (CA-1W1), Versa H330, TH420 (ours CL-W369, site
  W367/W376), UX200 CL-P065, GF A3 1200W (site has only the USA -L version), Berlin W0750RE. Patriot 47 of 66 (127 photos;
  `patriotmemory.com/products/<series>` lists the part numbers, files `patriot-cms-media.sgp1.cdn.digitaloceanspaces.com`; module labels
  are generic, kit photos only for kits). Of these, **21 SSDs / flash drives / microSD were saved on the owner's OK although their only
  official photos print another capacity** (P300, P210, P220, Burst Elite, P310, P400 Lite, P400 V4 photos show 2 TB / 4 TB / 1.92 TB;
  Xporter 3 and Rage Lite 256 GB; EP 1 TB; LX 128 GB for our 64 GB). No photo possible: 15 SODIMMs (Patriot shows desktop modules
  only), Transporter PTP512GPEC and LX PSF256GLX11MCX (not on the site), VPN110 (its page shows VPN100 files). **Crucial 0 of 17:**
  eu./uk.crucial.com show a "verify you are human" page (not passed), www.crucial.com opens in the browser but `assets.micron.com` answers
  our server "Request Rejected" (not bypassed), and the admin adds photos only by URL. **Check in Access:** 11693 (name Viper Black
  PVB416G400C9K DDR4, code PVV516G560C40K = Viper Venom DDR5), 15574 code typo CL-W432-PL12S-W-A (real P/N CL-W432-PL12SW-A).
  Saved lists (rollback = clear their images): `/root/led-photos-round3-20261207.json` (52) and `/root/led-photos-round3b-20261207.json`
  (the 21 other-capacity ones). In stock without photos: 714 → 641 (photo-batch page 701 → 628).
- 2026-12-07 — Admin product card: **photo upload from the computer** — "⬆ Загрузить с компьютера" button, or drop files onto the
  photos card (`POST /api/admin/products/:id/images/upload`, multipart `file`, one photo per request, the page sends several in a row,
  "Загружаю 1 / 3…"). ≤ 16 MB; JPEG/PNG/WebP/AVIF/GIF only — SVG, PDF, iPhone HEIC are refused with a message (shown per file).
  Same cleaning as URL photos (white border trimmed, centred on white, WebP ≤ 1200 px); new photos go to the end (on a product
  without photos the first becomes main; `main=true` puts one first). Admin role only (not in `WORKER_PATHS`), no AI, works with
  `AI_PHOTOS=off` — meant for brand sites that block the server (Crucial). Tested live: no token 401, worker 403, no file / SVG /
  text 400, 17 MB 413, unknown product 404, main=true order, same photo twice = no duplicate; in Chrome: drop overlay, progress, photo
  shown, SVG error line. Test photos removed (product 90033). Image ids before: `/root/led-api-admin-image-before-upload-*.txt`. Deployed.
- 2026-12-07 — **Crucial photos** (owner OK'd downloading): crucial.com pages use one official photo per family — E100, P310, DDR4
  UDIMM, DDR4 SODIMM, DDR5 UDIMM, DDR5 SODIMM (covers 11 of 17 products; no pages for BX500 ×3, X6, CB16GU3200/CB16GS3200). Only the
  E100 photo got through: Chrome then silently blocks further automatic downloads from assets.micron.com, and plain downloads get
  "Request Rejected" (not bypassed). E100 photo uploaded with the new upload endpoint to 16383, 16384, 16762 (list
  `/root/led-photos-crucial-20261207.json`). Left for the owner to save + drop on the card: DDR4 13086/13644, DDR5
  UDIMM 16230/16231/16386/14669, DDR5 SODIMM 16232 — or allow "automatic downloads" for assets.micron.com in Chrome and ask Claude again.
  Later: P310 (16761) saved; after the owner allowed automatic downloads for assets.micron.com in Chrome, the 4 memory photos
  (generic labels, no capacity) saved to 13086, 13644, 14669, 16230, 16231, 16386, 16232 (`/root/led-photos-crucial-mem-20261207.json`).
  **Crucial: 11 of 17 done**; no official page for BX500 ×3, X6, CB16GU3200, CB16GS3200. Chrome still allows only one download per tab.
- 2026-12-08 — **Product photos are always square now, never cropped.** The Crucial SSD/DIMM photos (cut out to their edges,
  1024×282) were saved as wide pictures and the site crops photos to a square (`object-fit: cover`), so cards and the product page
  showed only the middle of the drive. `cleanPhoto` (`backend/src/photos.ts`) now squares every photo: white-background ones as
  before (trim + centre at 90 %); others get their short sides extended with their own plain edge colour, or are centred on white
  with a margin. Site (`web/src/styles/app.css`): square photo boxes (gallery, thumbs, square cards, slider, sticky bar) use
  `contain`; the 4:3 listing cards (`.cgrid3`) also use `contain` (since 2026-12-09: cover cut tall photos like the Logitech M720). All 67 non-square saved photos (46 products: Crucial,
  APC BV UPS, Samsung/LG/Dell/Gigabyte monitors, Canon MF237W, Genesis chairs, Manhattan bags…) re-cleaned to new file names
  (URLs are cached immutable), old files deleted; every result viewed on before/after sheets first. Rollback: originals
  `/root/led-photos-before-square-20261208.tgz`, before/after image lists `/root/led-photos-square-20261208.json`, image ids
  `/root/led-api-web-image-before-square-*.txt`. Deployed.
- 2026-12-08 — Footer studio credit: bottom line, right of the payment chips: "Կայքը ստեղծել է / Разработка сайта / Website by"
  + the Creative Web logo (owner's studio, white + green, made for the dark footer), link `https://creativeweb.am/` in a new tab.
  Logo `web/src/assets/creativeweb.png` (trimmed, 72 px tall; imported, so Next serves it hashed from `/_next/static/media`, not `/img/`
  — nginx serves `/img/` only from the static folder). Text key `madeBy` (i18n.ts), CSS `.legal-r`/`.madeby` in app.css; on phones it
  sits under the chips. Checked desktop + 390 px (no overflow). Web image before: `/root/led-web-image-before-credit-*.txt`. Deployed.
- 2026-12-09 — Colour filter / spec values translated: HY/RU names for the English colours from the name parser (`COLOR_NAMES` in `web/src/lib/i18n.ts` `specValue`; filters, chips, cards, product page, compare). New colour in specs.ts `COLORS` → add it there too. Deployed.
- 2026-12-10 — **Admin product card: every spec row of the product page is editable.** "Данные сайта" → "Характеристики" lists the
  site's spec table in its groups and order: name specs + Brand, Feature (name parts no spec took), Weight, Part number (Access
  barcode) — each with default value, correction and "hide"; Code shown read-only. Corrections of the extra rows are stored in
  `spec_edit` under `_brand` / `_other` / `_barcode` / `_weight` (`EXTRA_KEYS` in specs.ts; `specsOf` ignores them); a brand
  correction also applies to brand filters/pages (`brandOf`). Leftover "Feature" text is now computed in the API (`otherOf`,
  product detail `other`). Name parser: SSD read / write speed (`read_mb`, `write_mb`, product page only), flash type (`nand`),
  PCIe version / lanes (`pcie`), M.2 size (`m2_size`), PCI-E → interface NVMe, USB-C → USB; all 38 in-stock SSDs now parse with no
  leftover text. Read speed is a key tile on SSD pages. Deployed.
- 2026-12-10 — **Online card payment (bank e-Commerce Gateway, OpenWay Way4 CGI; spec `docs/e-Gateway_Merchant_CGI.pdf`, confidential,
  not in git).** `backend/src/payments.ts`, README "Online card payment". **Off until the bank's `EGW_URL` / `EGW_MERCHANT` /
  `EGW_TERMINAL` / `EGW_KEY` are in `/opt/led-computers/.env`** (then `docker compose up -d api`); `/api/shop/pay/config` says
  `online:false` now. Checkout "Card online" (Քարտով առցանց) creates the order, then the browser posts a signed (HMAC-SHA1, checked
  against the spec's example) form to the bank's card page — **card data never touches our site**. Result: `/api/shop/pay/egw/back`
  (browser) + `/egw/notify` (bank server) → accepted only with valid P_SIGN and matching ORDER/TERMINAL/TRTYPE/CURRENCY/AMOUNT →
  `/checkout/result?n=&k=` (Next, `PayResult`). Default two-stage (`EGW_TRTYPE=0`): money blocked; **order → shipped/done charges it
  (TRTYPE 21), → cancelled releases it (24)**; admin order card: attempts with RRN / approval / masked card, "Списать сейчас"
  (workers too, `WORKER_PATHS`), "Снять блокировку / Вернуть деньги" (super admin), gateway log. Retry from the result page or
  tracking (`/pay/start`, key or phone). Approved-but-mismatched → `review` (staff check, no retry). Telegram lines on payment changes.
  Tables `order_payments`, `order_payment_events`, `customer_orders.pay_status` (migration `Payments1765400000000`). Tested on the
  server with a mock gateway (`tools/egw-test/`, 26 checks, private API instance; test orders 105007–105012 deleted). Compose has the
  `EGW_*` + `SITE_URL` lines. DB backup `/root/led-db-backup-20261210-1640-pre-payments.dump`, compose `led-compose-backup-20261210-1640.yml`,
  images `/root/led-images-before-payments-20261210-1640.txt`. Deployed. Open: bank details (PROJECT_PLAN open question 3).
- 2026-12-10 — The payment bank is **ACBA Bank**: it moves vPOS from IPAY/EPG to its own WAY4 (the spec above); **ArCa stops IPAY on
  2026-12-31**. Old led.am pays by card through IPAY (87 card orders in 12 months, 58 paid online) → it loses online payment after
  Dec 31 unless the new site is live. Waiting for ACBA's test credentials (PROJECT_PLAN open question 3).
- 2026-12-10 — **Phone fields show only the national number** ("15 122121"); the country code stays on the button ("AM +374") — it was
  shown twice. What is sent stays international ("+374 15 122121"): React forms use `<TelInput value onValue>` (`components/PhoneMask.tsx`;
  checkout, 1-click, tracking), FormData forms get it from the `formdata` event (registration, contacts, account profile). Placeholder
  follows the country (`XX XXXXXX`, RU `XXX XXX XX XX`), text starts right after the button. Typing "+7…" / "+374…" or pasting
  "+1 (212)…", "0033…" switches the country; a trunk "0" (AM) / "8" (RU) is dropped; Italian leading 0 kept. The mask runs in the capture
  phase (before React's onChange). Checked live in Chrome: registration (AM, RU pick, RU 8-prefix, invalid number blocked), contacts,
  tracking (saved RU / old-format numbers), checkout + 1-click (order requests intercepted in the page — no orders made); no console
  errors. Account profile not opened (needs a customer login), same FormData path as registration. Web image before:
  `/root/led-web-image-before-phone-national-*.txt`. Deployed.
- 2026-12-10 — Phone country list in Armenian on HY pages (Chrome has no Armenian region names, it showed English): names of all 245
  countries generated from CLDR into `web/src/lib/countries-hy.ts` (loaded with the phone library). Search matches the Armenian, English
  and Russian names + aliases (`ALIAS` in lib/phone.ts: ԱՄՆ, Անգլիա, UAE, США…) on every page language. Checked in Chrome (HY: "Ռուս",
  "Անգլ"; RU: "germ", "Գերմ", "Герм", "ԱՄՆ"). Web image before: `/root/led-web-image-before-hy-countries-*.txt`. Deployed.
- 2026-12-10 — Compare / favourites / cart photo boxes: the compare head photo was cut (box 110 px tall, `max-height:%` didn't resolve
  in the grid box, so the photo kept its full 281 px). Now every shop photo box (`.sp-pc`, `.sp-f`, `.sp-row`, `.sp-mi` `.im`) is white
  with a thin border like the product cards, the photo fills it with `contain` (whole, never cut); compare box 180 px. Rules in
  `app.css` with `.im.im` (shop.css loads after app.css). Checked live desktop + 390 px. Web image before:
  `/root/led-web-image-before-photo-boxes-*.txt`. Deployed.
- 2026-12-11 — **Client's OpenAI key set** (from access.txt "Client API Key") in server `.env` `OPENAI_API_KEY`; AI back on, OpenAI only: `AI_PROVIDER=openai`, `AI_SEARCH=openai`, `AI_CATEGORIES=openai`, `AI_PHOTOS` empty (= on). Our own Gemini key no longer used. Key checked from the api container (models 200, test call 200). Backup `/root/led-env-backup-20261211-openai`.
- 2026-12-14 — Admin **"Нераспознанные характеристики"** (`/admin/spec-report`, `admin/src/spec-report.tsx`, `backend/src/spec-report.ts`,
  `GET /api/admin/spec-report`, admin only): in-stock products whose name has bracket parts the spec parser didn't take (the "Feature" row,
  not filterable). Tab "Patterns" groups the leftover parts (digits → `#`) with counts, examples and sections; "Products" lists them with
  links to the card; filter by section, search. A product whose `_other` row was corrected/hidden counts as handled. No AI, no DB change.
  First result: 786 of 1 139 in-stock products have leftover text; top patterns: USB (148), contrast 1000:1, HDMI, resolution, socket
  S1700/S-1700 (coolers), ATX, Bluetooth, GbLAN, w/o PSU, 8GT/s, M.2 slots, PWM — **next: parser rules for the frequent ones** (specs.ts).
  Images before: `/root/led-api-admin-image-before-specreport-*.txt`. Deployed.
- 2026-12-14 — **Spec parser rules from the report** (`backend/src/specs.ts`): unparsed in-stock products 786 → 486. New kinds (cooler,
  speakers, headset, netcard, router, surge filter, webcam, battery) and keys: CPU `igpu`, `bus_gts`; cooler `cooler_socket`, `tdp`, `pwm`,
  `fan_mm` (also PSU/case); monitor `aspect`, `contrast`, `hdr`, `speakers`; board `ram_slots`, `m2_slots`, `lan`, `video_out`; GPU `vram`,
  `vram_type`, `bus_bit`; PSU `atx_ver`; HDD cache; RAM `kit`, `heatsink`; enclosure `max_capacity`; `usb` version (flash, hub, enclosure,
  netcard); hub/surge port count; peripherals `conn` (Bluetooth/USB/3.5 mm), mouse `buttons`, keyboard `layout`, `mech`; speakers
  `channels` + total `power_w`; surge `outlets`, `length`; battery size + `chem`; `material` (no filter). `otherOf` TAKEN now also hides
  parts already read but written differently (S-1700 = LGA1700, 1920x1080, AC1200 = Wi-Fi 5, GbLAN…). Checked: none of the 1 139 in-stock
  products changed an existing value. New key tiles on the product page (vram, tdp…). Images before: `/root/led-api-web-image-before-specrules-*.txt`. Deployed.
- 2026-12-14 — Admin product card: clicking a photo opens a **lightbox** (‹ ›, ← → keys, swipe, thumbnails, Esc / backdrop closes; `Lightbox` in
  `admin/src/photos.tsx`). "Данные сайта": **"✨ Заполнить AI"** button → `POST /api/admin/products/:id/web/ai` (client's OpenAI key) drafts
  description + SEO title + SEO description in HY/RU/EN into the form; **nothing is saved until the person presses Save**; asks before
  replacing filled fields. AI gets only name, brand, part number, parsed specs, site category path — no prices/stock/customers.
  Tested live on 16608 (201, ~good HY/RU/EN text; no token 401). Images before: `/root/led-api-admin-image-before-aifill-*.txt` (empty — container names differ). Deployed.
- 2026-12-14 — Admin **"AI тексты"** (`/admin/ai-texts`, `admin/src/ai-texts.tsx`, `backend/src/ai-texts.ts`): bulk AI description + SEO title +
  SEO description (HY/RU/EN) for in-stock products **with no description yet**, saved straight away (existing texts never overwritten),
  newest first, N per run (max 500), one in-memory worker (restart of the API stops it — press Start again), Stop button, last 30 results;
  rate limit → waits 60 s ×2, no credit → stops. Logged in change_log (`AI bulk (<admin>)`). Shared prompt `aiTexts()` in product-web.ts.
  Test run of 2: products 102463 (ITK patch cord) and 105050 (RTX 4070 Ti SUPER) filled. Product card has "↗ На сайте" link
  (`/product/p-<code>` → site redirects to the canonical URL; sold out → category). Deployed.
- 2026-12-14 — Home "Top builds" parts list: each line = part type in the page language (Պրոցեսոր / Процессор / Processor…) + model without the Russian type words and bracket specs (full name on hover); no sideways scroll, 14px gap before the scrollbar. Deployed.
- 2026-12-14 — **HY pages show Armenian product names** from Access `Товары`.`Марка2` (1 180 of 1 181 in-stock products have one). API: product cards / detail / suggest / by-ids carry `nameHy` (map from `mirror_rows`, cached 60 s, `loadHyNames` in storefront.ts). Web: `swapHy()` (lib/i18n.ts) puts it into `name` — server side in `lib/api.ts get()` when the request is an HY page (proxy marker `x-led-lang-rewrite: 1`), browser side in SearchBox, store sync, compare (`pageHy()` = `<html lang="hy">`). Slugs/URLs unchanged (from the RU name). Search still matches RU/EN words only, not the Armenian name. Deployed.
- 2026-12-14 — Smooth scrolling for in-page links on all Next.js pages (`html{scroll-behavior:smooth}`, off with reduced motion); targets stop below the sticky header (`[id]{scroll-margin-top}`). Product page "Բնութագրեր" link arrow now points down. Deployed.
- 2026-12-14 — Admin product card "Данные сайта": slug field shows the automatic slug as placeholder and the live product link under it ("Сейчас на сайте", from `GET …/web/specs` `url`). "Нераспознанные характеристики": 50 rows per page with a pager (`?page=`), both tabs. Deployed.
- 2026-12-14 — Search also matches the Armenian product name (Марка2): `hyOf()` text added to each product in the search index (storefront.ts). Tested live: մոնոբլոկ 8, պրոցեսոր 81, բարձրախոս 39, մոնիտոր 43, "նոութբուք lenovo" 6 results. Deployed.
- 2026-12-15 — Admin **"Характеристики"** (`/admin/specs`, `admin/src/specs.tsx`, `backend/src/spec-config.ts`, `/api/admin/spec-keys`, admin only): tab "Список" = all 74 spec keys with in-stock product count, values (with counts) and filter ✓; **own keys** (key, RU/HY/EN names, group, number, in filters) filled per product on the card ("+ характеристика"); built-in keys can be renamed / filter switched on-off / reset (parser rules stay in code); **value options** per key = suggestions (datalist) in the product card fields. Tab "Нераспознанные" = the old spec report (`/spec-report` → redirect). Stored in `app_settings` 'specs' (`custom`, `over`, `options`), applied in place to `SPECS`/`SPEC_KEYS` by `loadSpecEdits` (`applySpecConfig` in specs.ts). Deleting an own key keeps product values (hidden). Tested live (add, duplicate/bad key 400, rename + reset, built-in delete 400, own delete, no token 401); test log rows removed. Images before: `/root/led-api-admin-image-before-specs-page-*.txt`. Deployed.
- 2026-12-15 — Admin "Характеристики" edit form made clearer: 4 numbered sections with a hint each (name on the site · category filter · values on the site now (view only, "+" adds to suggestions) · suggestions for manual input as chips with ×, add field); "Изменить" is a visible button. Deployed.
- 2026-12-15 — Category cards: the hover panel (specs + Сравнить / Подробнее) of the last grid row was cut by the footer (main and footer both z-index 1). `footer{z-index:0}` in app.css; checked in Chrome on /ru/computers/mini-pc (buttons over the footer, clickable). Deployed.
- 2026-12-15 — Admin "Характеристики": "Сохранено" / error now a toast at the bottom right (fixed, visible wherever you scrolled; success hides after 3 s, click closes). Deployed.
- 2026-12-15 — Admin "Характеристики": save / error result of an edit form is shown right under its Сохранить button (owner's request); toast bottom-right only for actions outside a form (new spec added, delete). Deployed.
- 2026-12-15 — Admin "Журнал" (`/admin/logs`) crashed (blank page): the new `spec_key` log rows store `{by, change:{…}}`, not `field: [before, after]` pairs. The page now shows non-pair values as text (objects as JSON); label "характеристики" added. Deployed.
- 2026-12-15 — Admin "Журнал": source filter — **"Изменения из Access" by default** (products, categories, currencies, Access tables `t:*`), "на сайте / в админке" (everything else), "Все" (`/api/admin/changes?src=access|site|all`, no param = access). Picking a site entity in the table filter switches to "Все". Deployed.
- 2026-12-15 — Admin "Характеристики": tab **"Группы"** (`?view=groups`) — product-page spec groups: order ↑↓, names RU/HY/EN, icon (site sprite), own groups (delete only when empty; built-in can't be deleted); `PUT /api/admin/spec-keys/groups/all`, stored in `app_settings` 'specs'.groups (`SPEC_GROUPS` in specs.ts). Any spec (built-in too) can be moved to another group (`over.group`, "reset" undoes). Site product page + compare take group names/order/icons from the API (`groups` in product detail and `by-ids?full=1`; old hard-coded list = fallback). Unparsed patterns have "+ в характеристики" → add form prefilled (examples as suggestions), then "Заполнить у товаров →" opens those products. Tested live (reorder, add own, built-in delete 400, used own delete 400, move + reset), restored; test log rows removed. Images before `/root/led-images-before-specgroups-*.txt`. Deployed.
- 2026-12-15 — Admin: every `fmt.date` time is shown in Armenian time (`timeZone: 'Asia/Yerevan'`, `admin/src/api.ts`) whatever the computer's zone; Journal "Запись" column shows Access dates (e.g. Курсы rows) as 13.12.2026 instead of 2026-12-13T00:00:00. Deployed.
- 2026-12-15 — **Gemini removed**: `GEMINI_API_KEY` / `GEMINI_MODEL` deleted from server `.env` (backup `/root/led-env-backup-*-nogemini`), so it can't even be the fallback. All AI (photo search + rating, category placement, AI texts) = client's OpenAI key only. The Gemini code paths stay but are unused without the key.
- 2026-12-15 — Category tree counts (`/api/shop/categories` `k`) now use the storefront's sellable rule (not discontinued, price > 0) — "Speakers" showed 40 but listed 39: Yandex Station Lite (17156) has price 0 in Access. Deployed.
- 2026-12-15 — Admin product card photos: change the order by dragging a photo onto another place, or with ‹ › under each photo (first = main); saved with the existing `PUT /api/admin/products/:id/images`, no API change (`admin/src/photos.tsx`). Deployed.
- 2026-12-15 — Admin product card: **"История изменений"** block at the bottom (closed; opens on click, loads then): timeline of everything logged for the product, newest first — Access (`t:Товары` row; `products` only created/deleted/restored, its updates duplicate the row), site data (`product_web`), site categories, photos — with who did it, + link to the full journal. `GET /api/admin/products/:id/history` (photos.ts, admin only, max 500). **Photo changes are now logged** (`product_photos`: add by link, upload, reorder, remove; before 15.12 not logged). Tested live (401 without token, 200 with). Images before `/root/led-images-before-history-*.txt`. Deployed.
- 2026-12-15 — Admin product card: hover hints on "Пересчитать" / "Запустить AI"; space above the history block; "Характеристики" table shows 14 rows + "Показать все (N)" / "Свернуть". AI token check (7 days since the client key, 11–15 Dec): category AI asked about 6 products, AI texts 2 products — timers spend nothing when nothing is new. Deployed.
- 2026-12-15 — Admin journal: product records (Access products, site data, photos, site categories) are links "#code name" → the product card (`/products/code/:code` finds the card by Access code). Deployed.
- 2026-12-15 — Admin "Привязка товаров": **"Авто" switches** for rules and AI (app_settings 'placement', both on by default, logged as entity `placement`). Off = no automatic run (rules: after sync / category edits / 15 min; AI: after rules / 30 min); the "Пересчитать" / "Запустить AI" buttons still work. Deployed.
- 2026-12-15 — **Automatic AI photos for new products** (admin "Фото товаров (AI)" → "Авто" switch, app_settings 'photo_auto' {on, since}; turned **on** 15.12): every 10 min, in-stock products created after `since` with no photos and no job are queued (max 20 per run, `created_by='auto'`); clear cases saved by themselves, rest → review. The old backlog (~628) is not queued automatically. Deployed.
- 2026-12-15 — Admin products list: "Фото" filter (`?photos=yes|no|new`, new = no photos and no AI job); "Фото товаров (AI)" tiles "с фото" / "без фото, ещё не искали" link to it. Deployed.
- 2026-12-15 — AI photos with a pasted link: when the page declares no images (no og:image / JSON-LD, file names without the model code — e.g. orico.cc), all page pictures are taken (product-looking paths first, logos/icons/thumbs dropped, max 24) and the AI rating picks. Tested on 16108 + orico.cc: 5 correct photos (match 95). Deployed.
- 2026-12-15 — Home "Top builds" panel was empty on Armenian pages (since HY names 14.12: the build / configurator name rules got Armenian names). `swapHy` keeps the Russian name in `nameRu`; builds.ts / assembly.ts rules read it (`rn()`). Deployed.
- 2026-12-15 — Home "Top builds" parts list: prices were cut under the scrollbar (grid column grew to the longest name) — `grid-template-columns:minmax(0,1fr)`, price `flex:none`, 18px gap before the scrollbar. Deployed.
- 2026-12-15 — Home "Top builds": 10px gap under "Parts (8)"; parts list scrollbar thin, brand blue on a faint track (no arrow buttons). Deployed.
- 2026-12-15 — Cart: gap above the delivery cost note. Checkout summary: item qty badge no longer clipped (`.co-its` padding); gap between the terms checkbox and the submit button; terms link (checkout + 1-click) underlined on hover only. Deployed.
- 2026-12-15 — `/catalog` page: groups redesigned as section cards (masonry columns: blue icon tile, name, count, → link; group rows with count pills + hover arrow; subcategories as chips; empty ones greyed). Deployed.
- 2026-12-15 — `/catalog` = marketing page: blue hero (title, text, live stats in stock / brands / categories, 6 section jump tiles), trust strip, then per section a band (alternating sides): sticky section card with groups/sub-chips + "Top picks" 4 product cards (photos first) + popular brand chips → brand page; bottom CTAs configurator + instalments. Texts HY/RU/EN in the page (`TX`). Deployed.
- 2026-12-15 — Admin "Главная страница" → new card **«Каталог (/catalog): Лучшие предложения»**: per section pick up to 8 products (search by name/code inside that section, ↑↓ ×; photo + price preview); `/catalog` shows the first 4 in-stock picks, then fills up automatically. Stored in `site_blocks` 'home' `catTops` {section: codes[]}, logged + refreshes the site. Nothing picked yet (automatic). Deployed (api, admin, web).
- 2026-12-15 — Home instalment calculator: visitors type their own sum (field `.cr-in`, monthly payment updates live); admin "Главная страница" → «Рассрочка на главной: калькулятор»: start sum ֏ (empty = slider product price, as before) and monthly rate % (empty = 1.2). Stored in `site_blocks` 'home' `credit` {sum, rate}. Deployed (api, web, admin; api also carries the EGW_KEY_TEXT code, payment still off).
- 2026-12-15 — Home credit calculator checked at 390 px (no overflow; typing 500 000 → 26 800 ֏/month); sum field sized to its number so ֏ follows it, field under its label. Deployed.
- 2026-12-15 — Admin product card: the last AI photo search result (candidates + which were saved) is kept in the browser (localStorage `led-photo-res-<id>`, 7 days) and shown again after a page refresh; a new search replaces it. Deployed.
- 2026-12-15 — Admin products list: new filter panel (`admin/src/product-filters.tsx`, `.pf*` in styles.css): big search, labelled fields — **Brand** (searchable multi-select with counts, "No brand"; `?brand=a,b`, '-' = none), site category, Access category, stock switch All/In/Out, photos, status, sort; found count, active-filter chips (× removes), "Reset all". Brand = the site's brand from the name (`brandOf`, admin correction wins) — the Brand column now shows it too (Access brand column is empty). API `/api/admin/products` returns `brands` facets (counts use every filter except brand). Deployed.
- 2026-12-15 — Admin products: **price range filter in ֏** ("Цена на сайте, ֏" from–to, `?pmin=&pmax=`, applied 0.5 s after typing / Enter) + sortable column "На сайте ֏". ֏ price = the storefront rule (Access price × latest Курсы rate, rounded to 100; `amdSql()` in admin.ts, rates cached 5 min) — Access prices are in mixed currencies. Checked: 100 000–200 000 → 80 in stock. Deployed.
- 2026-12-15 — Store server: agent `[agent] interval_seconds` 5 → 60. After editing, the agent would not start (service PAUSED): the editor had saved `config.ini` as UTF-8 with BOM. Re-saved as UTF-8 and the agent works again. `agent.py` now reads the config with `utf-8-sig`, so a BOM is fine; this is in git but not yet copied to the store server.
- 2026-12-15 — Admin journal (`change_log`): **Access sync records** (entities `products`, `categories`, `currencies`, `t:*`) older than 7 days are deleted once a day (`backend/src/log-cleanup.ts`, first run 5 min after API start). Changes made on the site / in the admin (orders, customers, site data, photos, settings…) are kept. So product-card history shows Access changes for the last 7 days only. First run deleted 37 943 rows. DB backup `/root/led-db-backup-20261215-1922-pre-log-cleanup.dump`. Deployed.
- 2026-12-15 — **Category discounts** (admin **"Скидки"** `/admin/discounts`, `admin/src/discounts.tsx`, `backend/src/discounts.ts`, super admin only): a rule = site categories (subcategories included) + percent 1–90 + on/off. `products.discount_pct` = biggest active rule (refreshed on every change + every 5 min). Site price = base × (100 − %) rounded to 100 ֏ (`SITE_PRICE` in storefront.ts — orders / payment use it too); base shown as the crossed-out old price with the −% badge (or a higher manual old price). Admin products: "Старая цена" filter (`?old=yes|manual|discount|no`), "На сайте ֏" column = discounted price + −% tag. Migration `Discounts1765500000000`. Tested live (Колонки 10 %: 44 000 → 39 600, delete restores), test rule + log rows removed, no discounts now. Also: AI photo candidates — click the photo = zoom (lightbox), caption/circle = select; product gallery `touch-action:pan-y` (swipe on phones) + bigger arrows; "Главная страница" save result shown next to the Save button; brand filter on category/search/brand pages sorted A–Z. DB backup `/root/led-db-backup-20261215-1940-pre-discounts.dump`, images `/root/led-images-before-discounts-*.txt`. Deployed.
- 2026-12-15 — Product gallery still didn't react on the owner's phone (not reproducible in Chrome). Rewritten on **pointer events** (`Gallery.tsx`): arrows step on pointerup for touch / click for mouse+keyboard (one step per 350 ms, so tap + following click = one step); swipe on the main photo and in the full-screen view (`touch-action:pan-y`), a swipe doesn't open/close the lightbox. `Effects.tsx`: on touch the hover-effect script no longer adds its spans/classes to a button under the finger (iOS can drop such a tap). Checked at 390 px in Chrome with touch pointer events. **Not yet confirmed on the owner's phone.** Deployed.
- 2026-12-15 — **SEO texts without AI** (owner: no OpenAI for this): `backend/src/seo-texts.ts` makes description + SEO title + SEO description in HY/RU/EN from our data only — product type (dictionary `TYPES`: RU name start → type words in 3 languages + a "what it is for" sentence), brand + model (`identify()`, screen size dropped from the model), parsed specs (+ admin corrections). Title ≤ 55 chars + "— купить в Ереване" (site adds "— LED Computers"), meta 120–160 with key specs + "price in AMD, delivery across Armenia, instalments", description = intro + use, bullet list of specs, where to buy. No prices/stock/invented facts. `SeoTextsService` fills only EMPTY fields of in-stock products 90 s after API start and every 30 min (new products too); people's / AI texts never overwritten; logged as `product_web` by "Шаблон SEO (без AI)". First run: 1 178 products. New product type → add a `TYPES` line (else "Товар/Ապրանք/Product"). Site: description keeps single line breaks (`.card.desc p{white-space:pre-line}`). DB backup `/root/led-db-backup-20261215-2010-pre-seo-texts.dump`, images `/root/led-images-before-seo-texts-*.txt`. Deployed.
- 2026-12-15 — Product gallery, take 3: the main photo is now a **native horizontal scroll track with scroll-snap** (`.stage .trk`, all photos side by side) — the phone's own scrolling does the swipe, no gesture code; arrows/thumbs scroll the track, the counter/dots follow the scroll; full screen: touch swipe + arrows. Not yet confirmed on the owner's phone. Deployed.
- 2026-12-15 — **Back-in-stock = new for automation.** Auto AI photos (switch on) now also queue products that came (back) into stock since the last 10-min run, not only products created after `since` (in-stock id list kept in `app_settings` 'photo_auto_stock'; first run only records it; products with an earlier photo job are not retried). SEO texts template runs every 10 min (was 30). Specs (name parser), site category (rules / AI on in-stock) and texts already covered re-stocked products. Deployed.
- 2026-12-15 — **Phone gallery right arrow, real cause found**: the floating contact button's menu items (`.fm`, invisible while closed but still tappable) and the `.fab` column box sat over the right half of the gallery and caught taps in the lower part. `.fab` now lets taps through (`pointer-events:none`, children auto), closed `.fm` hidden (app.css). Deployed.
- 2026-12-16 — **Product photos by hand, round 4** (owner: first 50 of the 610 "без фото, ещё не искали", newest first, no AI). Pages found
  in Chrome, every photo viewed on a sheet, saved with `POST /api/admin/products/:id/images` (normal cleaning). **21 of 50 saved** (~55 photos):
  Kingston Fury Beast RGB kit 105051; Orico 16679/16678 (H8BY), 16676, 16674, 16673, 16672 (black version), 16667, 16663, 16662 (rose gold) —
  orico.cc search `/index/product/search.html?keywords=<model>`, gallery = `/storage/images/product/<date>/<hash>.jpg` (skip the first 3
  menu images); WD 16681 (exact 8 TB Red Pro), 16684 My Book, 16680 Elements Desktop; Razer BlackShark V2 X 16590; SVEN 370 16649;
  Canon LBP6030B 16604; HP Laser 108w 16729 (hp.com/my-en, files `my-media.apjonlinecdn.com/catalog/product/4/Z/…`); ExeGate 16569–16572
  (`exegate.ru/images/catalogue/preview2/<num>_<n>.jpg`). Not saved (29): ASUS PA602 TG ARGB (code …B09000 not on asus.com, only …B08000
  without ARGB), Orico AXM2-G2 (site has only V1 with silicone case), A2L-20, GQA15-20 (not on orico.cc); Toshiba N300 ×2 (only the retail
  box photo, ours are bulk); Ugreen 65024/55655 (not on ugreen.com); CoolMate ×5 (no official site); Mushkin (site SSL error); ID-Cooling
  AS-140-K (page has no readable images); SVEN SV1270 (site too slow); HP 15-fd2015st (retail SKU, not on hp.com); Logitech M196/M241 (no
  colour in the name), Crucial CB ×2, Patriot SODIMM, Thermaltake J26, Intel tray i7-14700 (as in earlier rounds); ITK ×2, PROFI ×2, Noname
  cable (no site found). Saved list: `/root/led-photos-round4-20261216.jsonl`. SSH note: `scp` hangs today — send files with
  `tar cf - … | ssh mynewserver 'tar xf - -C /tmp/ph …'`.
- 2026-12-16 — **Product photos by hand, round 5** (next 50 of the "без фото, ещё не искали" list, ids 16568 → 16375, no AI). **25 of 50 saved**,
  every photo checked on a sheet and the cleaned results viewed: ExeGate 16568/16567; WD 16545 (Elements Portable), 16544 (Elements Desktop),
  16504 (Blue 4 TB); ASRock PG-1600G 16521 / PG-1300G 16520 (`www.asrock.com/Power-Supply/photo/<model>%28L<n>%29.png` — pg.asrock.com
  redirects in a loop for the server); PNY CS900 16518; SVEN 16490/16489/16488/16487 mice + PS-770 16486 (`sven.fi/upload/iblock_photos/<cat>/<model>/NNN-photo-big.*`);
  Natec 16483/16480/16475/16473 (natec-zone.com; only `media/cache/natec_product_thumb/…` 515 px downloads, `product_banner_hi_res` = 404 for the server);
  TP-Link 16455; HP 527sf 16448 + 524sh 16445 (`hp.widen.net`, silver — HP makes them only in silver, Access name says Black);
  Samsung S33GF 16446; Acer X1123HP 16393 / X139 16394 (Acer's family photos); Logitech Brio 4K 16396, G502 Hero 16514
  (`resource.logitech.com/content/dam/gaming/en/products/g502-hero/g502-hero-gallery-N.png` works without logitechg.com).
  Not saved (25): Intel CPUs ×6 (tray / no official photos), WD SN3000 (SSDs moved to SanDisk, page not found), Ugreen 35265/55359 (page gone),
  ID-Cooling ×5, SVEN SPS-604/603 (not on sven.fi), uGo USL-1222, Fury NFU-2386 (no official page), Vention HFKBJ (SKU not listed),
  HP backpack, Lightwave TVs ×2, XYZ coolers ×2, AMD 8500G tray. Saved lists: `/root/led-photos-round5-20261216.jsonl`.
- 2026-12-16 — **Trusted shops for AI photos** (client's list): admin "Фото товаров (AI)" → card «Доверенные магазины для фото» (on/off,
  add / remove sites, "default list", Save; `GET/PUT /api/admin/photo-batch/shops`, app_settings 'photo_shops', logged `photo_shops`).
  Default: newegg.com, citilink.ru, computeruniverse.net, bhphotovideo.com, nix.ru. `findPhotos` (photos.ts) searches them (OpenAI web
  search limited to those sites) **only when Icecat + web search found nothing from the brand's own site**; their photos are marked
  "магазин" and saved by the batch by themselves only with AI match ≥ 95 (match not raised like brand photos), else review.
  Browser check: newegg and computeruniverse show a Cloudflare "verify you are human" page (not passed), so the server likely can't
  read them either; citilink and nix open. **Round 6 by hand** (citilink, files `cdn.citilink.ru/…/width:1200/…/product-images/<uuid>.jpg`
  download fine from the server): 3 saved — Accord ACC-W700P 16253, Arm Media LCD-T04 16262, Ugreen 50923 16304. Not on citilink / nix:
  all 26 XYZ, CoolMate, Lightwave, Ice Shark, Gembird DVD-SATA-02, Ugreen 50246/90813, ID-Cooling DUET, Yandex Station Lite (only Lite 2).
  List `/root/led-photos-round6-20261216.jsonl`. Deployed.
- 2026-12-16 — **Product photos by hand, round 7** (ids 16167 → 16080; 39 of 50 are Orico). **23 saved** from orico.cc (search
  `/index/product/search.html?keywords=<code without -BK/-BP/-EP/-EU/-HW>`, open each result's detail page and keep the one whose text
  has the code; gallery `/storage/images/product/<date>/<hash>.jpg`, first 3 = menu pictures; colour checked: white versions on black-hub
  pages left out): hubs 16080–16085, 16092–16095, 16098, 16099, dock 16101, stands 16102, 16103, 16105–16107, sound card 16109, chargers
  16116 / 16117 (white), cable 16119, M49P 16120. Not saved (27): Orico not on orico.cc (TWU32, W5P ×3, PW7U, CL7U, PAPW4A, FAX3,
  CC240 ×2, TBZ4 ×2, CAF31, VS10), PFB-A24 white 16104 and CDX-60CC black 16118 (site shows only the other colour); Lightwave ×9,
  Thermaltake W0750RE, no-name Euro adapter. List `/root/led-photos-round7-20261216.jsonl`.
- 2026-12-16 — **Product photos by hand, round 8** (ids 16079 → 15974; 18 Orico + 29 SVEN). **31 saved**, cleaned results viewed.
  Orico 16 (orico.cc as in round 7): 16056, 16057, 16059, 16062–16064, 16066–16071, 16073, 16075, MH4PU silver 16077, MH5PC 16079.
  SVEN 15 (sven.fi: product links collected from the 52 `/en/catalog/<cat>.htm` pages; on a product page keep only
  `/upload/iblock_photos/<cat>/<model>/NNN-photo-big.*` — the page also lists other models): 15978, 15991, 15995, 15997, 16000, 16002,
  16006–16010, 16013, 16015, 16016, 16025. Not saved (19): Orico MH4PU black 16076 (site shows silver only), MH4PC-10 (not on orico.cc);
  SVEN not on sven.fi: RX-112, RX-113, RX-G730, RX-G975, RX-325, GC-2040, AP-151MV, SB-2055, KB-G9400, KB-G9700, Standard 301,
  KB-S300 and SF-05LU (pages exist, no photos in the model folder); Intel i3-14100F tray; Ugreen 80394, 25245, 10950.
  List `/root/led-photos-round8-20261216.jsonl`.
- 2026-12-16 — **Product photos by hand, round 9** (ids 15968 → 15500). **20 saved**, cleaned results viewed: SVEN 19 from sven.fi
  (KB-S320C 15525, HA-950 15527, speakers 120/190/300/318/340 15528–15533, MS-150/312/315 15536–15538, SPS-509/512/535/576/619/621
  15540–15545, RX-260W 15546, AP-B630MV / AP-B650MV 15548/15549) + Logitech G432 15787 (`resource.logitech.com/content/dam/gaming/en/
  products/g432/g432-gallery-1..4.png`). Not saved (30): SVEN MS-90 (not on sven.fi); Logitech G335 (gallery file names differ), B330
  (404 on logitech.com); Ugreen ×4, ANC screens ×2, Cougar Archon 2, Lanberg cable, Arktek R5 230, WD 18 TB / 16 TB, XYZ ×4, Fury
  NFU-1697, CM Force 500, Gembird cable, Digma bag, HP Victus 16-r0085cl, Hiper SM20000, Cactus CS-AIR750, Intel NUC, Gigabyte
  B760M H DDR4 / B550M-K, Thermaltake TH420 (CL-W369), Razer Kraken X Lite — not tried this round.
  List `/root/led-photos-round9-20261216.jsonl`.
- 2026-12-16 — **Product photos by hand, round 10** (ids 15499 → 14996). **11 saved**, cleaned results viewed. Natec 7 (`natec-zone.com/product/<slug>`,
  bags via `/category/en-bags`; page text checked for the code): Doberman 15074, Nanger 15073, mouse pads World 15071 / Science 15070,
  Adder mic 15067, coolers Oriole 15066 / Dipper 2 15079. Logitech 4 (product pages fetched from a logitech.com tab, colour folder picked):
  M510 15494 (1 photo; its other gallery files are blank), MX Anywhere 3S black 15495, K780 dark grey / speckled white 15391, M650 graphite
  15262. Not tried / not found (39): Logitech M535, K580, MK295/470/330/220, G402, G102 (page slugs not found); Natec Beira, Impala 2, Prati
  NKA-1202 (not on natec-zone); Fury ×2; Razer ×2; AMD CPUs ×6 (tray / box); Xiaomi monitor, Canon MG2541S, MikroTik hEX S, CrownMicro ×4,
  ID-Cooling ×2, Thermaltake GF A3 1200W, WD SN850X, Patriot PTP512GPEC, AgeStar, Arm Media, Hiper, Rocketek, Lanberg, Ugreen 40259.
  List `/root/led-photos-round10-20261216.jsonl`.
- 2026-12-16 — **Product photos by hand, round 11** (ids 14989 → 14584). **5 saved**, cleaned results viewed: Natec Mantis 2 14716,
  Silkworm 14718, Fowler Slim 14719 (natec-zone.com); Logitech F310 14984 and, from round 10, G402 15496
  (`resource.logitech.com/content/dam/gaming/en/products/<model>/<model>-gallery-N.png`; g102 / g102-lightsync names don't work).
  Not saved: Natec Grayling (site has 45/65 W only, ours 90 W), Wallaroo (site code NTO-1304, ours NTO-2051); the rest not tried
  (Intel tray ×7, Patriot SODIMM ×4, Oklick ×6, A4Tech ×2, Samsung S24C310, Optoma HD28e, Gigabyte H610M K / GP-UD1300GM, Deepcool
  AS500 Plus, MikroTik CRS125, Aerocool, Xilence, Arktek ×2, Crucial BX500, ID-Cooling ×2, Ice Shark ×2, others).
  List `/root/led-photos-round11-20261216.jsonl`.
- 2026-12-16 — **Product photos by hand, round 12: the whole "без фото, ещё не искали" list (441) through citilink.ru** (owner OK'd
  shop photos when the official site has none; rule: exact model + colour, code checked in the slug, no watermark, product not banner).
  Method: a hidden iframe on citilink `/search/?text=<code>` one at a time in the ACTIVE tab (results come by GraphQL, plain HTML has no
  links; background tabs are throttled); product pages give signed image URLs `cdn.citilink.ru/<sig>/…/width:1200/height:750/plain/product-images/<uuid>.jpg`
  (size can't be changed — 403), the server downloads them fine. 273 searched (own builds, CoolMate, XYZ, Lightwave, Ice Shark, Noname not).
  **93 saved** (2–3 photos each: Intel/AMD CPUs, boards, GPUs, cases, printers, mice, keyboards, coolers, PSUs…); cleaned main photos
  viewed. Skipped for colour / variant mismatch: DeathAdder (white), Digma R-270, Oklick 305M/147M, Frost X05 3 g, A4Tech pink, SE-226-XT
  SNOW, K580 RU layout, K120 RU layout, M100 (white/black vs our grey), H110 (ours silver), OP-720 (ours PS/2), Genius HS-02B/HS-04S
  (only purple). ~348 left. Note: `products.images` is jsonb — `images->>0` is the main photo (not `images[1]`).
  List `/root/led-photos-round12-20261216.jsonl` (93 lines).
- 2026-12-16 — Admin product card shows the **batch AI photo job waiting for review** ("Фото товаров (AI)" status review / none): its candidates appear in the photos card with a yellow note (`GET /api/admin/photo-batch/product/:productId`); saving there goes through `POST /api/admin/photo-batch/jobs/:id/accept`, so the job leaves the review list. A new "Подобрать фото (AI)" search replaces it. Checked: 16654 → job 51, 2 candidates. Deployed.
- 2026-12-16 — Product gallery (desktop): the thumbnail column is never taller than the main photo (height from a ResizeObserver on `.stage`), scrolls inside with hidden scrollbar; round ▲ ▼ buttons (`.thw`, `.tha` in app.css) appear only when thumbs don't fit, the active thumb scrolls into view. `Gallery.tsx`. Checked on 17773 (8 photos). Deployed.
- 2026-12-16 — **Product photos, round 13: from the old site led.am** (owner's request, the store's own photos). For the 348 in-stock
  products still without photos: led.am `/ru/search.html?term=<barcode or name>` → link ending `_<Access code>.html` → gallery
  `data-src="/img/product/big/<file>"` inside `.product_images` (not the "similar products" below). 320 found, viewed on contact sheets;
  **317 saved** (up to 4 photos each, normal cleaning, all 201). Skipped: 11475 (A4 OP-720 page shows a speaker dock), 14817 (photo says
  another thickness), 12199 (Canyon bag, unsure). 28 not on led.am. List `/root/led-photos-round13-oldled-20261216.json`.
  Files are copied into our media volume, so nothing depends on led.am afterwards.
- 2026-12-17 — **Watts by product type** (admin report "#w"; led.am also has per-category fields): `specs.ts` — speakers/soundbars
  (`Колонк|Саундбар`) → `sound_w` "Мощность звука"; cases → `psu_w` "Мощность блока питания" + `front_usb`; PoE switches → `poe_w`
  "Бюджет PoE"; new kinds stabilizer / charger / powerbank (`Источник питания` was wrongly ups) → `power_w`; `battery_mah`; stabilizer
  outlets. Speaker features (yes/no): `tws`, `fm`, `remote` (R/C), `card_slot` (microSD/TF), `hdmi`, `optical`, `display`; LED/RGB → `rgb`;
  MDF → `material`. **CI**: Docker Hub answered GitHub runners 429 — buildkit + base images now from `mirror.gcr.io` (build.yml,
  all 3 Dockerfiles). API image before `/root/led-api-image-before-specs-w-*.txt`. Deployed.
- 2026-12-17 — **Specs and filters as on old led.am** (owner's decision: only fields led.am has; noise dB, CFM, heat pipes, volts, W/mK, PC12800,
  part numbers, Class 10, Repeater stay in the "Feature" row). `specs.ts` new keys: `gaming` (regular/gaming; mice, keyboards, headsets,
  speakers, pads), `mic` "Тип наушников", `power_src` "Тип питания" (speakers; a few models set from led.am by name), `cool_type`,
  `cooler_for`, `fan_rpm`, projector `matrix` / `proj_contrast` / `lumens` / `proj_ports`, `drive`, `placement` (internal/external), `card_type`.
  PSUs moved from `power_w` to `psu_w` "Мощность блока питания" (same field as cases) + `form` ATX/SFX. `wireless` = "Проводной/беспроводной",
  `conn` = "Интерфейс подключения", `channels` = "Количество колонок" (1.0 for one speaker/soundbar). Speaker watts are summed (8W + 2x3.5W = 15 W).
  **Range filters** (`facetValues` / `facetMatch` in specs.ts, `RANGES`): sound, brightness, projector contrast — exact value on the product page,
  led.am ranges in the filter; `MULTI` keys ("USB / Bluetooth") count under each value. Token words: web `TOKENS` in i18n.ts **and** seo-texts.ts.
  Checked against led.am's own values per product: differences are led.am typing errors (wireless M185 = "wired"…), the name wins.
  Unparsed in-stock products 477 → 413. Images before `/root/led-api-web-image-before-ledspecs-*.txt`. Deployed.
- 2026-12-17 — **Specs as on led.am, part 2** (`specs.ts`): unparsed in-stock products 411 → 299. Cables / adapters: `conn` (connectors of both ends, multi),
  `length` (under 1 m in cm, as led.am). "Тип портов" (`proj_ports`) now also for boards, monitors, video cards, docks, controllers; `video_out` stays only
  when it has counts (2xHDMI/DP). New keys: `bag_type`, `printer_type`, `paper`, `router_type` (router / access point), `switch_type` (KVM / Rackmount),
  `hdd` (PCs with SSD + HDD; before, the HDD overwrote the SSD). Monitor contrast = led.am ranges in the filter. `placement` for drives, card readers,
  controllers, Bluetooth adapters. Card readers: `conn` + `card_type` instead of `usb`. led.am has **no** fields for controllers, USB hubs, docks,
  enclosures: they reuse existing keys (interface, port types, port count). Not on led.am's value list but added to `conn`: Lightning, Micro USB, USB 4.0, COM.
  One-digit spec values no longer hide other parts of the "Feature" row. Left in "Feature" on purpose: part codes (X-CS-…, 910-…), dB / CFM, volts,
  PC12800, Class 10, sRGB %, FreeSync, pad sizes, Mesh / Repeater. Images before: `/root/led-api-web-image-before-ledspecs2-*.txt`. Deployed.
- 2026-12-17 — **Colour from the whole name** (`specs.ts`): a colour written before the brackets ("Корпус XYZ ATOM Black (…)") or in Russian ("черный") is now read —
  116 more in-stock products have a colour (not from "80+ Gold", not for HDD / SSD: WD Red / Blue are series). "Red switches" is no longer a keyboard colour.
  Keyboard "BT+2.4GHz" → USB / Bluetooth; network antennas → external (not "Indoor"). Compared all 299 unparsed products with led.am's own fields: the rest has no
  led.am field. led.am also has hand-typed values missing in our names (colour ~250, fan size 44, CPU cores 29, fan rpm 16, bag material 11), with errors — import not decided.
  API image before: `/root/led-api-image-before-colour-*.txt`. Deployed.
- 2026-12-17 — **Site price = Access `ЦенаПрайса`** (already in ֏), as on old led.am (owner's decision). Before: `Цена` × `Курсы` rate, which differed on 721 of 1 128
  products (LED GFirst Monster showed 1 800 ֏ instead of 1 405 400). One place for the rule: `backend/src/price.ts` (`BASE_PRICE`, `SITE_PRICE`, `SELLABLE`; read from
  `products.raw`) — used by the storefront, orders / payment, category discounts, admin list and price filter, counts. **Don't use `p.price` or the rate for the site.**
  29 ready-made LED PCs with `Цена` = 0 are on the site now (1 157 products shown); 13 in-stock products have no price in either field and stay hidden. Checked live: all 1 157
  prices = Access, 844 of 856 = led.am (12 are cheaper there). Images before: `/root/led-images-before-priceprais-*.txt`. Deployed.
- 2026-12-17 — **Category filters as on old led.am, in every section** (owner's request). `backend/src/led-filters.ts`: each category type has led.am's list of filters in its order
  (subcategory → nearest parent), shown whenever they can split the list; our other specs still follow by the 30 % rule; an own list in the admin ("Категории сайта" → Filters) wins.
  Filters no longer vanish while the visitor narrows the list. New keys: `cores` (+ clock / cache of CPU models from `backend/src/cpu-data.ts` — **add new CPU models there**),
  `gpu_chip` / `gpu_type` / `gpu_series` (filters only, `FILTER_ONLY`: not on the product page), `gaming` and `drive` for PCs, `touch` for monitors, `switch_type` desktop.
  Resolution filter merges "FHD" and "1920×1080". `backend/src/led-values.ts`: values typed by hand on led.am that our names lack (ready-made PCs, laptop memory type, fan size / speed,
  bag material, ports, paper) — lowest priority, under the name parser and admin corrections; colours and single-CPU cores not copied (many typing errors).
  Images before: `/root/led-images-before-ledfilters-*.txt`. Deployed.
- 2026-12-17 — **Colours copied from led.am** (owner's decision, no photo check): 286 in-stock products whose name has no colour, in `backend/src/led-values.ts` (a colour in the name or an admin correction wins).
  New value "Transparent" (specs labels in i18n.ts and seo-texts.ts). 16825 / 16859 follow the code in the name (-CR, -SV); 17469 (WD Blue, "red" on led.am) left without a colour.
  "Pentium Gold" is no longer read as a gold colour. Images before: `/root/led-images-before-ledcolours-*.txt`. Deployed.
- 2026-12-17 — **Instalments page in the admin** ("Рассрочка" `/admin/credit`, `admin/src/credit.tsx`, super admin): show on the product page, monthly rate 1.25 %, term 36 months, minimum price 30 000 ֏,
  rounding up / nearest 100 ֏, "i" hint HY/RU/EN, start sum of the home calculator; live check of a price. Stored in `site_blocks` 'credit' (`cleanCredit`), public `GET /api/shop/blocks/credit`.
  Formula = old led.am (worked out from 96 products, all match): price × (1 + rate × months) / months, rounded up (`web/src/lib/credit.ts`, copied in credit.tsx — keep in step). Product page: "от 1 700 ֏/мес."
  under the price, tap opens the hint; not on the cards. Home calculator uses the same settings (its own rate field removed from "Главная страница"). To confirm with the client: are 1.25 % / 36 months still valid.
  Old led.am's menu contains hidden hacker links ("Php Shell", "instagram hack") — the client should be told. Images before: `/root/led-images-before-credit-*.txt`. Deployed.
- 2026-12-17 — **Special price, own discount and discount rules with dates.** Product card → "Данные сайта" → «Специальная цена и скидка»: special price ֏, discount %, from–to (one period for both, Armenian days,
  both included, empty = no limit). Admin "Скидки": a rule can now cover brands, site categories (brand + category = that brand inside the category) and / or product codes, with a period and a live preview
  (`POST /api/admin/discounts/preview`); states on / off / starts later / ended. From "Товары": tick products → «Скидка на выбранные», or «Скидка на: <brand / category>» → the form opens filled.
  Priority: special price (only when below `ЦенаПрайса`) > product's own % > biggest rule. What is in force today = `products.special_now` / `discount_pct`, recomputed by `discounts.ts` every minute and on each save
  → prices go back by themselves after the last day. SQL in `price.ts` (`SPECIAL_ON`, `PCT_ON`, `OLD_PRICE`, `ON_SALE`). Filters: admin "Скидка / спеццена"; site checkbox "Скидки и спеццены" (`?sale=1`) in categories,
  search and brand pages, shown only when there are such products; "Специальная цена" label like led.am. Migration `Promos1765600000000`. Tested live (23 checks incl. automatic end), test data removed.
  DB backup `/root/led-db-backup-20261217-1634-pre-promos.dump`, images `/root/led-images-before-promos-*.txt`. Deployed.
- 2026-12-17 — Admin "Категории сайта" → Filters: switching "Автоматически" → "Свой список" ticks exactly what the category page shows now (the parent's list when inherited, else the automatic one);
  "Свой список" can't be chosen before the specs are loaded (it gave an empty list). "Экран" filter was twice on the Ноутбуки section (led-filters.ts lists are now de-duplicated). Deployed.
- 2026-12-17 — Admin products list: header «Цена прайса / ֏ (цена на сайте)» on two lines (narrower column); no empty gap between the checkbox and the code (the 220px name width had moved to the code column). Deployed.
- 2026-12-17 — **Access `Прайс-Лист` = Нет → not on the site** (owner's decision; `p.in_price_list` in `SELLABLE`, price.ts: catalog, search, orders, counts, sitemap). It comes back by itself when Access says Да.
  Product card: "Показывать на сайте" is unticked and disabled then, with a reason (the saved `is_visible` is not changed); products list: tag "не в прайс-листе" and filter "Прайс-лист" (`?pl=yes|no`). 59 in-stock products hidden by it at the start. Deployed.
- 2026-12-17 — Site menus (tree, catalog popup, top menu, `/catalog`, home) leave out categories with no products on the site (`/api/shop/categories`); they come back by themselves. The page itself still opens by a direct link (led.am redirects). Deployed.
- 2026-12-17 — Admin products list: column "Категория Access" removed (its filter and the product card row stay). Deployed.
- 2026-12-17 — **Missing brands added** (`backend/src/photos.ts` `MORE_BRANDS` + `BRAND_SPELL`, tried only when no brand of the main `BRANDS` list is in the name — **add new rare brands there**): in-stock products without a brand 109 → 10 (6 Noname, 4 without a maker). Own builds "Компьютер LED …" = brand **LED Computers** (owner's OK); left out of the home page "Brands" block. Deployed.
- 2026-12-17 — **Warranty field on products and site categories**, as on old led.am (without / 1 / 3 / 6 / 12 / 24 / 36 months): product card → "Данные сайта", and "Категории сайта" → category form. Product's own value > nearest category that has one > nothing (`backend/src/warranty.ts`, columns `products.warranty`, `site_categories.warranty`: months, 0 = without, null = not set; migration `Warranty1765700000000`). Product page: the shield line in the buy box, a "Гарантия" row in the specs, JSON-LD; not set = the old "Official warranty" line. All values start empty (Access `Типы`.`СрокГарантии` and led.am's `warranty` / `category_warranty` are not copied). Deployed.
- 2026-12-17 — Warranty field: months are typed by hand (any whole number 0–120, e.g. 5 or 45; `WarrantyField` in `admin/src/warranty.tsx`); the led.am values are quick buttons under it, "× clear" = back to the category's. Deployed.
- 2026-12-17 — Warranty list from led.am for the store to check: `Design/garantiya-led-am-2026-12-17.xlsx` (not in git; sheets: categories with a proposed value, products with their own value; yellow column = the store's decision, hidden `id` column = our category / product id for the import). From the 9 Nov dump; led.am stores warranty as ids (1 → none, 11 → 1, 10 → 3, 12 → 6, 13 → 12, 14 → 24, 15 → 36 months). **Nothing is written to the site yet.**
- 2026-12-17 — **Warranty terms copied from led.am as they are** (owner's decision, no store check): 64 site categories + 1 373 products whose led.am term differs from their category's (169 of them on the site now; sold-out ones are ready for when they return). Of 1 111 products on the site: 699 = led.am, 110 get the category's term although led.am had none, 302 have no term ("Official warranty" line). Journal author "Импорт гарантии с led.am". DB backup `/root/led-db-backup-20261217-pre-warranty-import.dump`.
- 2026-12-17 — Admin "Скидки": the form has its own address (`/discounts/new`, `/discounts/<id>`; the list stays on `/discounts`), so back, refresh and the menu item work; "Товары" opens `/discounts/new` prefilled. Rule buttons are normal size with icons and say what they do (Выключить / Включить · Изменить · Удалить); hints why Save is disabled, warning when the last day has passed. Deployed.
- 2026-12-17 — Admin "Скидки" form: brand list rows on one line again (checkbox, name, count); the form's `label` grid style had leaked into the picker. Deployed.
- 2026-12-17 — **Product photos, round 14: the rest from old led.am** (owner's request). 58 in-stock products had no photo; besides the site search, file names were taken from the old site's dump
  (`image` column, also finds hidden products; files open at `led.am/img/product/big/<file>`). Every photo viewed: **33 products saved** (50 photos). Not used, led.am's photo is wrong: 16653 / 16654 (CoolMate PSU → Cooler Master),
  16744 (Lenovo V15 → ad with Windows 11 Pro / 672 GB), 14817 (2.0 mm pad → "0.5 mm"), 13126 (DIMM → SODIMM), 11475 (mouse → speaker dock), 11329 (PSU → screws), 14834 (tray CPU → box), 15619 (ad badges),
  16656 (marked as AI-generated). No photo on led.am: 15 others. List: `/root/led-photos-round14-oldled-20261217.json` (rollback = clear their images).
- 2026-12-17 — **All fields of led.am's "Параметры" table moved to our site** (owner's request). `backend/src/led-values.ts` is now generated by `tools/old-led-specs/` (README there): live led.am pages of the
  in-stock products + the November dump for sold-out ones (4 980 products compared). Most values were already read from the names; new ones for 2 500+ products (about 280 values on products on the site now): colour, cooler sockets / fan size / speed,
  graphics chipset / type / series, cooling type, ports, contrast, power source… New keys `sims`, `camera_mp`, `ups_type`. Cooler socket list replaces the general "Intel / AMD" (filter still has Intel and AMD).
  Graphics fields are shown on the product page where our "Видеокарта" row is missing (cards, boards). The name and admin corrections still win over led.am. Not taken: "Наличие" (stock = Access), CPU cores (67 of 104 checkable values wrong on led.am).
  Images before: `/root/led-images-before-ledparams-*.txt`. Deployed.
- 2026-12-17 — Admin product card: site categories, photos and change history moved into the left column under the Access data (`.pr-left`), next to the long "Данные сайта"; one column (≤1100px) keeps the old order. Deployed.
- 2026-12-17 — **Configurator (`/assembly`): real compatibility checks**, rules in `web/src/lib/compat.ts` (pure code, server + browser; **new CPU / graphics card power → `CPU_W` / `GPU_W` there**). Like old led.am, products that can't work with
  the chosen ones are hidden from the lists, but in every direction (board ↔ CPU ↔ memory ↔ cooler: socket, DDR type, cooler mount, cooler TDP < CPU TDP, AMD A-series on A520/B550); "Показать и несовместимые" shows them in their own group.
  Warnings: memory modules > slots, M.2 drives > slots, CPU without graphics and no card, TRAY CPU without a cooler, monitor with no common port, weak PSU. Missing data = "the manager will confirm", never "compatible".
  Recommended PSU = peak watts by model × 1.2 + 50 (Core Ultra counted as 60 W before). Case with a built-in PSU → PSU row not required. One CPU / board / cooler / card / case / PSU; memory and M.2 limited by the slots.
  Lists without M.2 heatsinks, monitor arms, UPS batteries, external SSDs, SAS disks. A build with warnings can still go to the cart. Not checked (no data yet, step 3): max memory of a board, CPU generation / BIOS, sizes in the case.
  Web image before: `/root/led-web-image-before-compat-*.txt`. Deployed.
- 2026-12-18 — **Configurator step 3: sizes, max memory, CPU generations; AI fills the missing data** (owner's request). `backend/src/compat-ai.ts`, table `product_compat`, admin **"Совместимость (AI)"** (`/admin/compat`), README section.
  The client's OpenAI key with web search finds, for in-stock boards / CPUs / coolers / graphics cards / cases / monitors, only what name, led.am and admin corrections don't give; every value has a source link and a range check.
  Auto every 10 min for new / renamed products (switch, **on**); gaps retried once after a week, then by hand on the product card → Specs (AI values are marked "AI ↗" there). First run: 191 products, 23 still with gaps (CoolMate cases, watts of some Ryzens).
  New spec keys (no filters): `max_ram`, `cpu_gens`, `cpu_tdp`, `power_max`, `card_len`, `cooler_h`, `radiator`, `board_forms`, `max_gpu`, `max_cooler`, `radiators`. New checks in `web/src/lib/compat.ts`: CPU generation by chipset (table `CHIPS` — **add new chipsets there**), BIOS note,
  board form / card length / cooler height / radiator vs case, max memory. Don't let the AI decide integrated graphics of Core / Ryzen (it got the 5600X wrong). Home "Top builds" now pass the same checks (before: a cooler of the wrong socket, an ATX board and a 420 mm radiator in a small case).
  `AI_COMPAT=off` stops it. DB backup `/root/led-db-backup-20261218-0010-pre-compat-ai.dump`, compose `led-compose-backup-20261218-0010.yml`, images `/root/led-images-before-compat-ai-20261218-0010.txt`. Deployed.
- 2026-12-18 — **Customer status (Bronze / Silver / Gold)** — admin **"Статусы клиентов"** (`/admin/loyalty`, `admin/src/loyalty.tsx`, `backend/src/loyalty.ts`, settings `site_blocks` 'loyalty'):
  tiers (name HY/RU/EN, purchases from ֏, discount %, card look bronze/silver/gold/platinum/black/brand, optional perk), rolling period (default 12 months), "count old led.am orders" (all but 'process' — led.am never marked orders done);
  new-site orders count only when "Done". Defaults 500 000 → 5 %, 1 000 000 → 8 %, 2 000 000 → 10 %. Live ladder: customers per tier for the unsaved draft, top customers. Customer card: status block + **hand tier** (a floor, optional end date, note; logged).
  Orders: logged-in customer (not admin "view as") gets each line = min(site price, base − tier %, rounded to 100) — never stacks with sales; stored on the order (`loyalty_tier/pct/saved`), shown in the admin order card and staff e-mail.
  `POST /api/shop/orders/quote` prices the cart; checkout + 1-click show the status line and total, guests see a "log in — up to N %" teaser; account overview shows the virtual card (3D tilt), progress to the next tier, ladder.
  Migration `Loyalty1765900000000`. Tested live (hand Silver: 297 200 → 273 400 ֏; bad ladder 400; no token 401), test rows removed. DB backup `/root/led-db-backup-20261218-pre-loyalty.dump`, images `/root/led-images-before-loyalty-20261218.txt`. Deployed.
- 2026-12-18 — **Login journal + "remember me" + new admin home.** Table `login_log` (migration `LoginLog1766000000000`; `backend/src/login-record.ts` writes, `login-log.ts` reads `GET /api/admin/login-log/customer|admin/:id`, super admin): every successful login of a site customer (password / registration / reset) and admin user, plus wrong-password tries on a known account; time, IP (Cloudflare `cf-connecting-ip`), country, browser, remember. Kept 6 months, the last 10 of each person always (daily, log-cleanup.ts). Admin: "🕘 Входы" button in the customers list, customer card and "Сотрудники" → window with the list. Admin login: **"Запомнить меня"** (on by default) = 30-day token in localStorage; off = 12 h token in sessionStorage (gone with the browser). **Admin home** (`admin/src/dashboard.tsx`, `GET /api/admin/dashboard`): attention list (new orders / waiting > 1 h, payments to check / to charge, AI photo + category reviews, products without category / photo / price / not in price list, failed admin logins ≥ 3, setup gaps Telegram / SMTP / online payment / MAIL_DEV_LOG), KPIs today / 7 days / 30 days / customers, 14-day sales bars, orders in work, best sellers 30 days, catalog meters, staff logins; refresh 30 s. Deploy note: the first API image crashed on start (import cycle auth ↔ login-log), API down ~4 min, fixed. DB backup `/root/led-db-backup-20261218-1558-pre-loginlog.dump`. Deployed.
- 2026-12-18 — Admin sidebar: the menu scrolls inside the sidebar when it doesn't fit the screen (last items were hidden below). Deployed.
- 2026-12-18 — Account status card: long tier names ("Առանց կարգավիճակի") stay right of the chip, font scales with the card width (container query), card number on one line. Deployed.
- 2026-12-18 — **ACBA test gateway connected**: server `.env` EGW_URL (mpi-test.acba.am), EGW_MERCHANT, EGW_TERMINAL, EGW_KEY_TEXT (= ACBA's merchantpass, from access.txt); compose passes EGW_KEY_TEXT. `/api/shop/pay/config` → online:true, so checkout offers "card online". Gateway reachable from the api container. Test environment has no 3D Secure (bank). Test cards are in access.txt; a real test payment must be done by a person. Backups `/root/led-env-backup-*-egw`, `/root/led-compose-backup-*-egw.yml`.
- 2026-12-18 — Admin "Страницы сайта" → Контакты: the contact cards (address / phone / e-mail / hours), the "Addresses and departments" rows and the WhatsApp / Viber buttons are now editable blocks (`contacts`, card parts `rows` and `msgr` in `admin/src/page-builder.tsx`); phones / e-mails typed as text get their tel: / mailto: links by themselves (`autoHref`). The contact form and the map stay fixed. Round-trip checked: contacts HY/RU/EN saved unchanged. Deployed.
- 2026-12-18 — Admin menu: "AI тексты" item removed (the SEO template fills empty texts by itself every 10 min, so the bulk page had nothing to do). Page `/admin/ai-texts` still opens by its address; the product card's "✨ Заполнить AI" stays. Deployed.
- 2026-12-18 — Admin sidebar: "Категории" (Access), "Синхронизация", "Таблицы Access", "Импорт CSV" are no longer menu items — a small ⚙ button next to the language/theme switches opens them (blue ring when one of them is open). Deployed.
- 2026-12-18 — Admin menu: "Журнал" moved to the end (after Telegram). Deployed.
- 2026-12-18 — Site header: logged-in customer sees their first name under the account icon (blue, green dot on the icon; from led-user cache), link → /account. Deployed.
- 2026-12-18 — Account → password: "Log out on all devices" button styled (light red, logout icon, fills red on hover; full width on phones; `.ac-all` in app.css). Deployed.
- 2026-12-19 — Phone gallery right arrow, take 2: the closed contact menu's box (`.fab-menu`) still caught taps over the arrow when the photo sat low on the screen (`.fab>*{pointer-events:auto}` had switched it back on). Now only `.fab-btn` and an open menu take taps (app.css). Deployed.
- 2026-12-19 — Home on phones: catalog popup had white strips left/right (home.css phone `.wrap` padding applied to `.mega-in`); `.wrap.mega-in{padding:0}` in app.css. Deployed.
- 2026-12-19 — Product page "Delivery and payment" card: each row = grey label above the value (side-by-side wrapped unevenly in HY). Deployed.
- 2026-12-19 — Product "Delivery and payment" card: gradient icon tiles per row (truck blue / pin green / phone purple, gentle loop animation, shine + tilt on hover; contact row is the tel: link). Deployed.
- 2026-12-19 — Buy-box perks use the same gradient icon tiles (truck / pin / shield orange / card teal); delivery card rows left-aligned (were pushed right by space-between). Deployed.
- 2026-12-19 — Perk icons: shield centred (animations scale around the icon centre; shield now glows instead of growing); no gap between perks (site.css grid + grid-row span stretched rows). Deployed.
- 2026-12-19 — Perk/delivery icon tile classes renamed `dv-tr/st/sh/cd/ph` (`.sh` is the site's section-heading class and pushed the warranty icon off-centre + added a gap). Deployed.
- 2026-12-19 — Product spec table on phones: long one-word labels (Վիդեոհիշողություն) wrap inside their column instead of running under the value (`overflow-wrap:anywhere` on dt/dd). Perk icon tiles already show on phones. Deployed.
- 2026-12-19 — Phone catalog popup: scrolling it no longer moves the page under it (`overscroll-behavior:contain` on `.mega`, `html`+`body` locked while `body.mega-open`; app.css). Deployed.
- 2026-12-19 — **Tablet pass** (headless Chrome, 25 page types × 360–1280 px: no sideways scroll, no cut text). Fixes in app.css (old template rules in site.css won): top menu at 761–1100px = even 3×2 grid (was 5 + 1); configurator one column ≤1000px, rows stacked (icon · name / full-width select / qty · price) at 701–1200px (select was squeezed to a few px, qty/price spilled out of the cards at 768–1024); header icon labels on one line, "Catalog" button keeps its width; gap under the icon chain of the home configurator card. Deployed.
- 2026-12-20 — Configurator rows with a chosen part (≤1200px): the product select covered the qty box (assembly.css ≤700 rule stretched it full width over the template's grid areas). One layout in app.css for ≤1200px: icon · name · price · × / select · qty. Checked with 15 parts chosen at 375/768/1100/1280 (no overlap). **Test the configurator with parts selected — empty rows hide qty/price.** Deployed.
- 2026-12-20 — Configurator rows, final layout (≤1200px): "icon · name · price · ×" / "select · qty" (qty spans the price + × columns; no `grid-column` reset after `grid-area`). **Cart on phones (≤600px)**: full-width photo slider with all product photos (`CartGal` in ShopPages.tsx, scroll-snap + dots; `/api/shop/products/by-ids` now returns `images` (max 8), stored as `imgs` in the cart item), then name/specs, then a bar delete · qty … price. Deployed (api + web).
- 2026-12-20 — Cart photo slider fixed: 4:3 frame (max 300px), photo absolute + `contain` (was cut; percent heights don't resolve in the flex track), no vertical scroll; ≤360px used the old 3-column cart areas (photo 62px) — overridden with `.sp-list .sp-row`. **Favourites on phones (≤600px)**: same slider (`CartGal`), one card per row. Measured in headless Chrome with an 8-photo product at 320/360/375/557. Deployed.
- 2026-12-20 — Footer newsletter block ("Առաջինն իմացեք…" + Subscribe) hidden (owner): it never saved anything. Commented out in `web/src/components/Footer.tsx`; restore when subscribers get a backend. Deployed.
- 2026-12-20 — Contacts "Addresses and departments": new list design (bordered rows, label above value, blue phone links; `.ip-hours` in app.css). Data fix: the 19.12 admin edit left HY "Վաճառք" row's `</b>` unclosed (whole list collapsed) and RU/EN had lost the contact form — **the block editor dropped the bare `[[form]]` text node on every save**; fixed in `parseCard` (admin/src/page-builder.tsx), stored HTML repaired (HY sales = 010 only, as edited). DB backup `/root/led-db-backup-20261220-0151-site_blocks-contacts.dump`. Deployed.
- 2026-12-20 — **Login limits fixed**: all rate limits (admin login, shop login / registration / reset / orders) counted Cloudflare's edge address, not the visitor. `clientIp()` (`backend/src/login-record.ts`) takes `cf-connecting-ip` only when the request comes from a Cloudflare range (the origin is reachable directly, so the header alone could be faked; **update `CF4`/`CF6` if Cloudflare publishes new ranges**). Admin login: 10 tries / 15 min per visitor IP + 10 wrong passwords / 15 min per account. Tested live: 11th try → 429, a faked header sent straight to the origin is still counted by the real IP. Image before `/root/led-api-image-before-loginlimit-*.txt`. Deployed.
- 2026-12-20 — Admin "Страницы сайта" builder: "Две карточки рядом" block no longer splits into an empty left column (its section class `pb-pair` matched the 2-column grid rule → now `div.pb-pair`); row/messenger inputs shrink, so ↑ ↓ ⧉ × stay inside the card. Deployed.
- 2026-12-21 — **Admin-only Telegram alerts** (admin "Telegram" page → second part "Уведомления администратору"; `backend/src/admin-alerts.ts`, `admin/src/admin-alerts.tsx`, super admin only): own bot token (or "use the order bot"), own chats (private chat with the owner), master switch + **a switch per alert**: new in-stock products not ready for the site (no price / price list / site category / photo / description; once, 30 min after first seen; first run only records the old ones), AI photo queue paused, storefront / admin / DB / Access sync down → back up (with downtime), agent error, API restart (off by default), low disk, new order waiting > 1 h, payment to review, ≥ 5 wrong admin passwords in 15 min, admin login from a new IP, daily summary 09:00 Yerevan (+ "send now" button). Settings `app_settings` 'admin_alerts', sent-memory 'admin_alerts_state'. **API down** is sent by the host watchdog `/opt/led-computers/watchdog.sh` (copy `deploy/watchdog.sh`, root cron every minute; token cached in `/root/.led-watchdog`, chmod 600). Not set up yet: needs the bot token + /start from the owner. Images before `/root/led-images-before-adminalerts-*.txt`. Deployed.
- 2026-12-21 — Admin alerts follow-ups: bot = @ledcomp_orders_bot (order bot @ledcomp_bot), owner's private chat added, alerts on. Green "✓ saved · HH:MM" pill (hides after 6 s);
  daily summary time editable (`dailyAt`, Yerevan). New alerts (own switches, on): **AI photos waiting for confirmation** (`photo_review`) and **AI category suggestion waiting**
  (`cat_review`) — in-stock only, each product once, links to the review pages; daily summary shows both counts. "Привязка товаров" card + dashboard "AI ждёт проверки" now count
  in-stock only (showed 2 for sold-out products while the list was empty). Deployed.
- 2026-12-21 — **ACBA MAC key.** ACBA: the HMAC_SHA1 key (hex) is made by us; their answer lists 8 signed fields (TERMINAL, TRTYPE, AMOUNT, CURRENCY, ORDER, BACKREF, TIMESTAMP,
  NONCE) vs the spec's 15. Probe from the api container: the test gateway accepts **any** P_SIGN (even a wrong one) → no key installed there yet. Test key generated: server
  `/root/egw-test-key.txt` (600), encrypted zip `Contracts/ACBA-test-MAC-key.zip` (AES, open with 7-Zip), sent to ACBA 21 Dec, password by phone. **Not in .env yet** (still
  `EGW_KEY_TEXT` = merchantpass). When ACBA confirms: back up .env, set `EGW_KEY=<hex>`, drop `EGW_KEY_TEXT`, `docker compose up -d api`, rerun the probe (15 / 8 / wrong), fix
  `REQ_MAC`, add the 8-field list to `RESP_MAC`.
- 2026-12-21 — **English product names on /en pages** (`backend/src/names-en.ts`, table `product_names_en`, migration `NamesEn1766100000000`): the client's OpenAI key translates the Access (Russian) name — only the Russian words, brands/models/codes kept — 40 names per request, every 10 min for in-stock products with no English name or renamed in Access since (new products too); first run 398, all in-stock within ~30 min. API sends `nameEn` next to `nameHy`; web `swapName(d, lang)` / `swapPage()` (i18n.ts) replaces `swapHy`; /en requests marked by proxy.ts header `x-led-en: 1` (api.ts). Search also matches English names. Slugs/URLs unchanged. `AI_NAMES=off` stops it. DB backup `/root/led-db-backup-20261221-1616-names-en.dump` (taken just after the migration — the pre-deploy backup command failed; migration only adds a table). No image ids saved before (same failed command); roll back by the previous git commit. Deployed.
- 2026-12-21 — Admin product card → "Данные сайта": field **"English name (/en pages)"** (`nameEn` in `PATCH …/web`, `GET …/web/specs` returns `nameEn` / `nameEnBy`). Typed by hand → `product_names_en.by = 'admin'`, the AI never overwrites it; emptied → row removed, AI translates again. Logged (`product_web`, `name_en`).
- 2026-12-21 — **Telegram bots swapped** (owner): orders now go through **@ledcomp_orders_bot**, admin alerts (and the host watchdog, which reads the DB) through **@ledcomp_bot**; chats unchanged. Only `token` + `botName` swapped in `app_settings` 'telegram' / 'admin_alerts' (before: `/root/led-tg-settings-before-swap-20261221.tsv`). Test message from each bot to the owner OK. Davit (order chat) must press Start in @ledcomp_orders_bot or he gets nothing. Status edits of orders sent before the swap can't be edited by the new bot.
- 2026-12-21 — **Client QA report** (`docs/led_creativeweb_am_bug_report.pdf`, 17 Dec, 20 items) — fixed: currency switch ֏/$ hidden (prices only in ֏); footer social buttons are links (Facebook / Instagram / YouTube from old led.am, WhatsApp / Viber; Telegram dropped — no channel), footer phones / e-mail `tel:` / `mailto:`; Idram chip / text removed from footer, cart, product page (not offered at checkout; how-to-pay page text left as led.am wrote it); store hours everywhere = contacts page (Mon–Fri 10:30–19:30, Sat 11:00–16:00; were 10:00–19:00 / Mon–Sat); contacts form columns fit the card (`.ip-form` minmax, inputs width 100 %); "1 product" / "1 товар" (`productsWord()` in i18n.ts); "առկա է" with a non-breaking space; ✕ → × (glyph missing in some fonts), compare remove = SVG; checkout / payment breadcrumbs start with "Home" not "LED". Already fixed earlier: English names (BUG-09), configurator heatsink / battery (BUG-10). Not changed: noindex (test site on purpose), configurator cart with warnings (owner's rule 17 Dec), "Կիկյան" (our text is Կիևյան — the tester misread "և"), "Իրան" (= led.am's word for PC case), "րադիատոր" / "м)" / BRIX "Մոնոբլոկ" (Access Марка2 / name data — the store fixes in Access), missing photos / logos, floating call button position. DB backup `/root/led-db-backup-20261221-1628-pre-qa.dump`, images `/root/led-images-before-qa-20261221-1628.txt`. Deployed.
- 2026-12-21 — **Header ֏ / $ switch back** (`web/src/components/Currency.tsx`): rate = latest USD row of Access `Курсы` (КодВалюты 1, newest Дата / КодОперации; now 365 from 20.12) via `GET /api/shop/rate` (cache 5 min). With $ chosen (localStorage `led-cur`) every "N ֏" text on the page is shown as "$x" (whole dollars ≥ 100, cents below), following React updates (MutationObserver); display only — prices, orders, payment stay ֏; checkout and tracking pages always ֏ (switch disabled there); `data-amd` opts a block out. Images before `/root/led-images-before-currency-*.txt`. Deployed; not clicked through in a browser yet (Chrome extension offline).
- 2026-12-21 — Checkout summary: the item qty badge was still cut at the top (the orders.css padding rule lost to shop.css, which loads later) → `.co-its.co-its` padding 10px. Deployed.
- 2026-12-21 — QA follow-ups: product images carry the product name as alt (cart, favourites, checkout, search dropdown, catalog popup, slider, gallery); footer gets 96px bottom room and the call button is 50px on phones (BUG-11). **Brand logos** (BUG-13): official logo files from the makers' sites in `web/public/brand-logos/` (Lanberg, Orico, Patriot, Genesis, Sven, CrownMicro, Ugreen, Thermaltake; `IMG_LOGOS` in `components/brand/BrandLogo.tsx`, home Brands block + brand pages; grey, own colours on hover, white logos as dark silhouette). XYZ has no official site, stays a text tile. Status of the client report: `docs/led_creativeweb_am_bug_report_status.pdf`. Deployed.
- 2026-12-21 — Top bar Help dropdown trigger is a `<button>` (`.tl-btn`), not an `<a>` without href (QA BUG-20). Status report refreshed: 14 fixed, 1 partly (BUG-13: XYZ logo, some photos), 3 on purpose, 2 untouched (BUG-15/16, Access names). Deployed.
- 2026-12-21 — Configurator (QA BUG-04, client's recommended fix; replaces the 17 Dec owner rule): "Add to cart" disabled until all required (*) parts are chosen (missing list shown, `.asm-need`); with conflicts (non-`ask` issues) only after ticking the override checkbox (`.asm-ovr`). `Assembly.tsx`. Deployed.
- 2026-12-21 — **ACBA payment keys in use (RSA/SHA1).** ACBA support: use the key files they sent (`payment/merchant.7z`, git-ignored: `global_merchant_private.pem` (encrypted, password = merchantpass), `global_merchant_public.pem`, `processing_public.pem` = bank). `payments.ts`: `EGW_RSA_KEY` + `EGW_RSA_BANK` (file paths) → P_SIGN = hex RSA-SHA1 (PKCS#1 v1.5) of the same MAC source, answers verified with the bank key; password `EGW_RSA_PASS` or `EGW_KEY_TEXT`; `EGW_REQ_MAC` overrides the request field list; ACBA's 8-field list added to `RESP_MAC`. Server: keys in `/opt/led-computers/egw/` (root:1000, 640), mounted `./egw:/run/egw:ro`; `.env` EGW_RSA_KEY/EGW_RSA_BANK. The HMAC test key sent to ACBA earlier is not used. Probe: the test gateway still accepts any P_SIGN, so the signature can't be proven yet — a person must pay with a test card. Online payment was off ~2 min during the switch (empty EGW_RSA_PASS beat the `??` fallback; fixed with `||`). Backups `/root/led-compose-backup-*-rsa.yml`, `/root/led-env-backup-*-rsa`, `/root/led-api-image-before-rsa-*.txt`. Deployed.
- 2026-12-21 — Admin product card, AI photo suggestions: × on each suggested photo removes it; "× Убрать все предложения" removes them all (a batch job waiting for review is marked skipped, so it leaves the review list; single removals of batch suggestions are remembered in the browser, `led-photo-hide-<id>`). Saved product photos are not touched. BUG-07 marked fixed in the QA status report; BUG-13 note: all XYZ products have photos. Image before `/root/led-admin-image-before-rmcand-*.txt`. Deployed.
- 2026-12-22 — **First ACBA test payments**: bank approved LED-105019 twice (RC 00), so our RSA request signature works. But the browser return has only RC/ORDER/ACTION/TRTYPE/APPROVAL/TERMINAL (no P_SIGN, AMOUNT, RRN, INT_REF…) and the bank never calls `/api/shop/pay/egw/notify` → site refuses the unsigned answer, payment stays "started", order "pending". Asked ACBA for the full signed answer + server notify + their P_SIGN field list; waiting. Then retest; set `EGW_RESP_MAC` if their list differs; test capture / release. Test orders LED-105016…105019 to cancel. No code change.
- 2026-12-22 — Configurator on desktop (>1200px): the remove × of a chosen part wrapped onto a second line under the icon; columns are now pinned (icon · name · select · qty · price · ×) in app.css. Deployed.
- 2026-12-22 — Configurator: native <select> replaced by an own picker (`web/src/components/assembly/PartPicker.tsx`, `.pp-*` in app.css): button with photo + name (green background when the chosen part fits, red with conflicts), panel in <body> with search (name / code), sort (default / cheaper / pricier), photos, prices; compatible products on green with ✓ «Подходит», incompatible on red-grey in their own group (behind «Показать несовместимые (N)» unless the page box is on); ↑ ↓ Enter Esc; bottom sheet on phones. Not clicked through in a browser yet (Chrome extension offline). Web image before `/root/led-web-image-before-picker-*.txt`. Deployed.
- 2026-12-22 — Configurator: part price vertically centred in its row (site.css card `.pr` rule pushed it down; override in app.css). Deployed.
- 2026-12-22 — Configurator: **print / PDF sheet** (`web/src/components/assembly/AsmPrint.tsx`, `.ap-*` in app.css; only it is printed): logo + contacts + hours, number PC-YYMMDD-HHMM + date, parts table (type, photo, name, code, qty, price, sum), compatibility result + warnings + recommended PSU, items count, free assembly, total, notes (no invented terms: no VAT / validity claims), signature lines, footer; A4, PDF file name LED-Computers_<title>_<date>. Print button disabled with an empty build. Checked by rendering a PDF in headless Chrome. Mice row: only names starting with Мышь/Mouse, no mouse pads (SVEN MP-G01S pad was listed). Deployed.
- 2026-12-22 — Admin "Главная страница": the quick-links card spans two grid rows, so there is no empty gap under a short slider card. Deployed.
- 2026-12-22 — **Home "Top ready builds" managed in the admin** ("Главная страница" → «Готовые сборки», `admin/src/home-builds.tsx`): Automatic (the old name rules, `web/src/lib/builds.ts`; preview of what the site shows + "start from the automatic ones") or up to 4 **own builds**: look (office / gaming / ultra colours), tab name HY/RU/EN, a product per role (CPU, board, RAM, SSD, case, PSU required; GPU, cooler optional) picked by name/code in the role's category, "if a part sells out: hide the build / replace it automatically". Each build is checked live by the configurator rules through the new public Next route **`/build-check`** (`?cpu=…&mb=…` or `?auto=1`; remark texts moved to `web/src/lib/compat-text.ts`); a build with a conflict or a missing required part is not shown on the site. Saved in `site_blocks` 'home' `builds` {mode, items[{k, title, gone, parts}]}. **"✨ Предложить AI"** (`backend/src/site-builds.ts`, `POST /api/admin/home-builds/ai` {k, budget?, note?}, admin only): client's OpenAI key picks from the in-stock products of the configurator categories (code, name, 5 specs, **public site price** for the budget; no cost / stock / customers), may use only listed codes; result checked by `/build-check`, one retry on conflicts or budget outside ±10 %; nothing saved until "Use" + Save. Tested on the server: gaming 700 000 ֏ → 767 400 ֏ (i5-14400F + RTX 4070 Ti SUPER), 35 s; office → 193 500 ֏ (i3-12100, no GPU), 16 s; both without conflicts. Admin card not clicked through in a browser yet. Images before `/root/led-images-before-homebuilds-*.txt`. Deployed.
- 2026-12-22 — Admin "Страницы сайта": the WhatsApp / Viber buttons block also takes **Telegram** (`@username` or t.me link → `https://t.me/<name>`, blue pill `.ip-tg` in app.css); save result shown as a pill at the bottom right (hides after 5 s). Found: phone numbers are hard-coded in ~10 places of `web/src` (TopBar phone menu, floating contact button — its Telegram item links to bare `https://t.me/`, Footer, InfoPage call box, cart, orders / tracking texts, product JSON-LD, print sheet, auth errors); only the contacts page body is editable. Offered the owner one admin "Contacts" setting for all of them. Deployed.
- 2026-12-22 — **Admin «Контакты»** (`/admin/contacts`, `admin/src/contacts.tsx`, super admin; `site_blocks` 'contacts', `cleanContacts` in site-blocks.ts; public `GET /api/shop/blocks/contacts`): phones (order, first = main, "в подвале" flag), WhatsApp / Viber numbers, Telegram username, e-mail + service e-mail, address + hours HY/RU/EN, Facebook / Instagram / YouTube. Empty messenger / social = hidden. Site: `web/src/lib/contacts.ts` (defaults = the old hard-coded values; `getContacts()` in api.ts on the server, `<ContactsProvider>` in the layout for the browser). Used by: top bar phone menu, floating contact button (its broken bare `t.me/` item now shows only when Telegram is set), footer, help pages' "Have a question?" box, cart, product page (call link + "order by phone"), checkout / 1-click / tracking texts, login error texts, configurator print sheet, home JSON-LD, pick-up / showroom lines (i18n `t()` override `setTextOverride`), template texts of the info pages (`cText` replaces the old main phone / hours / address), contacts form e-mails. **New contact text → use `lib/contacts.ts`, never type the number.** The /contacts page body stays in «Страницы сайта». Tested live via the admin API (bad Telegram / link 400; changed main phone, Telegram, hidden WhatsApp, hours shown on cart / delivery pages), restored, test rows removed. Images before `/root/led-images-before-contacts-*.txt`. Deployed.
- 2026-12-23 — **Owner's 10 points** (commit 0cb5070; image ids before: `/root/led-images-before-tenpoints-20261223.txt`). Configurator HY names: «Պերիֆերիկ սարքեր», «Տեսաքարտեր», «Իրաններ» (+ «Իրան և սնուցում», compat texts).
  Print sheet: company «Քոմփսթայլ» ՍՊԸ instead of the e-mail (RU / EN spelling is our transliteration, to confirm); phones / address / hours now really come from admin «Контакты» (were hard-coded). **No cash when one product costs more than
  300 000 ֏** (unit price, not the order total): checkout option + product page line hidden, API refuses (`no_cash`; 1-click → card); constant `CASH_MAX` in `web/src/lib/pay.ts` **and** `backend/src/orders.ts`. Account orders: every item links to its
  product (`/product/p-<code>`; sold out → its category) and shows the warranty: green "until", red "ended", grey none / not received yet. Term = the product's / category's **current** months (not stored on the order), from the day the order became
  "Done" (site orders) or the order date (old led.am orders). Admin alert "many wrong passwords": tries with an unknown e-mail were never recorded → now `login_log` with subject_id 0, method `unknown`; Telegram sends retry on network failure.
  Phones: footer contacts full width, sort menu texts visible again. Home slider: name + specs are links. Checked locally in headless Chrome.
- 2026-12-23 — **Bought items keep their warranty term** (owner's rule; replaces "current months" above): `customer_order_items.warranty` (migration `OrderWarranty1766200000000`), saved when the order is placed (`saveOrderWarranties` in `backend/src/warranty.ts`); old orders get today's term at the first API start,
  items without a term get the first one set later (every 10 min). A saved term is never overwritten. Account page reads only the saved term. Tested on an in-memory PostgreSQL.
- 2026-12-23 — Close buttons (phone filters, catalog popup, 1-click window, configurator list): the "×" character sat off the middle of its button → drawn `CloseIcon` (`web/src/components/CloseIcon.tsx`). **Use it for new close buttons, not the character.** Measured in headless Chrome: centred.
- 2026-12-23 — Account orders: an item that isn't on sale now (out of stock / hidden) has no product link, only the "not on sale now" note (owner's request; before, the link opened its category). The three entries above are deployed (46b5506); 2 828 of 4 091 old order items got a term. DB backup `/root/led-db-backup-20261223-pre-order-warranty.dump`, image ids `/root/led-images-before-order-warranty-20261223.txt`.
- 2026-12-23 — Configurator: optional row **"Second SSD"** (`ssd2` in `lib/compat.ts`; same product list as `ssd`, `listKey()`). Both rows share the board's M.2 slots: on a one-slot board a second M.2 drive is hidden as incompatible, otherwise too many = warning. One SSD in either row satisfies the required SSD. Checked in headless Chrome (1280 / 375 px).
- 2026-12-23 — **Catalog popup opens on the current category** (`Header.tsx` `goHere`): on a category page the popup starts on that section, its group is highlighted (`.here`), and on phones the section tab and the group are scrolled to the middle of the screen. Other pages open as before.
- 2026-12-23 — **"Payment is only in drams" note next to $ prices** (`web/src/components/UsdNote.tsx`): always in the HTML, visible only with `body.cur-usd` (set by Currency.tsx). With the exact ֏ sum on the product page, cart, 1-click and configurator totals; short line on cards, slider, ready builds, favourites, compare. New price block → add `<UsdNote>`.
- 2026-12-23 — Admin "Покупатели": **"+ Добавить покупателя"** (`POST /api/admin/customers`, super admin only): phone or e-mail required and must be free (409 with the existing customer's number), optional password (empty = can't log in until one is set), type, company, address, note; `customers.source = 'admin'`, logged. Staff are still added in "Сотрудники". Tested on an in-memory PostgreSQL and in headless Chrome.
- 2026-12-23 — Deployed (c93f33a, api + admin + web): second SSD, catalog popup on the current category, drams note, add customer. Image ids before: `/root/led-images-before-addcustomer-20261223.txt`. No database change.
- 2026-12-23 — Admin "Новый покупатель": type «Компания» shows the field **«Статус клиента»** (tiers from «Статусы клиентов»), Silver by default; saved as the hand status (`loyalty_tier` in `POST /api/admin/customers`, no end date, logged). Other types: no field, no status. Tested on an in-memory PostgreSQL and in headless Chrome. Image ids before: `/root/led-images-before-newcustomer-status-20261223.txt`.
- 2026-12-23 — **Customer-status price shown next to product prices** (`web/src/components/MyPrice.tsx`, "Your price … · Silver −5%"): cards, product page + sticky bar, home slider, ready builds, cart, favourites, compare; cart and configurator totals use the quote with the status line. Added in the browser (pages are cached for everyone); guests see nothing new. Not in the search dropdown, catalog popup, configurator rows or its print sheet. **New rule (owner; replaces "the better of the two"): a product on sale — discount from "Скидки", special price or any crossed-out price — gets no status discount, even a bigger one.** Same formula in `orders.ts` and `web/src/lib/loyalty.ts` `statusPrice` (keep in step). An admin "viewing as" a customer sees the prices, but the cart / order there has no status discount, as before. Cart on phones: total / each / your price stacked (they ran over the quantity box). Tested with a fake Silver customer in headless Chrome and on an in-memory PostgreSQL. Deployed (e35cf86).
- 2026-12-23 — **Product of the day** (owner's request; admin "Товар дня" `/admin/deal`, `admin/src/deal.tsx`, `backend/src/deal.ts` = rules, `deal-admin.ts` = API, table `deals`, settings `app_settings` 'deal', migration `Deals1766300000000`). One product per Armenian day is sold at Access «Диллерская цена2» (dollars × latest `Курсы` rate, + optional %, rounded up to 100 ֏) until midnight. The price is fixed at the start of the day and goes into `products.special_now` through `DiscountsService.refresh`, so cart, orders, payment and "no status discount on sale items" follow by themselves. **Exception to "dealer prices never on the site": only the resulting ֏ price of that one product is sent, never the dealer price field.** Site: hot frame (`.dlx`), label and countdown (`DealTimer.tsx`) on the card and product page, first in its categories (recommended order only). Choice: planned by hand, else automatic (catalog sections take turns; discount 10–40 %, price from 10 000 ֏, with a photo, no repeat for 30 days — all editable; the upper % keeps wrong dealer prices away); sold out → another one. **Off by default.** Tested: all migrations + 33 rule checks on an in-memory PostgreSQL, pages in headless Chrome 320–1366 px. Deployed (e35cf86), still switched off: the owner turns it on in the admin. Read-only check on the live API: 570 products fit the starting rules. DB backup `/root/led-db-backup-20261223-pre-deal.dump`, image ids before `/root/led-images-before-deal-20261223.txt`.
- 2026-12-23 — Login page: "Remember me" on one line (`.ip-form input{width:100%}` had stretched the checkbox; override for `.lg-rem` in app.css). Measured live, HY / RU / EN, 390 and 1366 px. Deployed.
- 2026-12-23 — **"Товар дня" simplified** (owner: only these settings; replaces the settings, planning, "pick another" and history of the entry above): on / off, how many random products a day (1 by default, up to 50), minimum stock (1 by default: products with fewer pieces are not chosen; checked when choosing and on save, a deal that sells below it during the day stays; not for one product), where from: all categories (default) / chosen categories (subcategories included) / one product (the same one every day while in stock). Price always = «Диллерская цена2». Several deals a day → migration `DealsMany1766400000000` (one active row per day and product); all of them go first in their categories. Built-in rules of the random choice, not shown as settings (`deal.ts`): photo, no other discount, 5–40 % below the normal price, catalog sections take turns, first products from 10 000 ֏ not used for 30 days, then cheaper ones, then repeats; one product chosen by hand has no 40 % limit. Off → on again = new random products. Tested: all migrations + rule checks on an in-memory PostgreSQL, the admin page in headless Chrome against the real controller (320–1366 px). Deployed (a2b064b), still switched off: the owner turns it on in the admin. Read-only check on the live API: 1 026 products fit (844 with at least 2 pieces, 536 with at least 5). DB backup `/root/led-db-backup-20261223-pre-deal2.dump`, image ids before `/root/led-images-before-deal2-20261223.txt`.
- 2026-12-23 — Admin order card and orders list: **the customer's name links to the customer profile** (super admin only; store workers see plain text). Guest orders have no account, so the card shows customers with the same phone (any format, `phoneKeySql`) or e-mail as links («профиль с этим телефоном или e-mail: …», up to 5), or «профиль не найден»; it is only a hint: the order stays a guest order (`profiles` in `GET /api/admin/orders/:id`). Tested on an in-memory PostgreSQL and in headless Chrome. Deployed (5f80711), no database change; image ids before `/root/led-images-before-orderlinks-20261223.txt`.
- 2026-12-23 — Admin order card: **a guest order can be linked to an existing customer profile** (super admin only; `admin/src/order-link.tsx`, `POST` / `DELETE /api/admin/orders/:id/customer`). The card lists the profiles with the order's phone or e-mail, or searches all customers; it asks once more (warning when neither phone nor e-mail matches) and can take the person's other guest orders along. The order then shows in the customer's site account and counts for the customer status once "Done"; prices and contact data stay as ordered. «Отвязать» undoes it, only for orders linked by hand (`customer_orders.linked_by` / `linked_at`, migration `OrderLink1766500000000`). Both are logged on the order and on the customer. Customer search finds a whole phone number in any format; site orders on the customer card show their LED number (link) and status. Tested on an in-memory PostgreSQL and in headless Chrome. Deployed (5cb0438); no real order was linked as a test. DB backup `/root/led-db-backup-20261223-pre-order-link.dump`, image ids before `/root/led-images-before-orderlink-20261223.txt`.
- 2026-12-23 — Admin "Заказы" **opens on the «Новый» tab** (owner's request; menu, back link, store workers too); every status = `?status=all`. A search started on «Новый» switches to «Все», so an older order is still found; old led.am orders open on «Все» as before. Overview links to payments / all orders use `?status=all`; the back link on the order card reads «← Заказы». Tested in headless Chrome against the real controllers on an in-memory PostgreSQL. Deployed (d96fba9).
- 2026-12-23 — **Order status for orders placed with another phone** (bug: a customer's own linked order said "not found" on `/track-order`, because only the order's phone was accepted). Rules (`orderAccess` in `backend/src/shop.ts`, used by tracking and by "pay online"): the order number and the phone in the order never change; the logged-in customer opens any of their orders without a phone; not logged in = order number + the order's phone **or** the phone of the account it belongs to. The order's phone is sent only to its customer; an admin "viewing as" sees the order but can't pay without the phone. Tracking page when logged in: status on top, "My orders" list (newest 5 + show all), search for another order folded; a phone different from the account's is shown next to the order there and in the account (`OrderPhone.tsx`). Admin order card shows both phones and which one to call; order search also finds orders by the account's phone (super admin only). Tested with the real API on an in-memory PostgreSQL and in headless Chrome (320–1366 px, HY / RU / EN). No database change. Deployed (d96fba9), checked read-only on the live API: LED-105020 and the other four linked orders open with the account's phone, a wrong phone still says "not found". Image ids before: `/root/led-images-before-trackphone-20261223.txt`.
- 2026-12-23 — **Price box follows the customer's own price** (owner's request): the monthly payment on the product page is counted from the status price (Silver −5%: 137 300 → 130 400 ֏, so 5 600 → 5 300 ֏ a month), and so are the sum in the "payment only in drams" note ($ switch) and the payment line (no cash above 300 000 ֏, as at checkout). If the customer's price is below the minimum from «Рассрочка» (now 50 000 ֏), the monthly line is not shown to them. `MonthlyLine` / `DramNote` / `PayWays` in `web/src/components/product/MyLines.tsx`; **a new line that depends on the price → `useMyPrice` (`lib/loyalty.ts`)**. Guests and products on sale: unchanged. Text links of the auth forms (forgot password, back to login, change, send the code again, "Cancel" in the account) got the hover of the registration links, on keyboard focus too; the text doesn't move. 1-click window: the status-discount line ran outside the margins on two rows, same in the configurator → own layout in app.css, because shop.css is only loaded on some pages; the amount is green everywhere. Login form: the person icon is level with the «Մուտք» heading. The same page checks in headless Chrome failed 116 times on the old pages and pass on the new ones (HY / RU / EN, 320–1366 px). Web only, no database change. Deployed (cb5424f), the same checks pass on the live pages. Web image before: `/root/led-web-image-before-pricebox-20261223.txt`.
- 2026-12-23 — **One phone = one customer** (owner's request: customers log in with the phone, so it must be as unique as the e-mail). Editing a customer in the admin now refuses a phone, e-mail or login another customer has and links to that customer (`phoneFree` / `nameFree` in `backend/src/customers.ts`; only a changed value is checked, the phone is saved as `+374…`); adding, registration and the account page already did. The database refuses repeated phones too: unique index `customers_phone_unique` on the matching key (`phoneKeySql`, any format). **Repeats from old led.am stay and still work** (277 phones, 600 profiles): one profile per phone is the owner, the other 324 have `customers.phone_dup = true` and are outside the index (`markSharedPhones` in `phone.ts`: last login on the site > has orders > last visit). The led.am import marks them again by itself, so it doesn't stop on repeats. A new way to save a phone → clear `phone_dup` and turn `isPhoneTaken` into a 409. Not done: merging the old repeats (postponed until the import before go-live). Migration `PhoneUnique1766600000000`. Tested on an in-memory PostgreSQL (42 checks incl. simultaneous saves and the import run twice) and in headless Chrome. Deployed (17f0e40): 324 profiles marked on the live database, as counted before. DB backup `/root/led-db-backup-20261223-pre-phone-unique.dump`, image ids before `/root/led-images-before-phone-unique-20261223.txt`.
- 2026-12-23 — **Registration: customer type switch** (owner's request) on `/registration`: Private person (default) / Dealer / Company, HY / RU / EN, fields as on old led.am: dealer = company name; company = name, tax code (8 digits, as at checkout), bank account, legal and actual address, all required. Saved in the same columns as the old led.am accounts (`REG_FIELDS` in `backend/src/shop.ts`: dealer → `company`, company → `law_name` …). **The type is what the visitor says about themselves: it gives no price and no customer status**, unlike «+ Добавить покупателя», where a company starts with Silver. Form text = `Design/site-src/register_content.html` + importer; the switch works in `InfoForms.tsx` `typeSwitch`. The registration form now marks every wrong field at once (`data-own-check`). Also: checkout fills in a company's name from `law_name`, the admin customers list and the order card show it. Tested with the real API on an in-memory PostgreSQL and in headless Chrome (320–1366 px). No database change. Deployed together with the entry above (17f0e40).
- 2026-12-23 — **Telegram message when a dealer or company registers** (owner's request): new switch «На сайте зарегистрировался дилер или компания» in the administrator alerts (admin "Telegram" → second part, group «Покупатели», on by default; event `org_registered`, `registrations()` in `backend/src/admin-alerts.ts`). Sent by the one-minute timer, so up to a minute later: type, company name, tax code, link to the customer card; **no phone in the message**, as in all administrator alerts. Only registrations on the site: not private persons, not «+ Добавить покупателя», not the led.am import; those made before the update are not reported. Not delivered → tried again every minute (up to 3 days). Tested with a faked Telegram on an in-memory PostgreSQL and in headless Chrome. No database change. Deployed (3bbf1b2).
- 2026-12-23 — **Ready builds: explanation for the administrator + Telegram alert** (owner's request). Admin "Главная страница" → «Готовые сборки»: block «Как это работает и что будет, если деталь закончилась» (`HowItWorks` in `admin/src/home-builds.tsx`; closing it is remembered in the browser). **The text describes the site's rules, also that the ordered quantity is not checked against the stock: change it together with them.** New switch in the administrator alerts, on by default: «Своя готовая сборка скрыта с главной» (`build_hidden`, `builds()` in `backend/src/admin-alerts.ts`): which build and why (part sold out / taken off sale, no replacement, conflict, part not chosen); after 2 checks a minute apart, once per build until it is back. Only own builds: not the automatic ones, not when the home block is switched off, not when the site or API doesn't answer. `/build-check` got `k` + `gone` → `site` = what the home page really does with the build (`ownState` in `web/src/lib/builds.ts`, one rule for the home page, the admin and the alert) and answers 503 when the API is down. The status under an own build in the admin now follows it (a sold-out graphics card or cooler used to say «будет показана») and names the replacement. The home page settings fit a phone screen. Tested with the real storefront on live stock data and the real alert service on an in-memory PostgreSQL (Telegram faked), and in headless Chrome. No database change. Deployed (3bbf1b2).
- 2026-12-23 — **Registration: dealers fill in the same fields as companies, plus a city** (owner's request; replaces "dealer = company name" above). Dealer and Company: company name, tax code, bank account, city / province, legal and actual address, all required; private person unchanged (no city). The city is a list, the same locations as in the account profile (`REGIONS` in `web/src/lib/auth.ts`, `REGION_KEYS` in `backend/src/shop.ts`; any other value is refused), saved in `customers.city`. A dealer's name stays in `customers.company` (company: `law_name`). The account profile shows dealers the same fields. Tested with the real API on an in-memory PostgreSQL and in headless Chrome (HY / RU / EN, 320–1366 px). No database change. Deployed together with the two entries above (3bbf1b2); image ids before `/root/led-images-before-dealerfields-20261223.txt`.
- 2026-12-23 — **Opening hours are the same everywhere** (owner: always «Երկ–Ուրբ 10:30–19:30, Շբթ 11:00–16:00»). Wrong ones were in the live admin «Контакты» (Mon–Sat 10:30–19:30: help box, footer, cart…), in the page texts edited in the admin (contacts HY / RU / EN, exchange HY) and in the template texts (how to buy, exchange, contacts). The live settings were corrected at once (backup `/root/led-db-backup-20261223-site_blocks-hours.dump`), the template texts in `Design/site-src/info_content*.html` + importer. Page texts edited in the admin now follow the hours from «Контакты» too (`hoursText` in `web/src/lib/contacts.ts`), as long as the text has the standard hours word for word. Courier time slots at checkout are something else and unchanged.
- 2026-12-23 — **No orders for more pieces than are in stock** (owner's request). `POST /api/shop/orders` (checkout, 1-click) refuses with `code: 'stock'` and what is left (`low: [{code, have}]`; the same product on two lines is counted together); the quote doesn't refuse. Site: the cart never holds more than the stock (`max` of a cart item, `addToCart` / `applyStock` in `web/src/lib/store.ts`; **use `addToCart` for new "add to cart" buttons**), "+" stops there and "Only N left" is shown (cart, 1-click, product page, configurator); an old cart is lowered on the next page load with a message; if the stock falls while the customer fills in the form, the quantity goes down, the message explains it and the order is sent only after a second click. Configurator: the last piece can't be chosen in both SSD rows. **Pieces are still not reserved:** two customers can order the last one until the sale is entered in Access (text in admin «Готовые сборки» changed accordingly). Tested with the real order code on an in-memory PostgreSQL and in headless Chrome (HY / RU / EN, 320–1366 px). No database change.
- 2026-12-23 — Checkout, delivery to the provinces: the region names were swapped between languages (Russian on Armenian pages, Armenian on Russian ones), because `Orders.tsx` read `REGIONS` with its own language order. **Region names only through `regionName()` (`web/src/lib/auth.ts`).**
- 2026-12-23 — Deployed (1de9601, api + admin + web): opening hours, stock check, region names (the three entries above); checked on the live site. No database change; image ids before `/root/led-images-before-stock-20261223.txt`.
- 2026-12-23 — **New and confirmed orders hold their pieces** (owner's request; replaces "Pieces are still not reserved" above). `products.held` = pieces in site orders with the status «Новый» / «Подтверждён» (`backend/src/held.ts`, migration `Held1766700000000`, filled from the open orders); the site sells `STOCK` = Access stock − held (`price.ts`, inside `SELLABLE`): the last piece ordered → the product leaves the catalog, search, cart, deals and ready builds. **For anything the customer sees use `STOCK`, not `p.quantity`.** «Отправлен», «Выполнен», «Отменён» let the pieces go, "back to new" holds them again. Orders are placed one at a time (`withHold`, a database lock) and the stock is checked again inside, so two simultaneous orders can't get the last piece; the one-minute timer counts everything again. Admin: tag «в заказах: N» in the products list, the holding orders on the product card, «в других заказах: N» and a hint on the order card: **enter the sale in Access first, then set «Отправлен» / «Выполнен»** (the other way round the piece is on sale again for a moment; if the status is not changed after the sale, the piece is counted twice). Unpaid online orders and forgotten «Новый» orders hold their pieces until someone cancels them. The value column of the product card no longer collapses at ~1366 px. Tested with the whole real API on a real local PostgreSQL 17 (28 checks, 8 simultaneous orders, 96 orders during Access syncs) and in headless Chrome.
- 2026-12-23 — Deployed (266f508, api + admin): orders hold their pieces. On the live site 17773, 17656 and 13375 left the catalog at once (held by LED-105020 / LED-105015). Known, not changed: `/product/…` of a sold-out or held product answers 404 (only old led.am addresses go to the category). DB backup `/root/led-db-backup-20261223-pre-held.dump`, image ids before `/root/led-images-before-held-20261223.txt`.
- 2026-12-24 — **Idram payment moved from old led.am** (`backend/src/idram.ts` + `payments.ts`, README "Idram"): a second way to pay on the site next to the bank card, same tables (`order_payments.provider`, migration `Idram1766800000000`), checkout option, result page, tracking "pay online", admin order card, Telegram. **Off until `IDRAM_ID` / `IDRAM_KEY` are in the server `.env`; don't set them on the test domain with the live account**: Idram has one RESULT_URL per account and it still points to old led.am. nginx keeps the old address `/payment/index.php?method=idram`. Refunds only by hand at Idram. The old PHP files in `docs/` hold the secret key: git-ignored, **this GitHub repo is public**. Tested with the real API on a local PostgreSQL 17 (`tools/idram-test/`, 47 checks) and in headless Chrome with a mock Idram (HY / RU / EN); never yet with the real Idram. Deployed (da1060a), switched off: the live checkout offers what it did before, the old callback address answers. `deploy/docker-compose.yml` is the server's file again (the repo copy lacked the bank's `EGW_RSA_*` lines and the `./egw` volume) — **compare before copying it to the server**. DB backup `/root/led-db-backup-20261224-1329-pre-idram.dump`, compose / nginx backups `*20261224-1329-idram*`, image ids before `/root/led-images-before-idram-20261224-1329.txt`.
- 2026-12-24 — **Success box after registration** (`Account.tsx`, `.ac-reg` in app.css): shown once on the account page (sessionStorage mark `led-reg-ok` from `InfoForms.tsx`); phones scroll to it. Account menu on phones / tablets: "Favourites" is no longer squeezed under the tabs. Tested in headless Chrome (HY / RU / EN, 320–1366 px, faked API). Web only. Deployed (c64f8ef); web image before: `/root/led-web-image-before-regbox-20261224.txt`.
- 2026-12-24 — **Dealer confirmation and automatic Silver for companies** (owner's request; replaces "the type gives no price and no customer status" of 23 Dec). Customer card of a dealer → «Подтвердить дилера» (`POST /api/admin/customers/:id/dealer`, super admin; `customers.dealer_ok_at` / `dealer_ok_by`, migration `DealerOk1766900000000`; list tag + filter «Дилеры: ждут подтверждения»). A confirmed dealer sees Access «Диллерская цена1» (dollars × `Курсы` rate, rounded up to 100 ֏) **as the usual price** everywhere and orders use it (`backend/src/dealer.ts`, `orders.ts`; order marked `customer_orders.dealer`). The lowest price wins: no dealer price 1, or a sale / deal of the day / status price that is lower → that one. **Second exception to "dealer prices never on the site": they leave the server only in `/api/shop/me/loyalty` of a confirmed dealer**; the cached pages and the catalog API carry the normal price, the browser swaps it. New price on the site → `<Price code p sale>` (`web/src/components/Price.tsx`), lists from the store → `useMyItems`, never bare `money(price)`. Price filter and sorting still use the normal price. Blocking or changing the type ends it. A company that registers on the site gets the Silver status without an end date (`silverOf`, `loyalty-settings.ts`, kept apart from loyalty.ts because of the import cycle with shop.ts). Existing customers are not changed: 110 old led.am dealers wait for the button, 69 old led.am companies have no Silver. Tested with the real API on a local PostgreSQL 17 (31 checks) and in headless Chrome (33 checks). Deployed (82c0d90), checked read-only on the live site: guest prices unchanged, no dealer confirmed yet. DB backup `/root/led-db-backup-20261224-pre-dealer.dump`, image ids before `/root/led-images-before-dealer-20261224.txt`.
- 2026-12-24 — **No dealer price on the site; the admin confirms dealers and companies** (owner; replaces the dealer-price and "Silver at once" parts of the entry above). Everybody sees the normal price again: `dealer.ts`, `<Price>`, `useMyItems` and `customer_orders.dealer` are gone, and dealer prices never leave the admin (only exception: the product of the day). A dealer or company that registers on the site waits for the admin: customer card → «✓ Подтвердить» (`POST /api/admin/customers/:id/confirm`, super admin; `customers.org_ok_at` / `org_ok_by`, renamed by migration `OrgOk1767000000000`), tag in the list, filter «Дилеры и компании: ждут подтверждения», reminder in the Telegram alert. Until then they can log in and order at normal prices, and the account page says it waits. Confirming a company gives it the Silver status without an end date (a status set by hand stays; taking the confirmation back or changing the type removes only that Silver); confirming a dealer changes no price. Customers added in the admin are confirmed at once; old led.am dealers / companies don't wait, but can be confirmed. Tested with the real API on a local PostgreSQL 17 (26 checks) and in headless Chrome (23 checks). **`API_ORIGIN` is fixed into `web` at build time: build with the local address before testing registrations, otherwise they go to the live site.** Deployed (0fd8df7), checked read-only: guest prices unchanged. DB backup `/root/led-db-backup-20261224-pre-orgok.dump`, image ids before `/root/led-images-before-orgok-20261224.txt`.
- 2026-12-25 — **Client's new server prepared, mail server for testing** (address in `access.txt`, this repo is public; `ssh ledserver`, key `~/.ssh/ledserver`; password login off, ufw, fail2ban, updates, Docker, nginx, certbot; the site is NOT there yet). The provider drops port 22 after many quick connections: batch commands, or use `ssh -J mynewserver ledserver`. **mailcow** in `/opt/mailcow-dockerized` (`mail.led.creativeweb.am`, web on 127.0.0.1:8080 behind `/etc/nginx/conf.d/mail.conf`, own Let's Encrypt certificate), test domain `led.creativeweb.am` with info@ / test@ / noreply@; logins in `access.txt` and `/root/mailcow-*.txt`. Tested: sending on 587 / 465, IMAP, DKIM signing, wrong password and open relay refused, delivery accepted from outside. DKIM record added, mail to and from Gmail works. Open: reverse DNS, mail backup, tests with Mail.ru / Outlook. led.am mail is still on hostergigant.net: don't touch its MX before the tests pass.
- 2026-12-25 — **Only Access changes the stock on the site** (owner's request; replaces "New and confirmed orders hold their pieces" of 23 Dec): `STOCK` (`backend/src/price.ts`) = `p.quantity`. A product is on sale until the sale is entered in Access, even if the last piece is already ordered, so two customers can order the same last piece; more pieces than Access has are still refused. `products.held` stays as information for the staff (tag «в заказах: N», product and order cards). **Product of the day sold out in Access: no replacement until midnight** (`deal.ts`; its row stays active); its categories show "Next deal of the day in …" (`dealNext` in `/api/shop/products`, first page, default order), not in the "one product" mode; it goes on if the product comes back the same day. At zero the frame, label and timer disappear and the page reloads its data 80–120 s later (`DealTimer.tsx`). Tested with the real API on a local PostgreSQL 17 (25 checks) and in headless Chrome (HY / RU / EN, 320–1366 px). No database change. Image ids before: `/root/led-images-before-stockaccess-20261225.txt`.
- 2026-12-26 — Home: **product of the day card** (`web/src/components/home/DealOfDay.tsx`, `.ddy` in app.css, `GET /api/shop/deal`) on the left under the slider instead of the "Network equipment" card: photo in a ring of fire, price, countdown, a fuse that burns down to midnight; several products a day take turns; sold out → "next deal in …"; deal switched off → not shown. New home block `deal` in admin "Главная страница". A sold-out deal disappears at once (`dealsNow` checks the stock), not after the minute timer. The whole configurator banner is a link. "i" in the configurator and its print sheet = drawn `InfoIcon` (**not the "ℹ" character**: phones show a bare i). **Login journal keeps only the last 10 logins and the last 10 wrong passwords of each person**, nothing older than 6 months (`KEEP_LOGINS` in login-record.ts; the last 24 h stay until the daily cleanup, the dashboard and alerts count them); the "new IP" alert remembers known addresses in its own state (`ips`). Account orders, tracking, order success and payment result show product names in the page's language (`backend/src/item-names.ts`; sold-out products often have no English name → Russian). Tested with the real API on a local PostgreSQL 17 (14 checks) and in headless Chrome (HY / RU / EN, 320–1600 px). No database change.
- 2026-12-26 — **Site moved from Mynewserver to the client's server** (owner's request; it will be the production server; `ssh ledserver`). Same compose stack in `/opt/led-computers`, own Let's Encrypt certificate (webroot, renewal dry run passes), nginx conf + `00-default.conf`, watchdog in root's crontab, log limits in the compose file. A trial copy was tested first with AI and Telegram off (174 addresses old = new, registration, order, signed bank form, photo upload, sync batches up to 18 MB, admin pages, visitor addresses), then the switch: writes held for 72 s, 33 tables / 1 008 887 rows and 3 128 photos compared equal. **DNS switched in Cloudflare the same day (11:00 UTC) and checked: every request, the Access agent and the certificate renewal reach the new server directly.** Mynewserver still passes on whatever would reach it (`X-Real-IP` = Cloudflare's address, trusted by the new nginx, so login limits and the login journal see the real visitor). The old copy was stopped the same day with the owner's OK (its watchdog line is out of root's crontab, files and volumes are kept): **don't start it again**, two copies would send messages and run the AI jobs twice. **Open:** (1) ACBA lets only listed addresses reach its test gateway: from the new server it times out, so charging / releasing card payments from the admin fails until ACBA adds the new address (the card page itself opens in the customer's browser); the live gateway will need it too. (2) About 20 January 2027, after asking the owner: remove the forwarding and the stopped copy there and the `set_real_ip_from` / `real_ip_header` lines here. Compose now also passes `ORDER_NOTIFY_EMAIL` and `AI_NAMES` (they were ignored before). Backups: `/root/led-db-backup-20261226-move.dump` on the new server; on Mynewserver `/root/led-nginx-before-move-20261226.conf` and the stopped old copy.
- 2026-12-26 — **Daily backups with a restore button** (owner's request; README "Backups"). Admin → ⚙ → «Резервные копии» (`/admin/backups`, super admin): every night at 03:30 Yerevan and by button, each copy really restored into a temporary database and counted, nights kept 14 days, the others 30; product photos archived too. "Restore" compares the copy with the site, the admin ticks areas (catalog, product photos and texts, discounts, pages, settings) and types the password; **Access data, orders, customers, payments, staff and Telegram never change**; a copy of the present state is made first (undo), the API restarts at the end (5–10 s). Trouble → admin home page, Telegram (new switch «Резервная копия…»), daily summary. Whole server or database lost → `deploy/restore-full.sh`. Copies are on the same server only: a second place is open. **Site icon**: `/favicon.ico` answered 500 (Next took file names for a language) → real icon "LED" (`web/scripts/make_favicon.py`), unknown file names → 404; a new file in `web/public` itself must be named in `FILES` of `web/src/proxy.ts`. Tested on a local PostgreSQL 17 with a full copy of the live data (`tools/backup-test/`: 69 + 22 checks), `restore-full.sh` with a stand-in for docker, the admin page in headless Chrome (RU / EN, 320–1366 px). No database change. Deployed (4b309b2): the first copy on the server took 15 s (57 MB, 3 129 photos, checked). The restore button and `restore-full.sh` have not been run on the server itself yet. DB backup `/root/led-db-backup-20261226-1230-pre-backups.dump`, compose `/root/led-compose-backup-20261226-1230.yml`, image ids before `/root/led-images-before-backups-20261226-1230.txt`.
- 2026-12-26 — **Backups can be downloaded** (owner's request): «Резервные копии» → «Скачать…» on every copy: database + photos or the database only, admin password again, one `.tar` (README "Backups"), noted in the history. The browser downloads from an address that works for two minutes (`BackupFileController` in `backend/src/backup.ts`, no JwtGuard on purpose). **Site icon is the logo itself again** (owner: the drawn "LED" square was ugly; don't redraw it), now also at `/favicon.ico`. Tested with the real API on a local PostgreSQL 17 (`tools/backup-test/download.mjs`, 23 checks) and in headless Chrome (320–1366 px, real downloads). No database change.
- 2026-12-26 — **Configurator: a chosen product is shown as a card** (owner: "the user can't see what he selected"; the name had ~150 px): photo, kind of part, ✓ fits / × doesn't fit, the whole name, specs from its brackets, "Change"; quantity, price and × beside it (under it up to 1200 px). "Your build" lists the names too. The list opens at the chosen product. `PartPicker.tsx` (`splitName`), `.pp-card` in app.css. **Never cut the chosen name.** Checked in headless Chrome with 5 parts chosen (HY / RU / EN, 320–1600 px). Web only.
- 2026-12-26 — The two entries above are deployed (009564e). DB backup `/root/led-db-backup-20261226-1602-pre-download.dump`, images before `/root/led-images-before-download-20261226-1602.txt`.
- 2026-12-26 — `old-project/` = code of old led.am (git-ignored: it holds passwords, never commit it). **Requirement (owner), not built yet: partner sites read products through the old API (`api.led.am`); the new site must offer the same API before led.am moves**, so that they work on without changes. Its contract is in `old-project/api.led.am-docs/`; the program itself is not in the folder and must be fetched from the old hosting.
- 2026-12-26 — Configurator: quantity, price and × stay in one column (rows just picked with the mouse stood 28px to the left until a reload: React rewrote the row's class, and the hover-effect layers without `pc` became grid columns). Fixed for every block: the layers are always `position:absolute` (app.css), `Effects.tsx` puts the class back. Names in "Your build" are links to the products. Checked with real mouse clicks in headless Chrome (HY / RU / EN, 375–1920 px), live = shifted, new = level. Web only.
- 2026-12-26 — Site icon: the logo fills the whole square again, as at the very beginning (browsers stretched `logo.png`; owner: "the first favicon is better"). The unstretched logo was only half as tall in a tab. `make_favicon.py`, `?v=3`. **Keep it stretched.**
- 2026-12-26 — **Blue block of the "Catalog" popup shows a real product** (owner's request; before: a hand-written line with untrue offers from the template, e.g. "165 Hz monitors", "up to 12% off"). Admin «Категории сайта» → section → «Синий блок в меню «Каталог»» (`admin/src/menu-offer.tsx`): Automatic (default: deal of the day → biggest discount → newest with a photo, of that section), one chosen product (sold out → the automatic one until it is back) or own text + link (not checked against the stock). `GET /api/shop/menu-offers` (`storefront.ts`), `Offer` in `Header.tsx`, `.mpo` in app.css; the same product is not repeated in "Popular". Desktop only, as before. Columns `site_categories.promo_mode` / `promo_code` / `promo_url` (migration `MenuOffer1767100000000`; **nullable on purpose**: older backups have no such columns). The old lines stay stored, unused until "own text" is chosen. Tested with the real API on a local PostgreSQL 17 (23 checks) and in headless Chrome (HY / RU / EN, 375–1680 px, admin form with real clicks).
- 2026-12-27 — "Idram" is back in the payment lists (footer, cart, product page; owner's request, replaces the QA change of 21 Dec). **At checkout it still appears only when `IDRAM_ID` / `IDRAM_KEY` are set (at the move to led.am).**
- 2026-12-27 — The entries above from "quantity, price and × stay in one column" on are deployed (aca2c9b). DB backup `/root/led-db-backup-20261226-2022-pre-menuoffer.dump`, image ids before `/root/led-images-before-menuoffer-20261226-2022.txt`, `/root/led-web-image-before-asmrows-*.txt`, `/root/led-images-before-icon-*.txt`.
- 2026-12-28 — Home: heading "Best offers" is now «Թրենդային ապրանքներ» / «Трендовые товары» / "Trending products" (owner's text in Armenian, RU / EN translated by us; `bestH` in i18n.ts), the block has the same name in the admin. The products in it are chosen as before. `/catalog` keeps «Լավագույն առաջարկներ».
- 2026-12-28 — The new home heading is deployed (653eb22); image ids before: `/root/led-images-before-trending-20261228-0904.txt`.
- 2026-12-28 — **Partner API: the API of old api.led.am on the new site** (owner's requirement of 26 Dec; README "Partner API"): same addresses, logins, fields, ids and error answers, as plain middleware in front of Nest (`backend/src/partner-api.ts`; host `api.led.am`, for tests `/api/partner/…`). The old tables are kept with their old ids in `partner_rows` (migration `PartnerApi1767200000000`, table `partners` = logins); every 5 minutes products get their present state, new ones get ids from 100000 (`partner-sync.ts`). `dealer_price` = Access «Диллерская цена1» in whole dollars: **second exception to "dealer prices never leave the admin"**, only for partners with a login (confirmed by the owner 28 Dec: exactly as the old API; only api.led.am, not api.compstyle.am). Admin «Партнёры (API)» (`/admin/partners`, super admin). nginx: `/img/product/<size>/<file>` for the photo names partners have stored; `deploy/nginx-api.led.am.conf` is prepared, not installed. Hidden links of the led.am attacker found in a category name are left out. Tested against a local copy of the old program (364 answers, byte for byte the same) and on a local copy of the live data (41 checks). **Before api.led.am moves: fresh dump + import, old `img/product/` folder, certificate, DNS (README); after the move never import again.** Known gap: products added after the old site have no specs in the API. Deployed (c254cf7), November lists and the 4 old logins imported; api.led.am itself still points to the old server. DB backup `/root/led-db-backup-20261228-1032-pre-partnerapi.dump`, nginx `/root/led.creativeweb.am.conf.bak-20261228-1032-partnerapi`, image ids `/root/led-images-before-partnerapi-20261228-1032.txt`.
- 2026-12-28 — **Product page names instalments only when the product can be bought in instalments** (owner's request): the same condition as the "from … ֏/month" line (`creditOk` in `web/src/lib/credit.ts`: switched on and price ≥ the minimum in admin "Рассрочка", now 50 000 ֏). Below it the word is left out of the payment line, and `withoutCredit()` takes the template sentences out of the description and SEO description when the page is shown (saved texts unchanged). **Change the instalment wording in `seo-texts.ts` / `prodDesc` → change `withoutCredit` too.** Checked on 8 products × HY / RU / EN. Web only; image id before: `/root/led-web-image-before-creditword-*.txt`.
- 2026-12-28 — **Checkout offers instalments only from the same minimum, counted from the order total** after the status discount (owner's request; now 50 000 ֏). Page: `creditOk`; the API checks it again (`creditAllowed` in `backend/src/site-blocks.ts`, error `no_inst`). The switch in admin "Рассрочка" now turns instalments off at checkout too (labels changed). Tested with the real API on a local PostgreSQL 17 and in headless Chrome (HY / RU / EN, 375 / 1366 px). No database change; image ids before: `/root/led-images-before-instmin-*.txt`.
- 2026-12-30 — Home heading "Trending products" is now «Հանրաճանաչ ապրանքներ» / «Популярные товары» / "Popular products" (owner's request; replaces the text of 28 Dec; same name in the admin). The products in it are chosen as before.
- 2026-12-30 — **English spelling is "installment(s)", two l's** (owner's request): site, admin, templates, and the saved product texts (migration `InstallmentSpelling1767300000000`, 1 222 products). Use it in new texts. `withoutCredit()` accepts both spellings. DB backup `/root/led-db-backup-20261230-pre-installment.dump`, image ids before `/root/led-images-before-installment-20261230.txt`.
- 2026-12-30 — **Home page shows the special offers while something is on sale** (client's request). "Popular products" gets a first tab "Акции" (yellow, with the biggest −%, `.slt`; up to 10 products), open by itself only from 5 products on (a full row). Quick links: yellow card "Акции" (`web/src/components/home/SaleCard.tsx`, `.slc*` in app.css; photos, number of products, biggest discount) instead of "New arrivals"; hero slider: up to 6 discounted products with a photo, most drams saved first (`sort=saving`, API only; by per cent 500 ֏ cables came first), at most two of one kind, with −% sticker, old price, "you save" (`.slo-*`, `.hot`). Nothing on sale → both as before. The product of the day alone doesn't switch them on (it has its own card); with few other offers it is the last slide. Slides / cards picked by hand in the admin still go first. New page **`/sale`** (+ `/ru`, `/en`; sitemap; reserved section slug): every product on sale with category chips and filters. "Gaming" card: gamepad icon instead of "%". **Yellow = the discount colour.** Checked in headless Chrome (none / only deal / 2 / 11 offers, HY / RU / EN, 320–1720 px) and the category counts with the real API on a local PostgreSQL 17. No database change. Deployed (c823e3b); image ids before: `/root/led-images-before-offers-*.txt`.
- 2026-12-30 — Hero slider: the rays behind discounted products are removed (owner's request).
- 2026-12-30 — **OnlineAjurd: our products on the owner's marketplace** (owner's request; README "OnlineAjurd"). Everything for sale on the site is also an item of the shop "LED COMPUTERS" on onlineajurd.am, kept up to date through its Partner API every minute (`backend/src/onlineajurd*.ts`; admin "OnlineAjurd", super admin; tables `oa_items`, `oa_codes`, column `site_categories.oa_slug`, migration `OnlineAjurd1767400000000`). Nothing is sent before somebody presses the button there: five products first, after their approval all the rest. **LED is the source:** edits made on OnlineAjurd are undone; an item removed, rejected or blocked there is left alone. Stock there = Access stock − open pickup codes (99 at most), price = the site's price, never a dealer price. New site category → «Категория на OnlineAjurd» in "Категории сайта" if the parent's doesn't fit. Staff chats get a message about each purchase; the buyer's name and phone are never stored here. **The key is only in the server `.env` (`OA_KEY`).** Tested with the real API of both projects on throw-away databases (`tools/onlineajurd-test/`). Not deployed yet. The first big upload needs OnlineAjurd's silent mode (`publish` with `{silent: true}`, a change in that project), otherwise buyers with a saved search there get a message for every product.
