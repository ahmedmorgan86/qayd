// Bring one sealed backup out of the database and put it on disk, as the owner.
//
// This is not the app's job and it is not on the app's connection. The app role can read the
// metadata of a copy but not its bytes - that is the whole point of migration 044 - and the bytes
// are the one thing an operator needs when the database is the thing that broke. So the read lives
// here, in a script a person runs by hand with the owner's connection, and the app never holds a
// credential that can open every copy.
//
//   DATABASE_URL='postgres://owner@host/db?sslmode=require' \
//   node scripts/fetch-backup-blob.mjs --run 33 --out data/backups
//
// Then restore it with scripts/restore.mjs, or pass --restore to run that next in the same command:
//
//   DATABASE_URL=... QAYD_BACKUP_KEY=... node scripts/fetch-backup-blob.mjs --run 33 --restore
//
// The bytes are checked against the sha256 the backup run recorded before anything is written, so a
// copy that came back wrong says so here rather than during a restore.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : '';
};
const has = (name) => args.includes(`--${name}`);

const { resolveDatabaseUrl } = await import('../src/db.js');
// A plain client, not the app's db layer: that layer refuses a query made outside a tenant
// connection, and this script is not a tenant. It runs as the owner, on purpose, by hand.
const { default: pg } = await import('pg');
const ownerUrl = resolveDatabaseUrl(process.env);
if (!ownerUrl) {
  console.error('DATABASE_URL (or PGHOST/PGUSER/PGPASSWORD/PGDATABASE) must point at the database, as its owner.');
  process.exit(2);
}

const outDir = arg('out') || 'data/backups';
const runArg = arg('run');

const client = new pg.Client({ connectionString: ownerUrl, application_name: 'qayd-fetch-backup' });
await client.connect();
const sql = `SELECT run_id, name, sha256, bytes, body FROM backup_blobs
             ${runArg ? 'WHERE run_id = $1' : ''} ORDER BY id DESC LIMIT 1`;
const found = await client.query(sql, runArg ? [Number(runArg)] : []);
await client.end();
const row = found.rows[0];

if (!row) {
  console.error(runArg ? `no copy is stored for run ${runArg}` : 'no copy is stored in this database');
  process.exit(1);
}

const bytes = Buffer.from(row.body);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
if (sha256 !== String(row.sha256) || bytes.length !== Number(row.bytes)) {
  console.error(`the copy for run ${row.run_id} came back wrong: sha256 ${sha256} / ${bytes.length} bytes, `
    + `the run recorded ${row.sha256} / ${row.bytes}. Nothing was written.`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, String(row.name));
fs.writeFileSync(file, bytes, { mode: 0o600 });
console.log(`run ${row.run_id}: ${file} (${bytes.length} bytes, sha256 ${sha256} matches the run)`);

if (has('restore')) {
  console.log('restoring now - this replaces every book in the database');
  const out = spawnSync(process.execPath, [path.join('scripts', 'restore.mjs'), '--file', file], { stdio: 'inherit' });
  process.exit(out.status === null ? 1 : out.status);
}
// This file is a copy of a copy: the app's retention prunes what it wrote, not what an operator pulled
// out by hand. So this script keeps its own list - the names it wrote, in this directory, in a manifest
// beside them - and prunes from that list only. Never a pattern over *.qayd: a file somebody else put
// here is not this script's to delete, however it is named.
const MANIFEST = '.qayd-fetched.json';
const keepArg = arg('keep');
const keep = keepArg === '' ? 3 : Number(keepArg);
const manifestPath = path.join(outDir, MANIFEST);
let manifest = [];
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!Array.isArray(manifest)) manifest = [];
} catch {
  manifest = [];
}
manifest = manifest.filter((e) => e && typeof e.name === 'string' && e.name !== String(row.name));
manifest.unshift({ name: String(row.name), run_id: Number(row.run_id), at: new Date().toISOString() });

// keep 0 means pruning is off, not "keep nothing": an operator who asks for no pruning must not
// lose the copies they already have.
if (Number.isFinite(keep) && keep > 0 && manifest.length > keep) {
  for (const old of manifest.slice(keep)) {
    const oldPath = path.join(outDir, old.name);
    let size = 0;
    try { size = fs.statSync(oldPath).size; } catch { continue; }
    try {
      fs.unlinkSync(oldPath);
      console.log(`removed ${oldPath} (${size} bytes, run ${old.run_id}) - past the last ${keep} this script kept`);
    } catch (err) {
      console.error(`could not remove ${oldPath}: ${String((err && err.message) || err)}`);
    }
  }
  manifest = manifest.slice(0, Math.max(keep, 0));
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

console.log(`to restore it: DATABASE_URL='...' QAYD_BACKUP_KEY='...' node scripts/restore.mjs --file ${file}`);
console.log(`this script keeps its last ${keep === 0 ? 'none (pruning off)' : keep} copies in ${outDir}, by name, from ${MANIFEST}`);
