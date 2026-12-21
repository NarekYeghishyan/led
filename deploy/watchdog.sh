#!/bin/sh
# LED Computers — API watchdog (host cron, every minute):  * * * * * /opt/led-computers/watchdog.sh
# The API sends every other admin alert itself (backend/src/admin-alerts.ts); this one tells when the API itself is down.
# Bot token, chats and the "api_down" switch come from app_settings 'admin_alerts' while the DB answers; they are cached in
# /root/.led-watchdog (chmod 600) so a message can still go out when the API or DB is down. 2 failed checks in a row = down.
set -u
DIR=/opt/led-computers
CACHE=/root/.led-watchdog
STATE=/root/.led-watchdog.state
URL=http://127.0.0.1:5100/api/health

if curl -fsS -m 10 "$URL" >/dev/null 2>&1; then OK=1; else OK=0; fi

# refresh the cache from the DB (line: enabled|api_down|token|chat ids separated by spaces)
LINE=$(cd "$DIR" && docker compose exec -T db psql -U led -d led -tAc \
  "SELECT COALESCE(data->>'enabled','false')||'|'||COALESCE(data->'events'->>'api_down','true')||'|'||COALESCE(data->>'token','')||'|'||COALESCE((SELECT string_agg(c->>'id',' ') FROM jsonb_array_elements(data->'chats') c),'') FROM app_settings WHERE key='admin_alerts'" 2>/dev/null)
if [ -n "$LINE" ]; then umask 077; printf '%s\n' "$LINE" > "$CACHE"; fi
[ -f "$CACHE" ] || exit 0
IFS='|' read -r EN ON TOKEN CHATS < "$CACHE"

FAILS=0; SINCE=0
[ -f "$STATE" ] && read -r FAILS SINCE < "$STATE"
NOW=$(date +%s)

send() {
  [ "$EN" = "true" ] && [ "$ON" = "true" ] && [ -n "$TOKEN" ] || return 0
  for C in $CHATS; do
    curl -fsS -m 10 "https://api.telegram.org/bot$TOKEN/sendMessage" --data-urlencode "chat_id=$C" --data-urlencode "text=$1" >/dev/null 2>&1
  done
}

if [ "$OK" = 1 ]; then
  if [ "$SINCE" != 0 ]; then send "✅ API сайта снова работает. Не работал $(( (NOW - SINCE) / 60 )) мин."; fi
  echo "0 0" > "$STATE"
else
  FAILS=$((FAILS + 1))
  if [ "$FAILS" = 2 ] && [ "$SINCE" = 0 ]; then
    SINCE=$((NOW - 60))
    send "🔴 API сайта не отвечает (led-api). Сайт и админка не работают. Проверьте: cd $DIR && docker compose ps"
  fi
  echo "$FAILS $SINCE" > "$STATE"
fi
