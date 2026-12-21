// The schema the code promises and the schema the database has are the same list, checked by a
// function that needs no database to be wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { expectedObjects, drift, tableColumns } from '../src/schema-boot.js';

const schema = fs.readFileSync(new URL('../src/db/schema.pg.sql', import.meta.url), 'utf8');

test('the schema file is read into the three lists the check compares', () => {
  const e = expectedObjects(schema);
  assert.ok(e.tables.length > 20, `tables parsed: ${e.tables.length}`);
  assert.ok(e.functions.length > 5, `functions parsed: ${e.functions.length}`);
  assert.ok(e.tables.includes('accounts'), 'a table the product cannot run without');
  assert.ok(e.tables.includes('backup_runs'), 'the table whose absence made /settings/backup a 500');
  assert.ok(e.functions.includes('qayd_member_counts'), 'the function whose absence made /platform a 500');
  // The schema builds some views with format('CREATE OR REPLACE VIEW v_%I …'); a parser that reads
  // that template invents a view called "v_", and a server that then refuses to boot over it.
  assert.deepEqual(e.views.filter((v) => v.endsWith('_')), [], 'no view name is a format template');
  assert.ok(e.views.includes('v_documents'), 'and the views it really declares are there');
});

test('a column added by ALTER TABLE is part of the table it is added to', () => {
  // documents.external_no arrived as ALTER TABLE ... ADD COLUMN, which is the only way to add a
  // column to a table that already exists. Reading just the CREATE blocks logged it on production
  // as a column the database had and the file did not.
  const cols = tableColumns(schema);
  assert.ok(cols.documents.has('external_no'), 'external_no is read from its ALTER');
  assert.ok(cols.documents.has('branch_id'), 'and so is the one added before it');
  assert.ok(cols.documents.has('partner_id'), 'the CREATE block is still read');
});

test('drift names exactly what is missing, and nothing when nothing is', () => {
  const expected = { tables: ['a', 'b'], views: ['v'], functions: ['f'] };
  assert.deepEqual(drift(expected, { tables: ['a', 'b'], views: ['v'], functions: ['f'] }), []);
  assert.deepEqual(drift(expected, { tables: ['a'], views: ['v'], functions: [] }),
    ['table b', 'function f']);
  // Case must not decide it: Postgres folds names, so the check does too.
  assert.deepEqual(drift({ tables: ['Backup_Runs'], views: [], functions: [] },
    { tables: ['backup_runs'], views: [], functions: [] }), []);
});

test('a drift check that cannot run is a failure, not a green light', async () => {
  // Production answered "no drift" while a table and a function the code calls were missing: the
  // check itself had thrown and the boot code only logged it. A guard that cannot measure must not
  // report green, so the router now records the failure as drift.
  const fs = await import('node:fs');
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  // A check that could not run is recorded in its own list: it must be answered, and it must not be
  // mistaken for drift, which would close writing on a schema that is fine.
  assert.match(server, /DRIFT_UNCHECKED\.push\(`missing_object: the drift check could not run: \$\{why\}`\)/,
    'the boot code must record a check that could not run');
  assert.match(server, /unverified: DRIFT_UNCHECKED\.slice\(\)/,
    'a check that could not run must be answered, in its own field');
});

test('a view the schema builds in a loop is expected, not invisible', () => {
  // Production had the six tables and none of their views: the check only read literal
  // CREATE VIEW text, so it said "no drift" while the pages that read those views answered 500.
  const fixture = `
    CREATE TABLE IF NOT EXISTS bank_accounts (id integer);
    DO $$ DECLARE t text;
    BEGIN
      FOREACH t IN ARRAY ARRAY['bank_accounts','stock_counts']
      LOOP
        EXECUTE format('CREATE OR REPLACE VIEW v_%I WITH (security_invoker = true) AS SELECT * FROM %I', t, t);
      END LOOP;
    END $$;
  `;
  const expected = expectedObjects(fixture);
  assert.ok(expected.views.includes('v_bank_accounts'), 'a loop-made view is missing from the expected list');
  assert.ok(expected.views.includes('v_stock_counts'));
  // And the real schema file carries all six of the views that were missing in production.
  const real = expectedObjects(schema);
  for (const v of ['v_bank_accounts', 'v_bank_reconciliations', 'v_recurring_entries', 'v_recurring_lines', 'v_stock_counts', 'v_stock_count_lines']) {
    assert.ok(real.views.includes(v), `${v} is not in the expected schema`);
  }
});

test('every table the new modules read their id back from is in ID_TABLES', async () => {
  // On Postgres an INSERT only hands back an id when it carries RETURNING, and the adapter adds
  // that for the tables in this set. A module missing from it works in SQLite and fails on
  // production the first time it runs — the stock count did exactly that.
  const { ID_TABLES } = await import('../src/db.js');
  for (const t of ['stock_counts', 'stock_count_lines', 'bank_accounts', 'bank_reconciliations',
    'fixed_assets', 'recurring_entries', 'recurring_lines', 'approval_rules', 'approval_requests',
    'currencies', 'fx_rates', 'projects', 'bom_lines', 'production_orders', 'stock_layers']) {
    assert.ok(ID_TABLES.has(t), `${t} is missing from ID_TABLES, so its INSERT returns no id on Postgres`);
  }
});
