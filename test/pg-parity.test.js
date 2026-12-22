// Postgres and SQLite do not fail the same way, and three of those differences have now each
// reached production as a 500 on one page while this suite stayed green:
//   * an INSERT whose new id the code reads back needs RETURNING on Postgres (ID_TABLES);
//   * a boolean column rejects a literal 1 (boolFlag);
//   * a write that runs outside withConnection() has no tenant (the request wrapper covers this).
// This file holds the first one to the schema file itself, in both directions, so the list cannot
// drift away from the tables again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ID_TABLES } from '../src/db.js';
import { tableColumns, idTableGaps, grantGaps } from '../src/schema-boot.js';

const schemaText = fs.readFileSync(fileURLToPath(new URL('../src/db/schema.pg.sql', import.meta.url)), 'utf8');

test('the schema reader finds the tables and their columns', () => {
  const cols = tableColumns(schemaText);
  assert.ok(Object.keys(cols).length > 40, `read only ${Object.keys(cols).length} tables`);
  assert.ok(cols.company_settings.has('company_id') && cols.company_settings.has('key'));
  assert.ok(!cols.company_settings.has('id'), 'company_settings has no id column');
  assert.ok(cols.documents.has('id'));
});

test('ID_TABLES and the schema agree about which tables have an id column', () => {
  const gaps = idTableGaps(tableColumns(schemaText), ID_TABLES);
  assert.deepEqual(gaps, [], `id/ID_TABLES mismatches:\n  ${gaps.join('\n  ')}`);
});

test('the check can fail: a table listed with no id column is reported', () => {
  const gaps = idTableGaps({ company_settings: new Set(['company_id', 'key', 'value']) },
    new Set(['company_settings']));
  assert.equal(gaps.length, 1);
  assert.match(gaps[0], /no id column/);
});

test('the check can fail: a table with an id column that is not listed is reported', () => {
  const gaps = idTableGaps({ widgets: new Set(['id', 'name']) }, new Set());
  assert.equal(gaps.length, 1);
  assert.match(gaps[0], /not in ID_TABLES/);
});

test('the check can fail: a table the schema does not define is reported', () => {
  const gaps = idTableGaps({}, new Set(['ghosts']));
  assert.equal(gaps.length, 1);
  assert.match(gaps[0], /does not define/);
});

test('the grant check reports a table the connected role cannot write', () => {
  const gaps = grantGaps([
    { name: 'documents', can_insert: true, can_update: true, can_delete: true },
    { name: 'company_settings', can_insert: true, can_update: false, can_delete: true },
  ]);
  assert.equal(gaps.length, 1);
  assert.match(gaps[0], /company_settings: the connected role has no UPDATE/);
});

test('the grant check is quiet when every privilege is held', () => {
  assert.deepEqual(grantGaps([{ name: 'documents', can_insert: true, can_update: true, can_delete: true }]), []);
});

test('every reason a red health answer can carry is named in the answer', async () => {
  // "ok:false" alone cannot tell a monitor whether the site is down or whether there is work to do.
  // The process answering the request is serving by definition, so a red answer with serving:true is
  // work, and the reasons say which kind.
  const fs = await import('node:fs');
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  for (const tag of ['migrations', 'columns', 'id_tables', 'missing_object', 'grants']) {
    assert.match(server, new RegExp(`tag === '${tag}'`), `health must name the ${tag} reason`);
  }
  // The blocking flag comes from the classifier now, not from "any drift at all": an extra table the
  // code never reads is a warning, a missing column is not (src/schema-drift-class.js, and
  // test/schema-drift-class.test.js holds the split itself).
  assert.match(server, /drift_level: driftClass\.drift_level/);
  assert.match(server, /impact: driftClass\.impact/);
  // The old name stays as an alias until the monitors reading it move; it carries the same value.
  assert.match(server, /blocking: driftClass\.drift_level/);
  assert.match(server, /classifyDrift\(SCHEMA_DRIFT\)/);
  assert.match(server, /serving: true/);
  assert.match(server, /columns_extra: COLUMN_EXTRA\.slice\(\)/);
});
