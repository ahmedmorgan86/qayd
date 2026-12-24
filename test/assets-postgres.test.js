// accumulatedFor reads an asset's own charge back out of the ledger, and the ledger is the one place
// the two engines could disagree: the marker is matched with substr/length in SQL, which SQLite and
// Postgres do not implement identically in every corner.
//
// assets-depth.test.js pins itself to SQLite with QAYD_DB, so nothing measured this on Postgres. This
// file sets no database of its own: it runs on whatever the environment says, which is SQLite in the
// local suite and Postgres in the sweep. Same assertions, so the two answers can be compared.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

// A file of its own only when no server was given: a DATABASE_URL in the environment is the whole
// point of this file, and overriding it here would put it back on SQLite and measure nothing.
if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-assets-pg-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const { setTenant } = await import('../src/db.js');
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const A = await import('../src/assets.js');
import { allCompanyIds } from './support/tenant.js';

test('an asset reads its own charge back out of the ledger, on either engine', { timeout: 30000 }, async () => {
  const company = Number((await allCompanyIds(db))[0]);
  await setTenant(db, company);
  for (const t of ['depreciation_runs', 'fixed_assets']) await db.prepare(`DELETE FROM ${t} WHERE company_id = ?`).run(company);
  const add = (code, cost) => A.addAsset(db, company, {
    code, name_ar: `أصل ${code}`, name_en: `Asset ${code}`, grp: 'computers', cost_cents: cost, acquired_on: '2026-01-01',
    account_code: '120201', accumulated_code: '120502', expense_code: '530404',
  });
  const pc = await add('PC-1', 1200000);
  const apc = await add('APC-1', 2400000);
  const run = await A.postDepreciation(db, company, '2026-01', 'owner');
  assert.equal(run.assets, 2, 'both computers are charged');
  const line = await db.prepare(`SELECT l.description FROM v_journal_lines l WHERE l.entry_id = ? AND l.account_code = '120502' ORDER BY l.id LIMIT 1`).get(run.entry_id);
  assert.match(String(line.description), /— (A?PC-1)$/, 'the marker the reader looks for is not on the line');
  const pcAcc = await A.accumulatedFor(db, company, await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(pc.id));
  const apcAcc = await A.accumulatedFor(db, company, await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(apc.id));
  // One month of 50% a year: 1/24 of cost. A zero here means the ledger holds the charge and the
  // reader cannot find it, which is the whole failure this file exists to catch.
  assert.equal(pcAcc, 50000, `PC-1 accumulated ${pcAcc} on ${db.driver}`);
  assert.equal(apcAcc, 100000, `APC-1 accumulated ${apcAcc} on ${db.driver}`);
});
