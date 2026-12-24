// A payment form with no token and a balance check outside the transaction. Two requests can both
// read "remaining", both pass the check, and both insert: a 1,140.00 invoice paid 570.00 twice
// recorded 1,140.00 and looked settled when half the money had arrived. On SQLite this does not
// show, because BEGIN IMMEDIATE serialises the writers on one connection - the bug is Postgres's,
// under READ COMMITTED, and that is why nobody saw it in the demo.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-payidem-${Date.now()}.db`);
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = `http://127.0.0.1:${mod.server.address().port}`;
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});

const owner = await post('/signup', { name: 'أحمد', company: 'شركة السداد', email: 'pay@qayd.example', password: 'pay-password-1' });
assert.equal(owner.status, 302);
const session = cookieOf(owner);
const companyId = Number(await companyIdOf(db, 'pay@qayd.example'));
await setTenant(db, companyId);
const customerId = await L.createPartner(db, companyId, { kind: 'customer', name_ar: 'عميل السداد' }, 'owner');
const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(companyId);
const invoice = async () => {
  const id = await L.createDocument(db, companyId, {
    doc_type: 'invoice', partner_id: Number(customerId), issue_datetime: '2027-12-04T10:00:00',
    lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
  }, 'owner');
  const issued = await L.issueDocument(db, companyId, id, 'owner');
  return Number(issued.id || id);
};
const payments = async (docId) => Number((await db.prepare('SELECT count(*) AS n FROM payments WHERE document_id = ?').get(docId)).n);

test('the same form token submitted twice records one payment', async () => {
  const docId = await invoice();
  const token = 'tok-sequential-1';
  const first = await post(`/documents/${docId}/pay`, { amount: '570.00', method: 'cash', token }, session);
  assert.ok(first.status === 302 || first.status === 200, `the first payment answered ${first.status}`);
  const second = await post(`/documents/${docId}/pay`, { amount: '570.00', method: 'cash', token }, session);
  assert.ok(second.status >= 400 || /err=|already|متسجل/.test(String(second.headers.get('location') || '')),
    `the repeat answered ${second.status} ${second.headers.get('location') || ''}`);
  assert.equal(await payments(docId), 1, 'the same token was recorded twice');
  const paid = Number((await db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE document_id = ?').get(docId)).n);
  assert.equal(paid, 57000, `the invoice holds ${paid} piastres against a 570.00 payment`);
});

test('the same token submitted concurrently records one payment', async () => {
  const docId = await invoice();
  const token = 'tok-concurrent-1';
  const body = new URLSearchParams({ amount: '570.00', method: 'cash', token }).toString();
  const send = () => fetch(base + `/documents/${docId}/pay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: session },
    body,
    redirect: 'manual',
  });
  const [a, b] = await Promise.all([send(), send()]);
  assert.equal(await payments(docId), 1, 'two concurrent submissions with one token recorded twice');
  const answers = [a.status, b.status].sort();
  assert.ok(answers.some((s) => s === 302 || s === 200), `neither submission recorded the payment: ${answers}`);
});

test('a fresh form records the other half, and the invoice settles', async () => {
  const docId = await invoice();
  await post(`/documents/${docId}/pay`, { amount: '570.00', method: 'cash', token: 'tok-half-a' }, session);
  const second = await post(`/documents/${docId}/pay`, { amount: '570.00', method: 'cash', token: 'tok-half-b' }, session);
  assert.ok(second.status === 302 || second.status === 200, `the second half answered ${second.status}`);
  assert.equal(await payments(docId), 2, 'a deliberate second payment was refused');
  const paid = Number((await db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE document_id = ?').get(docId)).n);
  assert.equal(paid, 114000, 'the invoice is not settled after both halves');
});

test('several different tokens for the full amount cannot all record', async () => {
  // The balance race, with no token help: every request reads 1,140 remaining and every one wants
  // all of it. The lock on the document row is what makes all but one lose. Five are fired rather
  // than two because a two-way race on a fast machine often misses the window - which is exactly
  // why the defect survived.
  const docId = await invoice();
  const send = (token) => post(`/documents/${docId}/pay`, { amount: '1140.00', method: 'cash', token }, session);
  await Promise.all(['a', 'b', 'c', 'd', 'e'].map((k) => send(`tok-full-${k}`)));
  assert.equal(await payments(docId), 1, 'both full payments recorded, so the invoice holds double its value');
  const paid = Number((await db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE document_id = ?').get(docId)).n);
  assert.equal(paid, 114000, `the invoice holds ${paid} against a 1,140.00 total`);
});
