// npm run migrate has to work on a database that already has a schema, not only on an empty one.
//
// It did not. On 21 Dec production answered `column "client_token" does not exist` from the baseline
// file before a single numbered migration ran: schema.pg.sql creates tables with IF NOT EXISTS, which
// leaves an existing table exactly as it was, and then indexed a column (journal_entries.client_token)
// that only migration 009 adds. Every database that had already been migrated once was a database the
// command could not be run against again.
//
// The pair below is the point: the old baseline fails on such a database, the new order and the
// guarded baseline succeed, and the numbered migrations end up recorded.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { runMigrations, MIGRATIONS_DIR, migrateSteps } from '../src/migrations.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const repoRoot = here('..');
const baseline = () => fs.readFileSync(here('../src/db/schema.pg.sql'), 'utf8');

// A Postgres this test may create scratch databases on. scripts/pg-local.sh leaves one at
// postgres://qayd_app@127.0.0.1:5433/qayd_test; the pair needs CREATEDB, so point it at the superuser.
const PAIR_URL = process.env.QAYD_PG_PAIR_URL;
const noServer = PAIR_URL ? false : 'set QAYD_PG_PAIR_URL to a Postgres this test may create databases on';

test('an empty database runs the baseline first', () => {
  assert.deepEqual(migrateSteps({ existing: false }), ['schema', 'roles', 'numbered']);
});

test('a database that already has a schema runs the numbered files first', () => {
  assert.deepEqual(migrateSteps({ existing: true }), ['numbered', 'schema', 'roles']);
});

test('the baseline guards the indexes over columns a numbered migration adds', () => {
  const sql = baseline();
  for (const [index, table] of [['ux_entries_client_token', 'journal_entries'], ['ux_documents_client_token', 'documents']]) {
    const at = sql.indexOf(index);
    assert.ok(at > 0, `${index} is still in the baseline`);
    const before = sql.slice(0, at);
    const open = before.lastIndexOf('DO $$');
    const closed = before.lastIndexOf('END $$;');
    assert.ok(open > closed, `${index} sits inside a DO block`);
    const guard = sql.slice(open, at);
    assert.match(guard, /information_schema\.columns/);
    assert.match(guard, new RegExp(`table_name = '${table}'`));
    assert.match(guard, /column_name = 'client_token'/);
  }
});

const withScratchDb = async (name, fn) => {
  const admin = new pg.Client({ connectionString: PAIR_URL });
  await admin.connect();
  // The baseline grants to the app role, so the role has to exist before the first run: that is the
  // state production and the local cluster are already in. Creating it here is the cluster's job, not
  // the migration command's.
  await admin.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN
      CREATE ROLE qayd_app LOGIN;
    END IF;
  END $$;`);
  const db = `qayd_${name}_${Math.random().toString(36).slice(2, 8)}`;
  await admin.query(`CREATE DATABASE ${db}`);
  const target = PAIR_URL.replace(/\/[^/?]*(\?|$)/, `/${db}$1`);
  try {
    await fn(target, db);
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  }
};

// The shape production was in: the baseline applied when the tables were first made, migrations
// 001-004 recorded, and the two columns that 009 and 011 add not there yet.
const makeExisting = async (target) => {
  const client = new pg.Client({ connectionString: target });
  await client.connect();
  try {
    await client.query(baseline());
    await client.query('ALTER TABLE journal_entries DROP COLUMN client_token CASCADE');
    await client.query('ALTER TABLE documents DROP COLUMN client_token CASCADE');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-first-four-'));
    for (const f of fs.readdirSync(MIGRATIONS_DIR).filter((n) => /^00[1-4]_/.test(n))) {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, f), path.join(dir, f));
    }
    await runMigrations(client, { dir });
    const rows = await client.query('SELECT version FROM schema_migrations ORDER BY version');
    return rows.rows.map((r) => String(r.version));
  } finally {
    await client.end();
  }
};

const migrate = (target) => execFileSync(process.execPath, ['scripts/migrate.mjs'], {
  cwd: repoRoot,
  env: { ...process.env, DATABASE_URL: target },
  encoding: 'utf8',
});

test('an existing database: the old baseline fails, the new command succeeds', { skip: noServer }, async () => {
  await withScratchDb('pair', async (target) => {
    const firstFour = await makeExisting(target);
    assert.deepEqual(firstFour, [
      '001_payroll_employer_insurance',
      '002_schema_baseline_columns',
      '003_purchase_credit_note_and_withholding',
      '004_v_documents_carries_withheld_cents',
    ]);

    // The old file, as it was: the statement that stopped the command on production.
    const client = new pg.Client({ connectionString: target });
    await client.connect();
    await assert.rejects(
      () => client.query('CREATE UNIQUE INDEX IF NOT EXISTS ux_entries_client_token ON journal_entries (company_id, client_token)'),
      /column "client_token" does not exist/,
    );
    await client.end();

    // The new command, on the same database.
    const out = migrate(target);
    assert.match(out, /already has a schema/);
    assert.match(out, /order: numbered, schema, roles/);

    const after = new pg.Client({ connectionString: target });
    await after.connect();
    try {
      const rows = (await after.query('SELECT version FROM schema_migrations ORDER BY version')).rows.map((r) => String(r.version));
      for (const want of ['006_payment_tokens', '007_payments_immutable', '008_audit_log_immutable',
        '009_journal_entries_client_token', '010_posted_entry_takes_no_new_lines',
        '011_documents_client_token', '012_audit_actor_label']) {
        assert.ok(rows.includes(want), `${want} is recorded`);
      }
      const indexes = (await after.query(`SELECT indexname FROM pg_indexes
        WHERE indexname IN ('ux_entries_client_token', 'ux_documents_client_token', 'ix_payment_tokens_payment')`)).rows;
      assert.equal(indexes.length, 3, 'the guarded indexes exist once the columns do');
    } finally {
      await after.end();
    }
  });
});

test('an empty database: the command still builds it from nothing', { skip: noServer }, async () => {
  await withScratchDb('empty', async (target) => {
    const out = migrate(target);
    assert.match(out, /order: schema, roles, numbered/);
    assert.match(out, /numbered migrations: 001_payroll_employer_insurance/);

    const client = new pg.Client({ connectionString: target });
    await client.connect();
    try {
      const n = (await client.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n;
      assert.equal(n, 11, `every migration file is recorded, 005 no longer exists (${n})`);
    } finally {
      await client.end();
    }
  });
});
