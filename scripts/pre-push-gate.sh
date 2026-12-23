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
# The workflow files, before anything else: a repeated key in one of them makes GitHub reject the whole
# file and create a run with zero jobs, so the gate stops existing and nobody is told. PyYAML reads such
# a file happily, which is why this is a parser of its own.
if command -v python3 >/dev/null 2>&1; then
  python3 scripts/check-workflows.py
else
  echo "pre-push: python3 is not here, so the workflow files were not checked for repeated keys" >&2
fi
npm run --silent gate:ui -- "http://127.0.0.1:$PORT"
# And every one of the twenty-four themes, which is what CI walks. This line is here because of a
# push that passed this gate and failed the Gate: the walk above checks two themes, CI checks
# twenty-four, and three contrast failures in the other twenty-two went out on a green local run.
# A check that CI runs and this does not is not a check. It costs about two minutes.
# The suite itself, on both databases, before the browser walks. The SQLite run is what the tests job
# runs; the Postgres run is the only net that catches a statement that forgets its argument, a column
# that is BOOLEAN there and INTEGER here, or a row the tenant policy hides. A push that skipped the
# second one because the local server would not start is a push that was never checked, so this
# aborts instead of skipping - and it says which of the two happened.
npm test
if [ ! -x "${PGBIN:-/usr/lib/postgresql/16/bin}/pg_ctl" ] && [ ! -x /tmp/pg16x/bin/pg_ctl ]; then
  echo "pre-push: no PostgreSQL 16 binaries (set PGBIN); the Postgres half of the suite cannot run," >&2
  echo "pre-push: and a check that cannot run is not a check that passed. Refusing the push." >&2
  exit 1
fi
PGBIN=${PGBIN:-$([ -x /tmp/pg16x/bin/pg_ctl ] && echo /tmp/pg16x/bin || echo /usr/lib/postgresql/16/bin)} \
  sh scripts/pg-sweep-local.sh
npm run --silent gate:ui -- "http://127.0.0.1:$PORT" --themes=all
# The same pages, asked as four roles: a page that answers 500 to an accountant while it answers
# 200 to the owner is what the single-role walk cannot see.
node scripts/crawl-roles.mjs "http://127.0.0.1:$PORT" "$DB"
# And the thing all of the above is worth nothing without: that a backup can be put back. The drill
# seeds a database, writes a real encrypted backup, restores it into an empty one and compares every
# table row for row. It is not a read of a log, and it runs in about a second, so there is no reason
# for it to be the check somebody remembers to run.
node scripts/restore-drill.mjs
# And the questions a person who cannot see the screen has to ask: a control with no name, a form
# field labelled only by a placeholder, a table whose headers are divs. axe-core runs the WCAG A and
# AA rules over the pages that carry every kind of layout.
node scripts/gate-a11y.mjs "http://127.0.0.1:$PORT"
