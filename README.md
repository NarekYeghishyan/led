# LED Computers — store ↔ website

The store's Microsoft Access database (`Data.mdb`, Windows Server 2016) is synced to the website in near real time. The website is built with NestJS, PostgreSQL and React. Plan and decisions: [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md).

```
agent/     Python sync agent (runs on the store server, reads Access, pushes changes)
backend/   NestJS API + PostgreSQL (TypeORM)
admin/     React admin panel (served at /admin)
deploy/    docker-compose, .env example, host nginx config for led.creativeweb.am
```

## How the sync works

1. Every 5 s the agent reads `Товары` (and `Типы` / `Валюты` every 2 min) from Access.
2. It hashes every row and compares the hashes with `state.sqlite`. Only new, changed or removed rows are sent.
3. The agent sends them with `POST /api/sync/{products|categories|currencies}`, protected by the `X-Api-Key` header. The API upserts them by `external_id`.
4. A row is marked as sent only after the API accepts it. If the internet goes down, the changes are sent later.
5. At start and every hour, the agent compares its ids with `GET /api/sync/ids/{entity}` and deletes site rows that are gone from Access. If Access returns 0 rows or fewer than half, it refuses to delete them.

Fields from Access are read-only on the website. Web fields (images, SEO, visibility) are never overwritten by the sync. Internal columns (`ЦенаНаНас`, `Надбавка`, dealer prices, `Бух*`, `Log`) are never sent to the storefront. Exception (owner's decision 2026-11-22): the admin product card shows `ЦенаПрайса` and `Диллерская цена1/2`, read from the admin-only Access mirror — never expose them in `/api/shop`.

## Local development

```bash
# API (needs PostgreSQL)
cd backend && npm install && npm run build
DATABASE_URL=postgres://... JWT_SECRET=dev SYNC_API_KEY=dev-key-at-least-16-chars \
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=... PORT=3999 npm start

# Admin panel (proxies /api to :3999)
cd admin && npm install && npm run dev     # http://localhost:5173/admin/
```

## Install the agent on the store server (Windows Server 2016)

1. Install **Python 3.12** with the **same bitness as the Access ODBC driver**. The bitness the existing export script already works with is the right one.
2. Copy the `agent/` folder to e.g. `D:\led-agent\`.
3. Run `pip install -r requirements.txt`.
4. Copy `config.example.ini` to `config.ini`, then fill in the Access password and the API key (`SYNC_API_KEY` from the server).
5. **First load from CSV:**
   ```
   python export_access_to_csv.py --site    # D:\python-script\products.csv, Типы.csv, Валюты.csv
   python import_csv.py D:\python-script     # uploads them to the website (safe to repeat)
   ```
   Check the result in the admin panel.
6. Test the live sync with `python agent.py --check`. It prints what it would send and how many site rows are no longer in Access.
   Then run `python agent.py --once`. The first pass sends every row once (state.sqlite is still empty, so this is a harmless upsert) and removes rows deleted from Access since the CSV export.
7. Install it as a Windows service with [NSSM](https://nssm.cc):
   ```
   nssm install LedSyncAgent "C:\Python312\python.exe" "D:\led-agent\agent.py"
   nssm set LedSyncAgent AppDirectory D:\led-agent
   nssm set LedSyncAgent Start SERVICE_AUTO_START
   nssm start LedSyncAgent
   ```
   Logs are written to `D:\led-agent\logs\agent.log`.

### On the store server today

- Service `LedSyncAgent` (NSSM) runs `D:\python-script\agent\agent.py`, log `D:\python-script\agent\logs\agent.log`.
  `nssm.exe` is not on PATH, so use `net stop LedSyncAgent` / `net start LedSyncAgent`.
- **To update the agent:** replace `agent.py` in that folder and restart the service. Don't also run `python agent.py` by hand, or two agents will run at the same time.

### Copy of all Access tables (agent 0.4+)

The agent also copies **every** Access table to the site (admin → "Таблицы Access") and logs every changed field. The change log is kept forever.
Settings are in the `[mirror]` section of `config.ini`, and the defaults work without it:

- Tables with 50 000+ rows (Операции, Документы, Касса) are read every `big_interval_seconds` (default 300), other tables every 30 s.
- Each table needs a key: its primary key, else `DEFAULT_KEYS` in `agent.py` (Документы → КодДокумента) or `keys =`, else the first column with unique values. Without a key, a changed row shows as deleted + added.
- `NEVER_MIRROR` in `agent.py` (Computers, Vazgen, РасчетныеСчета, Скидки) is never copied, on the store owner's request. Use `exclude =` to skip more tables.
- If a damaged row makes a table unreadable (error HY109), the table is copied without its memo columns (Товары: Примечание, Log).
- `python agent.py --tables` lists each table with its row count and the key it will use.

The agent opens Access **read-only** and never writes to it: if a read-only connection fails, it stops. `export_access_to_csv.py` (same folder, same `config.ini`) exports one table to CSV and lists tables and columns.

## Deploy (the client's server, led.creativeweb.am)

Pushing to `main` builds `ghcr.io/narekyeghishyan/led-api`, `led-admin` and `led-web` with GitHub Actions. On the server (`ssh ledserver`):

```bash
cd /opt/led-computers   # docker-compose.yml + .env from deploy/
docker compose pull && docker compose up -d
```

## AI product photos (admin → product → "Подобрать фото (AI)")

> **Off since 2026-11-25 (`AI_PHOTOS=off` in `/opt/led-computers/.env`).** The owner decided not to spend our own OpenAI/Gemini
> tokens on photos. The client will give its own API key: put it in `OPENAI_API_KEY`, remove `AI_PHOTOS=off`, then
> `docker compose up -d api`. While off, the photo buttons and the batch page answer "AI photo search is off" and queued jobs wait.
> Products without a photo show the site's default image: `Design/site/img/placeholder/<section>.svg` (made by
> `Design/site-src/make_placeholders.py`; `section` comes with every product card from `/api/shop/products`).

`backend/src/photos.ts`, admin `admin/src/photos.tsx`. Nothing is written until the admin presses Save.

1. **What is the product.** The Access brand column is empty, so `identify()` finds the brand in the name (list `BRANDS`,
   ~180 brands seen in the store's names, whole word; ~84 % of names have one), the model (text after the brand) and the codes:
   the barcode (an 8–14 digit barcode = EAN; another code is used as a part number but may be the store's own, e.g. `XYZ-SA-852`)
   plus model-like tokens (`TXE70UH`, `CT240BX500SSD1`). **Add a brand to `BRANDS` when a new one appears.**
2. **Icecat first** (`icecat()`): Open Icecat (`ICECAT_USER`, default the public `openIcecat-live`) looked up by EAN and by
   brand + each code. Free only for brands that publish openly — works for TP-Link, Gigabyte, ASUS, Lenovo, Lanberg…; Logitech,
   Crucial, Intel, Patriot, Natec, Wacom are paid-only, Cougar/Orico/Gembird/Sven are absent. Official high-res photos, ~2 s.
   `ICECAT=0` turns it off.
3. **Web search** only when Icecat gives < 3 photos: `AI_SEARCH=openai` = two differently worded OpenAI web searches run at the
   same time; their pages' declared images (og:image, JSON-LD Product.image, gallery images with a model code) become candidates.
   Other sources if keys are set: `GOOGLE_CSE_KEY`+`GOOGLE_CSE_CX`, `BRAVE_SEARCH_KEY`, `GEMINI_SEARCH=1` (paid Gemini only);
   with no search at all Gemini guesses product-page URLs. A pasted page/image link replaces all of this.
4. **Checks** (sharp): public http(s) only (private/metadata IPs blocked on every redirect hop), ≤ 16 MB, real image,
   shorter side ≥ 300 px, not banner-shaped (> 2.2:1), no logo/icon/banner URL; the same picture in several sizes is kept once
   (the biggest; picture hash). Max 16 go to the AI as 512 px thumbnails.
5. **AI rating**: `AI_RANK` (unset = **OpenAI** when its key is set, ~4 s for 16 photos; the free Gemini key runs out of daily
   quota and took 30–50 s) rates every photo — exact-model match, quality as a main shop photo (watermark / other shop's logo
   ≤ 30), kind (product / box / infographic / lifestyle / logo). If it fails, the other AI is asked; if both fail the photos are
   still shown, unrated. Wrong products (match < 40) and logos are hidden. Icecat photos (found by EAN / exact part number) and photos
   from the brand's own site (host contains the brand, e.g. logitech.com) count as an exact match even when the model isn't readable.
6. **The server picks**: main photo = match ≥ 85, kind "product", quality ≥ 50, best by match + quality + resolution + white
   background; other good product/lifestyle photos are marked "галерея".
7. **Save** (several at once, first selected = main unless unticked): the photo is cleaned — on a white background the empty
   border is trimmed and the product centred on a white square (~90 % fill); any other photo is made square too, never
   cropped (short sides extended with its own plain background colour, or centred on white — e.g. a cut-out M.2 SSD);
   max 1200 px; WebP — and stored in the `media`
   volume (`/data/media/products/<id>/<sha1>.webp`, served at `/api/media/...`). Max 12 photos per product.

**Upload from the computer** (product card → "⬆ Загрузить с компьютера", or drop files onto the photos card; works while
`AI_PHOTOS=off`, no AI): `POST /api/admin/products/:id/images/upload`, multipart field `file`, one photo per request (the page
sends several one after another), ≤ 16 MB. Only raster photos sharp can read (JPEG, PNG, WebP, AVIF, GIF); SVG/PDF and iPhone
HEIC (no HEVC decoder in sharp) are refused with a message. Same cleaning as step 7; new photos go to the end (`main=true` puts
the photo first), on a product without photos the first one becomes main. Admin role only (not in `WORKER_PATHS`). Use it for
brand sites that block the server (Crucial: `assets.micron.com` refuses server downloads).

**Batch** (admin → "Фото товаров (AI)", `backend/src/photo-batch.ts`, `admin/src/photo-batch.tsx`, table `product_photo_jobs`):
"Find photos for N products" queues in-stock products without photos that were never searched (newest first, max 300 per
start); one background worker runs them one by one (1.5 s pause; a restart re-queues the running one). **Clear cases are saved by
themselves** (checkbox "ясные случаи сохранять сами"): main photo from Icecat or the brand's own site, match ≥ 95, quality ≥ 80,
plus up to 3 official gallery photos — status "сохранено само", "Отменить" removes exactly those photos. Everything else is
"на проверку": the same photo picker as the product card; or paste a link and "Искать по ссылке"; or skip. "Не найдено" /
"ошибка" can be retried. A product is queued by a batch only once; later tries go through "Искать снова".

The server log has one line per search with the time of each step (`docker compose logs api | grep Photos`).
Free-tier Gemini has per-minute limits; busy models fall back to the next Gemini model, then to OpenAI.
Free-tier requests may be used by Google to improve its models — only public product photos and names are sent.

## Products → site categories (admin → "Привязка товаров")

The site shows **only** the admin's "Категории сайта" tree (`site_categories`). The Access categories (`categories`, admin
"Категории") are old and mixed up (e.g. "Мат.платы/Socket 1200" holds AM5 boards) — they are only one hint.
Code: `backend/src/product-categories.ts` (engine + API), `backend/src/category-rules.ts` (rule matching),
`backend/src/category-rules-seed.ts` (starting rules), admin `product-categories.tsx`, `rules.tsx`.

Where a product goes, first wins:
1. **manual** — set on the product card or in bulk on "Привязка товаров" (`products.site_cats_manual = true`); rules and AI
   leave the product alone until "Вернуть на автомат".
2. **rule** — every site category has name rules (`site_categories.match_rules`, edited in "Категории сайта" → category →
   "Правила по названию товара", with a "Проверить" preview) plus optional linked Access categories. A rule = *name starts
   with* any of … AND *contains* any of … AND *does not contain* … (plain text, any case; `/…/` = regex). Recomputed 30 s
   after an Access sync batch, after a category edit, every 15 min, and by "Пересчитать". A rule on a group/section means
   "somewhere in here".
3. **ai** — only **in-stock** products the rules left without an exact (leaf) subcategory. The AI picks one leaf inside the
   group the rules found (else from the whole tree). Confidence **≥ 90 %** → applied, marked "AI"; lower → waits on
   "AI на проверку" (✓ accept / ✕ reject). Runs by itself every 30 min for new or renamed products; a product is not asked
   again with the same name. Env: `AI_CATEGORIES=gemini|openai|off` (default: same AI as the photos, `AI_PROVIDER`),
   `AI_CATEGORIES_AUTO=0` turns the automatic run off. Gemini free plan: a run waits between requests and on 429.
   Up to 300 products per automatic run, 40 per request. A later rule that finds an exact subcategory replaces an
   automatic AI pick (status `replaced`); a manual choice replaces both.

**Who decides.** Everything runs on the server by itself. Claude (the developer's assistant) only wrote the starting rules
once, from the real product names (`category-rules-seed.ts`, copied into `match_rules` by the migration, only where a
category had no rules yet). From then on the rules belong to the staff and are edited in the admin. Claude takes no part at
runtime. The AI is the server's own Gemini/OpenAI call (`ask()` in `product-categories.ts`).

**What the AI gets and may answer.** Per product: id, name, brand and the old Access category name, plus the list of
allowed site categories (`id: path`). It never gets prices, cost, stock or customer data. It must answer with an id from that
list; any other answer is stored as "no fit" (`none`). The prompt also has hints for laptops (gaming / office / home series)
and ready-built PCs (line in the name). These hints use the category names "Игровые", "Офисные", "Для дома", so **update
`ask()` if those categories are renamed**. The Gemini key is free tier, so Google may use what it is sent, which here is
only product and category names.

**Where to see who placed a product.** Every site-category chip in the admin (product card, products list, "Привязка
товаров") has a tag: **вручную** (manual), **правило** (rule) or **AI 95%** (AI with its confidence). The storefront never
calls the AI. `/api/shop/categories` (and the storefront product feed, when it is built) reads only the stored
`product_site_categories`.

Tables: `product_site_categories` (product, category, source manual|rule|ai, confidence), `product_ai_categories` (last AI
answer per product: category, confidence, reason, status applied|pending|accepted|rejected|none|replaced). Manual changes,
accepts and rejects are in the change log (entity `product_site_category`). `/api/shop/categories` counts (`k`) = in-stock
products in the category or below. Products may sit in several categories (e.g. a case in "ATX" and "Игровые").

## Configurator compatibility data (AI)

`/assembly` checks the parts by rules in `web/src/lib/compat.ts`. What the product name does not say (max memory and CPU generations of a
board, watts, cooler sockets / height, sizes a case accepts) is looked up by the AI: `backend/src/compat-ai.ts`, admin "Совместимость (AI)".
- Runs by itself every 10 min for in-stock boards, CPUs, coolers, graphics cards, cases and monitors that still have gaps (switch on the page);
  a product with gaps is tried once more after a week, then it is left for manual input.
- Order of trust: admin correction (product card → Specs) > product name > led.am > AI. Chipset and power tables in `compat.ts` beat the AI.
- Every AI value needs a source page and passes a range check; otherwise it stays empty and the site says "the manager will confirm".
- The AI gets name, brand and part number only. Table `product_compat`. `AI_COMPAT=off` in `.env` stops it.

## Customers from the old led.am site

The admin panel's **Customers** page holds the registered users of the old site with their orders, order lines and
favourites (tables `customers`, `customer_orders`, `customer_order_items`, `customer_favorites`). Admins can edit a
profile, block or unblock a customer, and set a new password; every edit goes to `change_log` (entity `customer`).

- **Passwords.** The old site stored MD5 hashes (a few use MySQL `PASSWORD()`). The import keeps them only wrapped in bcrypt,
  so customers log in with their old password (`POST /api/shop/login`), and on that first login it is replaced with a plain
  bcrypt hash. The one customer whose old hash can't be checked has `password_scheme = 'reset'`. Customer tokens are
  rejected by the admin API.
- **Order lines** keep a snapshot (article code, name, price, qty) and link to the current product by code
  (`product_external_id` = Access `КодТовара`). Nothing is written to Access.
- Only registered users' orders are imported. Guest orders are skipped.
- **One phone = one customer** (unique index `customers_phone_unique`). The old site has phones on several profiles: the import keeps them
  all, one profile owns the phone and the others are marked `phone_dup`; they can still log in.

**Run / re-run the import** (do it once more when the new site goes live — it is safe to repeat; it adds new users and
orders, refreshes old ones, and keeps admin edits, the blocked flag and upgraded passwords):

```bash
# from the PC: the dump is private (ignored by git) — copy it to /root, never to a web folder
gzip -c Design/led_new.sql > led_new.sql.gz && scp led_new.sql.gz ledserver:/root/
# on the server: back up first
cd /opt/led-computers
docker compose exec -T db pg_dump -U led -Fc led > /root/led-db-backup-$(date +%Y%m%d-%H%M).dump
gunzip -c /root/led_new.sql.gz > /root/led_new.sql && docker compose cp /root/led_new.sql api:/tmp/led_new.sql
docker compose exec -T api node dist/legacy-cli.js /tmp/led_new.sql      # ~1.5 min, prints counts
docker compose exec -T -u root api rm -f /tmp/led_new.sql
```
Each run is recorded in `customer_import_log`; the Customers page shows the last one.

## Online card payment (bank e-Commerce Gateway)

The bank's gateway is OpenWay Way4 "e-Commerce Gateway, Merchant Interface" (CGI / form posting, spec v3.5.3 — the PDF is
confidential, kept outside git at `docs/e-Gateway_Merchant_CGI.pdf`). Code: `backend/src/payments.ts`; site: `Orders.tsx`
(checkout, `PayResult`, tracking); admin: order card. **Off until the bank's settings are in `/opt/led-computers/.env`.**

How it works:
1. Checkout with "Card online" creates the order (status `new`, `pay_status = pending`), then the browser posts a signed form
   to the bank's card page. **The card is typed on the bank's page only** — the site never sees card data.
2. The bank posts the result back through the browser to `<SITE_URL>/api/shop/pay/egw/back` (and, if the bank sets it up,
   server-to-server to `/api/shop/pay/egw/notify`). It is accepted only with a valid `P_SIGN` (HMAC-SHA1) and when ORDER,
   TERMINAL, TRTYPE, CURRENCY and AMOUNT match what we sent. The visitor lands on `/checkout/result?n=…&k=…`.
3. Default `EGW_TRTYPE=0` (the spec's two-stage flow): the money is only **blocked**. It is **charged** (TRTYPE 21) by itself when
   staff move the order to "Отправлен" or "Выполнен" — or with "Списать сейчас" on the order card. Moving it to "Отменён"
   releases the block (TRTYPE 24). "Вернуть деньги" (refund of a charged payment) is a super-admin button.
   `EGW_TRTYPE=1` = charge at once (then only the refund button applies).
4. Declined → the customer can try again (each try = new gateway ORDER: order digits + `01`, `02`…), or pay on receipt.
   Approved but not matching the order (e.g. less money) → `review`: staff check with the bank; the customer is told not to pay again.

Tables: `order_payments` (one row per try: status started | authorized | paid | declined | error | reversed, RRN, approval code,
INT_REF, masked card), `order_payment_events` (everything sent to / received from the gateway; card numbers masked, expiry/CVC
never stored), `customer_orders.pay_status` (pending | authorized | paid | failed | review | reversed). Telegram gets a line on
every payment change. Changes by staff go to `change_log` (entity `order`).

**What to get from the bank** (then put it in `.env`, `docker compose up -d api`, and test with the bank's test card):

| `.env` | Ask the bank for |
|---|---|
| `EGW_URL` | the gateway CGI URL — test and production |
| `EGW_MERCHANT`, `EGW_TERMINAL` | merchant id (15) and terminal id (8) |
| `EGW_KEY` | the MAC key in hex; ask for **HMAC_SHA1** (the only algorithm implemented) |
| `EGW_TRTYPE` | does the terminal allow two-stage (0 + 21) or only purchase (1)? How long does a block last? |
| `EGW_CURRENCY` | `AMD` or the ISO number `051`? |
| `EGW_RESP_MAC` | only if their response P_SIGN uses another field order than spec table 5 (the code also accepts the common Way4 variant) |
| — | give them: BACKREF `https://led.am/api/shop/pay/egw/back`, notification URL `https://led.am/api/shop/pay/egw/notify`, the site's IP for their allow list if they need it |

Server clock must be right (the gateway refuses TIMESTAMP more than 1 hour off). Test without the bank: `tools/egw-test/`
(`mock.js` = a gateway with its own MAC code, `drive.js` = 20+ checks: sign, result, forged result, retry, charge on "shipped",
release on "cancelled", refund, bank refusal). Copy both to `/root/egwtest/` on the server, then:

```bash
cd /opt/led-computers && docker compose run --rm --no-deps -T -e PORT=3001 -e SITE_URL=http://127.0.0.1:3001 \
  -e EGW_URL=http://127.0.0.1:3999/cgi-bin/cgi_link -e EGW_MERCHANT=123456789012345 -e EGW_TERMINAL=99999999 \
  -e EGW_KEY=00112233445566778899AABBCCDDEEFF -e AI_CATEGORIES=off -e AI_PHOTOS=off -v /root/egwtest:/t --entrypoint sh api \
  -c 'node /t/mock.js & node dist/main.js > /tmp/app.log 2>&1 & node /t/drive.js'
```
It creates test orders in a private API instance (nothing public changes) and deletes them at the end.

## Backups

`backend/src/backup.ts` (+ `backup-files.ts`, `backup-db.ts`, `backup-restore.ts`), admin → ⚙ → **«Резервные копии»** (`/admin/backups`,
super admin only). Folder on the server: `/root/led-backups` (owner 1000:1000, mode 700), in the api container `/backups`. It holds
customer data: never copy it to git or a web folder.

- **When:** every night at 03:30 Yerevan time and by the button. A night missed because the server was off is made up for after the start.
- **What:** the whole database (`pg_dump`, one `.dump` + one `.json` with the description) and the product photos the site uses
  (`photos/`, each file once). Not in it: `.env`, `egw/` (bank keys), nginx, the mail server.
- **Checked:** every copy is restored into a temporary database `led_check` and the rows of every table are counted; a copy that fails is deleted.
- **Kept:** nights 14 days, by hand and "before a restore" 30 days; the last good ones are never deleted. Photos: 45 days after the last copy that used them.
- **Trouble** (no good copy for 26 hours, folder not there, disk nearly full): admin home page, Telegram alert, daily summary.

**Something was deleted or spoiled in the admin → the button "Restore…".** The copy is opened as `led_restore` next to the live database and
compared with it; the admin ticks areas (catalog, product photos and texts, discounts, pages, settings), sees what changes and types the password.
Access data (prices, stock), orders, customers, payments, staff and Telegram never change: the shop goes on after the copy, and the Access agent
does not send again what it has already sent. First a copy of the present state is made, so a restore can be undone. At the end the API restarts (5–10 s).
What belongs to which area is listed at the top of `backup-restore.ts`. **A new table, a new site column of `products` or a new setting must be added
there**; until then the admin page names it under "Для разработчика".

**The database or the whole server is lost → `deploy/restore-full.sh`** (on the server `/opt/led-computers/restore-full.sh`), run as root. It puts
the whole site back to the moment of the copy, keeps the replaced database as `led_old_<time>` and prints what to do next (send all of Access
again with `agent.py --full --once`). On a new server first: Docker, `/opt/led-computers` (compose file, `.env`, `egw/`), nginx and the certificate,
the folder `/root/led-backups` from the old one, `docker compose up -d db`.

**"Download…"** (password again, noted in the history) gives one `.tar`: the `.dump`, its `.json` and, if wanted, the photo archive (all archived photos,
also those of other copies). To use it on a server: `tar -xf led-….tar -C /root/led-backups && chown -R 1000:1000 /root/led-backups`, then `restore-full.sh`.
The file holds customer data.

The copies are on the same server as the site: they help against mistakes, not against the loss of the server. A second place is still to be chosen;
until then a downloaded copy is the only one outside the server.

Tests (own copy of a database, never the live one): `tools/backup-test/`, see its README.

## Idram (wallet payment)

The payment method of the old led.am, same merchant account. Protocol: `backend/src/idram.ts` (header comment); orders and payments:
`payments.ts` (same tables as the card payment, `order_payments.provider = 'idram'`). **Off until `IDRAM_ID` and `IDRAM_KEY` are in
`/opt/led-computers/.env`** (then `docker compose up -d api`). The values are in the old site: `idram_id` in its table `s1_config`, the
secret key in its `Idram_Payment.class.php`. This repository is public: never write the key in it.

1. Checkout with "Idram" creates the order (`pay_status = pending`), the browser posts a form to `https://banking.idram.am/Payment/GetPayment`.
2. Idram's server asks our RESULT_URL if the bill may be paid (`EDP_PRECHECK=YES`); we answer `OK` only for an open, unpaid order with the
   same amount. A cancelled order can't be paid any more.
3. After taking the money it sends the payment to RESULT_URL with an MD5 checksum over our secret key → the order is **paid** (no block
   and charge steps). Right checksum but another amount → `review`: staff check it.
4. The visitor comes back to `/checkout/result`. Not paid → "try again" (new bill number: order digits + `01`, `02`…).

Refunds are made by hand in the Idram merchant account (cancelling a paid order in the admin shows a reminder).

**Idram keeps one set of addresses per account; only their staff can change them:**

| Setting at Idram | Address on the new site |
|---|---|
| RESULT_URL | old one: `/payment/index.php?method=idram` — nginx sends it to the API, so it can stay. New one: `/api/shop/pay/idram/result` |
| SUCCESS_URL | `https://led.am/api/shop/pay/idram/done` |
| FAIL_URL | `https://led.am/api/shop/pay/idram/fail` |

So on the test domain Idram does not work with the live account: its questions go to old led.am, which refuses unknown bills (no money
is taken). To test there, ask Idram for a test account with the test domain's addresses. At go-live the nginx rule for
`/payment/index.php` must also be on led.am, for `www` and plain http without a redirect (a redirect loses the POST data).

Test without Idram: `tools/idram-test/drive.mjs` (47 checks) against a local API, never the live one.

## Partner API (api.led.am)

Partner sites read our products through the API of old led.am. The new site answers at the same addresses with the same logins, field names, ids,
page size (50) and error answers, so partners change nothing: `backend/src/partner-api.ts` (answers, photos, admin), `partner-sync.ts` (data),
`partner-cli.ts` (import). Until the DNS of `api.led.am` points here the old server goes on answering; for tests the same API is at `/api/partner/…`.

- **Lists:** `s1_brand`, `s1_brand_ml`, `s1_category`, `s1_category_ml`, `s1_datasource`, `s1_datasource_ml`, `s1_options`, `s1_options_ml`, `s1_options_usage`,
  `s1_product`, `s1_product_ml`, `s1_product_options_rel`, `s1_product_gallery_rel`; `/<list>?page=N`, `/<list>/<id>`, also with `/v1` in front. Read only, HTTP Basic.
  Languages (`lng_id`): 1 Russian, 2 English, 3 Armenian. Values are always strings.
- **Product:** `articule` = Access code, `active` = is on sale on the site now, `dealer_price` = Access «Диллерская цена1» in whole dollars. This is the only
  way a dealer price leaves the site, and only to a partner with a login. No other price and no stock number is sent, as before.
- **Every 5 minutes** products get their present `active`, `dealer_price`, name and own warranty; a product new on the site gets a row with an id from 100000 on, its brand
  and the old category most products of its site category have. **Old ids, categories and photo names never change.** New products have no rows in
  `s1_product_options_rel` (specs): the old lists were filled by hand.
- **Photos:** partners build `https://led.am/img/product/{small|middle|big}/<file>`. nginx gives the old file if it is on this server, else the API gives the product's
  photo from the admin. led.am itself must therefore keep the nginx rule `/img/product/`.
- **Logins:** admin → «Партнёры (API)». Those of the old API are imported with their hashes. More than 30 wrong passwords in 15 minutes from one address → 429.

**At the move of led.am:** (1) fresh MySQL dump and `users.htpasswd` of the old API into the container, `node dist/partner-cli.js /tmp/led_new.sql /tmp/users.htpasswd --replace`,
delete both files; (2) copy the old folder `img/product/` to the web root; (3) certificate for `api.led.am`, `deploy/nginx-api.led.am.conf`; (4) DNS; (5) watch «Последний запрос» of every partner.
**After the move never import again:** partners have stored the ids of the products added since.

Tests: `tools/partner-api-test/` — `compare.mjs` (answer by answer against a local copy of the old program), `flow.mjs` (photos, logins, updates; only on a local copy).

## OnlineAjurd (our products on the marketplace onlineajurd.am)

Everything that is for sale on the site is also an item of our shop on OnlineAjurd, kept up to date through its Partner API (https://onlineajurd.am/developers).
`backend/src/onlineajurd.ts` (the exchange and its admin API), `onlineajurd-api.ts` (requests, limits), `onlineajurd-map.ts` (product → item: title, text, specs, payment), `onlineajurd-rows.ts` (what items
and auctions have in common: reading, changing, photos, errors). Admin → «OnlineAjurd» (super admin): «Товары» (start, pause, what is there, what isn't and why), «Аукционы», «Выдача».

- **Setup:** key of the shop in `.env` as `OA_KEY` (permissions `shop:read`, `sales:read`, `sales:write`, `vouchers:read`, for auctions and the pickup desk also `lots:read`, `lots:write`, `vouchers:write`;
  no IP restriction), `docker compose up -d api`. Permissions are changed over there (shop's account → «Интеграции» → «API и вебхуки» → the key → «Изменить») and noticed here within seconds. Without a key
  nothing happens; with a key nothing is sent until somebody presses the button: first five products (OnlineAjurd approves the first items of a new shop by hand), then all the rest.
  An approval over there shows up on our page within a minute, within about 10 seconds while the page is open.
- **Every minute** our products are compared with what was sent before (`oa_items`) and only differences go out, in this order: price and stock, photos, texts and specs, new products.
  Price = the site's price (discounts and the product of the day included), old price, stock from Access (99 at most, minus open pickup codes), Armenian name. A new product takes 3 requests
  (draft, photos, publish).
- **Not for sale here any more** (hidden, out of the price list, no price, without a photo, category switched off): stock 0 over there at once, removed after 24 hours. Sold out in Access: stock 0, the item stays.
- **LED is the source.** Edits made on OnlineAjurd are undone: title, price and stock within 5 minutes, text and photos within a day. An item that somebody removed, rejected or blocked there is
  left alone and listed under «Нужно внимание»; «Отправить снова» makes a new one (not for a blocked one).
- **Categories:** «Категории сайта» → category → «Категория на OnlineAjurd» (`site_categories.oa_slug`; empty = as the parent, `-` = not sent). Their required specs are filled by `VALUES` in
  `onlineajurd-map.ts` from the name, led.am values and the corrections on the product card; a value we don't know is never guessed: the product isn't sent and the page names what is missing.
- **Purchases:** a buyer there gets a pickup code (48 hours, the piece is kept aside). The staff chats of the order bot get a message; the code is checked and handed over in
  «Выдача» or in the shop's account on OnlineAjurd, the sale is entered in Access as usual. We store the codes (`oa_codes`), never the buyer.
- **Limits:** the shop's own limit is read from OnlineAjurd (60 requests and 20 changes a minute by default; an administrator there can raise it: 1,000 / 333 since 30 Dec 2026). New products go one
  after another, three requests each; the page says how long it takes. 10,000 requests a day is a fixed limit: an ordinary day needs about 3,500, one with auctions about 5,000, the first load about 3,500 more. From 8,000 on only pickup
  codes, prices and stock go out, the rest waits. The load goes on after a restart or an outage. No good round for 15 minutes → Telegram alert «Обмен с OnlineAjurd».
- **Silent:** when more than 20 new products wait at once, all of them are published with `silent: true`, so that buyers with a saved search on OnlineAjurd don't get a message for each of them
  (needs the version of OnlineAjurd that knows it; an older one ignores it). Single new products are announced as usual.
- The texts there are ours too: change `descriptionOf` or `titleOf` → every item is sent once more.

### Auctions and the pickup desk

`backend/src/onlineajurd-auctions.ts` (table `oa_auctions`, one row per round), `onlineajurd-desk.ts`; pages `admin/src/oa-*.tsx`. Auctions run in the same rounds as the goods, also while those are off or on pause.

- **New auctions:** products by name or code, ticked in «Товары» → «Аукцион на OnlineAjurd», or from the product card; up to 100 at once. Start price, bid step and "buy now" are per cents of the site's price, each sum
  can be typed over; 1 to 7 days, the end at a full hour between 9 and 22 (Armenian time); now, at a chosen time or so many a day. Title, text, specs and photos are the same as for an item for sale.
  OnlineAjurd has no reserve price here: **the start price is the lowest price the product can go for.** The form warns when it is below «Диллерская цена2» (that price never leaves the admin).
- **One piece is kept aside** from the start until the winner has it: it comes off the item for sale there first, then the auction starts. The stock on our site doesn't change, only Access changes it. If the piece
  is sold in the store: an auction without bids is taken off by itself after about 5 minutes, one with bids is listed under «Требуют решения» (only the support of OnlineAjurd can take that off).
- **Until the first bid** the terms can be changed, and text and photos follow our product. A start that isn't possible (no photo, sold out, a refusal) is tried again every minute for a day; the page says why.
- **Nobody bid** → another round at once if that was asked for, up to 5 times, each time cheaper by the chosen per cent, as a relisting of the same lot (people there who follow it get a message).
- **The winner** gets a code (24 to 72 hours). «Выдача»: type the code → product, sum, buyer → «Товар выдан». The code has run out → «Не пришёл» → offer it to the next bidder (place 2, then 3) or not; without an
  answer OnlineAjurd closes it after 7 days. Names and phones of buyers are asked for when the page is opened and never stored.
- **Telegram:** the staff chats get "has started, put one piece aside" and "has been won"; the administrator alerts have three switches (first bid, ended without a sale, needs a decision). Decisions are also on the home page of the admin.
- Auctions made by hand in the shop's account over there are shown, never changed. Everything done here is in the journal (`oa_auction`, `oa_code`).

Tests (`tools/onlineajurd-test/`, nothing leaves the computer): `map.cjs` checks the items of the whole catalog; `oa-server.mjs` runs the real OnlineAjurd API and `led-server.mjs` the real LED API on
throw-away databases, `test.mjs <suite>` drives both (trial, first load with failures on the way, silent mode, changes, photos, purchases, outages, edits there, limits per minute and per day, taking everything down).
`auctions.mjs` has the suites for auctions, run after `trial`: `auctions`, `repeat`, `winners`, `store` (sold in the store), `broken` (failures in the middle), `many`, `desk`.
`pictures` compares the photo files: `MEDIA` = folder with our product photos, `UP` = data folder of the `oa-server.mjs` in use.
