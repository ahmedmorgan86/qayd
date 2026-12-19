#!/bin/sh
# Measure a list of themes over the sample pages: the full walk is expensive, and a theme-by-theme
# run is what you want while a palette is being fixed.
#   sh scripts/gate-themes.sh green-light,green-dark,blue-light
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
PORT=${QAYD_GATE_PORT:-4399}
DB=$(mktemp -u /tmp/qayd-themes-XXXXXX.db)
cd "$ROOT"
export QAYD_LINK_SECRET="gate-only-secret"
QAYD_SEED=1 QAYD_DB="$DB" PORT="$PORT" node src/server.js >/tmp/qayd-themes.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -f "$DB" "$DB-wal" "$DB-shm"' EXIT
i=0
while [ $i -lt 60 ]; do
  if curl -sf -o /dev/null "http://127.0.0.1:$PORT/"; then break; fi
  i=$((i+1)); sleep 1
done
node scripts/gate-ui.mjs "http://127.0.0.1:$PORT" --themes="$1" --sample-only
