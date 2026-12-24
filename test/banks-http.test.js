// The banks screen over HTTP, the way a person uses it: open it, add a bank account, sign off a
// month that agrees, then try to sign off a difference with no reason written and be refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-banks-http-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة البنوك', email: 'owner@banks.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

// The statements below run outside a request, where nothing has set the tenant on the connection
// yet: row level security would answer nothing for a bank account that exists.
const { setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await setTenant(db, Number(await companyIdOf(db, 'owner@banks.example')));

test('the screen opens, empty, and says what a bank account is', async () => {
  const res = await get('/banks');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /البنوك والتسويات/, 'the page title is missing');
  assert.match(html, /مفيش حسابات بنكية بعد/, 'an empty list should say so');
  assert.ok(html.includes('action="/banks"'), 'the add form is missing');
});

test('a bank account added on the screen appears with the book balance beside it', async () => {
  const made = await post('/banks', { code: 'CIB-1', name_ar: 'البنك التجاري', name_en: 'CIB', account_code: '110201', currency: 'EGP' });
  assert.equal(made.status, 302);
  assert.match(flashOf(made), /تمت إضافة الحساب البنكي/);
  const html = await (await get('/banks')).text();
  assert.match(html, /CIB-1/);
  assert.match(html, /البنك التجاري/);
  // The book balance is drawn from posted entries; with none posted it is zero, not blank.
  assert.ok(html.includes('0.00'), 'the book balance column is not drawn');
});

test('a difference with no written reason is refused on the screen, and kept with one', async () => {
  const row = await db.prepare('SELECT id, company_id FROM bank_accounts LIMIT 1').get();
  const period = new Date().toISOString().slice(0, 7);
  const L = await import('../src/ledger.js');
  const { ACCOUNTS } = await import('../src/accounts.js');
  // A deposit the bank has not credited yet: the books hold 100.00 and the statement holds nothing,
  // which is a difference the outstanding movements do explain.
  await L.postEntry(db, Number(row.company_id), {
    date: `${period}-05`, memo: 'إيداع في الطريق',
    lines: [
      { account_code: '110201', debit_cents: 10000 },
      { account_code: ACCOUNTS.sales, credit_cents: 10000 },
    ],
  }, 'test');

  // The statement the bridge points at, with nothing written down: refused for the missing reason.
  const refused = await post('/banks/reconcile', { bank_account_id: String(row.id), period, statement: '0.00' });
  assert.equal(refused.status, 302);
  const msg = flashOf(refused);
  assert.match(msg, /%D8%A7%D9%84%D9%81%D8%B1%D9%82|الفرق/, 'the refusal should name the difference');
  assert.match(msg, /سبب/, 'the refusal should ask for a reason');

  // The statement the books say, ignoring the deposit: a sentence does not sign this off any more.
  const off = await post('/banks/reconcile', { bank_account_id: String(row.id), period, statement: '100.00', note: 'مصاريف' });
  assert.match(flashOf(off), /الباقي|Left over/, 'the bridge refusal should say how much is left over');
  assert.ok(!/تم اعتماد/.test(flashOf(off)), 'the impossible statement was signed off anyway');

  const kept = await post('/banks/reconcile', { bank_account_id: String(row.id), period, statement: '0.00', note: 'شيك تحت التحصيل' });
  assert.match(flashOf(kept), /تم اعتماد تسوية/);
  const html = await (await get('/banks')).text();
  assert.match(html, /شيك تحت التحصيل/, 'the reason is not shown on the reconciliation row');
  assert.match(html, /مفسَّر/, 'an explained difference should be marked as explained');
});
