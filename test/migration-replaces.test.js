// A migration that replaces an object is never "already there". The object it replaces exists by
// definition, so a check for the name answers yes - and the body never changes.
//
// That is how 018 was recorded as applied without running: the application role cannot create
// functions, the old report function was there, the runner wrote the checksum and moved on, and the
// log said "nothing to apply". The database kept the old body for the rest of the evening.
import test from 'node:test';
import assert from 'node:assert/strict';

const M = await import('../src/migrations.js');

test('a migration that replaces a function is never counted as applied', async () => {
  const sql = `CREATE OR REPLACE FUNCTION qayd_something() RETURNS integer
               LANGUAGE sql AS $$ SELECT 1 $$;`;
  const expectations = M.migrationExpectations(sql);
  assert.deepEqual(expectations.replaces, ['qayd_something']);
  // Every name in it exists, and it is still not applied: only running it makes it so.
  const saysPresent = await M.alreadyPresent(async () => [{ relname: 'qayd_something', relkind: 'r' }], expectations);
  assert.equal(saysPresent, false, 'a CREATE OR REPLACE was counted as already applied');
});

test('a migration that replaces a view is never counted as applied', async () => {
  const sql = 'CREATE OR REPLACE VIEW v_something WITH (security_invoker = true) AS SELECT 1 AS one;';
  const expectations = M.migrationExpectations(sql);
  assert.deepEqual(expectations.replaces, ['v_something']);
  assert.equal(await M.alreadyPresent(async () => [{ relname: 'v_something', relkind: 'v' }], expectations), false);
});

test('a migration that only creates still counts as applied when its objects are there', async () => {
  const sql = 'CREATE TABLE IF NOT EXISTS widgets (id integer, company_id integer);';
  const expectations = M.migrationExpectations(sql);
  assert.equal(await M.alreadyPresent(async () => [{ relname: 'widgets', relkind: 'r' }], expectations), true);
});
