#!/bin/sh
# The whole test suite, on Postgres, one file at a time and one database per file.
#
# SQLite binds a missing placeholder as NULL and says nothing, so a statement that forgets its
# argument is green locally and a 500 in production. This is the net that catches it: the same
# tests, on the database the product actually runs on.
#
# A file at a time, with its own database, because every test file opens with the assumption that
# it is the only thing in the database. Sharing one database across sixty files turns that
# assumption into sixty failures that say nothing about the product.
#
#   PG_BASE_URL=postgres://user:pass@host:port scripts/pg-suite.sh [file ...]
set -e
BASE=${PG_BASE_URL:?set PG_BASE_URL to postgres://user:pass@host:port}
# BASE carries a database name of its own; a database per file is made by swapping that name,
# not by appending to it (postgres://host/db/file is not a database, it is a 404).
SERVER=${BASE%/*}
# The tests connect as the application role, which must not be a superuser or the isolation
# check refuses to boot. The databases themselves are made and loaded by the owner, so the
# schema and the grants land before the app role ever connects.
ADMIN=${PG_ADMIN_URL:-$SERVER/postgres}
ADMIN_SERVER=${ADMIN%/*}
FILES=${*:-test/*.test.js}
# The schema names the application role in its grants and its policies, so the role is made
# before the first database is loaded. It is cluster wide, so once is enough.
psql "$ADMIN" -q -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN CREATE ROLE qayd_app LOGIN PASSWORD 'qayd'; END IF; END \$\$;" >/dev/null
FAILED=0
RAN=0
# The WhatsApp wait for a code runs behind the answer, thirty seconds long by design (measured
# 22 Dec: SCAN_QR_CODE from about +20s). No test measures that clock, and a test that leaves the
# wait running would hold its process for half a minute, so the suite runs it at five milliseconds.
QAYD_WA_QR_WAIT_MS=${QAYD_WA_QR_WAIT_MS:-5}
QAYD_WA_QR_POLLS=${QAYD_WA_QR_POLLS:-12}
export QAYD_WA_QR_WAIT_MS QAYD_WA_QR_POLLS
for f in $FILES; do
  db="qayd_$(echo "$f" | tr -c 'a-zA-Z0-9' '_' | cut -c1-50)"
  psql "$ADMIN" -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$db' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db" >/dev/null
  # ENCODING, not the cluster default. A cluster created as SQL_ASCII makes length() count bytes, so a
  # query that measures an Arabic description returns 27 where UTF8 returns 20, and every test that
  # reads text back through SQL fails on a database the product would never use. Found on 21 Dec: a
  # verifier's cluster was SQL_ASCII and three asset tests looked like product defects.
  psql "$ADMIN" -q -c "CREATE DATABASE $db ENCODING 'UTF8' TEMPLATE template0" >/dev/null
  psql "$ADMIN_SERVER/$db" -q -v ON_ERROR_STOP=1 -f src/db/schema.pg.sql >/dev/null
  psql "$ADMIN_SERVER/$db" -q -v ON_ERROR_STOP=1 -f src/db/roles.pg.sql >/dev/null
  # And the numbered migrations, as the owner, the way production is built. Without this a test
  # database has the schema file and nothing from migrations/ - so a migration that adds a function,
  # a view refresh or a column is invisible here and the test that needs it fails for a reason that
  # has nothing to do with the product. Found on 21 Dec: 016 and 017 were on main and the suite's
  # databases had never seen either.
  DATABASE_URL="$ADMIN_SERVER/$db" node scripts/migrate.mjs >/dev/null
  RAN=$((RAN + 1))
  # --test-force-exit: nothing closes the pool, so on Postgres a file whose assertions all passed
  # still sits there on the pool's idle sockets until the twenty second timeout, and the job reports
  # a failure that is only the process waiting to die. It reported forty-four of those. The flag
  # ends the process once the tests are done, so a red run now means a test failed, not that the
  # event loop was still busy.
  if DATABASE_URL="$SERVER/$db" QAYD_SINGLE_CLIENT=1 NODE_NO_WARNINGS=1 node --test --test-force-exit --test-timeout=20000 "$f" >/tmp/qayd-pg-one.log 2>&1; then
    echo "ok   $f"
  else
    echo "FAIL $f"
    # The first real assertion failure, not the summary: this log is the diagnostic.
    grep -E "^not ok|AssertionError|Error:|error:|expected|actual" /tmp/qayd-pg-one.log | head -12
    FAILED=$((FAILED + 1))
  fi
  psql "$ADMIN" -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$db' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1 || true
done
echo "--- $RAN files on Postgres, $FAILED failed"
[ "$FAILED" -eq 0 ]
