#!/bin/sh
# The whole suite on Postgres, several files at a time, in the same shape the CI job runs it.
#
# scripts/pg-suite.sh (the CI script) runs one file at a time. That is the right shape for a gate
# and the wrong shape for working: 176 files at roughly four seconds each is twelve minutes, past
# the limit of a single command on this machine. This script keeps the same per-file isolation -
# one database per file, cloned from one template - and runs the files in parallel instead.
#
#   PGBIN=/tmp/pg16x/bin scripts/pg-parallel.sh test/a.test.js test/b.test.js
#   PGBIN=/tmp/pg16x/bin PAR=10 scripts/pg-parallel.sh          # every file
#
# The template is built the way the CI job builds its database: the application role first (the
# schema names it in its grants and its policies), then src/db/schema.pg.sql, then
# src/db/roles.pg.sql. Not scripts/migrate.mjs: migrate.mjs is a different harness, and a sweep
# that builds its database differently from CI reports failures CI will never see, or misses ones
# it will. The two ways of building the database agree today; if they ever stop agreeing, that is
# a finding, and it should be found by comparing them, not by hiding one behind the other.
#
# QAYD_SINGLE_CLIENT=1 by default, because that is what the CI job sets: one connection for the
# whole file, so a tenant set by one statement is still there for the next. PG_SINGLE=0 drops it,
# which is the shape production actually runs in - a pool - and which finds a different class of
# defect (a tenant that leaks across pooled connections). Two modes, two questions.
set -eu
PORT=${PGPORT:-5434}
DATA=${PGDATA:-/tmp/qayd-pg16-data}
TPL=${PGTEMPLATE:-qayd_par_template}
PAR=${PAR:-10}
SINGLE=${PG_SINGLE:-1}
SERVER="postgres://postgres@127.0.0.1:$PORT"
ADMIN="$SERVER/postgres"
OUT=${PG_OUT:-/tmp/qayd-par-out}

# A test killed from outside never runs its own cleanup, and the next run starts on a box that has
# been filling up quietly: 196 Chrome profiles, 904 MB, took the disk from 8% to 77% on 24 Dec. Each
# run sweeps what an earlier one left, under rules narrow enough to be safe to run unattended:
#   - only names on the allowlist below, never a glob and never a pattern of the sweep's own making
#   - only directly inside the temp directory the tests use, never the whole of /tmp
#   - only entries older than an hour, so nothing a running test owns can be touched
#   - every removal is printed with its size, and anything that matches nothing on the list is
#     reported as present rather than removed
TMPROOT=${TMPDIR:-/tmp}
STALE_PREFIXES="qayd-tabbar- qayd-restore- qayd-durable- qayd-backup-"
sweep_stale_temp() {
  [ -d "$TMPROOT" ] || return 0
  kept=0
  for entry in "$TMPROOT"/*; do
    [ -e "$entry" ] || continue
    name=$(basename "$entry")
    listed=0
    for prefix in $STALE_PREFIXES; do
      case "$name" in "$prefix"*) listed=1 ;; esac
    done
    if [ "$listed" -eq 0 ]; then kept=$((kept + 1)); continue; fi
    if [ -n "$(find "$entry" -maxdepth 0 -mmin -60 2>/dev/null)" ]; then kept=$((kept + 1)); continue; fi
    size=$(du -sk "$entry" 2>/dev/null | cut -f1)
    rm -rf "$entry"
    echo "swept: $entry (${size:-?} KB)"
  done
  echo "swept: left $kept entries alone (not on the list, or younger than an hour)"
}
sweep_stale_temp

if [ "${1:-}" = "--one" ]; then
  f=$2
  db="qayd_par_$(echo "$f" | tr -c 'a-zA-Z0-9' '_' | cut -c1-40)"
  mkdir -p "$OUT"
  log="$OUT/$(echo "$f" | tr '/' '_').log"
  psql "$ADMIN" -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$db' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1 || true
  psql "$ADMIN" -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db ENCODING 'UTF8' TEMPLATE $TPL" >/dev/null
  # Not `cmd; rc=$?`: under `set -e` a failing test kills the worker before it can say so, and a
  # silent worker is a file that vanishes from the sweep - the one outcome worse than a red one.
  set +e
  if [ "$SINGLE" = 1 ]; then
    DATABASE_URL="postgres://qayd_app@127.0.0.1:$PORT/$db" QAYD_SINGLE_CLIENT=1 NODE_NO_WARNINGS=1 \
      node --test --test-force-exit --test-timeout=120000 "$f" >"$log" 2>&1
    rc=$?
  else
    DATABASE_URL="postgres://qayd_app@127.0.0.1:$PORT/$db" NODE_NO_WARNINGS=1 \
      node --test --test-force-exit --test-timeout=120000 "$f" >"$log" 2>&1
    rc=$?
  fi
  set -e
  # The line is appended as well as printed: a sweep killed by a command timeout keeps its results,
  # and the next run can tell which files never ran instead of starting from nothing.
  if [ "$rc" -eq 0 ]; then
    echo "ok   $f" | tee -a "$OUT/results.txt"
  else
    echo "FAIL $f" | tee -a "$OUT/results.txt"
  fi
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1 || true
  exit 0
fi

PGBIN=${PGBIN:?set PGBIN to the directory holding initdb and pg_ctl, e.g. /tmp/pg16x/bin}
FILES=${*:-$(ls test/*.test.js)}
mkdir -p "$OUT"

if [ ! -d "$DATA" ]; then
  mkdir -m 700 -p "$DATA"
  "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
fi
"$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -c listen_addresses=127.0.0.1" -l /tmp/qayd-pg16.log start >/dev/null 2>&1 || true
sleep 1
psql "$ADMIN" -tAc 'SELECT 1' >/dev/null

psql "$ADMIN" -q -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN CREATE ROLE qayd_app LOGIN PASSWORD 'qayd'; END IF; END \$\$;" >/dev/null
psql "$ADMIN" -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TPL' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $TPL" >/dev/null
psql "$ADMIN" -q -c "CREATE DATABASE $TPL ENCODING 'UTF8' TEMPLATE template0" >/dev/null
# ON_ERROR_STOP and the exit status, both: a template that half-loaded is the one failure that
# makes every file in the sweep look broken. This is how it looks when it happens.
psql "$SERVER/$TPL" -q -v ON_ERROR_STOP=1 -f src/db/schema.pg.sql >/dev/null
psql "$SERVER/$TPL" -q -v ON_ERROR_STOP=1 -f src/db/roles.pg.sql >/dev/null
# The numbered migrations too, as the owner: a template without them is a database production does
# not have, and every test that needs a migration's object fails there for the wrong reason.
DATABASE_URL="$SERVER/$TPL" node scripts/migrate.mjs >/dev/null
psql "$SERVER/$TPL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_name = 'schema_migrations'" | grep -qx 1

echo "--- template $TPL: schema + roles loaded, $(echo "$FILES" | wc -w) files, $PAR at a time, QAYD_SINGLE_CLIENT=$SINGLE"
echo "$FILES" | tr ' ' '\n' | grep . | xargs -P "$PAR" -n 1 sh "$0" --one
