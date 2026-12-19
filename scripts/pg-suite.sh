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
ADMIN=${PG_ADMIN_URL:-$SERVER/postgres}
FILES=${*:-test/*.test.js}
FAILED=0
RAN=0
for f in $FILES; do
  db="qayd_$(echo "$f" | tr -c 'a-zA-Z0-9' '_' | cut -c1-50)"
  psql "$ADMIN" -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$db' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db" >/dev/null
  psql "$ADMIN" -q -c "CREATE DATABASE $db" >/dev/null
  psql "$SERVER/$db" -q -v ON_ERROR_STOP=1 -f src/db/schema.pg.sql >/dev/null
  psql "$SERVER/$db" -q -v ON_ERROR_STOP=1 -f src/db/roles.pg.sql >/dev/null
  RAN=$((RAN + 1))
  if DATABASE_URL="$SERVER/$db" NODE_NO_WARNINGS=1 node --test --test-timeout=20000 "$f" >/tmp/qayd-pg-one.log 2>&1; then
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
