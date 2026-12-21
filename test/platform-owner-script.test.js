// The script that gives one account the platform-owner flag is an emergency tool: it exists for the
// case where nobody can reach the host's settings. The first version queried the database directly,
// which the Postgres driver refuses ("query outside withConnection(): the tenant would be undefined"),
// so it ran on SQLite only - the one database it was not written for. A rescue tool that fails on the
// real database is not a tool, so this runs it as a process against the database the suite is on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-owner-script-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { withConnection } = await import('../src/db.js');
const Auth = await import('../src/auth.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const script = new URL('../scripts/platform-owner.mjs', import.meta.url).pathname;

async function makeUser(email) {
  const user = await withConnection(db, () => Auth.createUser(db, { email, password: 'owner-script-2026', name: 'المشغّل' }));
  return Number(user.id);
}

const runScript = (args) => run(process.execPath, [script, ...args], {
  env: { ...process.env, QAYD_DB: process.env.QAYD_DB, DATABASE_URL: process.env.DATABASE_URL || '' },
  timeout: 60000,
});

test('the script flags, shows and clears an account on the database the suite runs on', { timeout: 120000 }, async () => {
  const email = `owner-script-${Date.now()}@qayd.example`;
  const id = await makeUser(email);

  const before = await runScript(['--show']);
  assert.match(before.stdout, /nobody/, `--show did not report an installation with no owner: ${before.stdout}`);

  const flagged = await runScript([email]);
  assert.match(flagged.stdout, new RegExp(`now holds the flag`), `flagging said nothing useful: ${flagged.stdout}`);
  const row = await withConnection(db, () => db.prepare('SELECT is_platform_owner FROM users WHERE id = ?').get(id));
  assert.equal(Number(row.is_platform_owner), 1, 'the script said it flagged the account and the row still says no');

  const shown = await runScript(['--show']);
  assert.match(shown.stdout, new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `--show did not name the holder: ${shown.stdout}`);

  const cleared = await runScript(['--clear', email]);
  assert.match(cleared.stdout, /no longer holds the flag/);
  const after = await withConnection(db, () => db.prepare('SELECT is_platform_owner FROM users WHERE id = ?').get(id));
  assert.equal(Number(after.is_platform_owner), 0, 'the flag survived --clear');
});

test('an address that matches no account changes nothing and says which ones exist', { timeout: 60000 }, async () => {
  const email = `owner-script-typo-${Date.now()}@qayd.example`;
  const id = await makeUser(email);
  await assert.rejects(
    () => runScript(['nobody-at-all@qayd.example']),
    (err) => {
      assert.match(String(err.stderr), /no account with nobody-at-all@qayd\.example/);
      assert.match(String(err.stderr), new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the error did not list the accounts that do exist');
      return true;
    },
    'a typo was accepted',
  );
  const row = await withConnection(db, () => db.prepare('SELECT is_platform_owner FROM users WHERE id = ?').get(id));
  assert.equal(Number(row.is_platform_owner), 0, 'a failed run flagged somebody anyway');
});
