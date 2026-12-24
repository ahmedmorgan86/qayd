// A purchase invoice used to post its lines to the sales account, so stock never rose and revenue
// fell by what was bought. The line now carries the account it belongs to, and the item's cost is
// a moving average of what was actually paid.
import test from 'node:test';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-purch-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });

const L = await import('../src/ledger.js');
const { setTenant, flag } = await import('../src/db.js');
import { allCompanyIds } from './support/tenant.js';
const A = (await allCompanyIds(db))[0];
await setTenant(db, A);
const supplier = await db.prepare("SELECT id FROM partners WHERE company_id = ? AND kind = 'supplier' LIMIT 1").get(A);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? LIMIT 1').get(A);

async function buy(qtyMilli, priceCents) {
  await setTenant(db, A);
  const item = await db.prepare(`INSERT INTO items (company_id, code, name_ar, name_en, unit, tax_code_id, account_code, unit_price_cents, unit_cost_cents, track_stock)
      VALUES (?, ?, ?, ?, 'EA', ?, ?, 0, 0, ?)`).run(A, `IT-${Math.random().toString(36).slice(2, 8)}`, 'صنف شراء', 'Purchase item', tax.id, ACCOUNTS.sales, flag(db, 1));
  const itemId = Number(item.lastInsertRowid);
  const doc = await L.createDocument(db, A, {
    doc_type: 'purchase_invoice', partner_id: supplier.id, issue_datetime: '2026-12-10T09:00:00.000Z',
    lines: [{ item_id: itemId, quantity_milli: qtyMilli, unit_price_cents: priceCents, tax_code_id: tax.id, description: 'شراء' }],
  }, 'test');
  await L.issueDocument(db, A, doc, 'test');
  return { itemId, doc };
}

test('a purchase line posts to inventory, not to sales', async () => {
  const { doc } = await buy(10000, 5000);
  const lines = await db.prepare(`SELECT l.account_code, l.debit_cents FROM journal_lines l
      JOIN journal_entries e ON e.id = l.entry_id AND e.company_id = l.company_id
      WHERE l.company_id = ? AND e.source_id = ? ORDER BY l.line_no`).all(A, doc);
  const codes = lines.map((l) => String(l.account_code));
  assert.ok(codes.includes(ACCOUNTS.inventory), `the entry debits inventory, got ${codes.join(',')}`);
  assert.ok(!codes.includes(ACCOUNTS.sales), 'no line posts to the sales account');
});

test('the item cost becomes a moving average of what was paid', async () => {
  const { itemId } = await buy(10000, 5000); // 10 units at 50.00
  let item = await db.prepare('SELECT unit_cost_cents FROM items WHERE id = ?').get(itemId);
  assert.equal(item.unit_cost_cents, 5000);
  const doc2 = await L.createDocument(db, A, {
    doc_type: 'purchase_invoice', partner_id: supplier.id, issue_datetime: '2026-12-11T09:00:00.000Z',
    lines: [{ item_id: itemId, quantity_milli: 10000, unit_price_cents: 7000, tax_code_id: tax.id, description: 'شراء تاني' }],
  }, 'test');
  await L.issueDocument(db, A, doc2, 'test');
  item = await db.prepare('SELECT unit_cost_cents FROM items WHERE id = ?').get(itemId);
  assert.equal(item.unit_cost_cents, 6000, '10 at 50 and 10 at 70 average to 60');
});

test('a line cannot name a header account', async () => {
  const customer = await db.prepare("SELECT id FROM partners WHERE company_id = ? AND kind = 'customer' LIMIT 1").get(A);
  await assert.rejects(
    () => L.createDocument(db, A, {
      doc_type: 'invoice', partner_id: customer.id,
      lines: [{ quantity_milli: 1000, unit_price_cents: 100, tax_code_id: tax.id, account_code: '1103' }],
    }, 'test'),
    /تجميعي|header/,
  );
});

test('a credit note cannot return more units than the invoice had', async () => {
  const customer = await db.prepare("SELECT id FROM partners WHERE company_id = ? AND kind = 'customer' LIMIT 1").get(A);
  const item = await db.prepare(`INSERT INTO items (company_id, code, name_ar, name_en, unit, tax_code_id, account_code, unit_price_cents, unit_cost_cents, track_stock)
      VALUES (?, 'CN-1', 'صنف إشعار', 'Credit item', 'EA', ?, ?, 1000, 500, ?)`).run(A, tax.id, ACCOUNTS.sales, flag(db, 0));
  const itemId = Number(item.lastInsertRowid);
  const sale = await L.createDocument(db, A, {
    doc_type: 'invoice', partner_id: customer.id, issue_datetime: '2026-12-12T09:00:00.000Z',
    lines: [{ item_id: itemId, quantity_milli: 1000, unit_price_cents: 1000, tax_code_id: tax.id, description: 'بيع' }],
  }, 'test');
  await L.issueDocument(db, A, sale, 'test');

  await assert.rejects(() => L.createDocument(db, A, {
    doc_type: 'credit_note', partner_id: customer.id, reference_document_id: sale,
    issue_datetime: '2026-12-13T09:00:00.000Z',
    lines: [{ item_id: itemId, quantity_milli: 10000, unit_price_cents: 100, tax_code_id: tax.id, description: 'بيع' }],
  }, "test"), /credit_/);

  const ok = await L.createDocument(db, A, {
    doc_type: 'credit_note', partner_id: customer.id, reference_document_id: sale,
    issue_datetime: '2026-12-13T09:00:00.000Z',
    lines: [{ item_id: itemId, quantity_milli: 1000, unit_price_cents: 1000, tax_code_id: tax.id, description: 'بيع' }],
  }, 'test');
  await L.issueDocument(db, A, ok, 'test');
  await assert.rejects(() => L.createDocument(db, A, {
    doc_type: 'credit_note', partner_id: customer.id, reference_document_id: sale,
    issue_datetime: '2026-12-14T09:00:00.000Z',
    lines: [{ item_id: itemId, quantity_milli: 1000, unit_price_cents: 1000, tax_code_id: tax.id, description: 'بيع' }],
  }, "test"), /credit_/);
});
