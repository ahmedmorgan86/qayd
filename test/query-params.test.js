// The static net behind the runtime one: SQLite binds a missing placeholder as NULL, so a query
// that forgets its argument passes every local test and throws on Postgres. The scan is run here,
// and it is run once against a planted bug so a scan that stopped seeing anything fails loudly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const run = () => {
  try {
    return { ok: true, out: execFileSync(process.execPath, [path.join(root, 'scripts/query-params.mjs')], { encoding: 'utf8' }) };
  } catch (err) {
    return { ok: false, out: String(err.stdout || err.message) };
  }
};

test('every prepared statement binds as many arguments as it has placeholders', () => {
  const r = run();
  assert.equal(r.ok, true, r.out);
});

test('the scan sees a statement that forgot its argument', () => {
  const planted = path.join(root, 'src/_probe_missing_arg.js');
  fs.writeFileSync(planted, 'export const q = (db) => db.prepare("SELECT 1 FROM accounts WHERE company_id = ?").all();\n');
  try {
    const r = run();
    assert.equal(r.ok, false, 'the scan must fail on a statement with no argument');
    assert.match(r.out, /placeholders=1 arguments=0/);
  } finally {
    fs.rmSync(planted, { force: true });
  }
});
