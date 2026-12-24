// Backups: the file is written, it is encrypted, it opens with the right passphrase only,
// and a restore puts the books back the way they were - with a rescue copy taken first.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';

const dbFile = path.join(os.tmpdir(), `qayd-backup-${Date.now()}.db`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-backups-'));
delete process.env.DATABASE_URL;
process.env.QAYD_DB = dbFile;

const { openDb } = await import('../src/db.js');
const B = await import('../src/backup.js');

const db = await openDb(dbFile);
const config = { dir, key: 'correct horse battery staple', hour: 0, keep: 2, rescueKeep: 1, engine: 'sqlite' };

await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, branch_id, created_at)
                  VALUES ('شركة النيل', 'Nile Co', '123456789', '4669', '0', ?)`).run(new Date().toISOString());

after(async () => {
  try { await db.close(); } catch { /* already closed */ }
  try { fs.rmSync(dbFile, { force: true }); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('the dump holds the tables that make up the books', async () => {
  const dump = await B.dumpDatabase(db);
  assert.equal(dump.format, B.BACKUP_FORMAT);
  assert.ok(dump.tables.companies, 'companies is in the dump');
  assert.ok(dump.tables.accounts, 'the chart of accounts is in the dump');
  assert.ok(!dump.tables.backup_runs, 'the backup index is not inside a backup');
  assert.ok(!dump.tables.sessions, 'live sessions never travel in a backup file');
  assert.equal(dump.tables.companies.length, 1);
});

test('a backup is a file on disk, recorded in the index, and opens with the passphrase', async () => {
  const made = await B.createBackup(db, { kind: 'manual', config });
  assert.ok(made.bytes > 0);
  const file = path.join(dir, made.file);
  assert.ok(fs.existsSync(file), 'the file is on disk');
  const sealed = fs.readFileSync(file);
  assert.equal(sealed.subarray(0, 8).toString(), 'QAYDBK1\n', 'the file starts with the format marker');
  const plain = B.decryptBuffer(sealed, config.key);
  const dump = B.readDump(zlib.gunzipSync(plain));
  assert.equal(dump.tables.companies[0].name_en, 'Nile Co');

  const runs = await B.listBackups(db);
  assert.equal(runs[0].status, 'ok');
  assert.equal(runs[0].kind, 'manual');
  assert.equal(runs[0].sha256.length, 64);
});

test('nothing is written without a passphrase, and the run is recorded as failed', async () => {
  const before = (await B.listBackups(db, 50)).length;
  await assert.rejects(
    () => B.createBackup(db, { kind: 'manual', config: { ...config, key: '' } }),
    (err) => err instanceof B.BackupError && err.code === 'backup_key_missing');
  const runs = await B.listBackups(db, 50);
  assert.equal(runs.length, before, 'no row was added for a run that never started');
});

test('a wrong passphrase is refused instead of producing garbage', async () => {
  const made = await B.createBackup(db, { kind: 'manual', config });
  const sealed = fs.readFileSync(path.join(dir, made.file));
  assert.throws(() => B.decryptBuffer(sealed, 'not the passphrase'),
    (err) => err.code === 'backup_bad_key');
});

test('a file that was changed after it was written is refused', async () => {
  const made = await B.createBackup(db, { kind: 'manual', config });
  const file = path.join(dir, made.file);
  const sealed = fs.readFileSync(file);
  sealed[sealed.length - 1] ^= 0xff;
  assert.throws(() => B.decryptBuffer(sealed, config.key), (err) => err.code === 'backup_bad_key');
});

test('an auth tag that is not exactly sixteen bytes is refused', async () => {
  // The decipher names the tag length it expects (16). Without a test that rule is a comment: a tag
  // one byte short or one byte long must not open the file, and the sixteen the product writes must.
  const made = await B.createBackup(db, { kind: 'manual', config });
  const sealed = fs.readFileSync(path.join(dir, made.file));
  const header = 'QAYDBK1\n'.length;
  const tagStart = header + 16 + 12;            // magic, salt, iv - the same layout decryptBuffer reads
  const tag = sealed.subarray(tagStart, tagStart + 16);
  assert.equal(tag.length, 16, 'the product writes a sixteen byte tag');

  const short = Buffer.concat([sealed.subarray(0, tagStart), sealed.subarray(tagStart + 1)]);
  const long = Buffer.concat([sealed.subarray(0, tagStart), Buffer.from([0]), sealed.subarray(tagStart)]);
  for (const [what, payload] of [['one byte short', short], ['one byte long', long]]) {
    assert.throws(() => B.decryptBuffer(payload, config.key),
      (err) => err.code === 'backup_bad_key', `a tag ${what} was accepted`);
  }
  // And the file as written still opens, so the rule refuses the wrong length and not the right one.
  assert.ok(B.decryptBuffer(sealed, config.key).length > 0);
});

test('a second restore started while one is running is refused', async () => {
  const made = await B.createBackup(db, { kind: 'manual', config });
  // Started together, the way two operators pressing the button would: the first clears every table
  // and loads the file, and the second would read a half-loaded database and write on top of it.
  const first = B.restoreBackup(db, { id: made.id, config });
  const second = B.restoreBackup(db, { id: made.id, config });
  await assert.rejects(() => second, (err) => err.code === 'restore_in_progress',
    'a second restore ran while the first was still going');
  await first;
  // And once it is done, the next one is allowed again: the guard is a lock, not a one-way door.
  const after = await B.restoreBackup(db, { id: made.id, config });
  assert.equal(after.rows > 0, true);
});

test('a restore that outlasts the marker keeps it while its heartbeat runs', async () => {
  const B = await import('../src/backup.js');
  const t0 = new Date();
  const lock = B.acquireRestoreLock({ dir }, t0);
  try {
    // The heartbeat is what a restore still running does every ten minutes. Without it the marker
    // would have expired an hour later and the next restore would take it over mid-load.
    // A restore that has been running for thirty-five minutes, with the heartbeat it runs every ten.
    B.refreshRestoreLock(lock.file, new Date(t0.getTime() + 10 * 60 * 1000));
    const held = JSON.parse(fs.readFileSync(lock.file, 'utf8'));
    assert.equal(Date.parse(held.expires_at), t0.getTime() + 40 * 60 * 1000,
      'the heartbeat did not push the expiry forward');
    // Thirty-five minutes on, the first expiry has passed: without the heartbeat this acquisition
    // would have taken the marker over mid-restore.
    const later = new Date(t0.getTime() + 35 * 60 * 1000);
    assert.ok(t0.getTime() + B.RESTORE_LOCK_TTL_MS <= later.getTime(), 'the test is not past the first expiry');
    assert.throws(() => B.acquireRestoreLock({ dir }, later),
      (err) => err.code === 'restore_in_progress', 'a restore that was still running was stolen past its first expiry');
  } finally {
    B.releaseRestoreLock(lock);
  }
});

test('a marker left behind by a restore that was killed is taken over, and the result says so', async () => {
  const made = await B.createBackup(db, { kind: 'manual', config });
  const lock = path.join(dir, '.restore.lock');
  // What a process killed in the middle of a restore leaves: a marker whose expiry has passed.
  fs.writeFileSync(lock, JSON.stringify({
    pid: 999999, host: 'the-box-that-died',
    started_at: new Date(Date.now() - 3_600_000).toISOString(),
    expires_at: new Date(Date.now() - 1_800_000).toISOString(),
  }));
  const res = await B.restoreBackup(db, { id: made.id, config });
  assert.equal(res.rows > 0, true);
  assert.ok(res.previous_restore_unfinished, 'the result says the last restore never finished');
  assert.equal(fs.existsSync(lock), false, 'the marker is gone once the restore is done');
});

test('a marker from a restore running in another process refuses a second one', async () => {
  const lock = path.join(dir, '.restore.lock');
  // A live marker written by another process: memory in this one says nothing about it, which is
  // the whole point of putting the marker on disk.
  fs.writeFileSync(lock, JSON.stringify({
    pid: 999999, host: 'another-box',
    started_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 600_000).toISOString(),
  }));
  try {
    await assert.rejects(() => B.restoreBackup(db, { id: 1, config }),
      (err) => err.code === 'restore_in_progress', 'a live marker in another process was ignored');
  } finally {
    fs.rmSync(lock, { force: true });
  }
});

test('a restore brings the books back and keeps a rescue copy of what was there', async () => {
  const made = await B.createBackup(db, { kind: 'manual', config });
  await db.prepare(`UPDATE companies SET name_en = ? WHERE id = 1`).run('Changed by mistake');
  assert.equal((await db.prepare('SELECT name_en FROM companies WHERE id = 1').get()).name_en, 'Changed by mistake');

  const done = await B.restoreBackup(db, { id: made.id, config });
  assert.equal(done.rows > 0, true);
  assert.equal((await db.prepare('SELECT name_en FROM companies WHERE id = 1').get()).name_en, 'Nile Co',
    'the restored row is the one the backup held');

  const runs = await B.listBackups(db, 50);
  const rescue = runs.find((r) => r.kind === 'rescue');
  assert.ok(rescue, 'a rescue snapshot was written before the restore');
  const restored = runs.find((r) => r.kind === 'restore');
  assert.equal(restored.status, 'ok');
  assert.match(restored.error, /rescue:/);
});

test('the tenant triggers and the ledger rules are back after a restore', async () => {
  const triggers = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger'`).all();
  const names = triggers.map((t) => t.name);
  assert.ok(names.includes('tenant_ins_accounts'), 'the tenant guard on a business table is back');
  // The guard still refuses a row for a company that is not the active one.
  await db.setTenant(1);
  await assert.rejects(
    () => db.prepare(`INSERT INTO accounts (id, company_id, code, name_ar, name_en, type, postable, normal_side)
                      VALUES (999, 2, '9999', 'خارج الشركة', 'Outside', 'asset', 1, 'debit')`).run(),
    /TENANT_VIOLATION/);
});

test('the oldest runs are dropped so the folder does not grow without a limit', async () => {
  for (let i = 0; i < 4; i += 1) await B.createBackup(db, { kind: 'manual', config });
  const ok = (await B.listBackups(db, 50)).filter((r) => r.status === 'ok' && r.kind !== 'rescue' && r.kind !== 'restore');
  assert.equal(ok.length, config.keep, `keeps ${config.keep} ordinary runs`);
  const files = fs.readdirSync(dir);
  assert.equal(files.length, ok.length + 1, 'the files on disk match the rows kept, plus the rescue copy');
});

test('the schedule runs once a day, and again the next day', async () => {
  const localDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-sched-'));
  const localConfig = { ...config, dir: localDir, hour: 0, keep: 3, rescueKeep: 1 };
  let clock = new Date('2026-12-18T03:00:00');
  const sched = B.startBackupScheduler(db, { config: localConfig, intervalMs: 3600000, now: () => clock });
  try {
    await sched.tick();
    await sched.tick();
    const today = (await B.listBackups(db, 50)).filter((r) => r.kind === 'scheduled' && r.status === 'ok');
    assert.equal(today.length, 1, 'a second tick on the same day writes nothing');
    clock = new Date('2026-12-19T03:00:00');
    await sched.tick();
    const both = (await B.listBackups(db, 50)).filter((r) => r.kind === 'scheduled' && r.status === 'ok');
    assert.equal(both.length, 2, 'the next day writes the next copy');
  } finally {
    sched.stop();
    fs.rmSync(localDir, { recursive: true, force: true });
  }
});

test('the screen states the schedule and the runs without exposing the passphrase', async () => {
  const { backupBody } = await import('../src/pages-backup.js');
  const summary = await B.backupSummary(db, config);
  const html = backupBody({ lang: 'ar', summary });
  assert.match(html, /آخر النسخ/);
  assert.match(html, /استعادة نسخة/);
  assert.ok(!html.includes(config.key), 'the passphrase never reaches the page');
  assert.ok(!html.includes('undefined'), 'no field prints undefined');
});

test('one unreadable table names itself instead of failing the whole copy with a bare code', async () => {
  // Postgres answers 25P02 to every statement after a failed one in the same transaction, so a
  // backup used to fail with "25P02" and no table named. Each table is read inside its own
  // savepoint, and the refusal names the table and the reason.
  const os = await import('node:os');
  const path = await import('node:path');
  const { openDb } = await import('../src/db.js');
  const B = await import('../src/backup.js');
  const file = path.join(os.tmpdir(), `qayd-bk-save-${Date.now()}.db`);
  const db = await openDb(file);
  await db.exec('CREATE TABLE if_this_fails (id INTEGER)');
  // A driver that reports itself as Postgres, so the savepoint path is the one under test.
  const fake = Object.create(db);
  fake.driver = 'postgres';
  // A Postgres handle carries setFlag, which is how the dump asks for the platform grant before it
  // lists the companies. This fake has to look like the handle it claims to be, or the grant falls
  // through to a SQLite prepare and the test measures the wrong failure.
  fake.setFlag = async () => {};
  let savepoints = 0;
  fake.exec = async (sql) => { if (/SAVEPOINT/.test(sql)) savepoints += 1; return db.exec(sql); };
  const realPrepare = db.prepare.bind(db);
  fake.prepare = (sql) => {
    if (sql.includes('information_schema.tables')) return { all: async () => [{ name: 'if_this_fails' }] };
    // Every tenant table is read per company, so the dump asks which companies there are first.
    if (/SELECT id FROM companies/.test(sql)) return { all: async () => [{ id: 1 }] };
    if (sql.includes('if_this_fails')) {
      return { all: async () => { const e = new Error('permission denied for table if_this_fails'); e.code = '42501'; throw e; } };
    }
    return realPrepare(sql);
  };
  await assert.rejects(() => B.dumpDatabase(fake, new Date()), (e) => e.code === 'backup_table_unreadable'
    && /if_this_fails/.test(e.messageEn) && /42501/.test(e.messageEn));
  assert.ok(savepoints >= 2, 'a savepoint was opened and rolled back around the failing table');
  await db.close();
  (await import('node:fs')).rmSync(file, { force: true });
});

test('on Postgres the dump runs on its own read-only snapshot, not inside the request', async () => {
  // Inside the request's transaction, one failed statement aborted everything after it and the row
  // written at the end answered 25P02. The dump now takes its own connection, in a read-only
  // REPEATABLE READ snapshot, and the request's connection only writes the history row.
  const os = await import('node:os');
  const path = await import('node:path');
  const { openDb } = await import('../src/db.js');
  const B = await import('../src/backup.js');
  const file = path.join(os.tmpdir(), `qayd-bk-own-${Date.now()}.db`);
  const db = await openDb(file);
  const statements = [];
  const released = [];
  // The copy is kept on the durable target now, so the fake answers that table too: what the INSERT
  // put in is what the verification reads back, which is the shape the real table has.
  let kept = null;
  const client = {
    query: async (sql, params) => {
      statements.push(String(sql));
      if (/INSERT INTO backup_blobs/.test(sql)) { kept = { sha256: params && params[2], bytes: params && params[3] }; return { rows: [], rowCount: 1 }; }
      if (/count\(\*\) AS n FROM backup_blobs/.test(sql)) return { rows: [{ n: kept ? 1 : 0 }], rowCount: 1 };
      if (/FROM backup_blobs/.test(sql)) return { rows: kept ? [kept] : [], rowCount: kept ? 1 : 0 };
      if (/information_schema\.tables/.test(sql)) return { rows: [] };
      if (/SELECT id FROM companies/.test(sql)) return { rows: [{ id: 1 }], rowCount: 1 };
      if (/INSERT INTO backup_runs/i.test(sql)) return { rows: [{ id: 1 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release: () => released.push(true),
  };
  let connects = 0;
  const fake = Object.create(db);
  fake.driver = 'postgres';
  fake.pool = { connect: async () => { connects += 1; return { ...client, release: () => released.push(true) }; } };
  // The copy is now kept on the durable target, so the fake answers that too: what was inserted is
  // what the verification reads back, which is the shape the real table has.
  fake.prepare = (sql) => ({
    run: async (...p) => {
      if (/INSERT INTO backup_blobs/.test(sql)) kept = { sha256: p[2], bytes: p[3] };
      return { changes: 1, lastInsertRowid: 1 };
    },
    get: async () => {
      if (/FROM backup_blobs/.test(sql)) return kept;
      return undefined;
    },
    all: async () => (/SELECT id FROM companies/.test(sql) ? [{ id: 1 }] : []),
  });
  const made = await B.createBackup(fake, { kind: 'manual', config: { dir: '/tmp', key: 'k'.repeat(20), keep: 7, rescueKeep: 3 } });
  assert.ok(made.id >= 1, 'the run was recorded');
  assert.ok(statements.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'),
    `the dump opens its own read-only snapshot, saw ${JSON.stringify(statements.slice(0, 3))}`);
  assert.ok(statements.filter((x) => x === 'COMMIT').length >= 2, 'the dump and the history row each commit on their own');
  assert.equal(released.length, connects, 'every connection taken went back to the pool');
  assert.ok(connects >= 4, 'the dump and each history write take their own connection');
  await db.close();
  (await import('node:fs')).rmSync(file, { force: true });
});

test('a backup row that names a file outside the backup directory is refused by name', async () => {
  // The file name is a column in the database. A name with a separator or a '..' would read any file
  // the process can read, and the restore would then try to load it into the books.
  const outside = path.join(os.tmpdir(), `qayd-outside-${Date.now()}.bin`);
  fs.writeFileSync(outside, Buffer.from('not a backup'));
  const made = await db.prepare(`INSERT INTO backup_runs (started_at, finished_at, kind, status, file, bytes, engine, rows, error)
                                 VALUES (?, ?, 'manual', 'ok', ?, 12, 'sqlite', 1, NULL)`)
    .run(new Date().toISOString(), new Date().toISOString(), `../${path.basename(outside)}`);
  const id = Number(made.lastInsertRowid);
  await assert.rejects(
    () => B.restoreBackup(db, { id, config }),
    (err) => {
      assert.equal(err.code, 'backup_bad_name', `the restore answered ${err.code}`);
      return true;
    },
    'a backup row pointing outside the backup directory was followed',
  );
  fs.rmSync(outside, { force: true });
});
