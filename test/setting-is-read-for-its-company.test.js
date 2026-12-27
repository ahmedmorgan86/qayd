// A setting is read for the company it was asked about.
//
// `v_company_settings` is a security_invoker view, so under the application's own role the tenant
// policy filters it and `WHERE key = ?` is enough. A connection that bypasses the policy - the
// owner's, which a script or a hand-run job uses, and the role a provider that will not let the app
// create one leaves it running as - sees every company's rows, and the first row that came back was
// whichever company the planner reached first.
//
// Measured on production: getSetting(db, 11, 'plan') answered `starter` while company 11 had no plan
// row at all; the rows belonged to companies 22 and 32. This file runs the server on the owner's
// connection so the same read is the one under test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

// The same server and database, reached as the role that loaded the schema: that is the connection
// whose reads used to answer with another company's row. Local harness only - the connection is
// trusted by socket, and anywhere else it is refused, which is why this file skips there.
const appUrl = process.env.DATABASE_URL || '';
const adminUrl = (() => {
  try {
    const u = new URL(appUrl);
    u.username = 'postgres';
    u.password = '';
    return u.toString();
  } catch { return ''; }
})();
const canRunAsOwner = Boolean(adminUrl) && appUrl.startsWith('postgres');

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-setting-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
if (canRunAsOwner) process.env.DATABASE_URL = adminUrl;

const skip = canRunAsOwner ? false : 'needs a Postgres connection that bypasses the tenant policy';

// No server: the boot refuses a superuser connection on purpose ("row level security would not
// apply"), and the read under test is the ledger's, not a route's.
const { openDb, withConnection, setSignupWindow } = await import('../src/db.js');
const { getSetting, setSetting } = await import('../src/ledger.js');
const db = await openDb();

let withPlan = null;
let withoutPlan = null;

before(async () => {
  if (!canRunAsOwner) return;
  const make = async (name) => withConnection(db, async () => {
    await setSignupWindow(db, true);
    try {
      const row = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
        VALUES (?, ?, '', '6201', ?) RETURNING id`).get(name, name, new Date().toISOString());
      return Number(row.id);
    } finally { await setSignupWindow(db, false); }
  });
  withPlan = await make('شركة لها باقة');
  withoutPlan = await make('شركة بلا باقة');
  await withConnection(db, () => setSetting(db, withPlan, 'plan', 'starter'));
});

after(async () => {
  if (db && typeof db.close === 'function') await db.close();
});

test('a company with no plan row reads no plan, not another company\'s', { skip }, async () => {
  const value = await withConnection(db, () => getSetting(db, withoutPlan, 'plan', 'MISSING'));
  assert.equal(value, 'MISSING', `company ${withoutPlan} has no plan row and answered "${value}"`);
});

test('a company with a plan row reads its own', { skip }, async () => {
  const value = await withConnection(db, () => getSetting(db, withPlan, 'plan', 'MISSING'));
  assert.equal(value, 'starter');
});

test('a setting that exists only on the other company is not visible', { skip }, async () => {
  await withConnection(db, () => setSetting(db, withPlan, 'public_url', 'https://one.example'));
  const value = await withConnection(db, () => getSetting(db, withoutPlan, 'public_url', 'NONE'));
  assert.equal(value, 'NONE', 'a setting written for one company was read for another');
});
