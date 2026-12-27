// A document with no lines is not a document. PI-2026-0002 was saved and posted with none, so the
// purchases table in the VAT report showed 4,000.00 / 560.00 while the tax card, which reads the
// header, showed 910.00. The lines are required on the way in and again on the way out, and the
// report's detail counts every document the card counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { allCompanyIds } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-lines-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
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
  const made = await L.createPartner(db, A, { kind: 'supplier', name_ar: 'مورد السطور', rin: '123456789' }, 'owner');
  supplier = { id: Number(made && made.id ? made.id : made) };
}
const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(A);
const branch = await db.prepare('SELECT id FROM v_branches WHERE company_id = ? ORDER BY id LIMIT 1').get(A);

// A document written straight into the table, the way PI-2026-0002 was: a header with a total and
// no lines under it.
async function lineLessDocument({ period, net, taxCents, status = 'issued', type = 'purchase_invoice' }) {
  const ts = `${period}-04T10:00:00`;
  const info = await db.prepare(`INSERT INTO documents
    (company_id, doc_type, issue_datetime, partner_id, currency, fx_rate, subtotal_cents, discount_cents,
     net_cents, tax_cents, total_cents, status, eta_state, internal_id, created_at, branch_id)
    VALUES (?, ?, ?, ?, 'EGP', 1, ?, 0, ?, ?, ?, ?, 'not_submitted', ?, ?, ?)`)
    .run(A, type, ts, supplier.id, net, net, taxCents, net + taxCents, status, randomUUID(),
      `${period}-01T00:00:00`, branch ? branch.id : null);
  return Number(info.lastInsertRowid);
}

test('a document is not saved with no lines', async () => {
  const customer = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
  await assert.rejects(
    () => L.createDocument(db, A, {
      doc_type: 'purchase_invoice', partner_id: supplier.id, issue_datetime: '2027-10-04T10:00:00', lines: [],
    }, 'owner'),
    (err) => err.code === 'no_lines',
    'a purchase invoice with no lines was saved');
  await assert.rejects(
    () => L.createDocument(db, A, {
      doc_type: 'invoice', partner_id: customer.id,
      issue_datetime: '2027-10-04T10:00:00',
    }, 'owner'),
    (err) => err.code === 'no_lines',
    'a sales invoice with no lines at all was saved');
});

test('a document that got in with no lines cannot be issued', async () => {
  const id = await lineLessDocument({ period: '2027-10', net: 50000, taxCents: 7000, status: 'draft' });
  await assert.rejects(() => L.issueDocument(db, A, id, 'owner'),
    (err) => err.code === 'no_lines',
    'a document with no lines was issued');
  const after = await db.prepare('SELECT status FROM documents WHERE id = ?').get(id);
  assert.equal(after.status, 'draft', 'the refused issue changed the document');
});

test('the VAT detail counts the same documents as the tax card, lines or no lines', async () => {
  const period = '2027-11';
  // One purchase invoice built the normal way, and one that arrived with a header and no lines.
  const good = await L.createDocument(db, A, {
    doc_type: 'purchase_invoice', partner_id: supplier.id, issue_datetime: `${period}-03T10:00:00`,
    lines: [{ description: 'بضاعة', quantity_milli: 1000, unit_price_cents: 400000, tax_code_id: tax.id, account_code: ACCOUNTS.inventory }],
  }, 'owner');
  await L.issueDocument(db, A, good, 'owner');
  const bare = await lineLessDocument({ period, net: 250000, taxCents: 35000 });

  const report = await L.vatReport(db, A, period);
  const bareDoc = await db.prepare('SELECT tax_cents, net_cents FROM documents WHERE id = ?').get(bare);
  assert.ok(Number(bareDoc.tax_cents) > 0, 'the line-less document carries no tax to test with');

  const cardInput = report.inputTax;
  const detailInput = report.inRate.reduce((s, r) => s + r.tax, 0);
  const detailBase = report.inRate.reduce((s, r) => s + r.base, 0);
  assert.equal(detailInput, cardInput,
    `the purchases table shows ${detailInput} of tax while the card shows ${cardInput}`);
  assert.equal(detailBase, report.purchases.reduce((s, d) => s + Number(d.net_cents), 0),
    'the purchases table base is not the documents the card counts');
});

// The route, not the function: a form that posts a header with no line fields has to come back
// refused and leave nothing behind. The ledger refusing is only half the answer - a route that
// swallowed the refusal and redirected to the document list would look exactly like success.
test('the form route refuses a document with no lines, and writes nothing', async () => {
  const base = `http://127.0.0.1:${mod.server.address().port}`;
  const before = (await db.prepare('SELECT COUNT(*) AS n FROM documents WHERE company_id = ?').get(A)).n;
  const body = new URLSearchParams({
    partner_id: String(supplier.id), issue_date: '2027-10-04',
  });
  const res = await fetch(`${base}/purchases`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual',
  });
  assert.ok(res.status === 302 || res.status === 422, `the route answered ${res.status} to a document with no lines`);
  const where = res.headers.get('location') || '';
  assert.ok(/err=|error/i.test(where) || res.status === 422, `the route answered ${res.status} ${where} without naming a refusal`);
  const after = (await db.prepare('SELECT COUNT(*) AS n FROM documents WHERE company_id = ?').get(A)).n;
  assert.equal(after, before, 'a document with no lines was written by the route');
});
