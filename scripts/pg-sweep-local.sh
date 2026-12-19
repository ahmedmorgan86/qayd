#!/bin/sh
# The whole test suite on Postgres, on this machine, in the same shape the CI job runs it.
#
# Why this exists: a check that only the CI can run is a check nobody can work against. The
# Postgres job went red with forty-four files and most of them were not failures of the product:
# nothing closes the pool, so a file whose assertions all passed still sat there until the twenty
# second timeout. `--test-force-exit` is the fix for that (see pg-suite.sh), and this script is the
# same suite on your own machine so the red run can be reproduced and worked on locally.
#
# It needs a PostgreSQL 16 server binary directory. It starts a throwaway cluster under /tmp, loads
# the repository's own schema and roles once into a template database, and gives every test file its
# own clone of it, so no two files share a database.
#
#   PGBIN=/usr/lib/postgresql/16/bin scripts/pg-sweep-local.sh
#   PGBIN=/usr/lib/postgresql/16/bin scripts/pg-sweep-local.sh test/import.test.js
#
# Nothing here touches a hosted database: the cluster is local, on 127.0.0.1, and the data
# directory is under /tmp.
set -eu
PGBIN=${PGBIN:?set PGBIN to the directory holding initdb and pg_ctl, e.g. /usr/lib/postgresql/16/bin}
PORT=${PGPORT:-5434}
DATA=${PGDATA:-/tmp/qayd-pg16-data}
TPL=${PGTEMPLATE:-qayd_sweep_template}
ADMIN="postgres://postgres@127.0.0.1:$PORT/postgres"
FILES=${*:-test/*.test.js}

if [ ! -d "$DATA" ]; then
  mkdir -m 700 -p "$DATA"
  "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
fi
"$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -c listen_addresses=127.0.0.1" -l /tmp/qayd-pg16.log start >/dev/null 2>&1 || true
sleep 1
if ! psql "$ADMIN" -tAc 'SELECT 1' >/dev/null 2>&1; then
  echo "the local Postgres on port $PORT did not come up; see /tmp/qayd-pg16.log" >&2
  exit 1
fi

# The schema names the application role in its grants and policies, so the role exists first.
psql "$ADMIN" -q -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN CREATE ROLE qayd_app LOGIN PASSWORD 'qayd'; END IF; END \$\$;" >/dev/null
psql "$ADMIN" -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TPL' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $TPL" >/dev/null
psql "$ADMIN" -q -c "CREATE DATABASE $TPL" >/dev/null
psql "${ADMIN%/*}/$TPL" -q -v ON_ERROR_STOP=1 -f src/db/schema.pg.sql >/dev/null
psql "${ADMIN%/*}/$TPL" -q -v ON_ERROR_STOP=1 -f src/db/roles.pg.sql >/dev/null

FAILED=0
RAN=0
for f in $FILES; do
  db="qayd_$(echo "$f" | tr -c 'a-zA-Z0-9' '_' | cut -c1-46)"
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1
  psql "$ADMIN" -q -c "CREATE DATABASE $db TEMPLATE $TPL" >/dev/null 2>&1
  RAN=$((RAN + 1))
  # QAYD_SINGLE_CLIENT=1: one connection for the whole file, so a tenant set by one statement is
  # still there for the next. The same setting the CI job's tests rely on.
  if DATABASE_URL="postgres://qayd_app@127.0.0.1:$PORT/$db" QAYD_SINGLE_CLIENT=1 NODE_NO_WARNINGS=1 \
     node --test --test-force-exit --test-timeout=20000 "$f" >/tmp/qayd-pg-one.log 2>&1; then
    echo "ok   $f"
  else
    echo "FAIL $f"
    grep -aE "^not ok|AssertionError|Error:|error:|expected:|actual:" /tmp/qayd-pg-one.log | grep -v "error: 'test failed'" | head -8
    FAILED=$((FAILED + 1))
  fi
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1 || true
done
echo "--- $RAN files on Postgres, $FAILED failed"
[ "$FAILED" -eq 0 ]
