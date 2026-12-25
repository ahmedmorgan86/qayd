// The general ledger over HTTP. The book has to agree with the trial balance to the cent, or the two
// reports are telling an accountant different stories about the same company.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-gl-${Date.now()}.db`);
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
const { generalLedger } = await import('../src/generalledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة الدفتر', email: 'owner@gl.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });

const companyId = await companyIdOf(db, 'owner@gl.example');
await setTenant(db, companyId);

// One entry in February and one in March, both touching sales, so an account carries an opening
// balance into the month being read.
await L.postEntry(db, companyId, {
  date: '2026-02-10', memo: 'بيع فبراير',
  lines: [
    { account_code: ACCOUNTS.ar, debit_cents: 114000, credit_cents: 0 },
    { account_code: ACCOUNTS.sales, debit_cents: 0, credit_cents: 100000 },
    { account_code: ACCOUNTS.vatOutput, debit_cents: 0, credit_cents: 14000 },
  ],
}, 'test');
await L.postEntry(db, companyId, {
  date: '2026-03-05', memo: 'بيع مارس',
  lines: [
    { account_code: ACCOUNTS.ar, debit_cents: 57000, credit_cents: 0 },
    { account_code: ACCOUNTS.sales, debit_cents: 0, credit_cents: 50000 },
    { account_code: ACCOUNTS.vatOutput, debit_cents: 0, credit_cents: 7000 },
  ],
}, 'test');

test('the opening plus the movements is the closing, for every account', async () => {
  const book = await generalLedger(db, companyId, { from: '2026-03-01', to: '2026-03-31' });
  assert.ok(book.accounts.length >= 3, 'the book has fewer accounts than the entries touch');
  for (const a of book.accounts) {
    const movement = a.entries.reduce((s, e) => s + (a.normal_side === 'debit' ? 1 : -1) * (e.debit - e.credit), 0);
    assert.equal(a.closing, a.opening + movement, `${a.code}: opening plus movement is not the closing`);
    assert.equal(a.debit, a.entries.reduce((s, e) => s + e.debit, 0), `${a.code}: the debit total is not the sum of its lines`);
    assert.equal(a.credit, a.entries.reduce((s, e) => s + e.credit, 0), `${a.code}: the credit total is not the sum of its lines`);
  }
  assert.equal(book.totals.debit, book.totals.credit, 'the period debits and credits do not agree');
});

test('the closing balance of each account is the balance the trial balance prints', async () => {
  const book = await generalLedger(db, companyId, { from: '2026-03-01', to: '2026-03-31' });
  const tb = await L.trialBalance(db, companyId, '2026-03-31');
  for (const a of book.accounts) {
    const row = tb.rows.find((r) => r.code === a.code);
    const fromTrial = row ? Number(row.debit) - Number(row.credit) : 0;
    const fromBook = a.normal_side === 'debit' ? a.closing : -a.closing;
    assert.equal(fromBook, fromTrial, `${a.code}: the ledger and the trial balance disagree`);
  }
});

test('a February entry opens the March book and is not a movement inside it', async () => {
  const book = await generalLedger(db, companyId, { from: '2026-03-01', to: '2026-03-31', code: ACCOUNTS.sales });
  assert.equal(book.accounts.length, 1);
  const sales = book.accounts[0];
  assert.equal(sales.opening, 100000, 'the February sale is not in the opening balance');
  assert.equal(sales.entries.length, 1, 'the February entry is inside the March movements');
  assert.equal(sales.entries[0].date, '2026-03-05');
  assert.equal(sales.closing, 150000);
});

test('the screen opens with the accounts, the running balance and the two totals', async () => {
  const res = await get('/reports/ledger?from=01/03/2026&to=31/03/2026');
  assert.equal(res.status, 200, 'the ledger screen is not a page');
  const html = await res.text();
  assert.match(html, /دفتر الأستاذ العام/);
  assert.match(html, /رصيد أول الفترة/);
  assert.match(html, /1,500\.00/, 'the closing balance of sales is missing');
  assert.match(html, /متوازن/);
  assert.ok(html.includes(`href="/entries/`), 'a line does not lead to its entry');
});

test('the account filter shows one account and nothing else', async () => {
  const html = await (await get(`/reports/ledger?from=01/03/2026&to=31/03/2026&code=${ACCOUNTS.sales}`)).text();
  assert.match(html, /1,500\.00/);
  assert.ok(!html.includes('الرقم الضريبي للمخرجات'), 'another account is on the filtered page');
});

test('the ledger exports with the same figures', async () => {
  const res = await get('/reports/ledger/export?kind=ledger&format=csv&from=2026-03-01&to=2026-03-31');
  assert.equal(res.status, 200, 'the ledger export is not served');
  const text = await res.text();
  assert.match(text, /1500\.00/, 'the sales closing balance is missing from the export');
  assert.match(text, /JE-2026-/, 'the entry numbers are missing from the export');
});

test('another company sees none of this book', async () => {
  const other = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة تانية', email: 'owner@gl2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(other.status, 302);
  const otherCookie = cookieOf(other);
  const html = await (await fetch(base + '/reports/ledger?from=01/03/2026&to=31/03/2026', { headers: { cookie: otherCookie } })).text();
  assert.ok(!html.includes('1,500.00'), 'another company was shown this book');
});

// A book can hold lines on a header account: the chart was mapped one way when they were posted and
// another way after. The report used to print only the accounts the entry form offers, so those lines
// were in the trial balance and missing from the ledger, and the ledger read 103,219.00 against
// 8,536.00 while the trial balance was level. This is that shape, made small: one line moved onto a
// header account, and the book has to keep showing it and stay balanced.
test('a line already on a header account is in the book, not hidden by the entry form list', async () => {
  await L.postEntry(db, companyId, {
    date: '2026-03-20', memo: 'على حساب تجميعي',
    lines: [
      { account_code: ACCOUNTS.payable, debit_cents: 25000, credit_cents: 0 },
      { account_code: ACCOUNTS.inventory, debit_cents: 0, credit_cents: 25000 },
    ],
  }, 'test');
  // A line on the header, written the way the older chart wrote it. The app refuses this now, and
  // the table refuses an update of a posted line, so the row goes in directly: this is history, not
  // something the product would do today.
  const ts = new Date().toISOString();
  const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, status, source, created_at, posted_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .get(companyId, 9001, 2026, '2026-03-21', '2026-03', 'ترحيل قديم على حساب أب', 'draft', 'test', ts, ts, 'owner');
  // Both lines in one statement: the balance check is a deferred constraint trigger, so it fires
  // once the statement commits and has to see the pair together.
  await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, description, debit_cents, credit_cents)
    VALUES (?, ?, 1, '5105', 'على الحساب الأب', 0, 25000),
           (?, ?, 2, ?, 'الطرف الآخر', 25000, 0)`)
    .run(companyId, Number(entry.id), companyId, Number(entry.id), ACCOUNTS.payable);
  // The one transition the schema allows: draft closed by flipping the status.
  await db.prepare(`UPDATE journal_entries SET status = 'posted' WHERE id = ?`).run(Number(entry.id));

  const book = await generalLedger(db, companyId, { from: '2026-03-01', to: '2026-03-31' });
  const header = book.accounts.find((a) => a.code === '5105');
  assert.ok(header, 'the header account is missing from the book');
  assert.equal(header.credit, 25000, 'the header account did not carry its line');
  assert.equal(book.totals.debit, book.totals.credit, 'the book does not balance with the header line in it');
});
