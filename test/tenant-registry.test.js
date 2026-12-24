// A table that is not registered as a tenant table has no isolation: on SQLite the trigger that
// refuses another company's row is never written, and every read sees every company. It fails
// silently, which is the worst way for an isolation rule to fail. This test refuses a table in the
// schema that nobody has classified, and checks the Postgres side carries the same list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const dbjs = fs.readFileSync(new URL('../src/db.js', import.meta.url), 'utf8');
const pg = fs.readFileSync(new URL('../src/db/schema.pg.sql', import.meta.url), 'utf8');

const schema = dbjs.slice(dbjs.indexOf('const SCHEMA = `'), dbjs.indexOf('`;', dbjs.indexOf('const SCHEMA = `')));
const tables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
const tenant = new Set([...dbjs.slice(dbjs.indexOf('export const TENANT_TABLES'), dbjs.indexOf('];', dbjs.indexOf('export const TENANT_TABLES')))
  .matchAll(/'(\w+)'/g)].map((m) => m[1]));

// Tables that are not about one company, each with the reason. A new table has to be added here on
// purpose or registered as a tenant table; there is no third way to pass this test.
// A tenant table without a v_ view, each with the reason. A view runs as the caller, so it adds
// nothing when the table is read before a company is chosen and its policy already covers that.
const NO_VIEW = {
  memberships: 'read at sign-in, before a company is chosen: its policy allows the row by person as well as by company',
  api_keys: 'read by its hash before any company is known, and by its own company afterwards: the module reads the table, and a view of a table nothing joins would be a name with no reader',
};

const GLOBAL = {
  users: 'a person exists before a company and can belong to several',
  sessions: 'a session is a person on a device, not a company',
  memberships: 'joins a person to a company; the tenant trigger covers its writes',
  companies: 'is the tenant',
  app_state: 'one row per install, about the door rather than the books',
  tenant_ctx: 'the connection\'s own tenant setting',
  login_attempts: 'a lock is about an email address at the door, before any company is known',
  user_totp: 'a second factor belongs to the person at the door, not to a company',
  pending_2fa: 'the minutes between a password and a code, before any company is chosen',
  user_recovery_codes: 'one-time codes for a lost phone, which belong to the person, not a company',
  backup_runs: 'one run of a whole-database copy, which is the operator\'s business',
  backup_blobs: 'the copy itself, sealed: it is the whole installation, like the run that made it',
  alerts: 'a message the service owed a person about the service itself, not about one company\'s books',
};

test('every table in the schema is either a tenant table or named as a global one', () => {
  assert.ok(tables.length > 30, 'the schema was read');
  const unclassified = tables.filter((t) => !tenant.has(t) && !GLOBAL[t]);
  assert.deepEqual(unclassified, [], 'a table nobody classified would have no isolation and no note saying why');
  const stale = Object.keys(GLOBAL).filter((t) => !tables.includes(t));
  assert.deepEqual(stale, [], 'a global note for a table that no longer exists is a stale exemption');
});

test('every tenant table carries company_id and appears in the Postgres policy and view lists', () => {
  // The Postgres file enables the policy in blocks, one array per group of tables, so every array
  // in the file is collected rather than the first one: a table is covered if any block names it,
  // or if it has its own ALTER.
  const arrays = [...pg.matchAll(/ARRAY\[([^\]]+)\]/g)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]));
  const direct = [...pg.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY/g)].map((m) => m[1]);
  const policies = new Set([...arrays, ...direct]);
  const viewArrays = [...pg.matchAll(/CREATE OR REPLACE VIEW v_(\w+)/g)].map((m) => m[1]);
  const views = new Set([...viewArrays, ...arrays]);
  for (const t of tenant) {
    assert.ok(tables.includes(t), `${t} is registered as a tenant table but has no CREATE TABLE`);
    const body = schema.slice(schema.indexOf(`CREATE TABLE IF NOT EXISTS ${t} (`), schema.indexOf(');', schema.indexOf(`CREATE TABLE IF NOT EXISTS ${t} (`)));
    assert.match(body, /company_id/, `${t} is a tenant table, so it must carry company_id`);
    assert.ok(policies.has(t), `${t} is missing from the Postgres row level security list`);
    if (NO_VIEW[t]) {
      assert.ok(policies.has(t), `${t} has no view, so it must at least carry the policy`);
    } else {
      assert.ok(views.has(t), `${t} is missing from the Postgres views list`);
    }
    assert.match(pg, new RegExp(`CREATE TABLE IF NOT EXISTS ${t} \\(`), `${t} has no Postgres table`);
  }
});

test('a tenant table with no view is named as such, not silently skipped', () => {
  for (const t of Object.keys(NO_VIEW)) {
    assert.ok(tenant.has(t), `${t} is named as a no-view exception but is not a tenant table`);
  }
});

test('a column added to an old database is registered, and an old table gets it', {
  // This one is about the SQLite file on disk: it builds a database from before a column existed
  // and asks the driver to bring it up to date. Postgres has no such file and no PRAGMA, and its
  // migrations are the drift check's business, so on Postgres it says so instead of failing.
  skip: process.env.DATABASE_URL ? 'SQLite file migration; Postgres has no PRAGMA' : false,
}, async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const { DatabaseSync } = await import('node:sqlite');
  // A database from before the column existed: the sessions table without last_seen_at.
  const file = path.join(os.tmpdir(), `qayd-old-${Date.now()}.db`);
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
             created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT)`);
  old.close();
  process.env.QAYD_DB = file;
  const { openDb } = await import('../src/db.js');
  const db = await openDb(file);
  const cols = (await db.prepare('PRAGMA table_info(sessions)').all()).map((c) => c.name);
  await db.close();
  assert.ok(cols.includes('last_seen_at'), 'an old sessions table is brought up to date on open');
  fs.rmSync(file, { force: true });
});
