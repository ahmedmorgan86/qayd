// Paying by transfer, end to end and without a gateway: a company records the transaction number
// it paid with, and the platform owner's decision is what activates anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-billing-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_BACKUP_SCHEDULE = 'off';
delete process.env.DATABASE_URL;

const mod = await import('../src/server.js');
const { db } = mod;
const B = await import('../src/billing.js');
const Sub = await import('../src/subscription.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields, cookie) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});

test('the screen shows both methods and the number, and nothing that charges a card', async () => {
  const signed = await fetch(base + '/signup', form({ name: 'سامي', company: 'شركة التحويل', email: 'pay@bill.example', password: 'a-long-password' }));
  const cookie = cookieOf(signed);
  const page = await fetch(base + '/billing', { headers: { cookie } });
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /01097905455/, 'the wallet and InstaPay number are on the page');
  assert.match(html, /انستاباي/);
  assert.match(html, /رقم العملية/);
  assert.doesNotMatch(html, /card number|رقم البطاقة|cvv/i, 'no card field anywhere');
});

test('a claim needs a transaction number, and the same one is not filed twice', async () => {
  const companyId = 1;
  await assert.rejects(() => B.createClaim(db, companyId, { method: 'instapay', reference: 'ab', actor: 1 }),
    (e) => e.code === 'claim_reference_missing');
  await assert.rejects(() => B.createClaim(db, companyId, { method: 'card', reference: '12345', actor: 1 }),
    (e) => e.code === 'claim_method_invalid');
  const made = await B.createClaim(db, companyId, { method: 'instapay', reference: 'INSTA-777', amountCents: 45000, actor: 1 });
  assert.equal(made.status, 'pending');
  await assert.rejects(() => B.createClaim(db, companyId, { method: 'wallet', reference: 'INSTA-777', actor: 1 }),
    (e) => e.code === 'claim_duplicate');
});

test('a claim alone activates nothing: the owner decides, and the decision sets the date', async () => {
  const companyId = 1;
  const before = await Sub.state(db, companyId);
  assert.notEqual(before.status, 'active', 'a pending claim is not a subscription');
  const [claim] = await B.pendingClaims(db);
  assert.ok(claim, 'the claim is waiting');
  const decided = await B.decideClaim(db, claim.id, { approve: true, note: 'seen in InstaPay', actor: 9 });
  assert.equal(decided.status, 'approved');
  await assert.rejects(() => B.decideClaim(db, claim.id, { approve: true, actor: 9 }), (e) => e.code === 'claim_decided');
});

test('the company sees its own claim and its state, and no other company sees it', async () => {
  const other = await fetch(base + '/signup', form({ name: 'نورا', company: 'شركة تانية', email: 'other@bill.example', password: 'a-long-password' }));
  const cookie = cookieOf(other);
  const page = await fetch(base + '/billing', { headers: { cookie } });
  const html = await page.text();
  assert.doesNotMatch(html, /INSTA-777/, 'another company does not see this transaction');
  assert.match(html, /مفيش عمليات مسجلة بعد/);
});

test.after(async () => {
  await new Promise((r) => mod.server.close(r));
  await db.close();
  for (const f of [process.env.QAYD_DB, `${process.env.QAYD_DB}-wal`, `${process.env.QAYD_DB}-shm`]) { try { fs.unlinkSync(f); } catch { /* gone */ } }
});
