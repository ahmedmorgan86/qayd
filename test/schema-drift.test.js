// The schema the code promises and the schema the database has are the same list, checked by a
// function that needs no database to be wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { expectedObjects, drift } from '../src/schema-boot.js';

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

test('drift names exactly what is missing, and nothing when nothing is', () => {
  const expected = { tables: ['a', 'b'], views: ['v'], functions: ['f'] };
  assert.deepEqual(drift(expected, { tables: ['a', 'b'], views: ['v'], functions: ['f'] }), []);
  assert.deepEqual(drift(expected, { tables: ['a'], views: ['v'], functions: [] }),
    ['table b', 'function f']);
  // Case must not decide it: Postgres folds names, so the check does too.
  assert.deepEqual(drift({ tables: ['Backup_Runs'], views: [], functions: [] },
    { tables: ['backup_runs'], views: [], functions: [] }), []);
});
