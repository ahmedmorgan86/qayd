#!/bin/sh
# The gate that runs before a push, not after it. Twice in one day a route existed in the server and
# was missing from src/page-routes.js: the tests were green, the local check with --themes=console
# was green, and the Gate caught it only after the push had already left the machine. This runs the
# same command CI runs, against a fresh demo database, and refuses the push if anything fails.
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
PORT=${QAYD_PREPUSH_PORT:-4391}
DB=$(mktemp -u /tmp/qayd-prepush-XXXXXX.db)
cd "$ROOT"
# A link secret for this run only, so the customer portal - a page a customer opens, not us - is
# walked like every other page. It is a fixed test value, never a real one, and it is exported so the
# gate process and the server it checks agree on it.
export QAYD_LINK_SECRET="gate-only-secret"
QAYD_SEED=1 QAYD_DB="$DB" PORT="$PORT" node src/server.js >/tmp/qayd-prepush.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -f "$DB" "$DB-wal" "$DB-shm"' EXIT
i=0
while [ $i -lt 60 ]; do
  if curl -sf -o /dev/null "http://127.0.0.1:$PORT/"; then break; fi
  i=$((i+1)); sleep 1
done
if ! curl -sf -o /dev/null "http://127.0.0.1:$PORT/"; then
  echo "pre-push: the demo server did not come up; see /tmp/qayd-prepush.log" >&2
  exit 1
fi
npm run --silent gate:ui -- "http://127.0.0.1:$PORT"
# And every one of the twenty-four themes, which is what CI walks. This line is here because of a
# push that passed this gate and failed the Gate: the walk above checks two themes, CI checks
# twenty-four, and three contrast failures in the other twenty-two went out on a green local run.
# A check that CI runs and this does not is not a check. It costs about two minutes.
npm run --silent gate:ui -- "http://127.0.0.1:$PORT" --themes=all
# The same pages, asked as four roles: a page that answers 500 to an accountant while it answers
# 200 to the owner is what the single-role walk cannot see.
node scripts/crawl-roles.mjs "http://127.0.0.1:$PORT" "$DB"
