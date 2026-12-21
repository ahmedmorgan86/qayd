// scripts/restore.mjs is the owner's restore on Postgres, and it must hold the same marker the app's
// restore holds. Two owner restores at once is not the "half loaded" case - each one commits its own
// transaction - it is one COMMIT landing on top of another, which no rollback undoes. So the script
// takes the marker in the backup directory before it touches anything, and leaves it on exit.
//
// This file runs only against Postgres: the script refuses SQLite by design.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';

const url = process.env.DATABASE_URL || '';
const isPg = url.startsWith('postgres');
const key = 'correct horse battery staple';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-restore-script-'));

// The script runs as the owner: it turns row security off and disables the ledger triggers for the
// length of its transaction. The harness connects as the app role, so the owner URL is the same
// database with the role swapped - parsed, not string-replaced. A replacement keyed on '//qayd_app@'
// does nothing to a URL that carries a password (postgres://qayd_app:qayd@host/db), so the script
// would run as the app role, fail with "must be owner of table", and the refusal below would pass
// for the wrong reason: it would prove the role was wrong, not that the marker held.
// Only when there is a URL to parse: on SQLite this file skips, and new URL('') throws at import
// time, which turns a skip into a failure of the whole file.
const ownerUrl = isPg ? (() => {
  const u = new URL(url);
  u.username = 'postgres';
  return u.toString();
})() : '';
process.env.QAYD_SINGLE_CLIENT = '1';

let db = null;
if (isPg) {
  const { openDb } = await import('../src/db.js');
  const B = await import('../src/backup.js');
  db = await openDb();
  // The dump opens a savepoint per table, and a savepoint outside a transaction is refused with
  // 25P01 - the same reason scripts/restore.mjs wraps its rescue read in a transaction of its own.
  await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  let dump;
  try { dump = await B.dumpDatabase(db, new Date(), { allowEmpty: true }); } finally { await db.exec('COMMIT'); }
  const file = path.join(dir, 'qayd-restore-script.qayd');
  fs.writeFileSync(file, B.encryptBuffer(zlib.gzipSync(Buffer.from(JSON.stringify(dump), 'utf8')), key), { mode: 0o600 });
}

after(async () => {
  try { if (db) await db.close(); } catch { /* already closed */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
});

function runScript() {
  return spawnSync(process.execPath, ['scripts/restore.mjs', '--file', path.join(dir, 'qayd-restore-script.qayd')], {
    env: { ...process.env, DATABASE_URL: ownerUrl, QAYD_BACKUP_KEY: key },
    encoding: 'utf8',
    timeout: 120000,
  });
}

test('the owner restore script refuses while another restore holds the marker', { skip: isPg ? false : 'Postgres only' }, async () => {
  const B = await import('../src/backup.js');
  // The marker held by a restore in another process - here, this one - is exactly the case a flag in
  // memory cannot see.
  const lock = B.acquireRestoreLock({ dir }, new Date());
  try {
    const refused = runScript();
    assert.notEqual(refused.status, 0, `the script restored while a restore was running: ${refused.stdout}`);
    // The reason, not just the exit code: a script that failed because the role was not the owner
    // would also exit non-zero, and that refusal would say nothing about the marker.
    assert.doesNotMatch(`${refused.stderr}`, /must be owner|permission denied/i,
      `the script refused because the connection was not the owner: ${refused.stderr}`);
    assert.match(`${refused.stderr}`, /already running|استعادة/, `the refusal did not say a restore is running: ${refused.stderr}`);
    assert.equal(fs.existsSync(lock.file), true, 'the refusal removed the other restore\'s marker');
  } finally {
    B.releaseRestoreLock(lock);
  }
  // And once the marker is gone, the same command restores.
  const done = runScript();
  assert.equal(done.status, 0, `the script failed with no marker held: ${done.stderr}`);
  assert.match(done.stdout, /restored \d+ rows/, `the script did not report a restore: ${done.stdout}`);
  assert.equal(fs.existsSync(path.join(dir, '.restore.lock')), false, 'the script left its marker behind');
});
