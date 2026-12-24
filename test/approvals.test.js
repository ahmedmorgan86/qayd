// Approvals: a rule decides when one is needed, the requester cannot decide their own request, and a
// decided request cannot be decided a second time. The decision is stored with who, when and why.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-approvals-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const { setTenant } = await import('../src/db.js');
process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const P = await import('../src/approvals.js');
import { allCompanyIds } from './support/tenant.js';
// The seed's first company, read through the grant the seed itself asks for.
const [company] = await allCompanyIds(db);
// On Postgres the tenant is part of the connection's state, so a test that reads the tables
// directly has to say whose rows it means, exactly as a request does before it reads anything.
await setTenant(db, Number(company));

test('no rule means no approval', async () => {
  const r = await P.needsApproval(db, company, 'journal_entry', 999999);
  assert.equal(r.needed, false);
});

test('a rule sets the amount from which an approval is needed, and updates in place', async () => {
  const first = await P.setRule(db, company, { doc_type: 'journal_entry', min_amount_cents: 500000, approver_role: 'manager' });
  assert.ok(first.id > 0);
  const low = await P.needsApproval(db, company, 'journal_entry', 499999);
  const high = await P.needsApproval(db, company, 'journal_entry', 500000);
  assert.equal(low.needed, false);
  assert.equal(high.needed, true);
  const again = await P.setRule(db, company, { doc_type: 'journal_entry', min_amount_cents: 100000, approver_role: 'owner' });
  assert.equal(again.updated, true);
  assert.equal(again.id, first.id);
  const rules = await P.listRules(db, company);
  assert.equal(rules.filter((r) => r.doc_type === 'journal_entry').length, 1);
});

test('a request below the rule amount is refused, and a document cannot be requested twice', async () => {
  await assert.rejects(() => P.requestApproval(db, company, { doc_type: 'journal_entry', doc_id: 1, amount_cents: 50000 }, 'accountant'), /approval_not_required/);
  const req = await P.requestApproval(db, company, { doc_type: 'journal_entry', doc_id: 7, amount_cents: 250000 }, 'accountant');
  assert.equal(req.status, 'pending');
  await assert.rejects(() => P.requestApproval(db, company, { doc_type: 'journal_entry', doc_id: 7, amount_cents: 250000 }, 'accountant'), /approval_already_requested/);
});

test('the person who raised a request cannot approve it', async () => {
  const req = await P.requestApproval(db, company, { doc_type: 'journal_entry', doc_id: 8, amount_cents: 300000 }, 'accountant');
  await assert.rejects(() => P.decide(db, company, req.id, { approve: true, role: 'accountant' }, 'accountant'), /approval_self/);
  const still = await db.prepare('SELECT status FROM v_approval_requests WHERE id = ?').get(req.id);
  assert.equal(still.status, 'pending');
});

test('someone else approves it, and the decision carries who, when and the note', async () => {
  const req = await P.requestApproval(db, company, { doc_type: 'journal_entry', doc_id: 9, amount_cents: 300000 }, 'accountant');
  const decided = await P.decide(db, company, req.id, { approve: true, note: 'تمت المراجعة', role: 'owner' }, 'owner');
  assert.equal(decided.status, 'approved');
  assert.equal(decided.decided_by, 'owner');
  assert.match(decided.decided_at, /^\d{4}-\d{2}-\d{2}T/);
  const row = await db.prepare('SELECT * FROM v_approval_requests WHERE id = ?').get(req.id);
  assert.equal(row.status, 'approved');
  assert.equal(row.note, 'تمت المراجعة');
  await assert.rejects(() => P.decide(db, company, req.id, { approve: false, role: 'owner' }, 'owner'), /approval_already_decided/);
});

test('a rejection is a decision too, and pending lists only what waits', async () => {
  const a = await P.requestApproval(db, company, { doc_type: 'journal_entry', doc_id: 10, amount_cents: 300000 }, 'accountant');
  const b = await P.requestApproval(db, company, { doc_type: 'journal_entry', doc_id: 11, amount_cents: 300000 }, 'accountant');
  await P.decide(db, company, a.id, { approve: false, note: 'المرفقات ناقصة', role: 'owner' }, 'owner');
  const waiting = await P.pending(db, company);
  assert.ok(waiting.some((r) => r.id === b.id));
  assert.ok(!waiting.some((r) => r.id === a.id));
  const hist = await P.history(db, company, 'journal_entry', 10);
  assert.equal(hist[0].status, 'rejected');
  assert.equal(hist[0].decided_by, 'owner');
});

// A rule that names a role is a gate, not a caption: someone outside that role is refused, the
// owner may always decide so a company never stalls, and a rule naming a role nobody holds says so.
test('the role in the rule is enforced, and the owner may always decide', async () => {
  await P.setRule(db, company, { doc_type: 'credit_note', min_amount_cents: 100000, approver_role: 'manager' });
  // Names rather than email addresses: an email that matches no user is an actor the product cannot
  // identify, and decide refuses those outright (see approvals-actor-shape.test.js). This test is
  // about the role gate, so its actors are people the product can name.
  const raised = await P.requestApproval(db, company, { doc_type: 'credit_note', doc_id: 7, amount_cents: 150000 }, 'requester');
  await assert.rejects(
    () => P.decide(db, company, raised.id, { approve: true, role: 'accountant' }, 'accountant'),
    /approval_role/,
    'an accountant cannot decide a rule that asks for a manager');
  const ok = await P.decide(db, company, raised.id, { approve: true, role: 'owner' }, 'owner');
  assert.equal(ok.status, 'approved', 'the owner may always decide');

  const second = await P.requestApproval(db, company, { doc_type: 'credit_note', doc_id: 8, amount_cents: 150000 }, 'requester');
  const byManager = await P.decide(db, company, second.id, { approve: false, role: 'manager' }, 'manager');
  assert.equal(byManager.status, 'rejected', 'the role the rule names can decide too');
});

test('a rule whose role has nobody in the company is visible as such', async () => {
  // The count is per company and it is not empty: a query that forgot its parameter reads as
  // "nobody holds any role", which turns every rule into a false warning.
  const stamp = Date.now();
  const uid = (await db.prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?,?,?,?)')
    .run(`roles-${stamp}@example.com`, 'Role Holder', 'x', new Date().toISOString())).lastInsertRowid;
  await db.prepare('INSERT INTO memberships (user_id, company_id, role, created_at) VALUES (?,?,?,?)')
    .run(uid, company, 'owner', new Date().toISOString());
  const counts = await P.roleCounts(db, company);
  assert.ok(Number(counts.owner) >= 1, 'a member of the company is counted');
  const html = (await import('../src/pages-core.js')).approvalsBody({
    lang: 'ar',
    pending: [], decided: [], roleCounts: { owner: 1 },
    rules: [{ doc_type: 'invoice', min_amount_cents: 500000, approver_role: 'manager' }],
    period: '2026-12',
  });
  assert.match(html, /مفيش حد بالدور ده/);
  const withHolder = (await import('../src/pages-core.js')).approvalsBody({
    lang: 'ar', pending: [], decided: [], roleCounts: { owner: 1, manager: 2 },
    rules: [{ doc_type: 'invoice', min_amount_cents: 500000, approver_role: 'manager' }],
  });
  assert.doesNotMatch(withHolder, /مفيش حد بالدور ده/);
  assert.match(withHolder, /مدير/, 'the role is written in words, not as a database key');
});
