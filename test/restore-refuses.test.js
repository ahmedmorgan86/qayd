// A restore either puts the whole file back or does nothing at all.
//
// A dump carries rows, not the schema. The old script loaded the tables it could find - none of them
// on an unmigrated database - printed "restored 0 rows" and committed. That is a false success at
// the worst possible moment: somebody restoring after a disaster reads "restored" and stops, on an
// empty database. These checks hold the refusal, and they are the ones that fail if it is removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

const url = process.env.DATABASE_URL || '';
const isPg = /^postgres(ql)?:\/\//.test(url);

test('a file that names a table this database does not have is refused, and nothing is written', { timeout: 90000 }, async (t) => {
  if (!isPg) { t.skip('restore.mjs is the Postgres path'); return; }
  const { openDb } = await import('../src/db.js');
  const B = await import('../src/backup.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-restore-refuse-'));
  const key = 'restore-refuse-key';
  const db = await openDb();
  // A dump of nothing is refused on purpose, so the installation has a company before the copy.
  const { setSignupWindow } = await import('../src/db.js');
  await setSignupWindow(db, true);
  try {
    await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                      VALUES ('شركة الاستعادة', 'Restore Co', '', '6201', ?) RETURNING id`).get(new Date().toISOString());
  } finally { await setSignupWindow(db, false); }
  const before = Number((await db.prepare('SELECT count(*) AS n FROM companies').get()).n);

  // A real copy, then the same copy with one table added that this database does not have - the
  // shape of a file written by a newer version, restored onto an older database.
  const made = await B.createBackup(db, { kind: 'manual', config: { dir, key, hour: 2, keep: 5, rescueKeep: 1 } });
  const dump = B.readDump(zlib.gunzipSync(B.decryptBuffer(fs.readFileSync(made.path), key)));
  dump.tables.made_up_table = [{ id: 1, note: 'not in this database' }];
  const sealed = B.encryptBuffer(zlib.gzipSync(Buffer.from(JSON.stringify(dump), 'utf8')), key);
  const file = path.join(dir, 'newer-than-this-database.qayd');
  fs.writeFileSync(file, sealed);

  const run = spawnSync(process.execPath, ['scripts/restore.mjs', '--file', file], {
    env: { ...process.env, QAYD_BACKUP_KEY: key },
    encoding: 'utf8',
    timeout: 60000,
  });
  const output = `${run.stdout || ''}\n${run.stderr || ''}`;
  assert.notEqual(run.status, 0, `the restore exited 0: ${output.slice(0, 300)}`);
  assert.match(output, /refusing to restore/, `the refusal did not say what it was doing: ${output.slice(0, 300)}`);
  assert.match(output, /missing 1 of them/, `the refusal did not give the count: ${output.slice(0, 300)}`);
  assert.match(output, /made_up_table/, 'the refusal did not name the table');
  assert.match(output, /migrations first/, 'the refusal did not say what to do');
  assert.doesNotMatch(run.stdout || '', /restored \d+ rows/, 'it reported a restore it refused to do');

  // And the database is exactly as it was.
  const after = Number((await db.prepare('SELECT count(*) AS n FROM companies').get()).n);
  assert.equal(after, before, 'the refusal changed the database');
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a file with no tables in it is refused instead of restoring nothing', { timeout: 60000 }, async (t) => {
  if (!isPg) { t.skip('restore.mjs is the Postgres path'); return; }
  const { openDb } = await import('../src/db.js');
  const B = await import('../src/backup.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-restore-empty-'));
  const key = 'restore-empty-key';
  const db = await openDb();
  const empty = { format: B.BACKUP_FORMAT, at: new Date().toISOString(), rows: 0, tables: {} };
  const file = path.join(dir, 'empty.qayd');
  fs.writeFileSync(file, B.encryptBuffer(zlib.gzipSync(Buffer.from(JSON.stringify(empty), 'utf8')), key));
  const run = spawnSync(process.execPath, ['scripts/restore.mjs', '--file', file], {
    env: { ...process.env, QAYD_BACKUP_KEY: key },
    encoding: 'utf8',
    timeout: 30000,
  });
  const output = `${run.stdout || ''}\n${run.stderr || ''}`;
  assert.notEqual(run.status, 0, `an empty file was accepted: ${output.slice(0, 300)}`);
  assert.match(output, /no tables/, `the refusal did not explain itself: ${output.slice(0, 300)}`);
  assert.doesNotMatch(run.stdout || '', /restored \d+ rows/);
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
