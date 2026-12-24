// A code is not an identity. An asset that is disposed of and replaced by another with the same code
// must not inherit the old one's depreciation: the reader used to match on the code at the end of the
// description, so the new asset's declining base started below its cost and it was under-charged for
// the rest of its life. The line now names the asset, and the register reads that.
//
// The fallback matters as much as the fix: a company whose history was written before the column
// existed has no ids on its lines, and it must keep reading the number it read yesterday rather than
// dropping to zero and charging the asset twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-assets-inherit-${Date.now()}.db`);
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

const company = Number((await allCompanyIds(db))[0]);
await setTenant(db, company);
for (const t of ['depreciation_runs', 'fixed_assets']) await db.prepare(`DELETE FROM ${t} WHERE company_id = ?`).run(company);
const add = (code, cost) => A.addAsset(db, company, {
  code, name_ar: `أصل ${code}`, name_en: `Asset ${code}`, grp: 'computers', cost_cents: cost, acquired_on: '2026-01-01',
  account_code: '120201', accumulated_code: '120502', expense_code: '530404',
});

test('an asset keeps its own history when its code changes', { timeout: 30000 }, async () => {
  const asset = await add('PC-9', 1200000);
  await A.postDepreciation(db, company, '2026-01', 'owner');
  const first = await A.accumulatedFor(db, company, await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(asset.id));
  assert.equal(first, 50000, `the asset did not get its own month (${db.driver})`);

  // The code is corrected - a typo, or a numbering the company changed. The charge already posted is
  // this asset's, and the reader must still find it: matching on the code at the end of the
  // description made the asset's own history disappear the moment its code changed, so its declining
  // base went back to cost and it was charged the full first month again.
  await db.prepare('UPDATE fixed_assets SET code = ? WHERE company_id = ? AND id = ?').run('PC-9B', company, asset.id);
  const after = await A.accumulatedFor(db, company, await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(asset.id));
  assert.equal(after, 50000, `the asset lost its history when its code changed (${db.driver})`);
});

test('a line written before the column existed still reads through the marker', { timeout: 30000 }, async () => {
  // Exactly the shape of an old database: a posted depreciation line with no asset id.
  const legacy = await add('LEG-1', 2400000);
  await setTenant(db, company);
  const ts = new Date().toISOString();
  await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, status, source, created_at, posted_at, created_by)
                    VALUES (?, ?, ?, ?, ?, ?, 'draft', 'depreciation', ?, ?, 'owner')`)
    .run(company, 9001, 2026, '2026-01-31', '2026-01', 'إهلاك 2026-01', ts, ts);
  const entry = Number((await db.prepare('SELECT id FROM journal_entries WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company)).id);
  const rows = [
    { account_code: '530404', debit_cents: 100000, credit_cents: 0 },
    { account_code: '120502', debit_cents: 0, credit_cents: 100000 },
  ];
  // Both lines in one statement: the balance fence is deferred, and a line that arrives without its
  // other half is an unbalanced entry for as long as the gap lasts.
  const values = rows.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
  const args = rows.flatMap((r, i) => [company, entry, i + 1, r.account_code, r.debit_cents, r.credit_cents, 'إهلاك 2026-01 — LEG-1']);
  await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description) VALUES ${values}`).run(...args);
  // Posted only after its lines exist: a posted entry takes no new lines, which is the fence working.
  await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE company_id = ? AND id = ?").run(company, entry);
  const acc = await A.accumulatedFor(db, company, await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(legacy.id));
  assert.equal(acc, 100000, `an old line with no asset id is no longer read (${db.driver})`);
});

test('a charge from before the asset existed is not the asset\'s', { timeout: 30000 }, async () => {
  // A line written for an asset that was deleted, still with no id (the backfill leaves it alone), and
  // a new asset created later with the same code. The charge belongs to a life that ended before this
  // asset began, so it must not count: measured on 21 Dec, a 2,400,000 asset read 50,000 of someone
  // else's depreciation and its month came out 97,917 instead of 100,000.
  const old = await A.addAsset(db, company, {
    code: 'OLD-9', name_ar: 'أصل', name_en: 'Asset', grp: 'computers', cost_cents: 1200000, acquired_on: '2025-11-01',
    account_code: '120201', accumulated_code: '120502', expense_code: '530404',
  });
  // Its charge, written the way an old database has it: a posted line with no asset id.
  const ts = new Date().toISOString();
  await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, status, source, created_at, posted_at, created_by)
                    VALUES (?, 9200, 2025, '2025-11-30', '2025-11', 'إهلاك', 'draft', 'depreciation', ?, ?, 'owner')`)
    .run(company, ts, ts);
  const entry = Number((await db.prepare('SELECT id FROM journal_entries WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company)).id);
  await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                    VALUES (?, ?, 1, '530404', 50000, 0, ?), (?, ?, 2, '120502', 0, 50000, ?)`)
    .run(company, entry, 'إهلاك 2025-11 — OLD-9', company, entry, 'إهلاك 2025-11 — OLD-9');
  await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE company_id = ? AND id = ?").run(company, entry);
  // The asset is gone; its line stays, with no id, because the backfill only fills what it can prove.
  await db.prepare('DELETE FROM fixed_assets WHERE company_id = ? AND id = ?').run(company, old.id);

  const fresh = await A.addAsset(db, company, {
    code: 'OLD-9', name_ar: 'أصل', name_en: 'Asset', grp: 'computers', cost_cents: 2400000, acquired_on: '2026-06-01',
    account_code: '120201', accumulated_code: '120502', expense_code: '530404',
  });
  const acc = await A.accumulatedFor(db, company, await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(fresh.id));
  assert.equal(acc, 0, `the new asset inherited a charge from before it existed (${db.driver})`);
  const charge = A.monthlyDepreciation(await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(fresh.id), acc);
  assert.equal(charge, 100000, `its month came out ${charge}, not 100,000 (${db.driver})`);
});
