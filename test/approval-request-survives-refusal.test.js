// The refusal path writes the approval request and then throws, and both happen inside the request
// that carries the issue. On SQLite that is two autocommitted statements; on Postgres it is one
// transaction, so the throw rolls the request back and the company is left with a document that
// cannot be issued and no request anybody can decide. This asks over HTTP, the way a person does,
// and then looks for the request.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-apkeep-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const { setTenant } = await import('../src/db.js');
const AP = await import('../src/approvals.js');

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', { method: 'POST', ...form({ name: 'أحمد', company: 'شركة الاعتماد', email: 'owner@apkeep.example', password: 'a-long-password', plan: 'growth' }) });
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
assert.ok(cookie, 'signup did not set a session cookie');
const companyId = Number(await companyIdOf(db, 'owner@apkeep.example'));
await setTenant(db, companyId);
const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const customer = (await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer') RETURNING id`).get(companyId)).id;
const L = await import('../src/ledger.js');
import { companyIdOf } from './support/tenant.js';
const draftId = Number(await L.createDocument(db, companyId, {
  doc_type: 'invoice', partner_id: customer, issue_datetime: '2026-12-10T10:00:00Z',
  lines: [{ description: 'بند', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
}, 'owner'));

test('the approval request a refusal raises is still there afterwards', async () => {
  await AP.setRule(db, companyId, { doc_type: 'invoice', min_amount_cents: 50000, approver_role: 'manager' });
  const res = await fetch(`${base}/documents/${draftId}/issue`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie }, body: '', redirect: 'manual' });
  assert.ok(res.status < 500, `the issue answered ${res.status}`);
  const waiting = await AP.pending(db, companyId);
  assert.equal(waiting.length, 1, 'the refusal left no approval request to decide');
});
