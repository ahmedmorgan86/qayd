// Opening stock from a sheet: each row is a posted entry - the quantity at its cost, against
// inventory and opening equity - filed under the item, the branch and the day.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-opening-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { writeXlsx } = await import('../src/xlsx.js');
const { ENTITIES, commitImport, previewImport, exportRows } = await import('../src/import.js');
const { setTenant } = await import('../src/db.js');
const INV = await import('../src/inventory.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read the way the platform owner's list reads them: the seed asks
// for the same grant when it looks for an empty installation.
const [A, B] = await allCompanyIds(db);
await setTenant(db, A);
// Only a stocked item can carry stock: a service has no shelf to put it on.
const items = await db.prepare('SELECT code FROM v_items WHERE track_stock ORDER BY code LIMIT 3').all();
const branch = (await db.prepare('SELECT code FROM v_branches ORDER BY id LIMIT 1').all())[0];

// A stocked item of the test's own, so the rows that must fail are checked against a shelf nothing
// else has touched.
await L.createItem(db, A, { code: 'OPEN-9', name_ar: 'صنف للاختبار', name_en: 'Test item', unit: 'EA',
  tax_code: 'VAT14', unit_price_cents: 0, unit_cost_cents: 0, account_code: ACCOUNTS.sales, track_stock: true }, 'owner');

function fileFor(rows) {
  const header = ENTITIES['opening-stock'].columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES['opening-stock'].columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const onHand = async (companyId, code) => {
  await setTenant(db, companyId);
  const item = await db.prepare('SELECT id FROM v_items WHERE code = ?').get(code);
  if (!item) return 0;
  const rows = await INV.stockOnHand(db, companyId, { itemId: item.id });
  return rows.reduce((s, r) => s + Number(r.quantity_milli), 0) / 1000;
};

test('two items come in as one posted entry each, against inventory and opening equity', async () => {
  const before = await onHand(A, items[0].code);
  const result = await commitImport(db, A, 'opening-stock', fileFor([
    { item_code: items[0].code, branch: branch.code, moved_on: '01/01/2026', qty: '10', cost: '125.50', note: 'جرد أول المدة' },
    { item_code: items[1].code, branch: branch.code, moved_on: '01/01/2026', qty: '4', cost: '300', note: 'جرد أول المدة' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.equal(result.summary.inserted, 2);
  assert.equal(await onHand(A, items[0].code), before + 10);

  await setTenant(db, A);
  const moves = await db.prepare(`SELECT m.quantity_milli, m.unit_cost_cents, m.value_cents, m.journal_entry_id
      FROM stock_movements m JOIN items i ON i.id = m.item_id
      WHERE m.company_id = ? AND i.code = ? AND m.ref_type = 'opening' AND m.moved_on = '2026-01-01'`)
    .all(A, items[0].code);
  assert.equal(moves.length, 1);
  assert.equal(Number(moves[0].quantity_milli), 10000);
  assert.equal(Number(moves[0].value_cents), 125500, '10 at 125.50 is 1,255.00 pounds');
  assert.ok(moves[0].journal_entry_id, 'the movement carries the entry it posted');

  const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ? ORDER BY line_no')
    .all(moves[0].journal_entry_id);
  const debit = lines.find((l) => Number(l.debit_cents) > 0);
  const credit = lines.find((l) => Number(l.credit_cents) > 0);
  assert.equal(Number(debit.debit_cents), 125500);
  assert.equal(Number(credit.credit_cents), 125500);
});

test('the same sheet uploaded twice does not double what the shelf holds', async () => {
  const sheet = fileFor([
    { item_code: items[0].code, branch: branch.code, moved_on: '01/01/2026', qty: '10', cost: '125.50', note: 'جرد أول المدة' },
  ]);
  const before = await onHand(A, items[0].code);
  const again = await commitImport(db, A, 'opening-stock', sheet);
  assert.equal(again.summary.errors, 0);
  assert.equal(again.summary.skipped, 1, 'the row is recognised and skipped');
  assert.equal(await onHand(A, items[0].code), before, 'the quantity did not move');
});

test('an item that is not in the books, a zero quantity and a fake date are each marked', async () => {
  const result = await commitImport(db, A, 'opening-stock', fileFor([
    { item_code: 'NOPE-1', branch: branch.code, moved_on: '01/01/2026', qty: '5', cost: '10' },
    { item_code: 'OPEN-9', branch: branch.code, moved_on: '01/01/2026', qty: '0', cost: '10' },
    { item_code: 'OPEN-9', branch: branch.code, moved_on: '31/02/2026', qty: '5', cost: '10' },
    { item_code: 'OPEN-9', branch: 'NOPE', moved_on: '01/01/2026', qty: '5', cost: '10' },
  ]));
  assert.equal(result.summary.errors, 4);
  assert.match(result.rows[0].errors[0].message, /الصنف مش موجود/);
  assert.match(result.rows[1].errors[0].message, /الكمية/);
  assert.match(result.rows[2].errors[0].message, /تاريخ/);
  assert.match(result.rows[3].errors[0].message, /الفرع مش موجود/);
  assert.equal(await onHand(A, 'OPEN-9'), 0, 'nothing was written');
});

test('a row that repeats an earlier one but is wrong itself says what is wrong', async () => {
  const result = await commitImport(db, A, 'opening-stock', fileFor([
    { item_code: items[0].code, branch: branch.code, moved_on: '01/01/2026', qty: '10', cost: '125.50' },
    { item_code: items[0].code, branch: branch.code, moved_on: '01/01/2026', qty: '0', cost: '125.50' },
  ]));
  // The sheet has an error in it, so nothing is written and the summary counters describe the books
  // (nothing). What the preview says about each row is the answer here.
  assert.equal(result.summary.errors, 1);
  assert.equal(result.rows[0].action, 'skip', 'the good row is the duplicate that gets skipped');
  assert.match(result.rows[1].errors[0].message, /الكمية/, 'the zero quantity is named, not the duplicate');
});

test('a preview writes no entry and moves no stock', async () => {
  await setTenant(db, A);
  const entriesBefore = Number((await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(A)).n);
  const preview = await previewImport(db, A, 'opening-stock', fileFor([
    { item_code: 'OPEN-9', branch: branch.code, moved_on: '01/02/2026', qty: '7', cost: '20' },
  ]));
  assert.equal(preview.summary.errors, 0);
  assert.equal(preview.summary.inserted, 0);
  await setTenant(db, A);
  const entriesAfter = Number((await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(A)).n);
  assert.equal(entriesAfter, entriesBefore, 'no entry was posted');
  assert.equal(await onHand(A, 'OPEN-9'), 0);
});

test('another company sees none of this stock and starts from zero', async () => {
  await setTenant(db, B);
  const bBranch = (await db.prepare('SELECT code FROM v_branches ORDER BY id LIMIT 1').all())[0];
  // Company B starts with no stocked item of its own, which is the point: it gets one and its own
  // opening stock, and none of company A's numbers appear.
  const bItem = { code: 'B-OPEN-1' };
  await L.createItem(db, B, { code: bItem.code, name_ar: 'صنف الشركة التانية', name_en: 'B item', unit: 'EA',
    tax_code: 'VAT14', unit_price_cents: 0, unit_cost_cents: 0, account_code: ACCOUNTS.sales, track_stock: true }, 'owner');
  assert.ok(bBranch, 'company B has its own branch');
  const result = await commitImport(db, B, 'opening-stock', fileFor([
    { item_code: bItem.code, branch: bBranch.code, moved_on: '01/01/2026', qty: '3', cost: '50' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.equal(await onHand(B, bItem.code), 3);
});

test('what the page holds downloads as the same sheet it accepts', async () => {
  const rows = await exportRows(db, A, 'opening-stock');
  assert.ok(rows.length > 1);
  const itemAt = rows[0].findIndex((h) => h.includes('كود الصنف'));
  const qtyAt = rows[0].findIndex((h) => h.includes('الكمية'));
  const costAt = rows[0].findIndex((h) => h.includes('تكلفة الوحدة'));
  const mine = rows.filter((r) => r[itemAt] === items[0].code);
  assert.ok(mine.length, 'the opening row is in the download');
  const row = mine.find((r) => Number(r[qtyAt]) === 10 && Number(r[costAt]) === 125.5);
  assert.ok(row, `the 10 at 125.50 row is there: ${JSON.stringify(mine.map((r) => [r[qtyAt], r[costAt]]))}`);
});
