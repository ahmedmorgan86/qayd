// The migration runner decides what to apply, and what to refuse, before any database is involved.
// These tests hold that decision to account, including the case that matters most: a migration that
// was edited after it ran must fail loudly instead of being applied a second time under a new shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listMigrations, planMigrations, runMigrations } from '../src/migrations.js';

function tempDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-mig-'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  return dir;
}

test('the real migrations folder is numbered and readable', () => {
  const list = listMigrations();
  assert.ok(list.length >= 1, 'no migrations found');
  for (const m of list) assert.match(m.version, /^\d{3,}_[a-z0-9_]+$/i);
  assert.ok(list.some((m) => /payroll_runs/.test(m.sql)), 'the payroll column migration is missing');
});

test('a migration that has not run is pending; one that has run is not', () => {
  const dir = tempDir({ '001_a.sql': 'SELECT 1;', '002_b.sql': 'SELECT 2;' });
  const list = listMigrations(dir);
  const applied = new Map([[list[0].version, list[0].checksum]]);
  const plan = planMigrations(list, applied);
  assert.deepEqual(plan.pending.map((m) => m.version), ['002_b']);
  assert.deepEqual(plan.changed, []);
});

test('a migration edited after it ran is reported, not silently reapplied', () => {
  const dir = tempDir({ '001_a.sql': 'SELECT 1;' });
  const list = listMigrations(dir);
  fs.writeFileSync(path.join(dir, '001_a.sql'), 'SELECT 1; -- edited');
  const plan = planMigrations(listMigrations(dir), new Map([[list[0].version, list[0].checksum]]));
  assert.deepEqual(plan.changed, ['001_a']);
  assert.equal(plan.pending.length, 0);
});

test('the runner applies each pending file once and records it', async () => {
  const dir = tempDir({ '001_a.sql': 'CREATE TABLE t (id INT);', '002_b.sql': 'ALTER TABLE t ADD COLUMN b INT;' });
  const log = [];
  const statements = [];
  const state = { applied: [] };
  const client = {
    async query(sql, params) {
      statements.push(String(sql).trim().split('\n')[0]);
      if (/^SELECT version, checksum FROM schema_migrations/.test(String(sql).trim())) {
        return { rows: state.applied.map(([version, checksum]) => ({ version, checksum })) };
      }
      if (/^INSERT INTO schema_migrations/.test(String(sql).trim())) {
        state.applied.push([params[0], params[2]]);
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const out = await runMigrations(client, { dir, log: (m) => log.push(m) });
  assert.deepEqual(out.applied, ['001_a', '002_b']);
  assert.equal(state.applied.length, 2);
  assert.ok(statements.includes('BEGIN') && statements.includes('COMMIT'));
  assert.ok(statements.some((s) => s.startsWith('SELECT pg_advisory_lock')));

  // A second boot finds nothing to do.
  const again = await runMigrations(client, { dir });
  assert.deepEqual(again.applied, []);
});

test('a failing migration rolls back and stops the run', async () => {
  const dir = tempDir({ '001_bad.sql': 'ALTER TABLE nope ADD COLUMN x INT;' });
  const statements = [];
  const client = {
    async query(sql) {
      const text = String(sql).trim();
      statements.push(text.split('\n')[0]);
      if (/^SELECT version, checksum FROM schema_migrations/.test(text)) return { rows: [] };
      if (/^ALTER TABLE nope/.test(text)) throw new Error('relation "nope" does not exist');
      return { rows: [] };
    },
  };
  await assert.rejects(() => runMigrations(client, { dir }), /migration 001_bad failed: relation "nope"/);
  assert.ok(statements.includes('ROLLBACK'), 'a failed migration must be rolled back');
  assert.ok(!statements.some((s) => s.startsWith('INSERT INTO schema_migrations')), 'a failed migration must not be recorded');
});

test('a changed checksum stops the run before anything is applied', async () => {
  const dir = tempDir({ '001_a.sql': 'SELECT 1;' });
  const list = listMigrations(dir);
  const client = {
    async query(sql) {
      const text = String(sql).trim();
      if (/^SELECT version, checksum FROM schema_migrations/.test(text)) {
        return { rows: [{ version: list[0].version, checksum: 'deadbeef' }] };
      }
      return { rows: [] };
    },
  };
  await assert.rejects(() => runMigrations(client, { dir }), /changed after being applied/);
});
