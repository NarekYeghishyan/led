# Old led.am "Параметры" → `backend/src/led-values.ts`

Fills the spec fields our name parser cannot read, from the old site's parameter tables. Work dir `W` = any folder outside git.

1. `python dump_tables.py Design/led_new.sql W/dump.json` — options, words and product options from the MySQL dump.
2. `W/prod.gz` — our products, one JSON per line (`code`, `name`, `edit`, `stock`, `sell`), from `products` on the server.
3. `python scrape_live.py W` → `W/live.json` — the live tables of in-stock products (4 at a time, ~10 min).
4. copy `parse_ours.ts` to `backend/`, `npx ts-node -T parse_ours.ts W` → `W/ours.json` (what the name gives), delete the copy.
5. `python build_values.py W backend/src/led-values.ts` → report + `W/led-values.new.ts`; check it, copy it over.

Field and value mapping: `F`, `ONLY`, `socket()`… in `build_values.py`. Not taken: stock (comes from Access), CPU cores (67 of 104 wrong on led.am).
