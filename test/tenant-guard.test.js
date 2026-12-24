// The two settings that decide which company's rows a statement can see. Both are dangerous in the
// same way: a setting that silently does not apply is worse than an error, because the next
// statement runs as somebody else. So each one has to be proved twice - that it works inside a
// request, and that outside one it refuses instead of writing.
//
// This runs the checks in a child process on purpose. The suite itself runs with QAYD_SINGLE_CLIENT
// (one dedicated connection per file, so a test can drive the code directly), and that connection is
// exactly the thing that must not be there when we ask what a request path does. The child gets the
// same database and no dedicated connection, which is the shape the server runs in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { tempDb } from './support/tmp.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dbModule = path.join(here, '..', 'src', 'db.js');
const isPostgres = Boolean(process.env.DATABASE_URL);
const childDb = tempDb('guard');
// The child opens the database by an absolute path: it used to open 'guard.db' relative to the
// repository root, and a suite run killed mid-way left a WAL behind that made the next run die at
// PRAGMA journal_mode = WAL with a message naming the pragma and not the lock.

const run = (body) => {
  const script = `
const { openDb, setActor, setTenant, setSignupWindow, withConnection } = await import(${JSON.stringify(dbModule)});
const db = await openDb(${JSON.stringify(childDb)});
const out = {};
const attempt = async (name, fn) => {
  try { await fn(); out[name] = 'ok'; }
  catch (e) { out[name] = String((e && e.message) || e).slice(0, 120); }
};
${body}
console.log(JSON.stringify(out));
try { await db.close(); } catch {}
`;
  const env = { ...process.env };
  delete env.QAYD_SINGLE_CLIENT;
  if (!isPostgres) env.QAYD_DB = childDb;
  let stdout;
  try {
    stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    throw new Error(`the check process failed: ${String(e.stderr || e.message).slice(0, 600)}`);
  }
  return JSON.parse(stdout.trim().split('\n').pop());
};

test('outside a connection the actor is refused, and nothing is written', () => {
  const out = run(`
await attempt('setActor', () => setActor(db, 1));
await attempt('write', () => db.prepare("INSERT INTO accounts (company_id, code, name_ar, name_en, type, postable, normal_side) VALUES (1, '9999', 'x', 'x', 'asset', 1, 'debit')").run());
`);
  if (isPostgres) {
    assert.match(out.setActor, /outside withConnection/, 'setActor has to refuse outside a connection');
    assert.ok(out.write !== 'ok', `the write has to be refused too, got: ${out.write}`);
  } else {
    // SQLite has no per-connection setting to lose, so the guard there is the trigger on the table.
    assert.equal(out.setActor, 'ok', 'SQLite: setActor is a no-op, not an error');
    assert.match(out.write, /TENANT_VIOLATION/, 'SQLite refuses the write through the tenant trigger');
  }
});

test('outside a connection the tenant is refused, and nothing is read', () => {
  const out = run(`
await attempt('setTenant', () => setTenant(db, 1));
await attempt('read', async () => {
  const rows = await db.prepare('SELECT count(*) AS n FROM accounts').get();
  out.seen = Number(rows.n);
});
`);
  if (isPostgres) {
    assert.match(out.setTenant, /outside withConnection|tenant would be undefined/, 'setTenant has to refuse outside a connection');
    assert.ok(out.seen === undefined || out.seen === 0, `the read has to see nothing, saw: ${out.seen}`);
  } else {
    assert.equal(out.setTenant, 'ok', 'SQLite: setTenant sets a connection setting, no error');
    // SQLite has no row level security, so the count is not the guard: the tenant trigger on writes
    // and the company_id filter every query carries are. The Postgres assertion above is the one
    // that proves isolation.
    assert.equal(typeof out.seen, 'number');
  }
});

test('inside a connection the tenant applies, and only its own rows come back', () => {
  const out = run(`
await withConnection(db, async () => {
  const mk = async (n) => {
    await setSignupWindow(db, true);
    try {
      return Number((await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES (?, ?, ?, '6201', ?)")
        .run('شركة ' + n, 'Company ' + n, '10000000' + n, new Date().toISOString())).lastInsertRowid);
    } finally { await setSignupWindow(db, false); }
  };
  const a = await mk(1);
  const b = await mk(2);
  const addAccount = async (company, code) => db.prepare("INSERT INTO accounts (company_id, code, name_ar, name_en, type, postable, normal_side) VALUES (?, ?, 'x', 'x', 'asset', 1, 'debit')").run(company, code);
  await setTenant(db, a);
  await addAccount(a, '1000');
  await setTenant(db, b);
  await addAccount(b, '1000');
  await setTenant(db, a);
  out.own = Number((await db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id = ?').get(a)).n);
  out.others = Number((await db.prepare('SELECT count(*) AS n FROM accounts WHERE company_id <> ?').get(a)).n);
  await attempt('setActor', () => setActor(db, 1));
  out.actorSet = out.setActor;
});
`);
  assert.equal(out.own, 1, 'the company sees the account it wrote');
  if (isPostgres) {
    assert.equal(out.others, 0, "and none of another company's");
    assert.equal(out.actorSet, 'ok', 'setActor works inside the connection it is scoped to');
  }
});
