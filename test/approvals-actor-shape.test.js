// The self-approval rule compared requested_by with actor as raw text. Rows written before the actor
// became an id carry the user's email (or the word 'owner' for a request raised with no session), so
// an id never matched an email and the person who raised a request could sign it themselves - a
// protection that is in the code and does nothing, which is worse than none.
//
// resolveActor puts every shape into one key. A value that cannot be matched to a person is not
// guessed at: the decision is refused, because the only safe reading of "I do not know who raised
// this" is that nobody may sign it.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-actor-shape-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant } = await import('../src/db.js');
const P = await import('../src/approvals.js');
const Auth = await import('../src/auth.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const company = Number((await allCompanyIds(db))[0]);
await setTenant(db, company);
const user = await Auth.createUser(db, { email: 'raiser@qayd.example', password: 'raiser-pass-1', name: 'رافع الطلب' });
await P.setRule(db, company, { doc_type: 'invoice', min_amount_cents: 1000, approver_role: 'owner' });

const raise = (docId, actor) => P.requestApproval(db, company, { doc_type: 'invoice', doc_id: docId, amount_cents: 500000 }, actor);

test('an old row that carries the email still cannot be approved by the person who raised it', async () => {
  // Exactly the shape the routes wrote before this change.
  const old = await raise(7001, 'raiser@qayd.example');
  await assert.rejects(
    () => P.decide(db, company, old.id, { approve: true, note: '', role: 'owner' }, String(user.id)),
    /approval_self|ما يعتمدش لنفسه|cannot decide/,
    'the requester approved a request they raised under the old email shape');
});

test('a row that carries an id cannot be approved by the person who raised it either', async () => {
  const fresh = await raise(7002, String(user.id));
  await assert.rejects(
    () => P.decide(db, company, fresh.id, { approve: true, note: '', role: 'owner' }, String(user.id)),
    /approval_self|ما يعتمدش لنفسه|cannot decide/);
});

test('somebody else can decide it, so the refusal above is the person and not the request', async () => {
  const req = await raise(7003, 'raiser@qayd.example');
  const other = await Auth.createUser(db, { email: 'manager@qayd.example', password: 'manager-pass-1', name: 'مدير' });
  const decided = await P.decide(db, company, req.id, { approve: true, note: 'ok', role: 'owner' }, String(other.id));
  assert.equal(decided.status, 'approved');
});

test('an actor that cannot be matched to a person refuses the decision instead of allowing it', async () => {
  const req = await raise(7004, 'someone-who-left@qayd.example');
  await assert.rejects(
    () => P.decide(db, company, req.id, { approve: true, note: '', role: 'owner' }, String(user.id)),
    /approval_actor_unknown|مش قادرين نحدد/,
    'an unknown requester was allowed to be decided');
  // And the request is still waiting, not quietly approved.
  const row = await db.prepare('SELECT status FROM v_approval_requests WHERE id = ?').get(req.id);
  assert.equal(row.status, 'pending');
});
