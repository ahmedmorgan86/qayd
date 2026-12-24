// Four routes passed the signed-in user's email as the actor: /assets, /approvals/rules,
// /approvals/decide and /fifo/carry. One column with three shapes in it (an id, an email, and the
// word 'owner') makes every filter and every report a guess, and the stored label never applies to
// an email. They now pass the id like the other thirty, and the database writes the name beside it.
//
// Two of the four turn out to write the actor nowhere at all - addAsset and setRule take the
// parameter and never store it. Their half of this file is the guard that no row anywhere carries an
// email as an actor; there is no failing pair to show for them, and saying so is the point.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-actorroutes-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const AP = await import('../src/approvals.js');
const F = await import('../src/fifo.js');
const Inv = await import('../src/inventory.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

test('the four routes that passed an email now write an id, or write nothing', { timeout: 60000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the label is written by a Postgres trigger'); return; }

  const signup = await fetch(`${base()}/signup`, form({ name: 'هدى سامي', company: 'شركة المسارات', email: 'routes@qayd.example', password: 'routes-pass-1' }));
  assert.equal(signup.status, 302);
  const cookie = String(signup.headers.getSetCookie()[0] || '').split(';')[0];
  const post = (p, fields) => fetch(`${base()}${p}`, { ...form(fields), headers: { ...form(fields).headers, Cookie: cookie } });
  const companyId = await withConnection(db, () => companyIdOf(db, 'routes@qayd.example'));
  const userId = Number((await withConnection(db, () => db.prepare('SELECT id FROM users WHERE email = ?').get('routes@qayd.example'))).id);
  const codes = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return (await db.prepare('SELECT code FROM v_accounts WHERE postable = 1 ORDER BY code LIMIT 3').all()).map((r) => r.code);
  });

  // /assets
  const asset = await post('/assets', {
    code: 'AST-1', name_ar: 'حاسب', name_en: 'Computer', grp: 'computers', cost: '1000.00',
    acquired_on: '2026-01-05', account_code: codes[0], accumulated_code: codes[1], expense_code: codes[2],
  });
  assert.equal(asset.status, 302, `/assets answered ${asset.status}`);

  // /approvals/rules
  const rule = await post('/approvals/rules', { doc_type: 'invoice', min_amount: '1000.00', approver_role: 'owner' });
  assert.equal(rule.status, 302, `/approvals/rules answered ${rule.status}`);

  // /approvals/decide: a request raised by somebody else, decided here.
  const req = await withConnection(db, () => AP.requestApproval(db, companyId, { doc_type: 'invoice', doc_id: 9001, amount_cents: 500000 }, 'previous-owner'));
  const decided = await post('/approvals/decide', { id: String(req.id), decision: 'approve', note: 'ok' });
  assert.equal(decided.status, 302, `/approvals/decide answered ${decided.status}`);
  const decidedRow = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare('SELECT decided_by FROM approval_requests WHERE id = ?').get(req.id);
  });
  assert.equal(String(decidedRow.decided_by), String(userId), `decided_by recorded "${decidedRow.decided_by}" instead of the user's id`);

  // The rule that stops a person deciding their own request still works with ids on both sides.
  const own = await withConnection(db, () => AP.requestApproval(db, companyId, { doc_type: 'invoice', doc_id: 9002, amount_cents: 500000 }, userId));
  const selfDecide = await post('/approvals/decide', { id: String(own.id), decision: 'approve', note: '' });
  const where = decodeURIComponent(String(selfDecide.headers.get('location') || ''));
  assert.match(where, /err=/, 'a person approved their own request');
  assert.match(where, /%D9%86%D9%81%D8%B3%D9%87|himself|self|نفسه|cannot/i, `the refusal did not say why: ${where}`);

  // /fifo/carry: stock on the shelf with no layer behind it, then the route that carries it.
  const branch = (await Inv.ensureInventory(db, companyId))[0];
  const today = new Date().toISOString().slice(0, 10);
  assert.equal((await post('/items', { code: 'ST-9', name_ar: 'صنف', name_en: 'Item', unit: 'EA', tax_code: 'VAT14', price: '50', cost: '20', track_stock: '1' })).status, 302);
  const item = await withConnection(db, async () => { await setTenant(db, companyId); return db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, 'ST-9'); });
  await F.setCostMethod(db, companyId, 'average', 'test');
  await Inv.recordMovement(db, companyId, { item_id: item.id, branch_id: branch.id, kind: 'in', quantity: '10', unit_cost_cents: 2000, moved_on: today, ref_type: 'opening' }, 'test');
  await F.setCostMethod(db, companyId, 'fifo', 'test');
  const carried = await post('/fifo/carry', { confirm: '1' });
  assert.equal(carried.status, 302, `/fifo/carry answered ${carried.status}`);

  const carryRow = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare("SELECT actor, actor_label FROM audit_log WHERE entity = 'stock_layers' ORDER BY id DESC LIMIT 1").get();
  });
  assert.ok(carryRow, 'the carry wrote no audit row');
  assert.equal(String(carryRow.actor), String(userId), `the carry recorded "${carryRow.actor}" instead of the user's id`);
  assert.equal(carryRow.actor_label, 'هدى سامي', `the carry row carried no name: ${JSON.stringify(carryRow)}`);

  // The guard over all four: nothing in this company's log names an email as the actor.
  const emails = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare("SELECT actor FROM audit_log WHERE company_id = ? AND actor LIKE '%@%'").all(companyId);
  });
  assert.equal(emails.length, 0, `an email was written as the actor: ${JSON.stringify(emails)}`);
});
