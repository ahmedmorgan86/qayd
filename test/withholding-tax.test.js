// Withholding tax (خصم وإضافة) on a service purchase: the supplier is paid the invoice less what the
// law says to keep back, the withheld part sits in 110802 until the monthly 41, and the report can
// read it per supplier.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { allCompanyIds } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-withholding-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const A = (await allCompanyIds(db))[0];
await setTenant(db, A);
let supplier = await db.prepare("SELECT id FROM v_partners WHERE kind = 'supplier' LIMIT 1").get();
if (!supplier) {
  const made = await L.createPartner(db, A, { kind: 'supplier', name_ar: 'مورد الخصم', rin: '123456789' }, 'owner');
  supplier = { id: Number(made && made.id ? made.id : made) };
}
await db.prepare("UPDATE partners SET rin = COALESCE(rin, '123456789') WHERE id = ?").run(supplier.id);
const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(A);
const PERIOD = '2027-08';

test('a purchase invoice withholds part of the invoice and pays the supplier the rest', async () => {
  const id = await L.createDocument(db, A, {
    doc_type: 'purchase_invoice', partner_id: supplier.id, issue_datetime: `${PERIOD}-04T10:00:00`,
    withheld_cents: 30000, // 300.00 kept back out of 1,000 + VAT
    lines: [{ description: 'خدمة استشارية', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id, account_code: ACCOUNTS.bankCharges }],
  }, 'owner');
  const issued = await L.issueDocument(db, A, id, 'owner');
  const doc = await db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  assert.equal(Number(doc.withheld_cents), 30000, 'the amount is on the document');

  const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ?').all(issued.journal_entry_id);
  const debit = lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const credit = lines.reduce((s, l) => s + Number(l.credit_cents), 0);
  assert.equal(debit, credit, 'the entry balances');
  const payable = lines.find((l) => l.account_code === ACCOUNTS.payable);
  assert.equal(Number(payable.credit_cents), Number(doc.total_cents) - 30000, 'the supplier is owed the invoice less the withheld part');
  const held = lines.find((l) => l.account_code === ACCOUNTS.withholdingTax);
  assert.equal(Number(held.credit_cents), 30000, 'the withheld amount sits in 110802');
  const inputVat = lines.find((l) => l.account_code === ACCOUNTS.vatInput);
  assert.equal(Number(inputVat.debit_cents), Number(doc.tax_cents), 'the input VAT is untouched by the withholding');
});

test('withholding more than the invoice, or on a sale, is refused', async () => {
  await assert.rejects(() => L.createDocument(db, A, {
    doc_type: 'purchase_invoice', partner_id: supplier.id, issue_datetime: `${PERIOD}-05T10:00:00`,
    withheld_cents: 99999999,
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: tax.id, account_code: ACCOUNTS.bankCharges }],
  }, 'owner'), /bad_withheld/);

  const customer = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const saleId = await L.createDocument(db, A, {
    doc_type: 'invoice', partner_id: customer.id, issue_datetime: `${PERIOD}-06T10:00:00`,
    withheld_cents: 5000,
    lines: [{ description: 'بيع', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: tax.id, account_code: ACCOUNTS.sales }],
  }, 'owner');
  const sale = await db.prepare('SELECT withheld_cents FROM documents WHERE id = ?').get(saleId);
  assert.equal(Number(sale.withheld_cents), 0, 'a sale carries no withholding');
});

test('the report reads what was withheld, per supplier, and the account agrees', async () => {
  const report = await L.vatReport(db, A, PERIOD);
  assert.ok(report.withheld > 0, 'the period has withholding');
  assert.equal(report.withheld, 30000);
  const row = report.withheldByPartner.find((r) => Number(r.amount_cents) === 30000);
  assert.ok(row, 'the supplier is named in the breakdown');
  assert.ok(row.rin, 'with the tax number the 41 asks for');

  const account = await db.prepare(`SELECT COALESCE(SUM(l.credit_cents - l.debit_cents), 0) AS n
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
      WHERE e.period = ? AND l.account_code = ?`).get(PERIOD, ACCOUNTS.withholdingTax);
  assert.equal(Number(account.n), report.withheld, '110802 carries exactly what the report says');
});
