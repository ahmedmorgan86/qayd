// A sheet can carry an item at no cost. That is legal and it is saved, but a shelf full of stock
// worth nothing costs nothing when it is sold and makes the profit read higher than it is. The import
// used to take it in silence: the row said "ready", the file was written, and the only place the
// problem showed up was the stock screen weeks later. Now the import says it, once, on the screen
// where the file was uploaded, and still saves the row.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-warn-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { writeXlsx } = await import('../src/xlsx.js');
const { ENTITIES, commitImport, previewImport } = await import('../src/import.js');
const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const { zeroValueStock } = await import('../src/stock-drift.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

const [A] = await allCompanyIds(db);
await setTenant(db, A);
const branch = (await db.prepare('SELECT code FROM v_branches ORDER BY id LIMIT 1').all())[0];

await L.createItem(db, A, { code: 'WARN-0', name_ar: 'صنف بتكلفة صفر', name_en: 'No cost', unit: 'EA',
  tax_code: 'VAT14', unit_price_cents: 0, unit_cost_cents: 0, account_code: ACCOUNTS.sales, track_stock: true }, 'owner');
await L.createItem(db, A, { code: 'WARN-1', name_ar: 'صنف بتكلفة', name_en: 'With cost', unit: 'EA',
  tax_code: 'VAT14', unit_price_cents: 0, unit_cost_cents: 0, account_code: ACCOUNTS.sales, track_stock: true }, 'owner');

function fileFor(rows) {
  const header = ENTITIES['opening-stock'].columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES['opening-stock'].columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const sheet = () => fileFor([
  { item_code: 'WARN-0', branch: branch.code, moved_on: '01/02/2026', qty: '5', cost: '0', note: 'جرد' },
  { item_code: 'WARN-1', branch: branch.code, moved_on: '01/02/2026', qty: '2', cost: '40', note: 'جرد' },
]);

test('a row at no cost is saved and named on the screen, not refused', { timeout: 60000 }, async () => {
  const preview = await previewImport(db, A, 'opening-stock', sheet());
  assert.equal(preview.summary.errors, 0, JSON.stringify(preview.rows.map((r) => r.errors)));
  assert.equal(preview.summary.ok, 2, 'both rows are ready');
  assert.equal(preview.summary.warnings, 1, 'and one of them carries a warning');
  assert.equal(preview.warnings.length, 1);
  assert.equal(preview.warnings[0].line, 2, 'the warning names the line the reader sees in the sheet');
  assert.match(preview.warnings[0].message, /تكلفة صفر/, 'and says what it is');

  const commit = await commitImport(db, A, 'opening-stock', sheet());
  assert.equal(commit.summary.errors, 0);
  assert.equal(commit.summary.inserted, 2, 'the row was written');
  assert.equal(commit.summary.warnings, 1, 'and the warning is still there after the write');

  // What the warning promised is true: the item holds stock the books value at nothing.
  await setTenant(db, A);
  const flagged = await zeroValueStock(db, A);
  assert.ok(flagged.some((i) => i.code === 'WARN-0'), 'the item it warned about is the one the stock screen names');
  assert.ok(!flagged.some((i) => i.code === 'WARN-1'), 'and the item with a cost is not named');
});

test('a sheet with a cost on every row carries no warning', { timeout: 60000 }, async () => {
  const clean = fileFor([{ item_code: 'WARN-1', branch: branch.code, moved_on: '02/02/2026', qty: '1', cost: '40' }]);
  const preview = await previewImport(db, A, 'opening-stock', clean);
  assert.equal(preview.summary.errors, 0);
  assert.equal(preview.summary.warnings, 0, 'nothing to say about a row that has a cost');
});
