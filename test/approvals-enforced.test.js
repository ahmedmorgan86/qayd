// An approval rule is a control or it is decoration. The rule, the request and the decision were
// all built and tested, and nothing in the issue path ever asked them: a company could set
// "invoices over 1,000 need the manager" and every invoice went through. These tests hold the issue
// path to the rule, including the amount the decision was actually taken on.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-approvals-enforced-${Date.now()}.db`);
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
const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الاعتماد', email: 'owner@approvals2.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const companyId = Number(await companyIdOf(db, 'owner@approvals2.example'));
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer') RETURNING id`).get(companyId)).id;

// 1,000.00 a line with 14% VAT is 1,140.00, and the rule is at 1,000.00.
const draft = async (price = 100000) => L.createDocument(db, companyId, {
  doc_type: 'invoice', partner_id: customer, issue_datetime: '2026-12-10T10:00:00Z',
  lines: [{ description: 'بند', quantity_milli: 1000, unit_price_cents: price, tax_code_id: tax.id }],
}, 'owner');

test('an invoice under the rule still issues without an approval', async () => {
  await AP.setRule(db, companyId, { doc_type: 'invoice', min_amount_cents: 100000, approver_role: 'manager' });
  const small = await draft(10000);   // 114.00 with VAT
  await L.issueDocument(db, companyId, small, 'owner');
  const row = await db.prepare('SELECT status FROM v_documents WHERE id = ?').get(small);
  assert.equal(row.status, 'issued');
});

test('an invoice over the rule is refused at issue, and the request it raised is waiting', async () => {
  const big = await draft();
  await assert.rejects(() => L.issueDocument(db, companyId, big, 'owner'), (err) => err.code === 'approval_required');
  const row = await db.prepare('SELECT status, journal_entry_id FROM v_documents WHERE id = ?').get(big);
  assert.equal(row.status, 'draft', 'a document needing approval was issued anyway');
  assert.equal(row.journal_entry_id, null, 'it posted an entry as well');
  const waiting = await AP.pending(db, companyId);
  assert.equal(waiting.length, 1, 'no approval request was raised');
  assert.equal(Number(waiting[0].amount_cents), 114000, 'the request is not for the document total');
  // A second attempt says it is waiting rather than raising a second request.
  await assert.rejects(() => L.issueDocument(db, companyId, big, 'owner'), (err) => err.code === 'approval_pending');
  assert.equal((await AP.pending(db, companyId)).length, 1);
});

test('the requester cannot approve their own document, and a manager can', async () => {
  const waiting = (await AP.pending(db, companyId))[0];
  await assert.rejects(() => AP.decide(db, companyId, waiting.id, { approve: true, role: 'owner' }, 'owner'),
    (err) => err.code === 'approval_self');
  // A manager with the role the rule names approves it.
  const decided = await AP.decide(db, companyId, waiting.id, { approve: true, role: 'manager' }, 'manager-1');
  assert.equal(decided.status, 'approved');
  const big = Number(waiting.doc_id);
  await L.issueDocument(db, companyId, big, 'owner');
  const row = await db.prepare('SELECT status FROM v_documents WHERE id = ?').get(big);
  assert.equal(row.status, 'issued', 'an approved document still did not issue');
});

test('a decision taken on one figure does not carry over to a different one', async () => {
  const doc = await draft(200000);   // 2,280.00
  await assert.rejects(() => L.issueDocument(db, companyId, doc, 'owner'), (err) => err.code === 'approval_required');
  const waiting = (await AP.pending(db, companyId))[0];
  await AP.decide(db, companyId, waiting.id, { approve: true, role: 'manager' }, 'manager-1');
  // The invoice is edited after the decision: a third line at 100.00 a unit.
  await db.prepare(`INSERT INTO document_lines (company_id, document_id, line_no, description, quantity_milli, unit_price_cents,
      discount_cents, net_cents, tax_code_id, tax_rate_bp, tax_cents, total_cents, account_code)
      VALUES (?, ?, 9, 'بند إضافي', 1000, 10000, 0, 10000, ?, 1400, 1400, 11400, '410108')`)
    .run(companyId, doc, tax.id);
  await db.prepare('UPDATE documents SET total_cents = total_cents + 11400, net_cents = net_cents + 10000, tax_cents = tax_cents + 1400 WHERE id = ?').run(doc);
  await assert.rejects(() => L.issueDocument(db, companyId, doc, 'owner'), (err) => err.code === 'approval_amount_changed');
});
