// A Postgres view keeps the column list it was born with, and the boot check used to read base
// tables only. Production added documents.withheld_cents, replaced the table's columns, and left
// v_documents as it was: the dashboard answered 500 with `column d.withheld_cents does not exist`
// for three minutes while /api/health said blocking=none. This is the check that would have
// stopped it, and the tests that prove the check can fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { viewColumnGaps, viewColumns, tableColumns } from '../src/schema-boot.js';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const postgres = /^postgres(ql)?:\/\//.test(url);

test('a view missing a column its table has is named', () => {
  const views = [
    { name: 'v_documents', def: ' SELECT documents.id, documents.tenant_id FROM documents;',
      cols: ['id', 'tenant_id'] },
  ];
  const columns = { documents: new Set(['id', 'tenant_id', 'withheld_cents']) };
  const gaps = viewColumnGaps(views, columns);
  assert.equal(gaps.length, 1, gaps.join('; '));
  assert.match(gaps[0], /v_documents is missing documents\.withheld_cents/);
});

test('a view that carries every column is not named', () => {
  const views = [{ name: 'v_documents', def: ' SELECT documents.id, documents.withheld_cents FROM documents;',
    cols: ['id', 'withheld_cents'] }];
  assert.deepEqual(viewColumnGaps(views, { documents: new Set(['id', 'withheld_cents']) }), []);
});

test('a view that filters or joins is left alone, whatever its column list', () => {
  // A short column list is only evidence of staleness on a plain projection. A filtered view is
  // allowed to be narrow, and a gate that fails on one would be switched off by the next person.
  const narrow = ['id'];
  const columns = { documents: new Set(['id', 'total_cents']) };
  assert.deepEqual(viewColumnGaps([
    { name: 'v_documents', def: ' SELECT documents.id FROM documents WHERE documents.total_cents > 0;', cols: narrow },
  ], columns), []);
  assert.deepEqual(viewColumnGaps([
    { name: 'v_documents', def: ' SELECT d.id FROM documents d JOIN partners p ON p.id = d.partner_id;', cols: narrow },
  ], columns), []);
});

test('a view whose name is not v_<table> is not guessed at', () => {
  assert.deepEqual(viewColumnGaps([
    { name: 'monthly_totals', def: ' SELECT 1;', cols: [] },
    { name: 'v_not_a_table_here', def: ' SELECT 1;', cols: [] },
  ], { documents: new Set(['id']) }), []);
});

test('the schema file and a database built from it agree about every view', { skip: !postgres && 'needs Postgres' }, async () => {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url, application_name: 'qayd-view-drift-test' });
  await client.connect();
  const q = async (sql) => (await client.query(sql)).rows;
  try {
    const views = await viewColumns(q);
    assert.ok(views.length > 20, `views read: ${views.length}`);
    assert.deepEqual(viewColumnGaps(views, tableColumns()), []);
  } finally {
    await client.end();
  }
});

test('the real SQL sees a stale view, and the fix clears it', { skip: !postgres && 'needs Postgres' }, async () => {
  // The app's role has no CREATE on public, in production or in the sweep database, so the probe
  // lives in this session's temp schema. That is the same pg_class/pg_attribute/pg_get_viewdef
  // read the boot check does, on objects that are really there.
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url, application_name: 'qayd-view-drift-probe' });
  await client.connect();
  const q = async (sql) => (await client.query(sql)).rows;
  try {
    await q('CREATE TEMP TABLE zz_view_drift (id int primary key, a text)');
    await q('CREATE TEMP VIEW v_zz_view_drift AS SELECT * FROM zz_view_drift');
    const fresh = { zz_view_drift: new Set(['id', 'a']) };
    assert.deepEqual(viewColumnGaps(await viewColumns(q, { temp: true }), fresh), [],
      'a view built after its table is fine');

    // The migration a person forgot: the column exists on the table and not in the view.
    await q('ALTER TABLE zz_view_drift ADD COLUMN b text');
    const gaps = viewColumnGaps(await viewColumns(q, { temp: true }),
      { zz_view_drift: new Set(['id', 'a', 'b']) });
    assert.equal(gaps.length, 1, gaps.join('; '));
    assert.match(gaps[0], /v_zz_view_drift is missing zz_view_drift\.b/);

    // The fix the product's own schema uses, and the one migration 004 applied by hand.
    await q('CREATE OR REPLACE VIEW v_zz_view_drift AS SELECT * FROM zz_view_drift');
    assert.deepEqual(viewColumnGaps(await viewColumns(q, { temp: true }),
      { zz_view_drift: new Set(['id', 'a', 'b']) }), []);
  } finally {
    await client.end();
  }
});

test('the boot check reports the view count, so a check that compared nothing is visible', () => {
  // /api/health answers views_checked, and the live proof reads it. A view check that silently
  // compared zero views would otherwise be indistinguishable from one that passed.
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /views_checked: VIEWS_CHECKED/);
  assert.match(server, /SCHEMA_DRIFT\.push\(\.\.\.viewGaps\.map\(\(g\) => `views: \$\{g\}`\)\)/);
  assert.match(server, /views: the view check could not run/);
});
