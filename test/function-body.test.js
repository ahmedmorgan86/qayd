// A function's name in the catalog says nothing about its body. 018 was recorded as applied without
// running - the application role could not create functions, the old report function was there, and the
// checksum was written - so the database kept the old body while the log said "nothing to apply".
//
// The runner no longer allows that. This is the second fence, for the case the runner cannot see: a body
// changed by a hand-run session, or one left behind by an older runner. It is reported and it does not
// close writing: a body that is behind is a fix to make, not an outage.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const S = await import('../src/schema-boot.js');

const file = (name) => fs.readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

test('a body that differs from the migration file is reported', () => {
  const definitions = S.functionDefinitions(file('019_report_function_body.sql'));
  assert.equal(definitions.length, 1, 'the migration defines one function');
  assert.equal(definitions[0].name, 'qayd_depreciation_backfill_report');
  // The database, with the older body the report had before the correction.
  const older = `CREATE OR REPLACE FUNCTION qayd_depreciation_backfill_report() RETURNS TABLE (a bigint)
                 LANGUAGE sql AS $function$ SELECT 1 WHERE l.description LIKE '%-- ' || a.code $function$`;
  const gaps = S.functionBodyGaps(definitions, [{ name: 'qayd_depreciation_backfill_report', def: older }]);
  assert.equal(gaps.length, 1, 'a body that is behind was not reported');
  assert.match(gaps[0], /qayd_depreciation_backfill_report/);
});

test('the same body, written differently, is not reported', () => {
  const definitions = S.functionDefinitions(file('019_report_function_body.sql'));
  const same = `CREATE OR REPLACE FUNCTION qayd_depreciation_backfill_report() RETURNS TABLE (a bigint)
                 LANGUAGE sql AS $function$${definitions[0].body}$function$`;
  assert.deepEqual(S.functionBodyGaps(definitions, [{ name: 'qayd_depreciation_backfill_report', def: same }]), []);
});

test('a function that is missing from the database is left to the drift check', () => {
  const definitions = S.functionDefinitions(file('019_report_function_body.sql'));
  assert.deepEqual(S.functionBodyGaps(definitions, []), []);
});
