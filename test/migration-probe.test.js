// "Recorded as applied without running it" is only as good as what it checks. If a file creates a
// table and a trigger and the check looks only for the table, a database missing the trigger gets the
// file recorded as applied and the trigger never exists - a check that passes while the thing it
// checks is missing, which is the class of bug this whole day has been about.
//
// So the probe is held to every kind it claims to read: tables, columns, views, functions, triggers
// (scoped to their table), policies, and the RLS flags. One missing object of any kind must mean "not
// present", and the real migration files must parse into the kinds they actually create.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { migrationExpectations, alreadyPresent } from '../src/migrations.js';

const read = (name) => fs.readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

// A stand-in for the pg query function: it answers the catalog questions from one description of what
// the database holds.
function fakeDb({ tables = [], views = [], columns = [], functions = [], triggers = [], policies = [], rls = [], held = [], functionDefs = {} }) {
  return async (sql, params) => {
    if (/pg_get_functiondef/.test(sql)) {
      const names = Array.isArray(params[0]) ? params[0] : [params[0]];
      return names.filter((n) => functionDefs[n]).map((n) => ({ name: n, def: functionDefs[n] }));
    }
    if (/has_table_privilege/.test(sql)) {
      // held: the privileges the role still has, as {role, table, privilege}. Anything not listed is
      // already revoked, which is the state the migration is trying to reach.
      const wants = String(params[2]).split(',').map((x) => x.trim().toUpperCase());
      const still = wants.some((w) => held.some((h) => h.role === params[0] && h.table === params[1] && h.privilege === w));
      return [{ held: still }];
    }
    if (/FROM pg_policy/.test(sql)) {
      return policies.some((p) => p.name === params[0] && p.table === params[1]) ? [{ x: 1 }] : [];
    }
    if (/FROM pg_trigger/.test(sql)) {
      return triggers.some((t) => t.name === params[0] && t.table === params[1]) ? [{ x: 1 }] : [];
    }
    if (/relrowsecurity AND c\.relforcerowsecurity/.test(sql)) {
      return rls.includes(params[0]) ? [{ x: 1 }] : [];
    }
    if (/FROM pg_class/.test(sql)) {
      return params[0]
        .filter((n) => tables.includes(n) || views.includes(n))
        .map((n) => ({ relname: n, relkind: views.includes(n) ? 'v' : 'r' }));
    }
    if (/information_schema\.columns/.test(sql)) {
      return columns.some((c) => c.table === params[0] && c.column === params[1]) ? [{ x: 1 }] : [];
    }
    if (/FROM pg_proc/.test(sql)) return functions.includes(params[0]) ? [{ x: 1 }] : [];
    throw new Error(`the probe asked something the fake does not answer: ${sql.slice(0, 60)}`);
  };
}

test('the real files parse into the objects they create', () => {
  assert.deepEqual(migrationExpectations(read('001_payroll_employer_insurance.sql')).columns,
    [{ table: 'payroll_runs', column: 'employer_insurance_cents' }]);
  assert.deepEqual(migrationExpectations(read('004_v_documents_carries_withheld_cents.sql')).views, ['v_documents']);
  assert.deepEqual(migrationExpectations(read('006_payment_tokens.sql')).tables, ['payment_tokens']);
  const six = migrationExpectations(read('006_payment_tokens.sql'));
  assert.deepEqual(six.policies, [{ name: 'tenant_isolation', table: 'payment_tokens' }]);
  assert.ok(six.rls.includes('payment_tokens'), 'the RLS flags of the table it creates are expected');
  const seven = migrationExpectations(read('007_payments_immutable.sql'));
  assert.deepEqual(seven.functions, ['qayd_payment_immutable']);
  assert.deepEqual(seven.triggers, [{ name: 'immut_payment_upd', table: 'payments' }]);
  // A word in a comment is not an object: 001's header talks about CREATE TABLE IF NOT EXISTS and the
  // first version of the probe read a table called "if" out of it.
  assert.deepEqual(migrationExpectations('-- CREATE TABLE IF NOT EXISTS nope (id int);\n').tables, []);
});

test('everything present is present, and one missing object of any kind is not', async () => {
  const exp = {
    tables: ['t1'], columns: [{ table: 't1', column: 'c1' }], views: ['v1'], functions: ['f1'],
    triggers: [{ name: 'tr1', table: 't1' }], policies: [{ name: 'p1', table: 't1' }], rls: ['t1'],
  };
  const full = {
    tables: ['t1'], views: ['v1'], columns: [{ table: 't1', column: 'c1' }], functions: ['f1'],
    triggers: [{ name: 'tr1', table: 't1' }], policies: [{ name: 'p1', table: 't1' }], rls: ['t1'],
  };
  assert.equal(await alreadyPresent(fakeDb(full), exp), true, 'everything there should count as present');

  const cases = [
    ['table', { ...full, tables: [] }],
    ['column', { ...full, columns: [] }],
    ['view', { ...full, views: [] }],
    ['function', { ...full, functions: [] }],
    ['trigger', { ...full, triggers: [] }],
    ['policy', { ...full, policies: [] }],
    ['rls flag', { ...full, rls: [] }],
  ];
  for (const [kind, db] of cases) {
    assert.equal(await alreadyPresent(fakeDb(db), exp), false, `a missing ${kind} must not count as applied`);
  }
  // A trigger of the right name on the wrong table is not this table's trigger.
  assert.equal(await alreadyPresent(fakeDb({ ...full, triggers: [{ name: 'tr1', table: 'other' }] }), exp), false,
    'a trigger with the right name on another table must not count');
});

test('a file that creates nothing the probe can see is never assumed to be applied', async () => {
  assert.equal(await alreadyPresent(fakeDb({}), {
    tables: [], columns: [], views: [], functions: [], triggers: [], policies: [], rls: [],
  }), false);
});

// A revoke has nothing to look for in the catalogue: the table is there whether the privilege was
// taken back or not. The only evidence is the privilege itself, so that is what is checked - and a
// migration whose whole content is a REVOKE must not be recorded as applied while the role still
// holds it. That is the same failure as 018: a log line saying done about a change that never ran.
test('a revoke is only "already there" when the privilege is actually gone', async () => {
  const exp = migrationExpectations(read('021_revoke_journal_lines.sql'));
  // 021 as it was applied: both privileges, and it stays byte for byte that way - editing an applied
  // migration stops every deploy. The correction (DELETE back) is migration 022's job.
  assert.deepEqual(exp.revokes, [{ privileges: ['UPDATE', 'DELETE'], table: 'journal_lines', role: 'qayd_app' }],
    'the probe did not read the revoke in 021');

  const stillHeld = await alreadyPresent(fakeDb({
    tables: ['journal_lines'], held: [{ role: 'qayd_app', table: 'journal_lines', privilege: 'UPDATE' }],
  }), exp);
  assert.equal(stillHeld, false, 'the role still holds UPDATE on journal_lines, so 021 has not run');

  const gone = await alreadyPresent(fakeDb({ tables: ['journal_lines'], held: [] }), exp);
  assert.equal(gone, true, 'the privilege is gone and the migration was still not counted as done');

  // A migration that revokes two privileges needs both gone. Written here rather than read from 021,
  // because the shape has to hold for the next one too.
  const both = { revokes: [{ privileges: ['UPDATE', 'DELETE'], table: 'journal_lines', role: 'qayd_app' }] };
  const half = await alreadyPresent(fakeDb({
    tables: ['journal_lines'], held: [{ role: 'qayd_app', table: 'journal_lines', privilege: 'DELETE' }],
  }), both);
  assert.equal(half, false, 'DELETE was still held and the migration counted as done');
});

test('a revoke from PUBLIC on a function is not read as a table revoke', async () => {
  for (const name of ['013_audit_purge_company.sql', '017_backfill_fixed_asset_id.sql']) {
    const exp = migrationExpectations(read(name));
    assert.deepEqual(exp.revokes, [], `${name} was read as a table revoke`);
  }
});

// A function replacement cannot be proved by a name: the object is there before and after. What proves
// it is the body. Without this, a migration that only changes a message stopped every boot until
// somebody ran it by hand - which nearly blocked a deploy on 22 Dec.
test('a replaced function counts as applied only when the body matches', async () => {
  const sql = read('023_journal_line_message.sql');
  const exp = migrationExpectations(sql);
  assert.ok(exp.replaces.includes('qayd_line_immutable'), 'the probe did not see the replaced function');
  assert.equal(exp.functionBodies.length, 1, 'the probe did not read the body the file writes');

  // The same body as the file: applied.
  const same = await alreadyPresent(fakeDb({
    functions: ['qayd_line_immutable'],
    functionDefs: { qayd_line_immutable: sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION')) },
  }), exp);
  assert.equal(same, true, 'the body in the database is the one the file describes and it was not counted as done');

  // A different body - the old message - is not applied, even though the name is there.
  const oldBody = sql.replace('IMMUTABLE: journal lines cannot be changed or deleted',
    'IMMUTABLE: posted journal lines cannot be changed or deleted');
  const differs = await alreadyPresent(fakeDb({
    functions: ['qayd_line_immutable'],
    functionDefs: { qayd_line_immutable: oldBody.slice(oldBody.indexOf('CREATE OR REPLACE FUNCTION')) },
  }), exp);
  assert.equal(differs, false, 'the database still holds the old body and the migration counted as done');

  // A file that replaces something but carries no body it can compare is never assumed to be applied.
  const noBody = { ...exp, functionBodies: [] };
  assert.equal(await alreadyPresent(fakeDb({ functions: ['qayd_line_immutable'] }), noBody), false,
    'a replacement with no body was recorded as applied');
});
