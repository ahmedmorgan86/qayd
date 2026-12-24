// Bills of materials from a sheet: the rows that name the same finished item are its components,
// and they replace that item's bill as a whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-import-bom-${Date.now()}.db`);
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
const L = await import('../src/ledger.js');
const MF = await import('../src/manufacturing.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

// The seed's two companies, read the way the platform owner's list reads them: the seed asks
// for the same grant when it looks for an empty installation.
const [A, B] = await allCompanyIds(db);

// Three stocked items of the test's own: one finished thing and two parts.
const mk = async (companyId, code, name) => {
  await setTenant(db, companyId);
  await L.createItem(db, companyId, { code, name_ar: name, name_en: code, unit: 'EA', tax_code: 'VAT14',
    unit_price_cents: 0, unit_cost_cents: 100, account_code: ACCOUNTS.sales, track_stock: true }, 'owner');
};
await mk(A, 'BOM-FIN', 'منتج نهائي');
await mk(A, 'BOM-P1', 'مكوّن أول');
await mk(A, 'BOM-P2', 'مكوّن تاني');

function fileFor(rows) {
  const header = ENTITIES.bom.columns.map((c) => c.ar);
  return writeXlsx([header, ...rows.map((r) => ENTITIES.bom.columns.map((c) => (r[c.key] == null ? '' : r[c.key])))]);
}
const bomOf = async (companyId, code) => {
  await setTenant(db, companyId);
  const item = await db.prepare('SELECT id FROM v_items WHERE code = ?').get(code);
  if (!item) return [];
  const lines = await MF.getBom(db, companyId, item.id);
  return lines.map((l) => `${l.component_code}x${Number(l.quantity_milli) / 1000}`).sort();
};

test('two rows for one finished item make one bill of two components', async () => {
  const result = await commitImport(db, A, 'bom', fileFor([
    { finished: 'BOM-FIN', component: 'BOM-P1', qty: '2' },
    { finished: 'BOM-FIN', component: 'BOM-P2', qty: '0.5' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.deepEqual(await bomOf(A, 'BOM-FIN'), ['BOM-P1x2', 'BOM-P2x0.5']);
});

test('uploading the item again replaces its bill, it does not add to it', async () => {
  const result = await commitImport(db, A, 'bom', fileFor([
    { finished: 'BOM-FIN', component: 'BOM-P1', qty: '3' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.deepEqual(await bomOf(A, 'BOM-FIN'), ['BOM-P1x3'], 'the sheet is the whole bill');
});

test('a component that is not an item, a self-made item and a zero quantity are each marked', async () => {
  const result = await commitImport(db, A, 'bom', fileFor([
    { finished: 'BOM-FIN', component: 'NOPE-9', qty: '1' },
    { finished: 'BOM-FIN', component: 'BOM-FIN', qty: '1' },
    { finished: 'BOM-FIN', component: 'BOM-P2', qty: '0' },
  ]));
  assert.equal(result.summary.errors, 3);
  assert.match(result.rows[0].errors[0].message, /الصنف مش موجود/);
  assert.match(result.rows[1].errors[0].message, /ما يتكونش من نفسه/);
  assert.match(result.rows[2].errors[0].message, /الكمية/);
  assert.deepEqual(await bomOf(A, 'BOM-FIN'), ['BOM-P1x3'], 'nothing was written');
});

test('the same component twice in one bill is marked, naming the line it repeats', async () => {
  const result = await commitImport(db, A, 'bom', fileFor([
    { finished: 'BOM-FIN', component: 'BOM-P2', qty: '1' },
    { finished: 'BOM-FIN', component: 'BOM-P2', qty: '2' },
  ]));
  assert.equal(result.summary.errors, 1);
  assert.match(result.rows[1].errors[0].message, /مكرر/);
});

test('a preview writes no bill', async () => {
  const before = await bomOf(A, 'BOM-FIN');
  const preview = await previewImport(db, A, 'bom', fileFor([
    { finished: 'BOM-FIN', component: 'BOM-P2', qty: '7' },
  ]));
  assert.equal(preview.summary.errors, 0);
  assert.equal(preview.summary.inserted, 0);
  assert.deepEqual(await bomOf(A, 'BOM-FIN'), before);
});

test('another company sees none of these bills', async () => {
  await mk(B, 'BOM-FIN', 'منتج الشركة التانية');
  await mk(B, 'BOM-P1', 'مكوّن الشركة التانية');
  assert.deepEqual(await bomOf(B, 'BOM-FIN'), [], 'company B starts with no bill');
  const result = await commitImport(db, B, 'bom', fileFor([
    { finished: 'BOM-FIN', component: 'BOM-P1', qty: '9' },
  ]));
  assert.equal(result.summary.errors, 0, JSON.stringify(result.rows.map((r) => r.errors)));
  assert.deepEqual(await bomOf(B, 'BOM-FIN'), ['BOM-P1x9']);
  assert.deepEqual(await bomOf(A, 'BOM-FIN'), ['BOM-P1x3'], 'company A\'s bill did not move');
});

test('what the page holds downloads as the same sheet it accepts', async () => {
  const rows = await exportRows(db, A, 'bom');
  assert.ok(rows.length > 1);
  const finAt = rows[0].findIndex((h) => h.includes('كود الصنف النهائي'));
  const compAt = rows[0].findIndex((h) => h.includes('كود المكوّن'));
  const qtyAt = rows[0].findIndex((h) => h.includes('الكمية لكل وحدة'));
  const row = rows.find((r) => r[finAt] === 'BOM-FIN');
  assert.ok(row, 'the bill is in the download');
  assert.equal(row[compAt], 'BOM-P1');
  assert.equal(Number(row[qtyAt]), 3);
});
