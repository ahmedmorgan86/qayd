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
# Two invocations running at once used to compute the same database name for the same file, and
# whichever child started second dropped the database the first was still connected to. That is the
# 3D000 a load run reported: "database qayd_par_test_phone-primary-above-tabbar_test_js_ does not
# exist", from the harness, not from the test. The tag is the invocation's own pid, so a name now
# belongs to exactly one run.
RUN_TAG=${PG_RUN_TAG:-$$}
export PG_RUN_TAG=$RUN_TAG
TPL=${PGTEMPLATE:-qayd_par_template_$RUN_TAG}
# Four at a time, not ten. The cluster allows 100 connections and every file holds its own
# database and its own connections; the day two new test files joined the sweep, eight at a time
# pushed a neighbour into a savepoint error that had nothing to do with its code (the file passed
# alone and passed at four). A gate that fails for the harness's own reason is a gate people learn
# to ignore, so the default sits under the ceiling. Raise it only with the connection count in hand.
PAR=${PAR:-4}
SINGLE=${PG_SINGLE:-1}
SERVER="postgres://postgres@127.0.0.1:$PORT"
ADMIN="$SERVER/postgres"
OUT=${PG_OUT:-/tmp/qayd-par-out}

# A test killed from outside never runs its own cleanup, and the next run starts on a box that has
# been filling up quietly. On 24 Dec /tmp held 40,022 entries and 23 GB of them: 2,153 qayd-mig-
# directories, 432 qayd-guard- databases, 474 qayd-aging- ones, 28 Chrome profiles. The disk went
# from 8% to 77% before anyone noticed, and the next thing to fail there would have been unrelated
# to the code.
#
# Every run now sweeps what an earlier one left, under rules narrow enough to run unattended:
#   - names from the allowlist below and nothing else, built from the prefixes the tests actually
#     pass to mkdtemp. Never a glob of the sweep's own making, never a pattern match on qayd- alone:
#     qayd-pg16-data is the test cluster and qayd2 is the working tree, both live under /tmp/qayd-*.
#   - directly inside the temp directory only, never the whole of /tmp, and never recursive.
#   - older than an hour, so nothing a running test owns can be touched.
#   - every removal printed with its size.
#   - anything that does not match is left alone and counted, so a new leak shows up as a number
#     that stops being zero instead of being quietly deleted.
#
# Runs once per invocation, not in the per-file children.
TMPROOT=${TMPDIR:-/tmp}
STALE_PREFIXES="qayd-mig- qayd-tabbar- qayd-restore-checks- qayd-restore-refuse- qayd-restore-empty-
qayd-restore-script- qayd-durable- qayd-bkscope- qayd-backups- qayd-sched- qayd-first-four-
qayd-memout- qayd-memdir- qayd-measure- qayd-native- qayd-drill- qayd-verify- qayd-shot- qayd-gate-
qayd-chrome- qayd-live- qayd-aging- qayd-guard- qayd-period- qayd-company-delete-
qayd-run- .com.google.Chrome."
sweep_stale_temp() {
  [ -d "$TMPROOT" ] || return 0
  swept=0
  swept_kb=0
  for prefix in $STALE_PREFIXES; do
    for entry in $(find "$TMPROOT" -mindepth 1 -maxdepth 1 -name "${prefix}*" -mmin +60 2>/dev/null); do
      size=$(du -sk "$entry" 2>/dev/null | cut -f1)
      rm -rf "$entry"
      swept=$((swept + 1))
      swept_kb=$((swept_kb + ${size:-0}))
      echo "swept: $entry (${size:-?} KB)"
    done
  done
  left=$(find "$TMPROOT" -mindepth 1 -maxdepth 1 2>/dev/null | wc -l)
  echo "swept: $swept entries, $((swept_kb / 1024)) MB; $left entries left in place (not on the list, or younger than an hour)"
}
[ "${1:-}" = "--one" ] || sweep_stale_temp

if [ "${1:-}" = "--one" ]; then
  f=$2
  db="qayd_par_$(echo "$f" | tr -c 'a-zA-Z0-9' '_' | cut -c1-40)_$RUN_TAG"
  mkdir -p "$OUT"
  log="$OUT/$(echo "$f" | tr '/' '_').log"
  psql "$ADMIN" -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$db' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1 || true
  psql "$ADMIN" -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db ENCODING 'UTF8' TEMPLATE $TPL" >/dev/null
  # Not `cmd; rc=$?`: under `set -e` a failing test kills the worker before it can say so, and a
  # silent worker is a file that vanishes from the sweep - the one outcome worse than a red one.
  # Every test writes its SQLite database, and often a browser profile, into os.tmpdir(). Left at
  # /tmp those are thousands of files nobody owns: 432 qayd-guard- databases, 474 qayd-aging- ones,
  # 1.2 GB in four families. Each file now runs with TMPDIR pointed at one directory of its own,
  # removed the moment it exits, green or red. os.tmpdir() reads TMPDIR on every call, so a test
  # needs no change of its own to be inside it. A killed run leaves the directory behind, and that
  # is what the sweep's qayd-run- entry is for.
  run_tmp=$(mktemp -d "$TMPROOT/qayd-run-XXXXXX")
  trap 'rm -rf "$run_tmp"' EXIT
  set +e
  if [ "$SINGLE" = 1 ]; then
    TMPDIR="$run_tmp" DATABASE_URL="postgres://qayd_app@127.0.0.1:$PORT/$db" QAYD_SINGLE_CLIENT=1 NODE_NO_WARNINGS=1 \
      node --test --test-force-exit --test-timeout=120000 "$f" >"$log" 2>&1
    rc=$?
  else
    TMPDIR="$run_tmp" DATABASE_URL="postgres://qayd_app@127.0.0.1:$PORT/$db" NODE_NO_WARNINGS=1 \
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
# The template and any database this run left behind are this run's own, named with its tag, so they
# can be dropped without guessing at anyone else's.
psql "$ADMIN" -q -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TPL' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $TPL" >/dev/null 2>&1 || true
for leftover in $(psql "$ADMIN" -tAc "SELECT datname FROM pg_database WHERE datname LIKE 'qayd_par_%_$RUN_TAG'" 2>/dev/null); do
  psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $leftover" >/dev/null 2>&1 || true
done
