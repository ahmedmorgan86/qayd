// End-to-end tests: they drive the running server over HTTP and then check the
// database directly, so a green run means the cycle works, not that a function
// returned something.
import { test, before, after } from 'node:test';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);

const dbFile = path.join(os.tmpdir(), `qayd-test-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
// The suite wants the two demo companies, on either engine.
process.env.QAYD_SEED = '1';

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const L = await import('../src/ledger.js');
const money = await import('../src/money.js');
const eta = await import('../src/eta.js');
const { setTenant, withConnection } = await import('../src/db.js');

const get = (p) => fetch(base + p, { redirect: 'manual' });
const post = (p, fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach((item) => body.append(k, item));
    else body.append(k, v);
  }
  return fetch(base + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    redirect: 'manual',
  });
};

const COMPANY = 1;

before(async () => { await setTenant(db, COMPANY); });
after(async () => {
  try { await db.close?.(); } catch { /* pool already gone */ }
  mod.server.closeAllConnections?.();
  await new Promise((r) => mod.server.close(r));
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

test('seeded company renders and the cycle is visible', async () => {
  const res = await get('/');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /شركة النيل/);
  assert.match(html, /مطابق للدفاتر/);
});

test('chart of accounts is served and a new account can be added', async () => {
  let res = await get('/accounts');
  let html = await res.text();
  assert.match(html, new RegExp(ACCOUNTS.sales));
  res = await post('/accounts', { code: '4300', name_ar: 'إيرادات أخرى', name_en: 'Other revenue', type: 'revenue' });
  assert.equal(res.status, 302);
  const acc = await db.prepare('SELECT * FROM v_accounts WHERE code = ?').get('4300');
  assert.equal(acc.name_en, 'Other revenue');
});

test('a balanced manual entry posts and gets a server number', async () => {
  const before = (await db.prepare('SELECT COALESCE(MAX(entry_no),0) AS n FROM v_journal_entries WHERE year = 2026').get()).n;
  const res = await post('/entries', {
    date: '2026-12-10', memo: 'مصروف بنكي',
    'account_code': [ACCOUNTS.bankCharges, ACCOUNTS.banks],
    'debit': ['150.00', '0'],
    'credit': ['0', '150.00'],
    'description': ['رسوم بنك', 'خصم من البنك'],
  });
  assert.equal(res.status, 302);
  const after = (await db.prepare('SELECT COALESCE(MAX(entry_no),0) AS n FROM v_journal_entries WHERE year = 2026').get()).n;
  assert.equal(after, before + 1);
});

test('an unbalanced entry is refused and nothing is written', async () => {
  const count = (await db.prepare('SELECT COUNT(*) AS n FROM v_journal_entries').get()).n;
  const res = await post('/entries', {
    date: '2026-12-11', memo: 'خطأ',
    'account_code': [ACCOUNTS.bankCharges, ACCOUNTS.banks],
    'debit': ['100.00', '0'],
    'credit': ['0', '90.00'],
    'description': ['x', 'y'],
  });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /err=/);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM v_journal_entries').get()).n, count);
});

test('a posted entry cannot be changed or deleted, at the database level', async () => {
  const entry = await db.prepare('SELECT * FROM v_journal_entries ORDER BY id LIMIT 1').get();
  await assert.rejects(async () => db.prepare('UPDATE journal_lines SET debit_cents = 1 WHERE entry_id = ?').run(entry.id), /IMMUTABLE/);
  await assert.rejects(async () => db.prepare('DELETE FROM journal_entries WHERE id = ?').run(entry.id), /IMMUTABLE/);
});

test('an invoice computes VAT per line and posts a balanced entry', async () => {
  await setTenant(db, COMPANY);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE kind = ? AND company_id = ?').get('customer', COMPANY);
  const item = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-001');
  const res = await post('/invoices', {
    partner_id: String(partner.id),
    issue_date: '2026-12-12',
    notes: 'اختبار',
    'item_id': [String(item.id)],
    'description': ['كرتونة ورق'],
    'qty': ['10'],
    'price': ['250.00'],
    'discount': ['0'],
    'tax_code_id': [String(item.tax_code_id)],
  });
  assert.equal(res.status, 302);
  const doc = await db.prepare("SELECT * FROM v_documents WHERE status = 'draft' ORDER BY id DESC LIMIT 1").get();
  assert.equal(doc.net_cents, 250000);
  assert.equal(doc.tax_cents, 35000); // 14%
  assert.equal(doc.total_cents, 285000);

  const issued = await post(`/documents/${doc.id}/issue`, {});
  assert.equal(issued.status, 302);
  const posted = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(doc.id);
  assert.match(posted.doc_no, /^INV-2026-\d{4}$/);
  const lines = await db.prepare('SELECT * FROM v_journal_lines WHERE entry_id = ?').all(posted.journal_entry_id);
  const debit = lines.reduce((s, l) => s + l.debit_cents, 0);
  const credit = lines.reduce((s, l) => s + l.credit_cents, 0);
  assert.equal(debit, credit);
  const ar = lines.find((l) => l.account_code === ACCOUNTS.ar);
  assert.equal(ar.debit_cents, 285000);
  const vat = lines.find((l) => l.account_code === ACCOUNTS.vatOutput);
  assert.equal(vat.credit_cents, 35000);
  // The sale also takes the goods out of stock: ten at cost 200.00 is 2,000.00 to cost of
  // goods sold against inventory, so the entry's total is the sale plus its own cost.
  const cogs = lines.find((l) => l.account_code === ACCOUNTS.cogs);
  assert.equal(cogs.debit_cents, 200000, 'cost of goods sold for ten at cost');
  assert.equal(lines.find((l) => l.account_code === ACCOUNTS.inventory).credit_cents, 200000, 'the same out of inventory');
  assert.equal(debit, 285000 + 200000);
});

test('blank form rows are ignored, only filled lines become document lines', async () => {
  await setTenant(db, COMPANY);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE kind = ? AND company_id = ?').get('customer', COMPANY);
  const item = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-001');
  const res = await post('/invoices', {
    partner_id: String(partner.id), issue_date: '2026-12-12',
    'item_id': [String(item.id), String(item.id), String(item.id)],
    'description': ['بند واحد', '', ''],
    'qty': ['2', '1', '1'],
    'price': ['100.00', '0.00', '0.00'],
    'discount': ['0', '0.00', '0.00'],
    'tax_code_id': [String(item.tax_code_id), String(item.tax_code_id), String(item.tax_code_id)],
  });
  assert.equal(res.status, 302);
  const doc = await db.prepare("SELECT * FROM v_documents WHERE status = 'draft' ORDER BY id DESC LIMIT 1").get();
  const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ?').all(doc.id);
  assert.equal(lines.length, 1);
  assert.equal(doc.net_cents, 20000);
  assert.equal(doc.tax_cents, 2800);
  await post(`/documents/${doc.id}/issue`, {});
});

// The owner's test case, 2026-12-18: two units at 100 with a 10 discount and 14% VAT. It is here
// as the arithmetic of one line, because a total that is wrong by a piastre is a document that
// cannot be sent to the tax authority.
test('one line: 2 x 100, discount 10, VAT 14% is 190 net, 26.60 tax, 216.60 total', async () => {
  await setTenant(db, COMPANY);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE kind = ? AND company_id = ?').get('customer', COMPANY);
  const item = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-001');
  const res = await post('/invoices', {
    partner_id: String(partner.id),
    issue_date: '2026-12-12',
    'item_id': [String(item.id)],
    'description': ['بند واحد'],
    'qty': ['2'],
    'price': ['100.00'],
    'discount': ['10'],
    'tax_code_id': [String(item.tax_code_id)],
  });
  assert.equal(res.status, 302);
  const doc = await db.prepare("SELECT * FROM v_documents WHERE status = 'draft' ORDER BY id DESC LIMIT 1").get();
  assert.equal(doc.net_cents, 19000, 'net is 190');
  assert.equal(doc.tax_cents, 2660, 'tax is 26.60');
  assert.equal(doc.total_cents, 21660, 'total is 216.60');
  await post(`/documents/${doc.id}/issue`, {});
});

// Issuing twice must not post the entry twice or take the stock out twice. The button is a POST
// and a person can press it again, or the browser can resend it.
test('a second issue of the same document posts nothing a second time', async () => {
  await setTenant(db, COMPANY);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE kind = ? AND company_id = ?').get('customer', COMPANY);
  const item = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-001');
  const res = await post('/invoices', {
    partner_id: String(partner.id),
    issue_date: '2026-12-12',
    'item_id': [String(item.id)],
    'description': ['مرة واحدة'],
    'qty': ['3'],
    'price': ['100.00'],
    'discount': ['0'],
    'tax_code_id': [String(item.tax_code_id)],
  });
  assert.equal(res.status, 302);
  const doc = await db.prepare("SELECT * FROM v_documents WHERE status = 'draft' ORDER BY id DESC LIMIT 1").get();
  const first = await post(`/documents/${doc.id}/issue`, {});
  assert.equal(first.status, 302);
  const afterFirst = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(doc.id);
  const entriesAfterFirst = await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE source_id = ?').get(doc.id);
  const movesAfterFirst = await db.prepare("SELECT count(*) AS n FROM stock_movements WHERE ref_type = 'document' AND ref_id = ?").get(doc.id);

  const second = await post(`/documents/${doc.id}/issue`, {});
  const afterSecond = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(doc.id);
  const entriesAfterSecond = await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE source_id = ?').get(doc.id);
  const movesAfterSecond = await db.prepare("SELECT count(*) AS n FROM stock_movements WHERE ref_type = 'document' AND ref_id = ?").get(doc.id);

  assert.equal(afterSecond.doc_no, afterFirst.doc_no, 'the number does not change');
  assert.equal(afterSecond.status, afterFirst.status, 'the status does not change');
  assert.equal(entriesAfterSecond.n, entriesAfterFirst.n, 'no second journal entry');
  assert.equal(movesAfterSecond.n, movesAfterFirst.n, 'no second stock movement');
  assert.ok(second.status >= 300 && second.status < 500, 'the second press is answered, not a crash');
});

test('the document number comes from the server, never from the form', async () => {
  await setTenant(db, COMPANY);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE kind = ? AND company_id = ?').get('customer', COMPANY);
  const item = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-001');
  const res = await post('/invoices', {
    partner_id: String(partner.id),
    issue_date: '2026-12-12',
    doc_no: 'HACK-0001',
    seq: '9999',
    'item_id': [String(item.id)],
    'description': ['محاولة ترقيم من الشاشة'],
    'qty': ['1'],
    'price': ['100.00'],
    'discount': ['0'],
    'tax_code_id': [String(item.tax_code_id)],
  });
  assert.equal(res.status, 302);
  const doc = await db.prepare("SELECT * FROM v_documents WHERE status = 'draft' ORDER BY id DESC LIMIT 1").get();
  assert.equal(doc.doc_no, null);
  await post(`/documents/${doc.id}/issue`, {});
  const posted = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(doc.id);
  assert.match(posted.doc_no, /^INV-2026-\d{4}$/);
  assert.notEqual(posted.doc_no, 'HACK-0001');
});

test('parallel issuance yields unique, gapless numbers', async () => {
  await setTenant(db, COMPANY);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE kind = ? AND company_id = ?').get('customer', COMPANY);
  const item = await db.prepare('SELECT * FROM v_items WHERE code = ?').get('SKU-001');
  const ids = [];
  for (let i = 0; i < 12; i += 1) {
    const res = await post('/invoices', {
      partner_id: String(partner.id), issue_date: '2026-12-13',
      'item_id': [String(item.id)], 'description': ['بند'],
      'qty': ['1'], 'price': ['10.00'], 'discount': ['0'],
      'tax_code_id': [String(item.tax_code_id)],
    });
    assert.equal(res.status, 302);
    ids.push((await db.prepare("SELECT * FROM v_documents WHERE status = 'draft' ORDER BY id DESC LIMIT 1").get()).id);
  }
  // Twelve issues at once: every one of them has to land. A pool that hands a second
  // connection to a request that already holds one starves under this load and drops
  // documents, so a silent failure here is the defect, not the numbers.
  const issuedAt = await Promise.all(ids.map((id) => post(`/documents/${id}/issue`, {}).then((r) => r.headers.get('location') || '')));
  const dropped = issuedAt.filter((loc) => !/ok=/.test(loc));
  assert.deepEqual(dropped, [], 'issuing under load dropped a document');
  const draftsLeft = await db.prepare("SELECT COUNT(*) AS n FROM v_documents WHERE status = 'draft'").get();
  assert.equal(draftsLeft.n, 0, 'a document stayed a draft after issue');
  const nos = (await db.prepare("SELECT seq FROM v_documents WHERE doc_type = 'invoice' AND year = 2026 ORDER BY seq").all()).map((r) => r.seq);
  assert.equal(new Set(nos).size, nos.length);
  for (let i = 1; i < nos.length; i += 1) assert.equal(nos[i], nos[i - 1] + 1);
});

test('VAT summary reconciles to the ledger, not just to the documents', async () => {
  await setTenant(db, COMPANY);
  const report = await L.vatReport(db, COMPANY, '2026-12');
  assert.equal(report.reconciles, true);
  assert.equal(report.outputTax, report.ledgerOutput);
  assert.equal(report.inputTax, report.ledgerInput);
  assert.ok(report.outputTax > 0);
  assert.ok(report.inputTax > 0);
  const res = await get('/reports/vat?period=2026-12');
  const html = await res.text();
  assert.match(html, /مطابق/);
});

test('an empty customer tax number is named in Arabic, not handed over as an ETA path', async () => {
  // He hit exactly this: the app posted the document, ETA answered
  // "receiver.id — required by the structure and not filled", and he was left reading a
  // path in English. The empty box is the customer's tax number.
  const { explainCheck, validateInvoicePayload } = await import('../src/eta-schema.js');
  const payload = {
    issuer: { type: 'B', id: '100200300', name: 'شركة', address: { branchId: '0', country: 'EG', governate: 'الإسكندرية', regionCity: 'سموحة', street: 'شارع', buildingNumber: '12' } },
    receiver: { type: 'B', id: '', name: 'عميل', address: { country: 'EG', governate: 'الإسكندرية', regionCity: 'سموحة', street: 'شارع', buildingNumber: '4' } },
    documentType: 'i', documentTypeVersion: '1.0', dateTimeIssued: '2026-12-14T09:00:00Z',
    taxpayerActivityCode: '6201', internalId: 'INV-1', invoiceLines: [{ description: 'بند', itemType: 'GS1', itemCode: '1', unitType: 'EA', quantity: 1, unitValue: { amountEGP: 100 }, salesTotal: 100, total: 100, netTotal: 100, taxableItems: [{ taxType: 'T1', amount: 14, subType: 'V009', rate: 14 }] }],
    totalSalesAmount: 100, totalDiscountAmount: 0, netAmount: 100, taxTotals: [{ taxType: 'T1', amount: 14 }], totalAmount: 114, signatures: [{ signatureType: 'I', value: 'x' }],
  };
  const check = validateInvoicePayload(payload);
  assert.equal(check.ok, false);
  assert.ok(check.missing.some((m) => m.path === 'receiver.id'), 'the empty buyer id is what is missing');
  const named = explainCheck(check, 'ar');
  const buyer = named.find((n) => n.path === 'receiver.id');
  assert.equal(buyer.label, 'الرقم الضريبي للعميل (RIN)', 'the field is named in Arabic');
  assert.equal(buyer.where, 'صفحة العميل', 'and says where to fix it');
  assert.ok(!named.some((n) => /required by the structure/.test(n.label)), 'no English path is shown as a label');

  // Filling it on the customer record is what closes the hole, and the number is checked.
  const id = await L.createPartner(db, COMPANY, { kind: 'customer', name_ar: 'عميل بلا رقم ضريبي', name_en: 'No RIN customer' }, 'owner');
  await L.fixPartnerIdentity(db, COMPANY, id, { rin: ' 123456789 ' });
  const fixed = await db.prepare('SELECT * FROM v_partners WHERE id = ?').get(id);
  assert.equal(String(fixed.rin), '123456789', 'the number is stored trimmed');
  await assert.rejects(() => L.fixPartnerIdentity(db, COMPANY, id, { rin: '12' }), /bad_rin/);
});

test('a credit note reduces output VAT and cannot exceed the invoice', async () => {
  await setTenant(db, COMPANY);
  const before = await L.vatReport(db, COMPANY, '2026-12');
  const invoice = await db.prepare("SELECT * FROM v_documents WHERE doc_type = 'invoice' AND status = 'issued' ORDER BY id LIMIT 1").get();
  const partner = await db.prepare('SELECT * FROM v_partners WHERE id = ?').get(invoice.partner_id);
  const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ?').all(invoice.id);
  const res = await post('/invoices/credit', {
    partner_id: String(partner.id),
    reference_document_id: String(invoice.id),
    issue_date: '2026-12-14',
    'item_id': [String(lines[0].item_id)],
    'description': ['إشعار دائن كامل'],
    'qty': [String(lines[0].quantity_milli / 1000)],
    'price': [(lines[0].unit_price_cents / 100).toFixed(2)],
    'discount': ['0'],
    'tax_code_id': [String(lines[0].tax_code_id)],
  });
  assert.equal(res.status, 302);
  const cn = await db.prepare("SELECT * FROM v_documents WHERE doc_type = 'credit_note' ORDER BY id DESC LIMIT 1").get();
  await post(`/documents/${cn.id}/issue`, {});
  const afterReport = await L.vatReport(db, COMPANY, '2026-12');
  assert.equal(afterReport.reconciles, true);
  assert.equal(afterReport.outputTax, before.outputTax - cn.tax_cents);

  // A second credit note for the same invoice is refused once it is fully credited.
  const again = await post('/invoices/credit', {
    partner_id: String(partner.id),
    reference_document_id: String(invoice.id),
    issue_date: '2026-12-14',
    'item_id': [String(lines[0].item_id)],
    'description': ['إشعار ثانٍ'],
    'qty': [String(lines[0].quantity_milli / 1000)],
    'price': [(lines[0].unit_price_cents / 100).toFixed(2)],
    'discount': ['0'],
    'tax_code_id': [String(lines[0].tax_code_id)],
  });
  assert.equal(again.status, 302);
  assert.match(again.headers.get('location'), /err=/);
});

test('closing a period posts a closing entry and nothing lands in it afterwards', async () => {
  await setTenant(db, COMPANY);
  const range = L.periodRange('2026-12');
  const before = await L.incomeStatement(db, COMPANY, range.from, range.to);
  assert.ok(before.totalRevenue > 0, 'the period has revenue to close');

  const closed = await post('/periods/close', { period: '2026-12' });
  assert.equal(closed.status, 302);
  const period = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(COMPANY, '2026-12');
  assert.equal(period.status, 'closed', 'the period is not marked closed');

  // The close is an entry, dated the last day of the period it closes, and it balances.
  const closing = await db.prepare("SELECT * FROM v_journal_entries WHERE period = ? AND source = 'closing'").get('2026-12');
  assert.ok(closing, 'closing the period posted no closing entry');
  assert.equal(closing.entry_date, '2026-12-31', 'the closing entry is not dated the last day of the period');
  const clines = await db.prepare('SELECT * FROM v_journal_lines WHERE entry_id = ?').all(closing.id);
  const debit = clines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const credit = clines.reduce((s, l) => s + Number(l.credit_cents), 0);
  assert.equal(debit, credit, 'the closing entry does not balance');
  const retained = clines.find((l) => l.account_code === ACCOUNTS.retained);
  assert.ok(retained, 'the closing entry does not touch retained earnings');
  assert.equal(Number(retained.credit_cents) - Number(retained.debit_cents), before.net,
    'retained earnings did not take the profit of the period');

  // Every revenue and expense account in that period is emptied by the closing entry.
  const left = await db.prepare(`SELECT COALESCE(SUM(ABS(bal)), 0) AS n FROM (
      SELECT l.account_code, SUM(l.debit_cents - l.credit_cents) AS bal
      FROM v_journal_lines l
      JOIN v_journal_entries e ON e.id = l.entry_id
      JOIN v_accounts a ON a.code = l.account_code
      WHERE e.period = ? AND a.type IN ('revenue','expense')
      GROUP BY l.account_code)`).get('2026-12');
  assert.equal(Number(left.n), 0, 'a revenue or expense account still has a balance after the close');

  // The income statement still reports the business in that period; the close is not a movement.
  const after = await L.incomeStatement(db, COMPANY, range.from, range.to);
  assert.equal(after.net, before.net, 'closing the period changed its income statement');
  assert.ok((await L.balanceSheet(db, COMPANY, '9999-12-31')).balanced, 'the balance sheet stops balancing after a close');

  // Nothing posts into the closed period.
  await assert.rejects(async () => L.postEntry(db, COMPANY, {
      date: '2026-12-20', memo: 'بعد الإقفال',
      lines: [
        { account_code: ACCOUNTS.bankCharges, debit_cents: 100, credit_cents: 0 },
        { account_code: ACCOUNTS.banks, debit_cents: 0, credit_cents: 100 },
      ],
    }, 'test'),
    /period_closed/,
  );

  // Closing the same period twice is refused.
  await assert.rejects(async () => L.closePeriod(db, COMPANY, '2026-12', 'test'), /already_closed/);


  // The screens show the close as an entry, not as a dead button.
  const vat = await (await get('/reports/vat?period=2026-12')).text();
  assert.match(vat, /الفترة مقفلة/, 'the VAT page does not say the period is closed');
  assert.ok(vat.includes(`/entries/${closing.id}`), 'the VAT page does not link the closing entry');
  assert.ok(!vat.includes('action="/periods/close"'), 'the VAT page still offers to close a closed period');
  const journal = await (await get('/entries')).text();
  assert.match(journal, /إقفال فترة/, 'the journal does not name the closing entry as a period close');
  const settings = await (await get('/settings')).text();
  assert.ok(settings.includes(`/entries/${closing.id}`), 'settings does not link the closing entry');

  // Reopening is a reversal, not a flag flip: the close stays in the journal and a
  // mirror entry undoes it, referencing the entry it reverses.
  const reopened = await L.reopenPeriod(db, COMPANY, '2026-12', 'test');
  assert.ok(reopened.reversal && reopened.reversal.id > 0, 'reopening posted no reversal');
  const rev = await db.prepare('SELECT * FROM v_journal_entries WHERE id = ?').get(reopened.reversal.id);
  assert.equal(rev.source, 'reopen');
  assert.equal(rev.reversal_of, closing.id, 'the reversal does not reference the closing entry');
  const rlines = await db.prepare('SELECT * FROM v_journal_lines WHERE entry_id = ?').all(rev.id);
  assert.equal(rlines.reduce((n, l) => n + l.debit_cents, 0), rlines.reduce((n, l) => n + l.credit_cents, 0), 'the reversal does not balance');
  assert.deepEqual(
    rlines.map((l) => `${l.account_code}:${l.debit_cents}:${l.credit_cents}`).sort(),
    clines.map((l) => `${l.account_code}:${l.credit_cents}:${l.debit_cents}`).sort(),
    'the reversal is not the mirror of the closing entry');
  const open = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(COMPANY, '2026-12');
  assert.equal(open.status, 'open', 'the period is still closed after a reopen');
  // Both entries are still in the journal, and the income statement still reads once.
  const journalNow = await db.prepare("SELECT COUNT(*) AS n FROM v_journal_entries WHERE source IN ('closing','reopen')").get();
  assert.equal(journalNow.n, 2, 'the close and its reversal are not both in the journal');
  // (later in this test the period is closed and reopened again, which adds more of both)
  // The reversal cannot live in the period it reopens, so it is dated the first open day.
  assert.ok(rev.entry_date > '2026-12-31', 'the reversal was dated inside the period it reopens');
  const afterReopen = await L.incomeStatement(db, COMPANY, range.from, range.to);
  assert.equal(afterReopen.net, before.net, 'the reversal changed the period income statement');

  // Reopening twice would reverse the close twice, so a second reopen is refused.
  await assert.rejects(async () => L.reopenPeriod(db, COMPANY, '2026-12', 'test'), /already_reopened/);

  // Closing again right away posts nothing: the period's revenue and expense accounts are already
  // empty (the first closing entry is still in the journal; the reopen reversed it into the next
  // period, because an entry cannot be posted into a closed one). A second closing entry here would
  // empty the period a second time and leave the period showing a loss it never made.
  const nothingNew = await L.closePeriod(db, COMPANY, '2026-12', 'test');
  assert.equal(nothingNew.entry, null, 'closing again with nothing new posted a second closing entry');

  // A real reopening: something new lands in the period, and closing again posts an entry for that
  // movement only - not a second copy of the whole close.
  await L.reopenPeriod(db, COMPANY, '2026-12', 'test');
  await L.postEntry(db, COMPANY, {
    date: '2026-12-20', memo: 'مصروف تأخر', source: 'manual',
    lines: [
      { account_code: ACCOUNTS.bankCharges, debit_cents: 5000, credit_cents: 0, description: 'مصروف تأخر' },
      { account_code: ACCOUNTS.banks, debit_cents: 0, credit_cents: 5000, description: 'مصروف تأخر' },
    ],
  }, 'test');
  const again = await L.closePeriod(db, COMPANY, '2026-12', 'test');
  assert.ok(again.entry && again.entry.id !== closing.id, 'closing again did not post a closing entry for the new expense');
  const againLines = await db.prepare('SELECT * FROM v_journal_lines WHERE entry_id = ?').all(again.entry.id);
  const againRetained = againLines.find((l) => l.account_code === ACCOUNTS.retained);
  assert.equal(Number(againRetained.debit_cents) - Number(againRetained.credit_cents), 5000,
    'the second close moved more than the expense that landed after the first one');
  await assert.rejects(async () => L.closePeriod(db, COMPANY, '2026-12', 'test'), /already_closed/);

  // Close, reopen, close, reopen: the second reopen must find the close that still stands, not
  // the first one that was already reversed. Reading the oldest closing entry refused to reopen
  // a period that was closed at that moment.
  const second = await L.reopenPeriod(db, COMPANY, '2026-12', 'test');
  assert.ok(second.reversal && second.reversal.id > 0, 'the second reopen posted no reversal');
  const rev2 = await db.prepare('SELECT * FROM v_journal_entries WHERE id = ?').get(second.reversal.id);
  assert.equal(rev2.reversal_of, again.entry.id, 'the second reopen did not reverse the second closing entry');
  const stillOpen = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(COMPANY, '2026-12');
  assert.equal(stillOpen.status, 'open', 'the period is still closed after the second reopen');
  // And reopening a period whose close is already undone says so, instead of quietly doing nothing.
  await assert.rejects(async () => L.reopenPeriod(db, COMPANY, '2026-12', 'test'), /already_reopened/);
  // A period that was never closed has no close to reverse either.
  await assert.rejects(async () => L.reopenPeriod(db, COMPANY, '2025-03', 'test'), /not_closed/);
});

test('a report line opens the account movements and lands on the entry', async () => {
  await setTenant(db, COMPANY);
  const code = ACCOUNTS.ar;
  const ledger = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net,
      COALESCE(SUM(l.debit_cents), 0) AS debit, COALESCE(SUM(l.credit_cents), 0) AS credit
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE l.account_code = ? AND e.period = ?`).get(code, '2026-12');
  const mv = await L.accountMovements(db, COMPANY, code, '2026-12');
  assert.equal(mv.debit, Number(ledger.debit), 'debits do not match the ledger');
  assert.equal(mv.credit, Number(ledger.credit), 'credits do not match the ledger');
  assert.equal(mv.closing - mv.opening, Number(ledger.net), 'the movement does not equal closing less opening');
  assert.ok(mv.lines.length > 0, 'no movements for an account that has some');

  // Every movement names the entry that caused it, and the page links to it.
  for (const l of mv.lines) assert.ok(l.entry_id > 0);
  const html = await (await get(`/reports/account/${code}?period=2026-12`)).text();
  assert.equal((await get(`/reports/account/${code}?period=2026-12`)).status, 200);
  assert.ok(html.includes(`/entries/${mv.lines[0].entry_id}`), 'the account page does not link its entries');
  assert.match(html, /الرصيد الافتتاحي/, 'no opening balance on the page');
  assert.match(html, /الرصيد الختامي/, 'no closing balance on the page');
  assert.ok(html.includes(money.fmtMoney(mv.closing)), 'the closing balance is not on the page');

  // The trial balance is the way in.
  const tb = await (await get('/reports/trial-balance')).text();
  assert.ok(tb.includes(`/reports/account/${ACCOUNTS.ar}`), 'the trial balance does not link the account');
});

test('cost centres belong to one company, and a line cannot name another company\'s', async () => {
  await setTenant(db, COMPANY);
  const mine = await db.prepare('SELECT * FROM v_cost_centers ORDER BY code').all();
  assert.ok(mine.length >= 2, 'the demo company has no cost centres');
  const mineEntry = await db.prepare('SELECT id FROM v_journal_entries LIMIT 1').get();
  // A code that exists only in company 1: both demo companies have ADM and SLS, so naming
  // one of those would legitimately satisfy the foreign key and prove nothing.
  await db.prepare("INSERT INTO cost_centers (company_id, code, name_ar, name_en, active, created_at) VALUES (?, 'ONLY1', 'خاصة', 'Only one', TRUE, '2026-12-01')").run(COMPANY);

  await setTenant(db, 2);
  const theirs = await db.prepare('SELECT * FROM v_cost_centers ORDER BY code').all();
  assert.ok(theirs.length >= 2, 'the second company has no cost centres of its own');
  assert.ok(!theirs.some((t) => mine.some((m) => m.id === t.id)), 'company 2 sees company 1 cost centres');
  const theirEntry = await db.prepare('SELECT id FROM v_journal_entries LIMIT 1').get();

  // Company 2's own books, naming a cost centre that belongs to company 1: refused by the
  // database, not by a check the application could forget.
  await assert.rejects(async () => db.prepare(`INSERT INTO journal_lines
      (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, cost_center)
      VALUES (2, ?, 99, ${ACCOUNTS.cash}, 100, 0, ?)`).run(theirEntry.id, 'ONLY1'),
    /foreign key|violates/i);
  // The positive case is covered by the real posting path: a posted line cannot be deleted,
  // so a test fixture here would leave an unbalanced line in the ledger for later tests.
  assert.ok(mineEntry.id > 0);
});

test('a cost centre is added, used on a line, and deactivated without losing history', async () => {
  const page = await (await get('/cost-centers')).text();
  assert.match(page, /مراكز التكلفة/, 'no cost-centre page');
  const added = await post('/cost-centers', { code: 'br1', name_ar: 'فرع الإسكندرية', name_en: 'Alex branch' });
  assert.equal(added.status, 302);
  const list = await L.listCostCenters(db, COMPANY, { activeOnly: true });
  assert.ok(list.some((c) => c.code === 'BR1'), 'the code was not stored in upper case');
  // The same code twice is refused, over HTTP, with the message on the page.
  const dup = await post('/cost-centers', { code: 'BR1', name_ar: 'مكرر' });
  assert.match(dup.headers.get('location'), /err=/);

  // A line carries it, and the database holds it against the company.
  const posted = await post('/entries', {
    date: '2027-03-05', memo: 'قيد بمركز تكلفة',
    'account_code': [ACCOUNTS.banks, ACCOUNTS.sales], 'debit': ['100.00', '0'], 'credit': ['0', '100.00'],
    'description': ['تحصيل', 'إيراد'], 'cost_center': ['BR1', ''],
  });
  assert.equal(posted.status, 302);
  const line = await db.prepare("SELECT * FROM v_journal_lines WHERE cost_center = 'BR1'").get();
  assert.ok(line, 'the posted line did not carry the cost centre');
  assert.equal(line.debit_cents, 10000);

  // Deactivating keeps the history and stops offering it on new entries.
  await post('/cost-centers/BR1/toggle', {});
  const active = await L.listCostCenters(db, COMPANY, { activeOnly: true });
  assert.ok(!active.some((c) => c.code === 'BR1'), 'a deactivated cost centre is still active');
  const form = await (await get('/entries/new')).text();
  assert.ok(!form.includes('>BR1 '), 'a deactivated cost centre is still offered on the form');
  assert.ok(await db.prepare("SELECT * FROM v_journal_lines WHERE cost_center = 'BR1'").get(), 'deactivating lost the history');
});

test('the report by cost centre ties to the ledger, and a close empties each centre', async () => {
  // Two centres, one revenue line and one expense line, in a period of their own.
  const rev = await post('/entries', {
    date: '2027-04-10', memo: 'إيراد على مركز المبيعات',
    'account_code': [ACCOUNTS.banks, ACCOUNTS.sales], 'debit': ['1000.00', '0'], 'credit': ['0', '1000.00'],
    'description': ['تحصيل', 'إيراد'], 'cost_center': ['SLS', 'SLS'],
  });
  assert.equal(rev.status, 302);
  const exp = await post('/entries', {
    date: '2027-04-11', memo: 'مصروف على مركز الإدارة',
    'account_code': [ACCOUNTS.admin, ACCOUNTS.banks], 'debit': ['400.00', '0'], 'credit': ['0', '400.00'],
    'description': ['مصروف', 'سداد'], 'cost_center': ['ADM', 'ADM'],
  });
  assert.equal(exp.status, 302);

  const report = await L.costCenterReport(db, COMPANY, '2027-04');
  const sls = report.lines.find((l) => l.code === 'SLS');
  const adm = report.lines.find((l) => l.code === 'ADM');
  assert.equal(sls.revenue, 100000, 'the revenue is not on the centre that earned it');
  assert.equal(adm.expense, 40000, 'the expense is not on the centre that carried it');
  assert.equal(report.totalNet, 60000);
  // It ties to the income statement for the same period.
  const stmt = await L.incomeStatement(db, COMPANY, ...Object.values(L.periodRange('2027-04')));
  assert.equal(report.totalRevenue, stmt.totalRevenue, 'the report and the income statement disagree on revenue');
  assert.equal(report.totalExpense, stmt.totalExpense, 'the report and the income statement disagree on expenses');

  const page = await (await get('/reports/cost-centers?period=2027-04')).text();
  assert.match(page, /حسب مركز التكلفة/, 'no report page');
  assert.ok(page.includes('SLS') && page.includes('ADM'), 'the centres are not on the report');
  const mvPage = await (await get('/reports/cost-centers/SLS?period=2027-04')).text();
  assert.match(mvPage, /JE-2027-/, 'the centre page does not name an entry');

  // Closing the period carries each centre on the closing lines, and the report still reads
  // the business afterwards: the close is not a movement.
  const closed = await L.closePeriod(db, COMPANY, '2027-04', 'test');
  assert.ok(closed.entry, 'the close posted no entry');
  const clines = await db.prepare('SELECT * FROM v_journal_lines WHERE entry_id = ?').all(closed.entry.id);
  const centres = new Set(clines.map((l) => l.cost_center).filter(Boolean));
  assert.ok(centres.has('SLS') && centres.has('ADM'), 'the closing entry did not carry the cost centres');
  const after = await L.costCenterReport(db, COMPANY, '2027-04');
  assert.equal(after.totalRevenue, report.totalRevenue, 'closing changed the report by cost centre');
  assert.equal(after.totalNet, report.totalNet, 'closing changed the net by cost centre');
});

test('the invoice payload is checked against ETA\'s published structure, and a gap is visible', async () => {
  const { validateInvoicePayload } = await import('../src/eta-schema.js');
  const payload = await eta.buildDocumentPayload(db, COMPANY, {
    doc_type: 'invoice', doc_no: 'INV-TEST', issue_datetime: '2026-12-12T09:00:00.000Z',
    currency: 'EGP', net_cents: 250000, tax_cents: 35000, total_cents: 285000,
  }, [{
    description: 'كرتونة ورق', item_type: 'EGS', item_code: 'EG-1000001', unit: 'EA',
    quantity_milli: 10000, unit_price_cents: 25000, discount_cents: 0,
    total_cents: 285000, net_cents: 250000, tax_cents: 35000, tax_rate_bp: 1400, item_id: 1,
  }], await db.prepare('SELECT * FROM companies WHERE id = ?').get(COMPANY),
  await db.prepare('SELECT * FROM v_partners WHERE kind = ? AND company_id = ?').get('customer', COMPANY));

  const check = validateInvoicePayload(payload);
  // The payload carries every required field except the issuer signature, which only a
  // signer holding the taxpayer's certificate can produce.
  assert.equal(check.rejected.length, 0, `unexpected rejects: ${JSON.stringify(check.rejected)}`);
  const paths = check.missing.map((m) => m.path);
  assert.deepEqual(paths, ['signatures'], `unexpected gaps: ${JSON.stringify(paths)}`);

  // The page shows it rather than hiding it, and the submit is refused for the same reason.
  const doc = await db.prepare("SELECT * FROM v_documents WHERE status = 'issued' AND doc_type = 'invoice' LIMIT 1").get();
  const html = await (await get(`/invoices/${doc.id}`)).text();
  assert.match(html, /التحقق من بنية المصلحة/, 'the page does not show the structure check');
  assert.ok(html.includes('signatures'), 'the missing field is not named on the page');
  const before = await db.prepare('SELECT COUNT(*) AS n FROM v_eta_submissions').get();
  const submit = await post(`/documents/${doc.id}/submit`, {});
  assert.equal(submit.status, 302);
  assert.match(submit.headers.get('location'), /err=/, 'an incomplete payload was submitted');
  const after = await db.prepare('SELECT COUNT(*) AS n FROM v_eta_submissions').get();
  assert.equal(after.n, before.n, 'a refused submission still wrote an attempt');
});

test('the QR appears only once ETA has given the document an identifier', async () => {
  const { qrSvg, documentQr } = await import('../src/qr.js');
  const svg = qrSvg('a-uuid-value');
  assert.match(svg, /^<svg /, 'no svg was produced');
  assert.ok(svg.includes('<rect'), 'the code has no modules');
  assert.equal(documentQr({ eta_uuid: null }), null, 'a document without a UUID produced a code');
  assert.equal(documentQr({ eta_uuid: 'x' }).uuid, 'x');

  const doc = await db.prepare("SELECT * FROM v_documents WHERE status = 'issued' AND doc_type = 'invoice' LIMIT 1").get();
  const withoutUuid = await (await get(`/invoices/${doc.id}`)).text();
  assert.match(withoutUuid, /لا QR ولا معرّف قبل قبول المصلحة/, 'the page does not say the code is missing');
  assert.ok(!withoutUuid.includes('class="qrbox"'), 'a QR was printed for a document ETA has not accepted');

  await setTenant(db, COMPANY);
  await db.prepare("UPDATE documents SET eta_uuid = ?, eta_state = 'valid' WHERE id = ?").run('8f3c2b1a-uuid', doc.id);
  const withUuid = await (await get(`/invoices/${doc.id}`)).text();
  assert.ok(withUuid.includes('class="qrbox"'), 'no QR once the identifier exists');
  assert.ok(withUuid.includes('8f3c2b1a-uuid'), 'the identifier is not printed');
  await db.prepare("UPDATE documents SET eta_uuid = NULL, eta_state = 'not_submitted' WHERE id = ?").run(doc.id);
});

test('the ETA callbacks answer the ping and store a notification once', async () => {
  const token = await L.etaCallbackToken(db, COMPANY);
  assert.match(token, /^[a-f0-9]{32}$/);
  assert.equal(await L.companyByCallbackToken(db, token), COMPANY);
  assert.equal(await L.companyByCallbackToken(db, 'x'.repeat(32)), null);

  // The ping is what ETA calls during registration, and it needs no session.
  const ping = await fetch(`${base}/eta/callback/${token}/ping`, { redirect: 'manual' });
  assert.equal(ping.status, 200);
  assert.match(await ping.text(), /"ok"/);

  const post = (body) => fetch(`${base}/eta/callback/${token}/notifications`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual',
  });
  const payload = { type: 'accepted', correlationId: 'corr-1', documentUuid: 'uuid-notify-1', status: 'Valid' };
  const first = await post(payload);
  assert.equal(first.status, 200);
  assert.match(await first.text(), /"stored":true/);
  // The same delivery again writes nothing, and still answers 200.
  const again = await post(payload);
  assert.equal(again.status, 200);
  assert.match(await again.text(), /"stored":false/);
  const rows = await L.listEtaNotifications(db, COMPANY);
  assert.equal(rows.filter((r) => r.correlation_id === 'corr-1').length, 1, 'the notification was stored twice');

  // A notification about a document we hold updates that document.
  await setTenant(db, COMPANY);
  const doc = await db.prepare("SELECT * FROM v_documents WHERE status = 'issued' AND doc_type = 'invoice' LIMIT 1").get();
  await db.prepare("UPDATE documents SET eta_uuid = 'uuid-notify-1', eta_state = 'not_submitted' WHERE id = ?").run(doc.id);
  await post({ type: 'accepted', correlationId: 'corr-2', documentUuid: 'uuid-notify-1' });
  const after = await db.prepare('SELECT eta_state FROM v_documents WHERE id = ?').get(doc.id);
  assert.equal(after.eta_state, 'valid', 'the notification did not move the document to valid');

  // A wrong token is a 404, never another company's data.
  const bad = await fetch(`${base}/eta/callback/${'f'.repeat(32)}/ping`, { redirect: 'manual' });
  assert.equal(bad.status, 404);
});

test('the icon set is served without a session, at the sizes the sheet names', async () => {
  const want = {
    'favicon.ico': null, 'favicon.svg': null, 'favicon-16.png': 16, 'favicon-32.png': 32, 'favicon-48.png': 48,
    'icon-96.png': 96, 'icon-128.png': 128, 'icon-384.png': 384, 'apple-touch-icon-180.png': 180,
    'qayd-ios-180.png': 180, 'qayd-pwa-192.png': 192, 'qayd-pwa-512.png': 512,
    'qayd-maskable-512.png': 512, 'qayd-app-icon-1024.png': 1024, 'qayd-lockup-ar-horizontal.png': null,
  };
  for (const [name, size] of Object.entries(want)) {
    const r = await get(`/static/${name}`);
    assert.equal(r.status, 200, `${name} was not served`);
    if (size) {
      // PNG width and height sit in the IHDR, bytes 16 and 20.
      const buf = Buffer.from(await r.arrayBuffer());
      assert.equal(buf.toString('ascii', 1, 4), 'PNG', `${name} is not a png`);
      assert.equal(buf.readUInt32BE(16), size, `${name} is ${buf.readUInt32BE(16)}px wide, not ${size}`);
      assert.equal(buf.readUInt32BE(20), size, `${name} is ${buf.readUInt32BE(20)}px tall, not ${size}`);
    }
  }
  const m = await get('/manifest.webmanifest');
  assert.equal(m.status, 200);
  const j = await m.json();
  assert.equal(j.icons.length, 5, 'the manifest points at the 192, the 512, the maskable 512, the 1024 master and the svg');
  assert.ok(j.icons.some((i) => i.purpose === 'maskable'), 'the manifest has no maskable icon');
  for (const i of j.icons) assert.equal((await get(i.src)).status, 200, `${i.src} from the manifest is missing`);

  const shell = await (await get('/accounts')).text();
  assert.ok(shell.includes('/static/favicon.ico'), 'the app shell has no favicon');
  assert.ok(shell.includes('/manifest.webmanifest'), 'the app shell has no manifest');
  assert.ok(shell.includes('theme-color'), 'the app shell has no theme colour');
  const signin = await (await get('/signin')).text();
  // The mark is the vector, so it is sharp at 1x, 2x and 3x by construction and takes the
  // theme's colour. The wordmark is Cairo text, which is why the two dots on the ق and the
  // two on the ي survive at every size: at 73x32 a raster lockup merged them and the word
  // read as "جيد". This pins that outcome, not a file.
  // This used to require the approved indigo PNG lockup. The owner then decided the mark stays
  // his while the identity changes: same shape, new colour and new type. So what is pinned now
  // is the artwork itself - the traced vector, drawn as a mask so it takes the surface's colour -
  // and the wordmark as Cairo text, which keeps the dots on the ق and the ي at any size.
  assert.ok(signin.includes("url('/static/qayd-mark.svg')"), 'the sign-in header draws the approved artwork');
  assert.ok(!signin.includes('qayd-lockup-ar-horizontal'), 'the raster lockup is no longer used there');
  assert.match(signin, /class="wm">[^<]*(قيد|Qayd)<small>QAYD<\/small>/, 'the wordmark is text, not a picture');
  assert.ok(!signin.includes('جيد'), 'the wordmark reads جيد');
  const mark = await get('/static/qayd-mark.svg');
  assert.equal(mark.status, 200, 'the vector mark is not served');
  const svg = await mark.text();
  assert.match(svg, /<svg[^>]+viewBox="0 0 1024 1024"/, 'the mark is not a scalable vector');
  assert.match(svg, /<path d="M /, 'the mark has no path');
  assert.doesNotMatch(svg, /image|base64|\.png/, 'the mark embeds a raster');
  const tile = await get('/static/qayd-mark-tile.svg');
  assert.equal(tile.status, 200, 'the tab icon is not served');
  assert.match(await tile.text(), /<svg/, 'the tab icon is not a vector');
  // Every surface that shows the mark uses the same vector.
  // The app shell keeps the vector mark in its own sidebar; the sign-in page uses the approved
  // lockup instead, and neither masks a raster.
  assert.ok(shell.includes('/static/qayd-mark.svg'), 'the app shell does not use the vector mark');
  for (const [name, html] of [['the app shell', shell], ['the sign-in page', signin]]) {
    assert.ok(!html.includes('qayd-glyph-transparent-1024.png'), `${name} still masks a raster`);
  }
  assert.ok(signin.includes('favicon.svg'), 'the sign-in page has no tab icon');
});

test('the demo company says it is demo data on the screen you land on', async () => {
  const html = await (await get('/')).text();
  assert.match(html, /هذه بيانات تجريبية/, 'the dashboard does not say the data is a demo');
  assert.match(html, /ليست دفاتر شركة حقيقية/, 'the notice does not say the numbers are not real books');
  // A company that was not seeded carries no notice.
  const id = await (await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES ('حقيقية', 'Real', '999', '0000', '2026-12-01') RETURNING id").get()).id;
  const before = await db.prepare("SELECT COUNT(*) AS n FROM company_settings WHERE company_id = ? AND key = 'demo_data'").get(id);
  assert.equal(before.n, 0, 'a new company was marked as demo data');
  await db.prepare('DELETE FROM companies WHERE id = ?').run(id);
});

test('the income statement can be read against another period', async () => {
  assert.equal(L.previousPeriod('2026-01'), '2025-12');
  assert.equal(L.previousPeriod('2026-12'), '2026-11');
  const cur = await L.incomeStatement(db, COMPANY, ...Object.values(L.periodRange('2026-12')));
  const prev = await L.incomeStatement(db, COMPANY, ...Object.values(L.periodRange('2026-11')));
  const html = await (await get('/reports/income?period=2026-12&compare=2026-11')).text();
  assert.match(html, /مقارنة مع/, 'no comparison card on the page');
  assert.ok(html.includes(money.fmtMoney(cur.net)), 'the current net is not on the page');
  assert.ok(html.includes(money.fmtMoney(prev.totalRevenue)), 'the comparison revenue is not on the page');
  assert.ok(html.includes(money.fmtMoney(cur.net - prev.net)), 'the change is not on the page');
  // Without asking, the comparison is the month before.
  const dflt = await (await get('/reports/income?period=2026-12')).text();
  assert.match(dflt, /مقارنة مع/, 'the default comparison is missing');
});

test('a company that has books cannot be deleted', async () => {
  await setTenant(db, COMPANY);
  await assert.rejects(async () => db.prepare('DELETE FROM companies WHERE id = ?').run(COMPANY), /GUARDED/);
  // An empty company can go: the guard is about books, not about companies as such.
  const empty = await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES ('فارغة', 'Empty', '999', '0000', '2026-12-01') RETURNING id").get();
  const gone = await db.prepare('DELETE FROM companies WHERE id = ?').run(empty.id);
  assert.equal(gone.changes, 1, 'an empty company could not be deleted');
});

test('tenant isolation is enforced by the database', async () => {
  await setTenant(db, COMPANY);
  const nilDocs = (await db.prepare('SELECT COUNT(*) AS n FROM v_documents').get()).n;
  assert.ok(nilDocs > 0);
  const nilIds = (await db.prepare('SELECT id FROM v_documents').all()).map((r) => r.id);
  await setTenant(db, 2);
  const deltaIds = (await db.prepare('SELECT id FROM v_documents').all()).map((r) => r.id);
  assert.equal(deltaIds.length, 1, 'company 2 sees exactly its own one document');
  assert.ok(!deltaIds.some((id) => nilIds.includes(id)), 'company 2 must not see company 1 documents');
  // The chart is the workbook's: one account per row of شجرة الحسابات plus the detail accounts the
  // product adds where the workbook stops at a header. The number is derived, not written down.
  const { HANDS_CHART } = await import('../src/chart-hands.js');
  const { SYSTEM_ACCOUNTS } = await import('../src/accounts.js');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM v_accounts').get()).n, HANDS_CHART.length + SYSTEM_ACCOUNTS.length, 'company 2 sees only its own chart');
  // Writing a row for another company while the tenant is company 2 is refused.
  await assert.rejects(async () => {
    await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, normal_side) VALUES (1, '9999', 'x', 'x', 'asset', 'debit')`).run();
  }, /TENANT_VIOLATION/);
  await setTenant(db, COMPANY);
});

test('the ETA payload carries every required field and submission is an honest seam', async () => {
  await setTenant(db, COMPANY);
  const invoice = await db.prepare("SELECT * FROM v_documents WHERE doc_type = 'invoice' AND status = 'issued' ORDER BY id LIMIT 1").get();
  const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ?').all(invoice.id);
  const company = await L.getCompany(db, COMPANY);
  const partner = await db.prepare('SELECT * FROM v_partners WHERE id = ?').get(invoice.partner_id);
  const payload = await eta.buildDocumentPayload(db, COMPANY, invoice, lines, company, partner);
  for (const key of ['issuer', 'receiver', 'documentType', 'documentTypeVersion', 'dateTimeIssued', 'taxpayerActivityCode', 'internalId', 'invoiceLines', 'totalSalesAmount', 'netAmount', 'taxTotals', 'totalAmount', 'signatures']) {
    assert.ok(key in payload, `payload is missing ${key}`);
  }
  assert.equal(payload.documentType, 'i');
  assert.equal(payload.documentTypeVersion, '1.0');
  assert.equal(payload.issuer.id, company.rin);
  assert.match(payload.dateTimeIssued, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(payload.invoiceLines[0].taxableItems[0].taxType, 'T1');
  assert.equal(payload.totalAmount, Number((invoice.total_cents / 100).toFixed(5)));

  const result = await eta.submitDocument(db, COMPANY, invoice.id);
  assert.equal(result.state, 'pending_credentials');
  assert.ok(result.missing.length >= 3);
  const attempt = await db.prepare('SELECT * FROM v_eta_submissions WHERE document_id = ? ORDER BY attempt DESC LIMIT 1').get(invoice.id);
  assert.equal(attempt.state, 'pending_credentials');
  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(invoice.id);
  assert.equal(doc.eta_state, 'pending_credentials');
});

test('trial balance stays balanced after the whole cycle', async () => {
  await setTenant(db, COMPANY);
  const tb = await L.trialBalance(db, COMPANY, '9999-12-31');
  assert.equal(tb.balanced, true);
  assert.equal(tb.totalDebit, tb.totalCredit);
});

test('VAT arithmetic rounds half up on piastres', async () => {
  assert.equal(money.roundHalfUp(105, 10), 11);
  assert.equal(money.roundHalfUp(104, 10), 10);
  assert.equal(money.roundHalfUp(0, 10), 0);
});

// ---------- invoice line cells: two numbers must never render as one ----------
//
// The defect these tests exist for: in an RTL page, a rate and an amount in adjacent
// elements with no separator and no bidi isolation collapse into one number on screen
// ("14%1,400.00", "200.0020"). A screenshot catches that only if someone crops it, so
// the check is a test: the markup is asserted structurally, and the rendered geometry
// is measured in a real browser.

function cellHtml(html, cls) {
  const m = html.match(new RegExp('<div class="li-' + cls + '[^"]*">([\\s\\S]*?)</div>'));
  assert.ok(m, `cell .li-${cls} not found in the rendered page`);
  return m[1];
}

// One document of each type, creating the credit note if no earlier test made one,
// so these checks stand on their own whatever order the runner picks.
async function oneOfEachType() {
  await setTenant(db, COMPANY);
  const sales = await db.prepare("SELECT * FROM v_documents WHERE doc_type = 'invoice' AND status = 'issued' ORDER BY id LIMIT 1").get();
  const purch = await db.prepare("SELECT * FROM v_documents WHERE doc_type = 'purchase_invoice' ORDER BY id LIMIT 1").get();
  let credit = await db.prepare("SELECT * FROM v_documents WHERE doc_type = 'credit_note' ORDER BY id DESC LIMIT 1").get();
  if (!credit && sales) {
    const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ? ORDER BY line_no').all(sales.id);
    await post('/invoices/credit', {
      partner_id: String(sales.partner_id),
      reference_document_id: String(sales.id),
      issue_date: '2026-12-15',
      'item_id': [String(lines[0].item_id)],
      'description': ['إشعار دائن للاختبار'],
      'qty': ['1'],
      'price': [(lines[0].unit_price_cents / 100).toFixed(2)],
      'discount': ['0'],
      'tax_code_id': [String(lines[0].tax_code_id)],
    });
    credit = await db.prepare("SELECT * FROM v_documents WHERE doc_type = 'credit_note' ORDER BY id DESC LIMIT 1").get();
  }
  assert.ok(sales && purch && credit, 'need one document of each type');
  return [sales, purch, credit];
}

test('invoice line cells keep the money and its rate as separate, isolated runs', async () => {
  const docs = await oneOfEachType();
  for (const doc of docs) {
    const line = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ? ORDER BY line_no LIMIT 1').get(doc.id);
    const vatText = `${money.fmtMoney(line.tax_cents)} (${line.tax_rate_bp / 100}%)`;
    const qtyText = `${line.quantity_milli / 1000} × ${money.fmtMoney(line.unit_price_cents)}`;
    for (const lang of ['ar', 'en']) {
      const html = await (await get(`/invoices/${doc.id}?lang=${lang}`)).text();

      // The VAT cell: money first, then the rate in parentheses, whitespace between two
      // <bdi> isolates, nothing else. This fails on "14%1,400.00".
      const vat = cellHtml(html, 'vat').replace(/<span class="li-lbl">[^<]*<\/span>/, '');
      assert.match(vat, /^<bdi class="mono">[\d,]+\.\d{2}<\/bdi>\s+<bdi class="rate[^"]*">\(\d+(?:\.\d+)?%\)<\/bdi>$/,
        `${doc.doc_type} ${lang}: VAT cell is not money-then-rate as two isolated runs: ${vat}`);
      assert.equal(vat.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(), vatText,
        `${doc.doc_type} ${lang}: VAT cell should read "${vatText}"`);

      // The quantity line: quantity, the multiplication sign, the unit price, three
      // separate runs. This fails on "200.0020".
      const qx = html.match(/<span class="li-qx">([\s\S]*?)<\/span>\s*<\/div>/);
      assert.ok(qx, `${doc.doc_type} ${lang}: stacked quantity line missing`);
      assert.match(qx[1],
        /^<bdi class="mono">[\d.]+<\/bdi> <span class="op">×<\/span> <bdi class="mono">[\d,]+\.\d{2}<\/bdi>$/,
        `${doc.doc_type} ${lang}: quantity line is not three isolated runs: ${qx[1]}`);
      assert.equal(qx[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(), qtyText,
        `${doc.doc_type} ${lang}: quantity line should read "${qtyText}"`);

      // The two merged shapes this test exists for.
      assert.doesNotMatch(html, /\d%\d/, `${doc.doc_type} ${lang}: a rate is glued to an amount`);
      assert.doesNotMatch(html, />\d+\.\d{2}\d+\.\d{2}</, `${doc.doc_type} ${lang}: two amounts are glued together`);
    }
  }
});

test('the numbers in those cells do not touch on screen, at 390 and at 1280', async (t) => {
  const chrome = ['google-chrome', 'chromium', 'chromium-browser'].find((bin) => {
    for (const dir of ['/usr/bin', '/usr/local/bin', '/opt/google/chrome']) {
      try { fs.accessSync(`${dir}/${bin}`, fs.constants.X_OK); return true; } catch { /* keep looking */ }
    }
    return false;
  });
  if (!chrome) { t.skip('no Chrome on this machine, so the rendered geometry cannot be measured'); return; }
  const docs = await oneOfEachType();
  for (const doc of docs) {
    for (const w of [390, 1280]) {
      const inner = `/invoices/${doc.id}`;
      const url = `${base}/__frame?w=${w}&h=1600&probe=1&u=${encodeURIComponent(inner)}`;
      // async, not sync: the server lives in this process, and a blocked event loop
      // means the browser waits forever for the page it was sent to fetch.
      const { stdout } = await execFileAsync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
        '--window-size=1500,1800', '--virtual-time-budget=4000', '--dump-dom', url], { maxBuffer: 64 * 1024 * 1024 });
      const dom = stdout.toString();
      const attr = dom.match(/data-probe="([^"]*)"/);
      assert.ok(attr, `${doc.doc_type} @${w}: the page never reported its geometry`);
      const probe = JSON.parse(attr[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
      assert.ok(probe.vat.length > 0, `${doc.doc_type} @${w}: no VAT cell measured`);
      const gaps = (runs) => {
        const sorted = [...runs].sort((a, b) => a.l - b.l);
        const out = [];
        for (let i = 1; i < sorted.length; i += 1) out.push(sorted[i].l - sorted[i - 1].r);
        return out;
      };
      for (const cell of probe.vat) {
        assert.equal(cell.length, 2, `${doc.doc_type} @${w}: VAT cell should be two runs, got ${cell.length}`);
        for (const gap of gaps(cell)) {
          assert.ok(gap >= 2, `${doc.doc_type} @${w}: VAT amount and rate are ${gap}px apart, they read as one number`);
        }
      }
      if (w === 390) {
        assert.ok(probe.qx.length > 0, `${doc.doc_type} @390: no stacked quantity line measured`);
        for (const cell of probe.qx) {
          assert.equal(cell.length, 3, `${doc.doc_type} @390: quantity line should be three runs, got ${cell.length}`);
          for (const gap of gaps(cell)) {
            assert.ok(gap >= 2, `${doc.doc_type} @390: quantity, sign and price are ${gap}px apart, they read as one number`);
          }
        }
      }
    }
  }
});

// The list used to render every document in one page: on a 3,000-invoice month that
// was 1.08 MB of HTML, which is the slow-phone problem in miniature. This fails if
// the page ever grows past one page of rows again.
test('the invoices list sends one page of rows, not the whole ledger', async () => {
  await setTenant(db, COMPANY);
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' ORDER BY id LIMIT 1").get();
  const ins = await db.prepare(`INSERT INTO documents (company_id, doc_type, issue_datetime, partner_id,
      net_cents, tax_cents, total_cents, status, eta_state, created_at)
    VALUES (?, 'invoice', ?, ?, 1000, 140, 1140, 'draft', 'not_submitted', ?)`);
  for (let i = 0; i < 60; i += 1) {
    await ins.run(COMPANY, `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T09:00:00.000Z`, partner.id, '2026-11-01T09:00:00Z');
  }
  const res = await get('/invoices');
  assert.equal(res.status, 200);
  // The page also carries the import panel, whose own row template is a string inside its script:
  // it is not a row the server sent, so the scripts and styles come out before rows are counted.
  const html = (await res.text()).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  const rows = (html.match(/<tr><td/g) || []).length;
  assert.ok(rows > 0, 'the list rendered no rows');
  assert.ok(rows <= 50, `the list sent ${rows} rows, more than one page of 50`);
  assert.match(html, /class="q-pager"/, 'no pager on a list that has more than one page');
  assert.match(html, /page=2/, 'no next-page link');

  // The filter field prints dd/mm/yyyy and an old link carries ISO: both narrow the same way, and
  // an empty field narrows nothing. The empty case is the one that broke: it reached the parser,
  // which answers an empty value with today, and the list silently showed only today.
  const unfiltered = (await (await get('/invoices')).text()).match(/<tr><td/g) || [];
  const dayFirst = (await (await get('/invoices?from=01%2F11%2F2026&to=30%2F11%2F2026')).text()).match(/<tr><td/g) || [];
  const iso = (await (await get('/invoices?from=2026-11-01&to=2026-11-30')).text()).match(/<tr><td/g) || [];
  const emptyField = (await (await get('/invoices?from=&to=')).text()).match(/<tr><td/g) || [];
  assert.ok(unfiltered.length > 0, 'no rows without a filter');
  assert.equal(dayFirst.length, unfiltered.length, 'a dd/mm/yyyy filter lost rows the unfiltered list has');
  assert.equal(iso.length, dayFirst.length, 'ISO and dd/mm/yyyy disagree');
  assert.equal(emptyField.length, unfiltered.length, 'an empty date field acted as a filter');

  const second = await (await get('/invoices?page=2')).text();
  const rows2 = (second.match(/<tr><td/g) || []).length;
  assert.ok(rows2 > 0 && rows2 <= 50, `page 2 sent ${rows2} rows`);
  assert.ok(rows2 !== rows || second !== html, 'page 2 is identical to page 1');

  // A page number past the end must not error or show nothing.
  const far = await get('/invoices?page=999');
  assert.equal(far.status, 200);
});

// A reader orders a list by what they can see: the date, then the number. Documents issued on
// the same day used to come back in the order they were created, which put 0003 above 0006.
test('the list reads newest first, by date then by number', async () => {
  await setTenant(db, COMPANY);
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' ORDER BY id LIMIT 1").get();
  const ins = await db.prepare(`INSERT INTO documents (company_id, doc_type, issue_datetime, partner_id,
      net_cents, tax_cents, total_cents, status, eta_state, created_at)
    VALUES (?, 'invoice', ?, ?, 1000, 140, 1140, 'draft', 'not_submitted', ?)`);
  // Two on the same day (inserted in the wrong order), one older.
  const same = '2027-10-09T09:00:00.000Z';
  const a = await ins.run(COMPANY, same, partner.id, '2026-10-01T09:00:00Z');
  const b = await ins.run(COMPANY, same, partner.id, '2026-10-02T09:00:00Z');
  const older = await ins.run(COMPANY, '2027-09-01T09:00:00.000Z', partner.id, '2027-10-03T09:00:00Z');
  const { listDocuments } = await import('../src/ledger.js');
  const rows = await listDocuments(db, COMPANY, { excludeType: 'purchase_invoice', limit: 50 });
  const order = rows.map((r) => r.id);
  assert.ok(order.indexOf(Number(b.lastInsertRowid)) < order.indexOf(Number(a.lastInsertRowid)),
    'two documents on the same day read newest number first');
  assert.ok(order.indexOf(Number(a.lastInsertRowid)) < order.indexOf(Number(older.lastInsertRowid)),
    'a newer date comes before an older one');
  assert.equal(rows[0].issue_datetime.slice(0, 10) >= rows[1].issue_datetime.slice(0, 10), true,
    'the first row is the newest date');
});

// The trend used to plot only the months that had entries, so its bars drifted apart as
// the ledger filled. It is a fixed twelve-month window now, and every label has to fit:
// a month name clipped to an ellipsis on a phone is the same as no label at all.
// The shape a page shows while the next one loads has to be the shape of the page that is
// coming. One generic block for every screen makes the page jump when the real content
// arrives, which is the thing a loading shape exists to prevent.
test('the loading shape matches the page it is loading', async () => {
  const expected = {
    '/': 'dashboard',
    '/invoices': 'list',
    '/inventory': 'list',
    '/accounts': 'list',
    '/invoices/new': 'form',
    '/invoices/1': 'split',
    '/items': 'list',
    '/items/1': 'split',
  };
  for (const [route, shape] of Object.entries(expected)) {
    const html = await (await get(route)).text();
    const m = html.match(/<div class="navsk" data-skel="([a-z]+)"/);
    assert.ok(m, `${route}: no loading shape at all`);
    assert.equal(m[1], shape, `${route}: the loading shape is ${m[1]}, but the page is a ${shape}`);
  }
  // It is decoration for the eye only: a screen reader must not read a placeholder.
  const html = await (await get('/')).text();
  assert.match(html, /<div class="navsk" data-skel="dashboard" aria-hidden="true">/);
});

// A label has to agree with the value beside it. A column of figures that answers "service"
// is a label promising a number and a value refusing to be one, and a header asking about
// posting whose values say "header account" answers a different question than it asks.
test('a numeric column holds numbers, and a header asks the question its values answer', async () => {
  const pages = ['/inventory', '/items', '/accounts', '/entries', '/reports/trial-balance'];
  for (const route of pages) {
    const html = await (await get(route)).text();
    for (const [, attrs, body] of [...html.matchAll(/<td([^>]*class="[^"]*\bnum\b[^"]*"[^>]*)>([\s\S]*?)<\/td>/g)]) {
      const text = body.replace(/<[^>]*>/g, '').trim();
      if (!text) continue;
      assert.match(text, /^[\d.,\u0660-\u0669#%٪\s—\-]+$/,
        `${route}: a numeric cell says ${JSON.stringify(text)}, which is not a number`);
    }
  }
  // The chart of accounts column that says whether an account takes entries.
  const accounts = await (await get('/accounts')).text();
  assert.ok(!/نوع الحساب/.test(accounts) || !/الترحيل/.test(accounts), 'two headers for one column');
  assert.match(accounts, /نوع الحساب/, 'the account kind column is not named for what it shows');
  assert.match(accounts, /قابل للترحيل/, 'the postable account is not described in words');
});

// The callback URLs ETA registers are printed on a customer's screen. Built from the request they
// carry whatever host served it, so a run on a laptop printed http://localhost:7070 to the person
// who was reading about their tax integration. The company's public address wins when it is set.
test('the callback URLs use the public address, not whatever host served the page', async () => {
  await setTenant(db, COMPANY);
  const set = await post('/settings/public-url', { public_url: 'https://qayd.example.com/' });
  assert.equal(set.status, 302, 'the address was not accepted');
  const html = await (await get('/settings')).text();
  assert.match(html, /https:\/\/qayd\.example\.com\/eta\/callback\//, 'the public address is not used');
  assert.doesNotMatch(html, /127\.0\.0\.1:\d+\/eta\/callback/, 'a development host reached the screen');

  const bad = await post('/settings/public-url', { public_url: 'qayd.example.com' });
  assert.match(bad.headers.get('location') || '', /err=/, 'an address with no scheme was accepted');
  const after = await (await get('/settings')).text();
  assert.match(after, /https:\/\/qayd\.example\.com\/eta\/callback\//, 'a refused address overwrote the saved one');

  await post('/settings/public-url', { public_url: '' });
  const cleared = await (await get('/settings')).text();
  assert.doesNotMatch(cleared, /qayd\.example\.com/, 'clearing the address left it on the screen');
});

// A word the program writes itself is read in the language of the screen. Only the record's
// own data keeps the form it was entered in: a customer's name, a supplier's number, a note.
test('the interface never shows its own labels in the other language', async () => {
  const { refText } = await import('../src/i18n.js');
  assert.equal(refText('ar', 'opening'), 'رصيد افتتاحي');
  // The number comes before its own mark in Arabic. A line that ends in "#14" is reordered by the
  // bidi algorithm and reaches the reader as "14#", which is what the design review caught.
  assert.equal(refText('ar', 'invoice', 14), 'فاتورة رقم 14', 'the kind is translated and the number is not');
  assert.ok(!/#\d/.test(refText('ar', 'invoice', 14)), 'no "#" before a number in an Arabic line');
  assert.equal(refText('en', 'purchase_invoice', 1), 'Purchase invoice #1');
  assert.equal(refText('ar', 'something_new'), 'something_new', 'an unknown kind is shown as it is, never invented');

  const { whyText } = await import('../src/eta-schema.js');
  const reason = { en: 'required by the structure', ar: 'مطلوب في البنية' };
  assert.equal(whyText(reason, 'ar'), 'مطلوب في البنية');
  assert.equal(whyText(reason, 'en'), 'required by the structure');

  // The stock screen prints those kinds, so the Arabic page must not carry the raw codes.
  const html = await (await get('/inventory')).text();
  assert.match(html, /رصيد افتتاحي/, 'the opening balance is not named in Arabic');
  assert.ok(!/>opening</.test(html), 'a raw movement kind is printed on the Arabic page');
  assert.ok(!/invoice #\d/.test(html), 'a raw movement kind is printed on the Arabic page');
  assert.ok(!/required by the structure/.test(html), 'an English reason is printed on the Arabic page');
});

// An item used to exist only as a row in a list: there was nowhere to look at one. On a
// tablet the list stays beside the record, so a person can move from item to item without
// going back; on a phone the record has the screen to itself.
test('an item has its own page, and the list links to it', async () => {
  const list = await (await get('/items')).text();
  const link = list.match(/<a href="\/items\/(\d+)"/);
  assert.ok(link, 'the items list does not link to any item');
  const res = await get('/items/' + link[1]);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /class="split split--detail"/, 'the item page is not a list-and-record page');
  assert.match(html, /class="facts"/, 'the item page has no facts block');
  assert.match(html, /aria-current="page"/, 'the item being shown is not marked in the list');
  const missing = await get('/items/999999');
  assert.equal(missing.status, 404, 'a missing item answered with a page instead of a 404');
});

// On a phone the stock screens are read standing up, one hand, in a hurry. Every table on
// them becomes one card per row, and a cell without a column name is a number with no
// meaning beside it. Both the stock table and the movements log have to carry it, because
// the log is the one that grows: a table added later without .stack silently brings back a
// sideways scroll.
test('every table on the stock screens stacks on a phone, and names its columns', async () => {
  const html = await (await get('/inventory')).text();
  // The import preview is a sheet, not a list: it keeps the spreadsheet's own columns and scrolls
  // sideways inside its own box, so it is checked for that instead of for .stack.
  const tables = [...html.matchAll(/<table([^>]*)>([\s\S]*?)<\/table>/g)]
    .filter(([, attrs]) => !/q-import-table/.test(attrs));
  assert.ok(tables.length >= 2, `the stock screen has ${tables.length} tables`);
  for (const [, attrs, body] of tables) {
    assert.match(attrs, /class="[^"]*\bstack\b/, 'a table on this screen is missing .stack');
    const rows = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1); // skip the head row
    for (const [, row] of rows) {
      const cells = [...row.matchAll(/<td([^>]*)>/g)].map((m) => m[1]);
      assert.ok(cells.length, 'a row has no cells');
      // One cell may be the card's title - the server may name it, or the page may promote the
      // first cell itself. Every other cell must say which column it is.
      const titled = cells.filter((a) => /stack-title/.test(a)).length;
      assert.ok(titled <= 1, `a row has ${titled} title cells, it can have at most one`);
      const named = cells.filter((a) => /data-label="/.test(a)).length;
      assert.ok(cells.length - named <= 1, `${cells.length - named} cells have no column name`);
    }
  }
  if (/q-import-table/.test(html)) {
    assert.match(html, /<div class="q-import-tablewrap"><table class="q-import-table">/,
      'the sheet preview scrolls inside its own box instead of stacking');
  }
});

test('the dashboard plots twelve months and every label fits', async () => {
  const html = await (await get('/')).text();
  // Two series per month: the revenue bar and the VAT bar. Twelve of each, no more.
  const bars = [...html.matchAll(/<rect class="bar-a([^"]*)" x="([\d.]+)"/g)];
  assert.equal(bars.length, 12, `the chart drew ${bars.length} revenue bars, not twelve`);
  const vatBars = [...html.matchAll(/<rect class="bar-b([^"]*)" x="([\d.]+)"/g)];
  assert.equal(vatBars.length, 12, `the chart drew ${vatBars.length} VAT bars, not twelve`);
  const block = html.match(/<div class="chart-x"[^>]*data-periods="([^"]*)"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(block, 'no chart axis');
  const periods = block[1].split(',');
  const labels = [...block[2].matchAll(/<span title="([^"]*)">([^<]*)<\/span>/g)].map((m) => m[2]);
  assert.equal(labels.length, 12, `the axis has ${labels.length} labels`);

  // The window is twelve consecutive months, oldest first, with no gap and no repeat.
  assert.equal(periods.length, 12, `the window has ${periods.length} months`);
  for (let i = 1; i < periods.length; i += 1) {
    const [py, pm] = periods[i - 1].split('-').map(Number);
    const next = new Date(Date.UTC(py, pm, 1)).toISOString().slice(0, 7);
    assert.equal(periods[i], next, `the window jumps from ${periods[i - 1]} to ${periods[i]}`);
  }

  // A label has to be one of the twelve names in full. Arabic has no three-letter month
  // abbreviation, so a shorter label is a name that was cut in half, not an abbreviation.
  // No label carries a year, whatever years the window covers: "September 2026" is 90px in the
  // 43px cell a twelve-month axis gives it at 1280, so it was drawn over its neighbour. The
  // window's own range belongs in the chart's description, not in twelve crowded cells.
  const { MONTHS_SHORT, fmtMonthShort, fmtPeriod } = await import('../src/i18n.js');
  labels.forEach((l, i) => {
    assert.ok(MONTHS_SHORT.ar.includes(l), `label "${l}" is not a whole month name`);
    assert.equal(l, fmtMonthShort(periods[i], 'ar'), `label ${i} names a different month than its slot`);
    assert.ok(!/\d{4}/.test(l), `label "${l}" carries a year`);
  });
  // The range the labels no longer carry is said in words, on the same chart.
  const described = html.match(/aria-label="الإيرادات والضريبة، من ([^"]+)"/);
  assert.ok(described, 'the chart does not describe its own range');
  assert.match(described[1], new RegExp(fmtPeriod(periods[0], 'ar')));
  assert.match(described[1], new RegExp(fmtPeriod(periods[periods.length - 1], 'ar')));

  // The axis is read right to left, like the page, so the oldest month is the rightmost
  // label and the newest is the leftmost. The bars used to be drawn left to right inside
  // the SVG, which put every bar under the wrong month: the highlighted current month
  // stood over January. A bar that sits over a label naming another month says something
  // it does not, so the drawing is checked here rather than eyeballed.
  const xs = bars.map((m) => Number(m[2]));
  const now = bars.filter((m) => /\bnow\b/.test(m[1]));
  assert.equal(now.length, 1, 'exactly one bar is the current month');
  assert.equal(Number(now[0][2]), Math.min(...xs), 'the current-month bar is not the leftmost');
});

// Financial statements, checked against the ledger rather than against themselves: the
// test sums the same lines with its own SQL and compares. A statement that balances only
// because both sides came from the same wrong number would pass a weaker test.
test('the balance sheet balances against the ledger itself', async () => {
  await setTenant(db, COMPANY);
  const sums = await db.prepare(`SELECT a.type AS type,
      COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
    FROM v_accounts a JOIN v_journal_lines l ON l.account_code = a.code
    GROUP BY a.type`).all();
  const by = Object.fromEntries(sums.map((r) => [r.type, Number(r.net)]));

  const bs = await L.balanceSheet(db, COMPANY, '9999-12-31');
  assert.equal(bs.totalAssets, by.asset, 'assets do not match the ledger');
  assert.equal(bs.totalLiabilities, -by.liability, 'liabilities do not match the ledger');
  // profit + revenue + expense is zero whether or not a period has been closed, and it avoids
  // the signed-zero trap of writing the same equation as profit = -revenue - expense.
  assert.equal(bs.profit + by.revenue + by.expense, 0, 'profit does not match revenue less expenses');
  assert.ok(bs.balanced, 'the balance sheet does not balance');
  assert.equal(bs.totalAssets, bs.totalLiabilities + bs.totalEquityAndProfit);

  // The same equation has to hold at an earlier date, not only at the end of the books.
  const early = await L.balanceSheet(db, COMPANY, '2026-11-30');
  assert.ok(early.balanced, 'the balance sheet does not balance at an earlier date');

  const html = await (await get('/reports/balance-sheet')).text();
  assert.match(html, /الميزانية العمومية/, 'no balance sheet heading');
  assert.match(html, /متوازنة/, 'the page does not say it balances');
  assert.ok(html.includes(money.fmtMoney(bs.totalAssets)), 'the asset total is not on the page');
  const en = await (await get('/reports/balance-sheet?lang=en')).text();
  assert.match(en, /Balance sheet/);
  assert.match(en, /Assets = liabilities/);
});

test('the income statement is the period movement of the same entries', async () => {
  await setTenant(db, COMPANY);
  const range = L.periodRange('2026-12');
  const rows = await db.prepare(`SELECT a.type AS type,
      COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
    FROM v_accounts a JOIN v_journal_lines l ON l.account_code = a.code
    -- The closing entry is not a movement of the business: the income statement reports the
    -- period as it was traded, so its own close is excluded from the reference sum too.
    WHERE l.entry_id IN (SELECT id FROM v_journal_entries
                          WHERE entry_date >= ? AND entry_date <= ? AND source <> 'closing')
    GROUP BY a.type`).all(range.from, range.to);
  const by = Object.fromEntries(rows.map((r) => [r.type, Number(r.net)]));

  const stmt = await L.incomeStatement(db, COMPANY, range.from, range.to);
  assert.equal(stmt.totalRevenue, -(by.revenue || 0), 'revenue does not match the ledger');
  assert.equal(stmt.totalExpense, by.expense || 0, 'expenses do not match the ledger');
  assert.equal(stmt.net, stmt.totalRevenue - stmt.totalExpense);

  // The period is named here: the default is the latest period with entries, and another
  // test posts into a later period, so an unqualified request would answer for that one.
  const html = await (await get('/reports/income?period=2026-12')).text();
  assert.match(html, /قائمة الدخل/, 'no income statement heading');
  assert.ok(html.includes(money.fmtMoney(stmt.net)), 'net income is not on the page');
  const en = await (await get('/reports/income?lang=en')).text();
  assert.match(en, /Income statement/);
  assert.match(en, /Net profit|Net loss/);
});

test('both statements are in the navigation', async () => {
  const html = await (await get('/')).text();
  assert.match(html, /reports\/income/, 'income statement is not in the nav');
  assert.match(html, /reports\/balance-sheet/, 'balance sheet is not in the nav');
});

// A hosted Postgres sits behind a transaction pooler, so the tenant must not be a session
// setting: the next request could land on the same backend and inherit it. This proves the
// setting is gone once the transaction that made it has committed.
test('the tenant is scoped to the transaction, not to the connection', async (t) => {
  if (db.driver !== 'postgres') {
    t.skip('SQLite keeps the tenant in a row, not on a connection');
    return;
  }
  await withConnection(db, async () => {
    await setTenant(db, COMPANY);
    const inside = await db.prepare("SELECT current_setting('qayd.company_id', true) AS v").get();
    assert.equal(String(inside.v), String(COMPANY), 'the tenant was not visible inside its own transaction');
  });
  const client = await db.pool.connect();
  try {
    const after = (await client.query("SELECT coalesce(current_setting('qayd.company_id', true), '') AS v")).rows[0].v;
    assert.equal(after, '', 'the tenant outlived its transaction and would leak to the next pooled request');
  } finally {
    client.release();
  }
});

// A date typed the way the field shows it - 17/12/2026 - must be read as the 17th of December,
// never as a month of 17 and never rejected as unparseable. Earlier tests in this file close a
// period, so a refusal that names the period is allowed; a refusal about the date is not.
test('a day-first date typed into the form is read as that day', async () => {
  const r = await post('/entries', {
    date: '17/12/2026', memo: 'قيد بتاريخ مكتوب يوم أولاً',
    'account_code': [ACCOUNTS.banks, ACCOUNTS.sales], 'debit': ['250.00', '0'], 'credit': ['0', '250.00'],
    'description': ['تحصيل', 'إيراد'],
  });
  const where = decodeURIComponent(r.headers.get('location') || '');
  const posted = /\/entries\/\d+/.test(where);
  if (posted) {
    const detail = await (await get(where.split('?')[0])).text();
    assert.ok(detail.includes('17/12/2026'), 'the entry reads as the 17th of December');
  } else {
    const message = decodeURIComponent((where.match(/[?&]err=([^&]*)/) || [])[1] || '');
    assert.ok(!/تاريخ غير|invalid date|unparseable/i.test(message), 'the date itself was refused: ' + message);
    assert.match(message, /الفترة|period/i, 'the only allowed refusal is a closed period: ' + message);
  }
});

test('the dashboard and the VAT return open on the same period, and the dashboard can change it', async () => {
  // The period is one function for both screens: the month of the latest posted entry. A figure
  // from another month stays reachable through the dashboard's own picker, so unifying the
  // period never hides a number that was on the screen before.
  const home = await (await get('/')).text();
  const vat = await (await get('/reports/vat')).text();
  const dashPeriod = (home.match(/id="dash-period"[\s\S]*?<option value="(\d{4}-\d{2})" selected/) || [])[1];
  const vatPeriod = (vat.match(/<option value="(\d{4}-\d{2})" selected/) || [])[1];
  assert.ok(dashPeriod, 'the dashboard has no period picker');
  assert.equal(dashPeriod, vatPeriod, 'the dashboard and the VAT return open on different periods');
  // Asking for another month moves both the figures and the selected option.
  const other = '2026-11';
  const asked = await (await get(`/?period=${other}`)).text();
  assert.match(asked, new RegExp(`<option value="${other}" selected`), 'the picker did not follow the requested month');
  // A month with no documents is an empty return with zeros, not an error: the picker above can
  // reach such a month in the first minute of use. Both screens answer for it.
  const emptyDash = await get(`/?period=${other}`);
  assert.equal(emptyDash.status, 200, 'the dashboard did not answer for an empty month');
  const emptyVat = await get(`/reports/vat?period=${other}`);
  assert.equal(emptyVat.status, 200, 'the VAT return did not answer for an empty month');
  // A page with a flash message is the state every action leaves behind, and it was the one state
  // that answered 500: the pages called a helper that did not exist on the module they called it on.
  for (const path of ['/reports/vat?period=2026-12&ok=%D8%AA%D9%85', '/?ok=%D8%AA%D9%85', '/invoices?ok=%D8%AA%D9%85']) {
    const res = await get(path);
    assert.equal(res.status, 200, `${path} answers 500 when it carries a message`);
  }
});
