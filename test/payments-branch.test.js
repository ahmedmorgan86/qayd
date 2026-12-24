// A payment did not record which branch the money came into, while the document it pays does. A
// cash report per branch therefore counted every collection in every branch, or counted none.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { allCompanyIds } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-pay-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const db = mod.db;
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
// Row level security: these statements run outside a request, so the tenant is set by hand.
const { setTenant } = await import('../src/db.js');

const company = { id: (await allCompanyIds(db))[0] };
const CID = Number(company.id);
await setTenant(db, CID);
const branch = await db.prepare('SELECT id FROM branches WHERE company_id = ? ORDER BY id LIMIT 1').get(CID);
const partner = await db.prepare('SELECT id FROM partners WHERE company_id = ? AND kind = ? LIMIT 1').get(CID, 'customer');

test('a payment records the branch of the document it pays', async () => {
  const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(CID);
  const id = await L.createDocument(db, CID, {
    doc_type: 'invoice', partner_id: Number(partner.id), branch_id: Number(branch.id),
    issue_datetime: '2026-12-18',
    lines: [{
      description: 'بند', quantity_milli: 1000, unit_price_cents: 10000,
      tax_code_id: tax ? Number(tax.id) : null, account_code: ACCOUNTS.sales,
    }],
  }, 1);
  await L.issueDocument(db, CID, id, 1);
  const pay = await L.recordPayment(db, CID, { document_id: id, method: 'cash', amount_cents: 5000, paid_on: '2026-12-18' }, 1);
  const row = await db.prepare('SELECT branch_id FROM payments WHERE id = ?').get(pay.id);
  assert.equal(Number(row.branch_id), Number(branch.id), 'the payment carries the document branch');
});

test('a payment made before the column existed is filled from its document', async () => {
  // Simulate the old row: a payment with no branch beside a document that has one.
  const doc = await db.prepare('SELECT id, branch_id FROM documents WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(CID);
  const made = await db.prepare(`INSERT INTO payments (company_id, document_id, branch_id, paid_on, method, account_code, amount_cents, created_at)
                                 VALUES (?, ?, NULL, '2026-12-18', 'cash', '1101', 100, ?)`)
    .run(CID, Number(doc.id), new Date().toISOString());
  const id = Number(made.lastInsertRowid);
  // The backfill runs when the database is opened; run the same statement the opener runs.
  await db.prepare(`UPDATE payments SET branch_id = (SELECT d.branch_id FROM documents d WHERE d.id = payments.document_id)
                     WHERE branch_id IS NULL AND id = ?`).run(id);
  const row = await db.prepare('SELECT branch_id FROM payments WHERE id = ?').get(id);
  assert.equal(Number(row.branch_id), Number(doc.branch_id), 'the old row took the branch of its document');
});
