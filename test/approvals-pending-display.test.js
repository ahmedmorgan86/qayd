// What the approvals screen says about who asked. The row printed the requester as a bare id - "7" -
// and a number is not a person: the owner reading it cannot tell whether it was the accountant or
// the manager, which is the whole question a request is asking them to settle. This holds the row to
// a name, and holds two requests apart: one document raised by two people is one request, and two
// documents raised are two rows with their own amounts and their own names.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-apdisp-${Date.now()}.db`);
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
  return { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', { method: 'POST', ...form({ name: 'أحمد', company: 'شركة الطلبات', email: 'owner@apdisp.example', password: 'a-long-password', plan: 'growth' }) });
assert.equal(signup.status, 302);
const companyId = Number(await companyIdOf(db, 'owner@apdisp.example'));
await setTenant(db, companyId);
const owner = await db.prepare('SELECT id, name FROM users ORDER BY id DESC LIMIT 1').get();
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer') RETURNING id`).get(companyId)).id;
// A second person in the company, so "raised by" has two possible answers.
const second = await db.prepare(`INSERT INTO users (email, name, password_hash, created_at) VALUES ('acct@apdisp.example', 'محاسب الشركة', 'x', ?) RETURNING id`).get(new Date().toISOString());

const draft = async (price) => L.createDocument(db, companyId, {
  doc_type: 'invoice', partner_id: customer, issue_datetime: '2026-12-10T10:00:00Z',
  lines: [{ description: 'بند', quantity_milli: 1000, unit_price_cents: price, tax_code_id: tax.id }],
}, String(owner.id));

test('a request says who raised it, by name', async () => {
  await AP.setRule(db, companyId, { doc_type: 'invoice', min_amount_cents: 100000, approver_role: 'manager' });
  const one = await draft(200000);
  await assert.rejects(() => L.issueDocument(db, companyId, one, String(owner.id)), (e) => e.code === 'approval_required');
  const waiting = await AP.pending(db, companyId);
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].requested_label, owner.name, 'the row does not carry the requester by name');
  assert.equal(waiting[0].requested_is_owner, false, 'a real user was reported as the word owner');
});

test('one document raised by two people is one request, and it keeps the first name', async () => {
  const waiting = await AP.pending(db, companyId);
  const doc = waiting[0];
  await assert.rejects(
    () => AP.requestApproval(db, companyId, { doc_type: 'invoice', doc_id: Number(doc.doc_id), amount_cents: Number(doc.amount_cents) }, String(second.id)),
    (e) => e.code === 'approval_already_requested',
    'a second person raised a second request on the same document',
  );
  const still = await AP.pending(db, companyId);
  assert.equal(still.length, 1, 'the second attempt added a row');
  assert.equal(still[0].requested_label, owner.name, 'the first name was replaced by the second');
});

test('two documents waiting are two rows, each with its own amount and its own name', async () => {
  const two = await draft(300000);
  await assert.rejects(() => L.issueDocument(db, companyId, two, String(second.id)), (e) => e.code === 'approval_required');
  const waiting = await AP.pending(db, companyId);
  assert.equal(waiting.length, 2, 'two documents did not produce two rows');
  const byDoc = new Map(waiting.map((r) => [Number(r.doc_id), r]));
  assert.equal(Number(byDoc.get(Number(two)).amount_cents), 342000, 'the second row carries the wrong amount');
  assert.equal(byDoc.get(Number(two)).requested_label, 'محاسب الشركة', 'the second row carries the wrong name');
  assert.equal(Number(byDoc.get(Number(waiting[0].doc_id === String(two) ? waiting[1].doc_id : waiting[0].doc_id)).amount_cents), 228000,
    'the first row carries the wrong amount');
});
