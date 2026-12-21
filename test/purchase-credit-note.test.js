// A supplier's credit note (مرتجع مشتريات): a purchase invoice with the sides swapped. The expense
// or the stock comes back out, the input VAT it carried comes off the VAT report, and what we owe
// the supplier goes down.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-pcn-${Date.now()}.db`);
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

const A = (await db.prepare('SELECT id FROM companies ORDER BY id').all())[0].id;
await setTenant(db, A);
let supplier = await db.prepare("SELECT id FROM v_partners WHERE kind = 'supplier' LIMIT 1").get();
if (!supplier) {
  const made = await L.createPartner(db, A, { kind: 'supplier', name_ar: 'مورد اختبار' }, 'owner');
  supplier = { id: Number(made && made.id ? made.id : made) };
}
const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(A);
const PERIOD = '2027-07';

const purchaseInvoice = async (cents = 100000) => {
  const id = await L.createDocument(db, A, {
    doc_type: 'purchase_invoice', partner_id: supplier.id, issue_datetime: `${PERIOD}-05T10:00:00`,
    lines: [{ description: 'خدمة صيانة', quantity_milli: 1000, unit_price_cents: cents, tax_code_id: tax.id, account_code: ACCOUNTS.bankCharges }],
  }, 'owner');
  await L.issueDocument(db, A, id, 'owner');
  return id;
};

test('a supplier credit note is numbered on its own series and posts the mirror of the purchase', async () => {
  const invoiceId = await purchaseInvoice(100000);
  const invoice = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(invoiceId);
  assert.match(invoice.doc_no, /^PI-/, 'the purchase invoice took a purchase number');

  const id = await L.createDocument(db, A, {
    doc_type: 'purchase_credit_note', partner_id: supplier.id, reference_document_id: invoiceId,
    issue_datetime: `${PERIOD}-20T10:00:00`,
    lines: [{ description: 'خدمة صيانة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner');
  const issued = await L.issueDocument(db, A, id, 'owner');
  assert.match(issued.doc_no, /^PCN-/, 'the credit note has its own series');

  const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ?').all(issued.journal_entry_id);
  const total = lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  assert.equal(total, lines.reduce((s, l) => s + Number(l.credit_cents), 0), 'the entry balances');
  const payable = lines.find((l) => l.account_code === ACCOUNTS.payable);
  assert.equal(Number(payable.debit_cents), Number(invoice.total_cents), 'what we owe the supplier comes down by the whole credit');
  const vat = lines.find((l) => l.account_code === ACCOUNTS.vatInput);
  assert.ok(Number(vat.credit_cents) > 0, 'the input VAT it carried is taken back out');
  assert.equal(Number(vat.credit_cents), Number(invoice.tax_cents));
});

test('a supplier credit note needs a purchase invoice, and it may not exceed what is left', async () => {
  const invoiceId = await purchaseInvoice(50000);
  // Pointing it at a sales invoice is refused.
  const sales = await L.createDocument(db, A, {
    doc_type: 'invoice', partner_id: (await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get()).id,
    issue_datetime: `${PERIOD}-06T10:00:00`,
    lines: [{ description: 'بيع', quantity_milli: 1000, unit_price_cents: 50000, tax_code_id: tax.id, account_code: ACCOUNTS.sales }],
  }, 'owner');
  await assert.rejects(() => L.createDocument(db, A, {
    doc_type: 'purchase_credit_note', partner_id: supplier.id, reference_document_id: sales,
    issue_datetime: `${PERIOD}-21T10:00:00`,
    lines: [{ description: 'بيع', quantity_milli: 1000, unit_price_cents: 50000, tax_code_id: tax.id }],
  }, 'owner'), /no_reference|invoice/, 'a sales invoice cannot be reversed by a supplier credit note');

  // More than was invoiced is refused.
  await assert.rejects(() => L.createDocument(db, A, {
    doc_type: 'purchase_credit_note', partner_id: supplier.id, reference_document_id: invoiceId,
    issue_datetime: `${PERIOD}-21T10:00:00`,
    lines: [{ description: 'خدمة صيانة', quantity_milli: 2000, unit_price_cents: 50000, tax_code_id: tax.id }],
  }, 'owner'), /credit_exceeds|credit_qty|الكمية|quantity/i);
});

test('the VAT report takes the credit note off the input tax, and it ties to the ledger', async () => {
  const report = await L.vatReport(db, A, PERIOD);
  const credits = await db.prepare("SELECT COALESCE(SUM(tax_cents),0) AS t FROM v_documents WHERE company_id = ? AND doc_type = 'purchase_credit_note' AND status = 'issued' AND substr(issue_datetime, 1, 7) = ?").get(A, PERIOD);
  const purchases = await db.prepare("SELECT COALESCE(SUM(tax_cents),0) AS t FROM v_documents WHERE company_id = ? AND doc_type = 'purchase_invoice' AND status = 'issued' AND substr(issue_datetime, 1, 7) = ?").get(A, PERIOD);
  assert.equal(Number(report.inputTax), Number(purchases.t) - Number(credits.t), 'input tax is purchases less their credit notes');
  assert.ok(report.reconciles, 'the report still ties to the ledger accounts');
});

test('a supplier credit note keeps its own partner and refuses a customer', async () => {
  const customer = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  const invoiceId = await purchaseInvoice(10000);
  await assert.rejects(() => L.createDocument(db, A, {
    doc_type: 'purchase_credit_note', partner_id: customer.id, reference_document_id: invoiceId,
    issue_datetime: `${PERIOD}-22T10:00:00`,
    lines: [{ description: 'خدمة صيانة', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: tax.id }],
  }, 'owner'), /wrong_partner/);
});


test('the purchase detail page offers the credit note, and the form posts one', async () => {
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const jar = new Map();
  const keep = (res) => { for (const c of (res.headers.getSetCookie ? res.headers.getSetCookie() : [])) { const [pair] = c.split(';'); const k = pair.indexOf('='); if (k > 0) jar.set(pair.slice(0, k), pair.slice(k + 1)); } };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  // A company of the test's own, so the page and the documents are the same tenant.
  const email = `pcn-${Date.now()}@example.invalid`;
  const up = await fetch(`${base}/signup`, { method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `name=Probe&company=${encodeURIComponent('شركة فحص الإشعار')}&email=${encodeURIComponent(email)}&password=${encodeURIComponent('Pcn-Probe-A9!')}` });
  keep(up);
  assert.equal(up.status, 302, 'the probe company was created and signed in');
  const mine = (await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').all())[0].id;
  await setTenant(db, mine);
  const made = await L.createPartner(db, mine, { kind: 'supplier', name_ar: 'مورد الفحص' }, 'owner');
  const supplierId = Number(made && made.id ? made.id : made);
  const myTax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(mine);
  const invoiceId = await L.createDocument(db, mine, {
    doc_type: 'purchase_invoice', partner_id: supplierId, issue_datetime: `${PERIOD}-05T10:00:00`,
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 20000, tax_code_id: myTax.id, account_code: ACCOUNTS.bankCharges }],
  }, 'owner');
  await L.issueDocument(db, mine, invoiceId, 'owner');

  const page = await fetch(`${base}/invoices/${invoiceId}`, { headers: { Cookie: cookie() } });
  const html = await page.text();
  assert.ok(html.includes(`/purchases/${invoiceId}/credit`), 'the purchase invoice offers a supplier credit note');
  const form = await fetch(`${base}/purchases/${invoiceId}/credit`, { headers: { Cookie: cookie() } });
  const formHtml = await form.text();
  assert.equal(form.status, 200, 'the form opens');
  assert.match(formHtml, /action="\/purchases\/credit"/, 'the form posts to the supplier credit note route');
  assert.match(formHtml, /إشعار خصم من المورد/, 'and says what it is');
});

// A return of stocked goods is a purchase in reverse: the stock goes back out and the inventory
// account comes down with it. It is not a sale. This is the case the first version got wrong: the
// line's account was chosen for a purchase invoice only, so a purchase credit note fell through to
// the sales account - revenue rose by the value of the return, inventory never moved, and the stock
// report and the books disagreed by 40,000 on the first real return.
test('a return of stocked goods comes out of inventory and never touches revenue', async () => {
  const Inv = await import('../src/inventory.js');
  const itemId = await L.createItem(db, A, {
    code: 'PCN-STK', name_ar: 'صنف مرتجع', unit: 'EA', tax_code: 'VAT14',
    unit_cost_cents: 1000, unit_price_cents: 1000,
  }, 'owner');
  const branch = (await Inv.ensureInventory(db, A))[0];
  // 10,000 units at 10.00 bought, then 4,000 returned at the same price.
  const invId = await L.createDocument(db, A, {
    doc_type: 'purchase_invoice', partner_id: supplier.id, branch_id: branch.id,
    issue_datetime: `${PERIOD}-06T10:00:00`,
    lines: [{ item_id: itemId, description: 'صنف مرتجع', quantity_milli: 10000000, unit_price_cents: 1000, tax_code_id: tax.id }],
  }, 'owner');
  const inv = await L.issueDocument(db, A, invId, 'owner');
  const invLines = await db.prepare('SELECT account_code, debit_cents FROM v_journal_lines WHERE entry_id = ?').all(inv.journal_entry_id);
  assert.ok(invLines.some((l) => l.account_code === ACCOUNTS.inventory && Number(l.debit_cents) === 10000000),
    `the purchase itself did not debit inventory: ${JSON.stringify(invLines)}`);

  const cnId = await L.createDocument(db, A, {
    doc_type: 'purchase_credit_note', partner_id: supplier.id, reference_document_id: invId, branch_id: branch.id,
    issue_datetime: `${PERIOD}-21T10:00:00`,
    lines: [{ item_id: itemId, description: 'صنف مرتجع', quantity_milli: 4000000, unit_price_cents: 1000, tax_code_id: tax.id }],
  }, 'owner');
  const cn = await L.issueDocument(db, A, cnId, 'owner');
  const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents FROM v_journal_lines WHERE entry_id = ?').all(cn.journal_entry_id);
  assert.equal(lines.filter((l) => l.account_code === ACCOUNTS.sales).length, 0,
    `the return posted to revenue: ${JSON.stringify(lines)}`);
  const invAcc = lines.find((l) => l.account_code === ACCOUNTS.inventory);
  assert.ok(invAcc, `the return did not touch inventory: ${JSON.stringify(lines)}`);
  assert.equal(Number(invAcc.credit_cents), 4000000, 'inventory did not come down by the value of the returned stock');
});
