// An approval rule could only watch an amount, so "invoices over 1,000 need the manager" let a 40%
// discount through on a 900 invoice - the number a salesperson can move without moving the total,
// and the one that costs the margin. This holds the rule to the discount: an invoice over the
// percentage is refused at issue and the request it raises waits for a decision, one under it is
// issued without asking anybody, and the amount rule still works on its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-apdisc-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const AP = await import('../src/approvals.js');
import { companyIdOf } from './support/tenant.js';

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الاعتماد', email: 'owner@apdisc.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const companyId = Number(await companyIdOf(db, 'owner@apdisc.example'));
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer') RETURNING id`).get(companyId)).id;

// One line of 1,000.00 gross, so a discount in cents is exactly a percentage of the total.
const draft = async (discountCents) => L.createDocument(db, companyId, {
  doc_type: 'invoice', partner_id: customer, issue_datetime: '2026-12-10T10:00:00Z',
  lines: [{ description: 'بند', quantity_milli: 1000, unit_price_cents: 100000, discount_cents: discountCents, tax_code_id: tax.id }],
}, 'owner');

test('a discount over the rule is refused at issue, and the request it raised is waiting', async () => {
  // The amount rule sits far above this invoice, so only the discount can refuse it.
  await AP.setRule(db, companyId, { doc_type: 'invoice', min_amount_cents: 100000000, approver_role: 'manager', min_discount_percent: 10 });
  const steep = await draft(15000);   // 15% off
  await assert.rejects(() => L.issueDocument(db, companyId, steep, 'owner'), (err) => {
    assert.equal(err.code, 'approval_required');
    assert.match(err.en, /15\.0%/);
    assert.match(err.en, /10%/);
    return true;
  }, 'an invoice with a 15% discount was issued under a 10% rule');
  const row = await db.prepare('SELECT status, journal_entry_id FROM v_documents WHERE id = ?').get(steep);
  assert.equal(row.status, 'draft', 'a document needing approval was issued anyway');
  assert.equal(row.journal_entry_id, null, 'it posted an entry as well');
  const waiting = await AP.pending(db, companyId);
  assert.equal(waiting.length, 1, 'the refusal did not raise an approval request');

  // The decision lets the same invoice through.
  await AP.decide(db, companyId, waiting[0].id, { approve: true, role: 'manager' }, 'manager-1');
  await L.issueDocument(db, companyId, steep, 'owner');
  const after = await db.prepare('SELECT status FROM v_documents WHERE id = ?').get(steep);
  assert.equal(after.status, 'issued', 'the approved invoice was not issued');
});

test('a discount under the rule is issued without asking anybody', async () => {
  const mild = await draft(5000);   // 5% off
  await L.issueDocument(db, companyId, mild, 'owner');
  const row = await db.prepare('SELECT status FROM v_documents WHERE id = ?').get(mild);
  assert.equal(row.status, 'issued', 'an invoice under the discount rule was refused');
  const count = await db.prepare('SELECT count(*) AS n FROM approval_requests WHERE company_id = ?').get(companyId);
  assert.equal(Number(count.n), 1, 'the invoice under the rule raised a request of its own');
});

test('the amount rule still refuses when no discount rule is set', async () => {
  await AP.setRule(db, companyId, { doc_type: 'invoice', min_amount_cents: 50000, approver_role: 'manager' });
  const plain = await draft(0);
  await assert.rejects(() => L.issueDocument(db, companyId, plain, 'owner'), (err) => {
    assert.equal(err.code, 'approval_required');
    assert.match(err.en, /needs approval/);
    return true;
  }, 'the amount rule stopped working');
});

test('a document over both limits says both, not just the amount', async () => {
  // The live proof company showed the gap: an invoice of 6,000.00 with a 20% discount crossed the
  // 5,000.00 amount and the 10% discount, and the sentence named only the amount. The person
  // deciding on it has to see the discount that made the invoice cross the line.
  await AP.setRule(db, companyId, { doc_type: 'invoice', min_amount_cents: 500000, approver_role: 'manager', min_discount_percent: 10 });
  const both = await draft(15000);   // 1,000.00 gross, 15% off - the amount rule is far above it
  // Push the amount over as well by using the rule's amount: the invoice total must cross both.
  await AP.setRule(db, companyId, { doc_type: 'invoice', min_amount_cents: 50000, approver_role: 'manager', min_discount_percent: 10 });
  await assert.rejects(() => L.issueDocument(db, companyId, both, 'owner'), (err) => {
    assert.equal(err.code, 'approval_required');
    assert.match(err.en, /discount is 15\.0%/);
    // 1,000.00 less 15% is 850.00, and with 14% VAT the document total is 969.00.
    assert.match(err.en, /amount 969\.00 is over the 500\.00 limit/);
    return true;
  }, 'a document over both limits named only one of them');
});
