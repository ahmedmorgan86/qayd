// The Postgres schema is built top to bottom, so a table that is referenced before it exists
// fails the whole file and a brand-new installation cannot be created at all. That happened with
// users: referenced at line 272, created at 545. This keeps the order honest without a database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const sql = fs.readFileSync(new URL('../src/db/schema.pg.sql', import.meta.url), 'utf8');

test('every table is created before the first statement that references it', () => {
  const created = new Map();
  for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)) created.set(m[1], m.index);
  assert.ok(created.size > 20, `the schema creates its tables (${created.size} found)`);
  const offenders = [];
  for (const m of sql.matchAll(/REFERENCES (\w+)\s*\(/g)) {
    const parent = m[1];
    const at = created.get(parent);
    if (at === undefined) continue; // a reference to something the file never creates
    if (at > m.index) offenders.push(`${parent} referenced at ${m.index} but created at ${at}`);
  }
  assert.deepEqual(offenders, [], 'no table is referenced before it is created');
});

test('every policy is dropped before it is created, so the schema can run twice', () => {
  const offenders = [];
  for (const m of sql.matchAll(/CREATE POLICY (\w+) ON (\w+)/g)) {
    const [, name, table] = m;
    const before = sql.slice(0, m.index);
    const drop = new RegExp(`DROP POLICY IF EXISTS ${name} ON ${table};`);
    if (!drop.test(before)) offenders.push(`${name} on ${table} has no DROP POLICY IF EXISTS before it`);
  }
  assert.deepEqual(offenders, [], 'the schema is idempotent');
});
