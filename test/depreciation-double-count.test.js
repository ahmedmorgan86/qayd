// A charge counted twice is a wrong declining base, and a wrong base under-charges an asset for the
// rest of its life with nothing on any screen to show it.
//
// The reader sums two things: lines that carry the asset id, and lines an accountant linked by
// answering "this belongs to that asset". A line can end up in both - the answer comes first, the line
// keeps a NULL id, and the backfill then fills the id in because it never knew about the answers table
// (017 was written before 020 created it). The two sums then added the same 50,000 twice: measured on
// 22 Dec, 100,000 where the books hold 50,000.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-double-${process.pid}-${Date.now()}.db`);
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

test('a line that carries the asset id and was also answered is counted once', { timeout: 30000 }, async () => {
  const asset = await A.addAsset(db, company, {
    code: 'DC-1', name_ar: 'أصل مزدوج', name_en: 'Double asset', grp: 'computers',
    cost_cents: 1200000, acquired_on: '2026-01-01',
    account_code: '120201', accumulated_code: '120502', expense_code: '530404',
  });
  await setTenant(db, company);
  const ts = new Date().toISOString();
  await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, status, source, created_at, posted_at, created_by)
                    VALUES (?, ?, ?, ?, ?, ?, 'draft', 'depreciation', ?, ?, 'owner')`)
    .run(company, 9500, 2026, '2026-01-31', '2026-01', 'إهلاك 2026-01', ts, ts);
  const entry = Number((await db.prepare('SELECT id FROM journal_entries WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company)).id);
  // Both lines name the asset, the way postDepreciation writes them.
  const values = ['(?, ?, 1, ?, ?, 0, ?, ?)', '(?, ?, 2, ?, 0, ?, ?, ?)'].join(', ');
  const args = [
    company, entry, '530404', 50000, 'إهلاك 2026-01 — DC-1', asset.id,
    company, entry, '120502', 50000, 'إهلاك 2026-01 — DC-1', asset.id,
  ];
  await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description, fixed_asset_id)
                    VALUES ${values}`).run(...args);
  await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE company_id = ? AND id = ?").run(company, entry);
  // And an accountant had answered the same charge before the id was filled in. This is the state the
  // backfill creates when it runs on a database that already has answers.
  const debitLine = Number((await db.prepare('SELECT id FROM journal_lines WHERE company_id = ? AND entry_id = ? AND debit_cents > 0').get(company, entry)).id);
  await db.prepare(`INSERT INTO depreciation_line_answers (company_id, line_id, kind, asset_id, reason, answered_by, answered_at)
                    VALUES (?, ?, 'link', ?, NULL, 'owner', ?)`).run(company, debitLine, asset.id, ts);

  const fresh = await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(asset.id);
  const acc = await A.accumulatedFor(db, company, fresh);
  assert.equal(acc, 50000, `the same charge was counted twice (${db.driver}): ${acc}`);
});
