#!/usr/bin/env bash
# The WHOLE site database from a backup. Only when the database or the server is lost. Run on the server as root:
#   /opt/led-computers/restore-full.sh                                  shows the copies
#   /opt/led-computers/restore-full.sh led-20261226-033000-nightly      puts this one in place of the database
#
# Something was deleted or spoiled in the admin (photos, categories, texts, discounts)? NOT this script: admin → ⚙ → «Резервные копии» brings it
# back and keeps today's orders, customers and stock. This script turns the whole site back to the moment of the copy.
#
# The site works until the copy is loaded and checked, then stops for some seconds. The replaced database is kept as led_old_<time>: orders placed
# after the copy can still be looked up there. New server: README "Backups".
set -euo pipefail
cd "${DIR:-/opt/led-computers}"
BK=${BK:-/root/led-backups}
db()  { docker compose exec -T db "$@"; }
sql() { db psql -U led -d "${2:-postgres}" -v ON_ERROR_STOP=1 -Atqc "$1" </dev/null; }

if [ $# -ne 1 ]; then
  python3 - "$BK" <<'PY'
import datetime, glob, json, sys
for f in sorted(glob.glob(sys.argv[1] + '/led-*.json'), reverse=True):
    m = json.load(open(f, encoding='utf-8')); i = m['info']
    at = datetime.datetime.fromisoformat(m['at'].replace('Z', '+00:00')) + datetime.timedelta(hours=4)
    print(f"{m['id']}   {at:%d.%m.%Y %H:%M} Yerevan   {m['bytes'] // 2**20} MB   {i['onSite']} products on the site, {i['orders']} orders (last {i['lastOrder']})")
PY
  echo "usage: $0 <name of the copy>"; exit 1
fi
ID=$(basename "$1" .dump); F="$BK/$ID.dump"; M="$BK/$ID.json"
[ -f "$F" ] && [ -f "$M" ] || { echo "no such copy: $F"; exit 1; }

echo "1. The file"
[ "$(sha256sum < "$F" | cut -d' ' -f1)" = "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["sha256"])' "$M")" ] || { echo "the file is damaged, take another copy"; exit 1; }
docker compose up -d --wait db

echo "2. The orders of the site: in the copy $(python3 -c 'import json,sys; i=json.load(open(sys.argv[1]))["info"]; print(i["orders"], "last", i["lastOrder"])' "$M"), now $(sql "SELECT count(*) || ' last ' || coalesce((array_agg(number ORDER BY id DESC))[1], '-') FROM customer_orders WHERE source = 'site'" led 2>/dev/null || echo 'nothing (empty or broken database)')"
echo "   Everything after the copy disappears from the site: orders, customers, stock, changes in the admin."
read -r -p "   Type RESTORE to go on: " A; [ "$A" = RESTORE ] || { echo "stopped, nothing changed"; exit 1; }

echo "3. Loading the copy next to the database (some minutes)"
sql "DROP DATABASE IF EXISTS led_new WITH (FORCE)"; sql "CREATE DATABASE led_new TEMPLATE template0"
db pg_restore -U led --no-owner --no-privileges --exit-on-error -d led_new < "$F"
WANT=$(python3 -c 'import json,sys; [print(t, n, sep="|") for t, n in sorted(json.load(open(sys.argv[1]))["rows"].items())]' "$M" | tr -d '\r')
GOT=$(sql "SELECT * FROM ($(python3 -c 'import json,sys; print(" UNION ALL ".join("SELECT \x27%s\x27, count(*) FROM \"%s\"" % (t, t) for t in json.load(open(sys.argv[1]))["rows"]))' "$M" | tr -d '\r')) x(t, n) ORDER BY t COLLATE \"C\"" led_new | tr -d '\r')
[ "$WANT" = "$GOT" ] || { echo "the numbers of rows differ, stopped, nothing changed:"; diff <(echo "$WANT") <(echo "$GOT") || true; exit 1; }
sql "SELECT setval('customer_order_number_seq', (SELECT last_value + 100 FROM customer_order_number_seq))" led_new >/dev/null # numbers given out after the copy are not used twice

echo "4. Changing the databases"
OLD=led_old_$(date +%Y%m%d_%H%M%S)
docker compose stop api
sql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('led', 'led_new')" >/dev/null
if [ -n "$(sql "SELECT 1 FROM pg_database WHERE datname = 'led'")" ]; then sql "ALTER DATABASE led RENAME TO $OLD"; else OLD=''; fi
sql "ALTER DATABASE led_new RENAME TO led"

echo "5. Product photos that are not on the site"
MEDIA=$(docker volume inspect led-computers-prod_media -f '{{.Mountpoint}}' 2>/dev/null || true)
if [ -n "$MEDIA" ] && [ -d "$BK/photos" ]; then tar -C "$BK/photos" -cf - . | tar -C "$MEDIA" --skip-old-files -xf -; fi

echo "6. Start"
docker compose up -d
for _ in $(seq 60); do curl -fs -m 3 http://127.0.0.1:5100/api/health >/dev/null && OK=1 && break; sleep 2; done
[ -n "${OK:-}" ] || { echo "the API does not answer: docker compose logs --tail 50 api"; exit 1; }

cat <<TXT
Done. The site shows the data of the copy. Now, in this order:
 1. Store server (Windows), console as administrator, folder D:\\python-script\\agent: send all of Access again, otherwise old prices and stock stay
      net stop LedSyncAgent
      python agent.py --full --once
      net start LedSyncAgent
 2. Compare the orders with Telegram and e-mail: the ones placed after the copy are not in the admin.
${OLD:+ 3. The replaced database is kept as $OLD. When everything is fine:
      docker compose exec db psql -U led -d postgres -c 'DROP DATABASE "$OLD"'}
TXT
