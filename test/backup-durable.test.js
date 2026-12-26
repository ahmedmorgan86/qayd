// A copy is only a copy if it is somewhere a deploy cannot reach.
//
// The file under data/backups lives on the container's own filesystem, and a host without a disk
// replaces that filesystem on every deploy. The row in backup_runs used to outlive the file, so
// /api/health went on reporting a copy that was already gone. These four checks hold the fix in
// place: the bytes are kept sealed on the durable target, the health check reads them, an old copy
// is not deleted before a newer one is proven, and a target that cannot confirm the copy is a
// failure in the index rather than a green light.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.QAYD_BACKUP_REMOTE = 'table';
process.env.QAYD_BACKUP_KEEP = '2';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qayd-durable-'));
if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-durable-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;

const { openDb, withConnection } = await import('../src/db.js');
const B = await import('../src/backup.js');
const R = await import('../src/backup-remote.js');

const db = await openDb(process.env.DATABASE_URL || process.env.QAYD_DB);
// A dump of nothing is refused on purpose ("no company could be read, so the copy would not be
// complete"), so the installation has one company before anything is written.
const { setSignupWindow } = await import('../src/db.js');
await setSignupWindow(db, true);
try {
  await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                    VALUES ('شركة النسخ', 'Backup Co', '', '6201', ?) RETURNING id`).get(new Date().toISOString());
} finally { await setSignupWindow(db, false); }
// The sealed bytes are the owner's to read. The app role writes a copy and checks it by its hash and
// size, and cannot select the body (migration 044) - so a storage-integrity assertion, which has to
// look inside the copy, asks the owner. When no owner connection is reachable the assertion is
// skipped rather than quietly weakened.
const ownerUrl = process.env.DATABASE_URL ? process.env.DATABASE_URL.replace('qayd_app@', 'postgres@') : '';
let ownerClient = null;
if (ownerUrl) {
  const pg = (await import('pg')).default;
  try {
    ownerClient = new pg.Client({ connectionString: ownerUrl });
    await ownerClient.connect();
  } catch { ownerClient = null; }
}
const readSealed = async (id) => {
  if (!ownerClient) return null;
  const { rows } = await ownerClient.query(
    'SELECT name, sha256, bytes, body FROM backup_blobs WHERE run_id = $1 ORDER BY id DESC LIMIT 1', [Number(id)]);
  if (!rows.length) return null;
  const r = rows[0];
  return { name: String(r.name), sha256: String(r.sha256), bytes: Number(r.bytes), body: Buffer.from(r.body) };
};

const config = { dir, key: 'durable-test-key', hour: 2, keep: 2, rescueKeep: 1 };
const fresh = async () => {
  await withConnection(db, async () => {
    await db.prepare('DELETE FROM backup_blobs').run();
    await db.prepare('DELETE FROM backup_runs').run();
  });
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true });
};

// The sealed bytes are read by the owner, and a SQLite installation has no owner connection to
// open: the copy is kept there (backup_blobs exists in both schemas, and the run records the same
// hash and size), but a check that has to look inside it cannot be made. Skipped rather than
// weakened, the way the file's header says.
const needsOwner = ownerClient ? false : 'needs a Postgres owner connection to read inside the sealed copy';

test('the copy is kept sealed on the durable target, and the hash is the file\'s own', { skip: needsOwner }, async () => {
  await fresh();
  const made = await withConnection(db, () => B.createBackup(db, { kind: 'manual', config }));
  const blob = await readSealed(made.id);
  assert.ok(blob, 'nothing was kept on the durable target');
  assert.equal(blob.sha256, made.sha256, 'the kept hash is not the file\'s hash');
  assert.equal(blob.body.length, made.bytes, 'the kept bytes are not the file\'s bytes');
  // Sealed, not raw: the header is the format's, and the dump's own words are not in it.
  assert.equal(blob.body.subarray(0, 7).toString('latin1'), 'QAYDBK1', 'the kept copy is not the sealed format');
  assert.ok(!blob.body.includes(Buffer.from('"tables"')), 'the kept copy is the plain dump');
  // And it opens: the bytes that were kept are the bytes that restore.
  const dump = JSON.parse(zlib.gunzipSync(B.decryptBuffer(blob.body, config.key)).toString('utf8'));
  assert.ok(dump.tables && typeof dump.tables === 'object', 'the kept copy does not open into a dump');
});

test('health is not green while the newest copy is only on the container', async () => {
  await fresh();
  // A row that says a copy was made, with a hash, and nothing on the durable target: the exact
  // state the container leaves behind after a deploy.
  await withConnection(db, async () => {
    await db.prepare(`INSERT INTO backup_runs (started_at, finished_at, kind, status, file, bytes, sha256, engine, rows)
                      VALUES (?, ?, 'scheduled', 'ok', 'gone.qayd', 100, 'abc123', ?, 10)`)
      .run(new Date().toISOString(), new Date().toISOString(), db.driver);
  });
  const alert = await B.backupAlert(db, { config });
  assert.equal(alert.durable, false, 'a copy that is not on the target was reported as durable');
  assert.equal(alert.problem, 'unverified');
  assert.match(String(B.backupAlertLine(alert)), /durable target/);
});

test('an old copy is not deleted before a newer one is proven', async () => {
  await fresh();
  // Two runs, each a real copy: the second is proven, so the first may go.
  const one = await withConnection(db, () => B.createBackup(db, { kind: 'manual', config }));
  const two = await withConnection(db, () => B.createBackup(db, { kind: 'manual', config }));
  assert.ok(two.id > one.id);
  const rows = await withConnection(db, () => db.prepare('SELECT count(*) AS n FROM backup_blobs').get());
  assert.ok(Number(rows.n) >= 1, 'no copy was kept at all');
  // Now break the newest copy on the target and ask to prune: nothing may be deleted.
  await withConnection(db, async () => {
    await db.prepare('DELETE FROM backup_blobs WHERE run_id = ?').run(two.id);
    await db.prepare('UPDATE backup_blobs SET sha256 = ? WHERE run_id = ?').run('deadbeef', one.id);
  });
  const before = fs.readdirSync(dir).length;
  const removed = await withConnection(db, () => B.pruneBackups(db, config));
  assert.equal(removed, 0, 'runs were pruned while no newer copy was verified');
  assert.equal(fs.readdirSync(dir).length, before, 'a local file was deleted before the newer copy was proven');
});

test('a target that cannot confirm the copy makes the run fail, not pass', async () => {
  await fresh();
  const previous = process.env.QAYD_BACKUP_REMOTE;
  process.env.QAYD_BACKUP_REMOTE = 'none';
  try {
    await assert.rejects(
      () => withConnection(db, () => B.createBackup(db, { kind: 'manual', config })),
      (error) => /durable|survive/i.test(String(error && error.message)),
      'a copy nobody can reach was recorded as a success',
    );
  } finally {
    process.env.QAYD_BACKUP_REMOTE = previous;
  }
  const last = await withConnection(db, () => db.prepare('SELECT status, error FROM backup_runs ORDER BY id DESC LIMIT 1').get());
  assert.equal(last.status, 'failed', 'the run that could not be kept is not recorded as failed');
  assert.ok(last.error && last.error.length > 0, 'the failure has no reason');
  const alert = await B.backupAlert(db, { config });
  assert.equal(alert.problem, 'failed');
});

test('a copy does not contain the earlier copies', { skip: needsOwner }, async () => {
  await fresh();
  const one = await withConnection(db, () => B.createBackup(db, { kind: 'manual', config }));
  const two = await withConnection(db, () => B.createBackup(db, { kind: 'manual', config }));
  // The copy lives in a table, so a dump that carried it would carry every earlier copy inside the
  // new one: the second would be twice the first, and a run would slow to nothing.
  assert.ok(two.bytes < one.bytes * 2, `the second copy is ${two.bytes} bytes against ${one.bytes}: it is carrying the first`);
  const blob = await readSealed(two.id);
  const dump = JSON.parse(zlib.gunzipSync(B.decryptBuffer(blob.body, config.key)).toString('utf8'));
  assert.ok(!dump.tables.backup_blobs, 'the copy of the copies is inside the copy');
  assert.ok(!dump.tables.backup_runs, 'the index is inside the copy');
});
