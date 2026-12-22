#!/bin/sh
# The whole Postgres suite in four shards, so it can be run in full before every push.
#
# The suite is 241 files and six to eight minutes: too long for one command in a session with a
# two-minute ceiling, and that is exactly how a Postgres-only failure reached CI on 23 Dec - the
# local run had covered the first sixty-nine files and the failure was in one of the rest.
#
# A file's shard is decided by its own name, not by its position: adding a test tomorrow does not
# move the other 241 between shards, so "shard 3 was green" keeps meaning the same files.
#
#   sh scripts/pg-shards.sh            # all four, one after another, stops at the first red
#   sh scripts/pg-shards.sh 2          # just shard 2
#   sh scripts/pg-shards.sh --list     # which file is in which shard
#
# Needs the same two variables scripts/pg-suite.sh needs:
#   PG_BASE_URL=postgres://qayd_app:qayd@127.0.0.1:5444/qayd_base
#   PG_ADMIN_URL=postgres://postgres@127.0.0.1:5444/postgres
set -u
SHARDS=${QAYD_PG_SHARDS:-4}

shard_of() {
  # A stable number per name: the first four hex digits of a checksum, modulo the shard count.
  sum=$(printf '%s' "$(basename "$1")" | cksum | cut -d' ' -f1)
  echo $(( sum % SHARDS + 1 ))
}

files_in() {
  want=$1
  for f in test/*.test.js; do
    [ "$(shard_of "$f")" = "$want" ] && echo "$f"
  done
}

if [ "${1:-}" = "--list" ]; then
  for n in $(seq 1 "$SHARDS"); do
    echo "shard $n:"
    files_in "$n" | sed 's/^/  /'
  done
  exit 0
fi

run_shard() {
  n=$1
  list=$(files_in "$n")
  count=$(echo "$list" | grep -c . || true)
  echo "=== shard $n: $count files ==="
  [ "$count" -eq 0 ] && return 0
  # shellcheck disable=SC2086
  sh scripts/pg-suite.sh $list
}

if [ $# -ge 1 ]; then
  run_shard "$1"
  exit $?
fi

for n in $(seq 1 "$SHARDS"); do
  run_shard "$n" || { echo "shard $n failed - stopping"; exit 1; }
done
echo "all $SHARDS shards green"
