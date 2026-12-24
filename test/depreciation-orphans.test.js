// A depreciation line with no asset on it is left out of the accumulated figure in silence. The report
// function lists them; this is the screen and the two answers: link the line to its asset, or exclude it
// with a reason. A line with no answer keeps asking, and a line answered stops.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-orphans-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const A = await import('../src/assets.js');
const { setTenant } = await import('../src/db.js');
import { allCompanyIds } from './support/tenant.js';
const company = Number((await allCompanyIds(db))[0]);
await setTenant(db, company);

const addAsset = (code, acquired) => A.addAsset(db, company, {
  code, name_ar: `أصل ${code}`, name_en: `Asset ${code}`, grp: 'computers', cost_cents: 1200000,
  acquired_on: acquired, account_code: '120201', accumulated_code: '120502', expense_code: '530404',
}, 'test');

// A posted depreciation line written the way an old database has it: a description ending in a code and
// no asset on the line.
let seq = 9300;
async function orphanLine(code, date, amount = 50000) {
  const ts = new Date().toISOString();
  seq += 1;
  await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, status, source, created_at, posted_at, created_by)
                    VALUES (?, ?, 2026, ?, ?, 'إهلاك', 'draft', 'depreciation', ?, ?, 'owner')`)
    .run(company, seq, date, date.slice(0, 7), ts, ts);
  const entry = Number((await db.prepare('SELECT id FROM journal_entries WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(company)).id);
  await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                    VALUES (?, ?, 1, '530404', ?, 0, ?), (?, ?, 2, '120502', 0, ?, ?)`)
    .run(company, entry, amount, `إهلاك 2026-10 — ${code}`, company, entry, amount, `إهلاك 2026-10 — ${code}`);
  await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE company_id = ? AND id = ?").run(company, entry);
  const line = await db.prepare('SELECT id FROM journal_lines WHERE entry_id = ? ORDER BY id LIMIT 1').get(entry);
  return { entryId: entry, lineId: Number(line.id) };
}

test('a posted charge whose code is not in the register shows up, and linking it takes it off the list', async () => {
  const asset = await addAsset('ORPH-1', '2026-01-01');
  const { lineId } = await orphanLine('GONE-7', '2026-10-31');
  let list = await A.orphanDepreciationLines(db, company);
  const mine = list.find((o) => o.line_id === lineId);
  assert.ok(mine, 'the line with no asset is not on the list');
  assert.equal(mine.code, 'GONE-7', `the screen would show the code as ${mine.code}`);
  assert.equal(mine.entry_date, '2026-10-31');
  assert.equal(mine.amount_cents, 50000);
  assert.equal(mine.candidates.length, 0, 'a code that is not in the register has no candidates');

  // Linking names the asset the charge belongs to. It cannot write the column: a posted journal line is
  // immutable and the trigger refuses the UPDATE, so the answer is a row of its own.
  await A.linkDepreciationLine(db, company, lineId, asset.id, 'accountant');
  const answer = await db.prepare('SELECT kind, asset_id FROM depreciation_line_answers WHERE company_id = ? AND line_id = ?')
    .get(company, lineId);
  assert.equal(answer.kind, 'link');
  assert.equal(Number(answer.asset_id), Number(asset.id), 'the answer does not name the asset');
  // And the money follows the answer: the charge now counts toward that asset's accumulated figure.
  const acc = await A.accumulatedFor(db, company, await db.prepare('SELECT * FROM v_fixed_assets WHERE id = ?').get(asset.id));
  assert.equal(Number(acc), 50000, `the linked charge is not in the asset's accumulated figure (${acc})`);
  list = await A.orphanDepreciationLines(db, company);
  assert.ok(!list.some((o) => o.line_id === lineId), 'a linked line is still on the list of orphans');
  const audited = await db.prepare(`SELECT action, actor FROM audit_log WHERE entity = 'journal_line' AND entity_id = ?`).all(String(lineId));
  assert.ok(audited.some((r) => r.action === 'link_asset' && r.actor === 'accountant'), 'linking left no audit row');
});

test('excluding a line needs a reason, and keeps it off the list for good', async () => {
  const { lineId } = await orphanLine('NONE-3', '2026-11-30');
  // "Excluded" with no reason is the same silence in another place, so the reason is required.
  await assert.rejects(() => A.excludeDepreciationLine(db, company, lineId, '  ', 'owner'),
    (err) => err.code === 'reason_required');
  await A.excludeDepreciationLine(db, company, lineId, 'الأصل اتمسح من السجل', 'owner');
  const list = await A.orphanDepreciationLines(db, company);
  assert.ok(!list.some((o) => o.line_id === lineId), 'an excluded line is still asking');
  const row = await db.prepare('SELECT kind, reason, answered_by FROM depreciation_line_answers WHERE company_id = ? AND line_id = ?')
    .get(company, lineId);
  assert.equal(row.kind, 'exclude');
  assert.equal(row.reason, 'الأصل اتمسح من السجل', 'the reason was not kept');
  assert.equal(row.answered_by, 'owner');
});

test('the assets screen carries the list, and a line whose code is in the register offers it', async () => {
  const asset = await addAsset('HERE-2', '2026-01-01');
  const { lineId } = await orphanLine('HERE-2', '2026-12-31', 70000);
  const orphans = await A.orphanDepreciationLines(db, company);
  const mine = orphans.find((o) => o.line_id === lineId);
  assert.ok(mine, 'the line is not on the list');
  assert.deepEqual(mine.candidates.map((c) => c.id), [Number(asset.id)], 'the register holds the code, so it is a candidate');

  const C = await import('../src/pages-core.js');
  const html = C.assetsBody({ lang: 'ar', assets: [], runs: [], accounts: [], period: '2026-12',
    source: A.ASSET_SOURCE, groups: A.ASSET_GROUPS, orphans });
  assert.match(html, /سطور إهلاك مالها أصل/, 'the screen does not carry the section');
  assert.match(html, new RegExp(`name="line_id" value="${lineId}"`), 'the screen does not name the line in its form');
  assert.match(html, /HERE-2/, 'the screen does not show the code from the description');
  assert.match(html, /action="\/assets\/orphans"/, 'the form does not post to the route that answers it');
  // And the empty state says the thing that matters: nothing is hidden inside the total.
  const clean = C.assetsBody({ lang: 'ar', assets: [], runs: [], accounts: [], period: '2026-12',
    source: A.ASSET_SOURCE, groups: A.ASSET_GROUPS, orphans: [] });
  assert.match(clean, /كل سطر إهلاك مرحّل مربوط بأصل/, 'the empty state does not say the list is empty');
});
