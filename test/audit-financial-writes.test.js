// Every financial write leaves a row in the audit log. Two of them did not: a stock movement posted
// its entry with no row, and a payment moved money in or out with no row. The entry says what the
// books did; the log is where an auditor asks who did it, so a write with no row there is a hole
// between the two records that nothing else fills.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-audit-writes-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const Inv = await import('../src/inventory.js');
const { setTenant, isTrue } = await import('../src/db.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const COMPANY = Number((await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id);
await setTenant(db, COMPANY);
// track_stock is a boolean on Postgres and a 0/1 integer on SQLite, so the row is picked in JavaScript
// rather than with a comparison one engine accepts and the other refuses.
const seeded = (await db.prepare('SELECT * FROM items ORDER BY id').all()).find((i) => isTrue(i.track_stock));

const rowsFor = async (entity, entityId) => db.prepare(`SELECT action, actor, details FROM audit_log
  WHERE company_id = ? AND entity = ? AND entity_id = ? ORDER BY id`).all(COMPANY, entity, String(entityId));

test('a stock movement leaves a row naming who moved the goods and what it was worth', async () => {
  const mv = await Inv.recordMovement(db, COMPANY, {
    item_id: seeded.id, kind: 'in', quantity: 3, unit_cost_cents: 4000, ref_type: 'opening', moved_on: '2026-12-03',
  }, 'storekeeper');
  const rows = await rowsFor('stock_movement', mv.id);
  assert.equal(rows.length, 1, `the movement wrote ${rows.length} audit rows`);
  assert.equal(rows[0].action, 'receive');
  assert.equal(rows[0].actor, 'storekeeper', 'the log does not say who moved the goods');
  const details = typeof rows[0].details === 'string' ? JSON.parse(rows[0].details) : rows[0].details;
  assert.equal(Number(details.value_cents), 12000, 'the row does not carry what the movement was worth');
  assert.equal(Number(details.journal_entry_id), Number(mv.journal_entry_id), 'the row does not point at the entry it posted');
});

test('taking stock out leaves a row too', async () => {
  const mv = await Inv.recordMovement(db, COMPANY, {
    item_id: seeded.id, kind: 'out', quantity: 1, unit_cost_cents: 4000, ref_type: 'adjustment', moved_on: '2026-12-04',
  }, 'storekeeper');
  const rows = await rowsFor('stock_movement', mv.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].action, 'issue');
});

test('a payment leaves a row, and a refused payment leaves none', async () => {
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const branch = (await Inv.listBranches(db, COMPANY)).find((b) => b.code === 'MAIN');
  const docId = await L.createDocument(db, COMPANY, {
    doc_type: 'invoice', partner_id: partner.id, issue_datetime: '2026-12-05', branch_id: branch.id,
    lines: [{ item_id: seeded.id, description: seeded.name_ar, quantity_milli: 1000, unit_price_cents: 100000,
      tax_code_id: seeded.tax_code_id, account_code: ACCOUNTS.sales }],
  }, 'accountant');
  await L.issueDocument(db, COMPANY, docId, 'accountant');
  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(docId);

  const pay = await L.recordPayment(db, COMPANY, {
    document_id: doc.id, amount_cents: 40000, method: 'cash', paid_on: '2026-12-06',
  }, 'cashier');
  const rows = await rowsFor('payment', pay.id);
  assert.equal(rows.length, 1, `the payment wrote ${rows.length} audit rows`);
  assert.equal(rows[0].action, 'pay');
  assert.equal(rows[0].actor, 'cashier', 'the log does not say who took the money');
  const details = typeof rows[0].details === 'string' ? JSON.parse(rows[0].details) : rows[0].details;
  assert.equal(Number(details.amount_cents), 40000);
  assert.equal(Number(details.document_id), Number(doc.id));

  // Overpaying is refused, so the books do not move - and the log must not gain a row for a payment
  // that never happened. A row written before the refusal would be a receipt an auditor cannot find.
  const afterOk = Number((await db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE company_id = ?').get(COMPANY)).n);
  await assert.rejects(() => L.recordPayment(db, COMPANY, {
    document_id: doc.id, amount_cents: 999999, method: 'cash', paid_on: '2026-12-06',
  }, 'cashier'));
  const afterRefusal = Number((await db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE company_id = ?').get(COMPANY)).n);
  assert.equal(afterRefusal, afterOk, 'a refused payment wrote an audit row');
});
