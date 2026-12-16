#!/bin/sh
# Start a throwaway PostgreSQL for the test suite, load the schema, run the tests.
# Used for local verification; the compose stack in docker-compose.yml is separate.
#
#   scripts/pg-local.sh            # 32 tests against a real Postgres
#   PGBIN=/usr/lib/postgresql/16/bin scripts/pg-local.sh
set -e
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
DATA=${PGDATA:-/tmp/qayd-pgdata}
PORT=${PGPORT:-5433}
DB=${PGDATABASE:-qayd_test}
URL="postgres://qayd_app@127.0.0.1:$PORT/$DB"

# QAYD_PG_TLS=1 turns TLS on for this cluster and connects with full verification, the
# way a hosted Postgres is reached. The certificate is self-signed, so the CA is that same
# certificate and it is passed in the URL: nothing is turned off, a wrong certificate
# still fails the connection.
TLS_DIR=${QAYD_TLS_DIR:-/tmp/qayd-pgcerts}
if [ "${QAYD_PG_TLS:-0}" = "1" ]; then
  mkdir -p "$TLS_DIR"
  if [ ! -f "$TLS_DIR/server.crt" ]; then
    openssl req -new -x509 -days 3650 -nodes -subj "/CN=localhost" \
      -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
      -keyout "$TLS_DIR/server.key" -out "$TLS_DIR/server.crt" >/dev/null 2>&1
    chmod 600 "$TLS_DIR/server.key"
  fi
  if ! grep -q "qayd tls" "$DATA/postgresql.conf" 2>/dev/null; then
    printf "\n# qayd tls\nssl = on\nssl_cert_file = '%s'\nssl_key_file = '%s'\n" \
      "$TLS_DIR/server.crt" "$TLS_DIR/server.key" >> "$DATA/postgresql.conf"
  fi
fi

if [ ! -d "$DATA" ]; then
  mkdir -m 700 -p "$DATA"
  "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
fi
"$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -c listen_addresses=127.0.0.1" -l /tmp/qayd-pg.log start >/dev/null 2>&1 || true
sleep 1
# ssl=on only takes effect on a restart, and the cluster may already have been running.
if [ "${QAYD_PG_TLS:-0}" = "1" ]; then
  "$PGBIN/pg_ctl" -D "$DATA" -m fast -l /tmp/qayd-pg.log restart >/dev/null 2>&1 || true
  sleep 1
fi

psql -h 127.0.0.1 -p "$PORT" -U postgres -q \
  -c "select pg_terminate_backend(pid) from pg_stat_activity where datname='$DB' and pid <> pg_backend_pid()" >/dev/null
psql -h 127.0.0.1 -p "$PORT" -U postgres -q -c "drop database if exists $DB" -c "create database $DB"
psql -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -v ON_ERROR_STOP=1 -q -f src/db/schema.pg.sql
psql -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -q -f src/db/roles.pg.sql

if [ "${QAYD_PG_TLS:-0}" = "1" ]; then
  URL="postgres://qayd_app@localhost:$PORT/$DB?sslmode=verify-full&sslrootcert=$TLS_DIR/server.crt"
  echo "TLS: $URL"
fi

DATABASE_URL="$URL" NODE_NO_WARNINGS=1 node --test --test-timeout=20000 \
  test/app.test.js test/platform.test.js test/spacing.test.js test/tokens.test.js

# The database-level promises, proved against the running server. This runs after the
# suite on purpose: check.pg.sql inserts fixtures and rolls them back, but identity
# sequences are not transactional, so it leaves the ids ahead of themselves. Harmless for
# the checks, fatal for a test that expects the first company to be id 1.
psql -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -v ON_ERROR_STOP=1 -q -f src/db/check.pg.sql
