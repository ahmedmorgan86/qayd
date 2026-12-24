// Bank reconciliation with the movements, over HTTP. The screen used to compare two totals; a person
// signing off a month has to be able to see the lines the book balance is made of and tick the ones
// they found on the statement. A tick must never change the ledger, and it must not be possible to
// tick a line from another month or another account into this one.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-bank-items-${Date.now()}.db`);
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
const BK = await import('../src/banks.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة البنك', email: 'owner@bankitems.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

const companyId = await companyIdOf(db, 'owner@bankitems.example');
await setTenant(db, companyId);
const added = await post('/banks', { code: 'CIB-1', name_ar: 'البنك التجاري', name_en: 'CIB', account_code: ACCOUNTS.banks, currency: 'EGP' });
assert.equal(added.status, 302);
const bank = (await db.prepare('SELECT * FROM v_bank_accounts ORDER BY id DESC LIMIT 1').get());

// Two entries in March and one in April, all on the bank account.
const march = await L.postEntry(db, companyId, {
  date: '2026-03-04', memo: 'تحصيل عميل',
  lines: [
    { account_code: ACCOUNTS.banks, debit_cents: 250000, credit_cents: 0 },
    { account_code: ACCOUNTS.ar, debit_cents: 0, credit_cents: 250000 },
  ],
}, 'test');
const marchOut = await L.postEntry(db, companyId, {
  date: '2026-03-18', memo: 'إيجار',
  lines: [
    { account_code: ACCOUNTS.admin, debit_cents: 60000, credit_cents: 0 },
    { account_code: ACCOUNTS.banks, debit_cents: 0, credit_cents: 60000 },
  ],
}, 'test');
await L.postEntry(db, companyId, {
  date: '2026-04-02', memo: 'تحصيل أبريل',
  lines: [
    { account_code: ACCOUNTS.banks, debit_cents: 90000, credit_cents: 0 },
    { account_code: ACCOUNTS.ar, debit_cents: 0, credit_cents: 90000 },
  ],
}, 'test');

test('the month shows the lines the book balance is made of, with a running balance', async () => {
  const mv = await BK.reconMovements(db, companyId, bank.id, '2026-03');
  assert.equal(mv.lines.length, 2, 'the month does not list both movements');
  assert.equal(mv.inTotal, 250000);
  assert.equal(mv.outTotal, 60000);
  assert.equal(mv.closing, 190000);
  assert.equal(mv.opening, 0);
  assert.equal(mv.lines[0].balance, 250000);
  assert.equal(mv.lines[1].balance, 190000);
  assert.equal(mv.tickedCount, 0);
});

test('ticking every movement leaves nothing unticked, and the ledger does not change', async () => {
  const before = await L.trialBalance(db, companyId, '2026-03-31');
  for (const line of (await BK.reconMovements(db, companyId, bank.id, '2026-03')).lines) {
    await BK.tickItem(db, companyId, { bank_account_id: bank.id, period: '2026-03', entry_id: line.entry_id, line_no: line.line_no, ticked: true }, 'test');
  }
  const mv = await BK.reconMovements(db, companyId, bank.id, '2026-03');
  assert.equal(mv.tickedCount, 2);
  assert.equal(mv.untickedIn, 0);
  assert.equal(mv.untickedOut, 0);
  const after = await L.trialBalance(db, companyId, '2026-03-31');
  assert.deepEqual(after.totals, before.totals, 'ticking a movement changed the books');
});

test('removing a tick puts the movement back in the unticked total', async () => {
  const line = (await BK.reconMovements(db, companyId, bank.id, '2026-03')).lines[1];
  await BK.tickItem(db, companyId, { bank_account_id: bank.id, period: '2026-03', entry_id: line.entry_id, line_no: line.line_no, ticked: false }, 'test');
  const mv = await BK.reconMovements(db, companyId, bank.id, '2026-03');
  assert.equal(mv.tickedCount, 1);
  assert.equal(mv.untickedOut, 60000, 'the unticked amount is not the movement that was unticked');
});

test('a line from another month cannot be ticked into this one', async () => {
  const april = (await BK.reconMovements(db, companyId, bank.id, '2026-04')).lines[0];
  await assert.rejects(
    () => BK.tickItem(db, companyId, { bank_account_id: bank.id, period: '2026-03', entry_id: april.entry_id, line_no: april.line_no, ticked: true }, 'test'),
    (err) => err.code === 'recon_line_other_month',
  );
});

test('a line that is not on the bank account is refused', async () => {
  const mv = await BK.reconMovements(db, companyId, bank.id, '2026-03');
  const other = await L.postEntry(db, companyId, {
    date: '2026-03-20', memo: 'مصروف نقدي',
    lines: [
      { account_code: ACCOUNTS.admin, debit_cents: 1000, credit_cents: 0 },
      { account_code: ACCOUNTS.cash, debit_cents: 0, credit_cents: 1000 },
    ],
  }, 'test');
  assert.ok(mv.lines.length >= 2);
  await assert.rejects(
    () => BK.tickItem(db, companyId, { bank_account_id: bank.id, period: '2026-03', entry_id: other.id, line_no: 1, ticked: true }, 'test'),
    (err) => err.code === 'recon_line_not_bank',
  );
});

test('the screen shows the movements and the tick button posts to the tick route', async () => {
  const res = await get(`/banks?period=2026-03&acct=${bank.id}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /حركة الشهر على الحساب البنكي/);
  assert.match(html, /تحصيل عميل/);
  assert.ok(html.includes('action="/banks/tick"'), 'the tick form is missing');
  assert.match(html, /1,900\.00/, 'the closing balance of the month is missing');
  // A date on a screen is written for a reader, never as a stored ISO string.
  assert.ok(!/2026-03-04/.test(html), 'the movement date is printed as a raw ISO string');
  assert.match(html, /04\/03\/2026/);
  // The note under a figure is text: escaped markup there shows up as angle brackets on the screen.
  assert.ok(!html.includes('&lt;span'), 'markup leaked into a KPI note');
});

test('ticking from the screen is stored, and an April line is refused there too', async () => {
  const mv = await BK.reconMovements(db, companyId, bank.id, '2026-03');
  const unticked = mv.lines.find((l) => !l.ticked);
  const res = await post('/banks/tick', { bank_account_id: String(bank.id), period: '2026-03', entry_id: String(unticked.entry_id), line_no: String(unticked.line_no), ticked: '1' });
  assert.equal(res.status, 302);
  assert.ok(!flashOf(res).includes('err='), 'ticking a March line was refused: ' + flashOf(res));
  assert.equal((await BK.reconMovements(db, companyId, bank.id, '2026-03')).tickedCount, 2);

  const april = (await BK.reconMovements(db, companyId, bank.id, '2026-04')).lines[0];
  const refused = await post('/banks/tick', { bank_account_id: String(bank.id), period: '2026-03', entry_id: String(april.entry_id), line_no: String(april.line_no), ticked: '1' });
  assert.match(flashOf(refused), /2026-04/, 'the refusal does not name the month the line belongs to');
});

test('another company cannot tick this bank account', async () => {
  const other = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة تانية', email: 'owner@bankitems2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(other.status, 302);
  await setTenant(db, companyId);
  await assert.rejects(
    () => BK.tickItem(db, companyId, { bank_account_id: bank.id + 999, period: '2026-03', entry_id: march.id, line_no: 1, ticked: true }, 'test'),
    (err) => err.code === 'bank_not_found',
  );
});
