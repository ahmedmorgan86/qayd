// A migration that replaces an object is never "already there" because its NAME is there: the object
// it replaces exists by definition, so a check for the name answers yes and the body never changes.
// That is how 018 was recorded as applied without running, and the database kept the old body for the
// rest of the evening.
//
// The rule since 22 Dec is narrower and still honest: a replacement counts as applied when the BODY in
// the database is the body the file writes, compared with the same normalisation the health check
// uses. That is what lets an owner run a function fix first and the deploy land afterwards, instead of
// every boot stopping on a migration the application role cannot perform.
import test from 'node:test';
import assert from 'node:assert/strict';

const M = await import('../src/migrations.js');

test('a migration that replaces a function is never counted as applied', async () => {
  const sql = `CREATE OR REPLACE FUNCTION qayd_something() RETURNS integer
               LANGUAGE sql AS $$ SELECT 1 $$;`;
  const expectations = M.migrationExpectations(sql);
  assert.deepEqual(expectations.replaces, ['qayd_something']);
  // The name is there in every case; what decides is the body. A database that answers "the function
  // is here" and nothing about its body is not evidence, so this is still false.
  const saysPresent = await M.alreadyPresent(async (sql) => {
    // The name is there (the catalogue row exists) and the body cannot be read: not evidence.
    if (/pg_get_functiondef/.test(sql)) return [];
    if (/FROM pg_proc/.test(sql)) return [{ x: 1 }];
    return [{ relname: 'qayd_something', relkind: 'r' }];
  }, expectations);
  assert.equal(saysPresent, false, 'a CREATE OR REPLACE was counted as already applied from its name');

  // And with the body the file describes, it counts - the point of the change.
  const withBody = await M.alreadyPresent(async (sql) => {
    if (/pg_get_functiondef/.test(sql)) return [{ name: 'qayd_something', def: 'CREATE OR REPLACE FUNCTION qayd_something() RETURNS integer LANGUAGE sql AS $function$ SELECT 1 $function$' }];
    if (/FROM pg_proc/.test(sql)) return [{ x: 1 }]; // the function exists in the catalogue
    return [];
  }, expectations);
  assert.equal(withBody, true, 'the body matches the file and the migration was not counted as done');
});

test('a migration that replaces a view is never counted as applied', async () => {
  const sql = 'CREATE OR REPLACE VIEW v_something WITH (security_invoker = true) AS SELECT 1 AS one;';
  const expectations = M.migrationExpectations(sql);
  assert.deepEqual(expectations.replaces, ['v_something']);
  // A view has no body this runner can compare, so a replaced view is never assumed to be applied.
  assert.equal(await M.alreadyPresent(async () => [{ relname: 'v_something', relkind: 'v' }], expectations), false);
});

test('a migration that only creates still counts as applied when its objects are there', async () => {
  const sql = 'CREATE TABLE IF NOT EXISTS widgets (id integer, company_id integer);';
  const expectations = M.migrationExpectations(sql);
  assert.equal(await M.alreadyPresent(async () => [{ relname: 'widgets', relkind: 'r' }], expectations), true);
});
