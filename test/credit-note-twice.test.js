// Two full drafts of the same credit note, issued one after the other, used to both post: the cap
// was checked when the draft was created and never again when it was issued, so making the second
// draft before issuing the first walked straight past it. The invoice was then reversed twice -
// revenue, VAT and the receivable all negative by its value.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-cn2-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { allCompanyIds } from './support/tenant.js';

const [A] = await allCompanyIds(db);
await setTenant(db, A);
let customer = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
if (!customer) {
  const made = await L.createPartner(db, A, { kind: 'customer', name_ar: 'عميل اختبار' }, 'owner');
  customer = { id: Number(made && made.id ? made.id : made) };
}
const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(A);
const PERIOD = '2027-08';

const arOf = async () => Number((await db.prepare(`SELECT COALESCE(SUM(debit_cents - credit_cents), 0) AS d FROM v_journal_lines
    WHERE account_code = ? AND partner_id = ?`).get(ACCOUNTS.ar, customer.id)).d);

test('a second full credit note on the same invoice cannot be issued', async () => {
  // The seeded company already has documents for this customer, so the receivable is measured as a
  // change, not as a balance.
  const arBefore = await arOf();
  const invId = await L.createDocument(db, A, {
    doc_type: 'invoice', partner_id: customer.id, issue_datetime: `${PERIOD}-03T10:00:00`,
    lines: [{ description: 'خدمة', quantity_milli: 10000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner');
  const inv = await L.issueDocument(db, A, invId, 'owner');

  const note = (day) => L.createDocument(db, A, {
    doc_type: 'credit_note', partner_id: customer.id, reference_document_id: invId,
    issue_datetime: `${PERIOD}-${day}T10:00:00`,
    lines: [{ description: 'خدمة', quantity_milli: 10000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner');
  // Both drafts are made before either is issued: this is the order that used to post both.
  const first = await note('10');
  const second = await note('11');
  await L.issueDocument(db, A, first, 'owner');
  await assert.rejects(() => L.issueDocument(db, A, second, 'owner'), (err) => {
    assert.ok(/credit_exceeds|credit_qty/.test(String(err.code || '') + String(err.message || '')),
      `the second note was refused for an unexpected reason: ${err.code} ${err.message}`);
    return true;
  });

  const posted = await db.prepare(`SELECT count(*) AS n FROM v_documents WHERE reference_document_id = ? AND status = 'issued'`).get(invId);
  assert.equal(Number(posted.n), 1, 'more than one credit note is issued against the invoice');
  // The books show the invoice reversed once, not twice: the receivable ends where it started.
  assert.equal(await arOf(), arBefore, 'the receivable did not come back to where it was before the invoice');
});
