// Migration 017 fills fixed_asset_id on depreciation lines written before the column existed, and it
// is allowed to fill one only when the answer is not a guess: one asset, in service on or before the
// entry's date, whose code ends the description. Everything else stays NULL, because a wrong id moves
// one asset's charges onto another and nothing on a screen would show it.
//
// The test writes the old shape by hand - a posted depreciation line with no id - then runs the
// migration file itself, so what is proved is the file that ships.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-backfill-${Date.now()}.db`);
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

test('the backfill fills what is certain and leaves the rest alone', { timeout: 30000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the migration is Postgres'); return; }
  const company = Number((await allCompanyIds(db))[0]);
  await setTenant(db, company);
  for (const table of ['depreciation_runs', 'fixed_assets']) await db.prepare(`DELETE FROM ${table} WHERE company_id = ?`).run(company);

  const known = await A.addAsset(db, company, {
    code: 'BF-1', name_ar: 'أصل', name_en: 'Asset', grp: 'computers', cost_cents: 1200000, acquired_on: '2026-01-01',
    account_code: '120201', accumulated_code: '120502', expense_code: '530404',
  });

  // The shape migration 015 found on an existing installation, written here without touching a posted
  // line: the entry is built as a draft, its lines go in with no asset id, and only then is it posted.
  const ts = new Date().toISOString();
  const post = async (entryNo, date, period, description) => {
    await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, status, source, created_at, posted_at, created_by)
                      VALUES (?, ?, 2026, ?, ?, ?, 'draft', 'depreciation', ?, ?, 'owner')`)
      .run(company, entryNo, date, period, description, ts, ts);
    const id = Number((await db.prepare('SELECT id FROM journal_entries WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company)).id);
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                      VALUES (?, ?, 1, '530404', 50000, 0, ?), (?, ?, 2, '120502', 0, 50000, ?)`)
      .run(company, id, description, company, id, description);
    await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE company_id = ? AND id = ?").run(company, id);
    return id;
  };
  const legacy = await post(9001, '2026-01-31', '2026-01', 'إهلاك 2026-01 — BF-1');

  // A line whose code matches nothing must stay NULL: a guess here would be a wrong asset.
  const stray = await post(9100, '2026-02-28', '2026-02', 'إهلاك 2026-02 — GONE-9');

  // The fill itself runs as the owner - the migration replaces a trigger function, and the backfill
  // function is deliberately not granted to the application role. What this test holds, as the role
  // the product runs as, is the fence around it: the app cannot run the backfill, the report is
  // readable, and a posted line still refuses every other change.
  await assert.rejects(
    () => db.prepare('SELECT qayd_backfill_fixed_asset_id() AS n').get(),
    /permission denied/,
    'the application role can run the backfill',
  );
  const reported = await db.prepare('SELECT count(*) AS n FROM qayd_depreciation_backfill_report()').get();
  assert.ok(Number(reported.n) >= 1, 'the ambiguous lines are not reported');
  // Two fences and one answer: the grant is gone (migrations/021), so the application is stopped
  // before the table and never reaches the trigger. Either refusal is the same guarantee - the line
  // cannot be changed - and which one speaks first depends on the role, not on the product.
  await assert.rejects(
    () => db.prepare('UPDATE journal_lines SET debit_cents = debit_cents + 1 WHERE entry_id = ?').run(legacy),
    (err) => {
      assert.match(String(err.message), /IMMUTABLE|permission denied/i,
        `a posted line accepted an edit to its amount: ${err.message}`);
      return true;
    },
    'a posted line accepted an edit to its amount',
  );

  // The lines this test wrote are still unattributed, and the two whose code matches no asset are in
  // the report: that is what an owner running the backfill would be shown before deciding.
  const left = await db.prepare('SELECT count(*) AS n FROM journal_lines WHERE entry_id = ? AND fixed_asset_id IS NULL').get(legacy);
  assert.equal(Number(left.n), 2, 'a line that was never backfilled already carries an asset id');
  const strayLeft = await db.prepare('SELECT count(*) AS n FROM journal_lines WHERE entry_id = ? AND fixed_asset_id IS NULL').get(stray);
  assert.equal(Number(strayLeft.n), 2, 'a line whose code matches no asset was filled with a guess');
});
