// The sealed copies of every backup of the installation live in one table, and the app role used to
// be able to read them. The key that opens them is on the same server, so a compromised application
// connection could have walked away with the whole installation's books.
//
// What the app needs is the metadata: it writes a copy, and it checks that the copy is there by its
// hash and size. It never reads a body back. This holds that split to the engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-blob-grants-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const columnHeld = (column, privilege = 'SELECT') => withConnection(db, () => db.prepare(
  `SELECT has_column_privilege('qayd_app', 'public.backup_blobs', $1, $2) AS held`).get(column, privilege))
  .then((r) => r.held === true || r.held === 't');

const tableHeld = (privilege) => withConnection(db, () => db.prepare(
  `SELECT has_table_privilege('qayd_app', 'public.backup_blobs', $1) AS held`).get(privilege))
  .then((r) => r.held === true || r.held === 't');

test('the app role cannot read the sealed bytes, and can still write and check a copy', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('column privileges are a Postgres question'); return; }

  assert.equal(await columnHeld('body'), false, 'qayd_app can still select backup_blobs.body: every sealed copy is readable');
  assert.equal(await columnHeld('sha256'), true, 'the copy check reads the hash, and that grant is missing');
  assert.equal(await columnHeld('bytes'), true, 'the copy check reads the size, and that grant is missing');
  assert.equal(await tableHeld('INSERT'), true, 'a backup run writes the copy, and the app role can no longer do it');
  assert.equal(await tableHeld('DELETE'), true, 'pruning an old copy is the app role\'s job');
});

test('reading a body as the app role is refused, and the metadata still comes back', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('column privileges are a Postgres question'); return; }

  const { setPlatformListing } = await import('../src/db.js');
  await assert.rejects(
    () => withConnection(db, async () => {
      await setPlatformListing(db);
      return db.prepare('SELECT body FROM backup_blobs LIMIT 1').all();
    }),
    (err) => {
      assert.match(String(err.message), /permission denied|42501/i, `the body read was not refused: ${err.message}`);
      return true;
    });

  const meta = await withConnection(db, async () => {
    await setPlatformListing(db);
    return db.prepare('SELECT id, run_id, sha256, bytes FROM backup_blobs LIMIT 1').all();
  });
  assert.ok(Array.isArray(meta), 'the metadata read has to keep working');
});
