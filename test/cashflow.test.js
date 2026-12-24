// Cash flow over HTTP: the money that actually moved through the box and the banks, and the door it
// came through. The figures are checked against entries written by hand so the section a line lands
// in cannot be an accident: a collection is operating, a machine bought for cash is investing, and
// capital paid in is financing. The closing balance is then checked against the trial balance, which
// knows nothing about this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-cashflow-${Date.now()}.db`);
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
const { cashFlow, sectionOf } = await import('../src/cashflow.js');
const { ACCOUNTS } = await import('../src/accounts.js');
import { companyIdOf } from './support/tenant.js';

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];

const signup = await fetch(base + '/signup', form({ name: 'أحمد', company: 'شركة النقدية', email: 'owner@cash.example', password: 'a-long-password', plan: 'growth' }));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });

const companyId = await companyIdOf(db, 'owner@cash.example');
await setTenant(db, companyId);

// Three hand-written entries: capital paid in (financing), a machine bought for cash (investing),
// and an expense paid from the bank (operating). Each is a different door for the same drawer.
await L.postEntry(db, companyId, {
  date: '2026-03-01', memo: 'رأس المال المدفوع',
  lines: [
    { account_code: ACCOUNTS.banks, debit_cents: 500000, credit_cents: 0 },
    { account_code: ACCOUNTS.capital, debit_cents: 0, credit_cents: 500000 },
  ],
}, 'test');
await L.postEntry(db, companyId, {
  date: '2026-04-10', memo: 'شراء ماكينة',
  lines: [
    { account_code: '120201', debit_cents: 180000, credit_cents: 0 },
    { account_code: ACCOUNTS.banks, debit_cents: 0, credit_cents: 180000 },
  ],
}, 'test');
await L.postEntry(db, companyId, {
  date: '2026-05-05', memo: 'إيجار مدفوع',
  lines: [
    { account_code: ACCOUNTS.admin, debit_cents: 40000, credit_cents: 0 },
    { account_code: ACCOUNTS.cash, debit_cents: 0, credit_cents: 40000 },
  ],
}, 'test');
// A move from the bank to the box: the money never left the company, so it is not a cash flow.
await L.postEntry(db, companyId, {
  date: '2026-05-20', memo: 'تغذية الخزينة من البنك',
  lines: [
    { account_code: ACCOUNTS.cash, debit_cents: 50000, credit_cents: 0 },
    { account_code: ACCOUNTS.banks, debit_cents: 0, credit_cents: 50000 },
  ],
}, 'test');

test('a section is decided by the counterpart account, not by the document type', () => {
  assert.equal(sectionOf(ACCOUNTS.sales), 'operating');
  assert.equal(sectionOf(ACCOUNTS.admin), 'operating');
  assert.equal(sectionOf(ACCOUNTS.ar), 'operating');
  assert.equal(sectionOf(ACCOUNTS.payable), 'operating');
  assert.equal(sectionOf('120201'), 'investing');
  assert.equal(sectionOf(ACCOUNTS.capital), 'financing');
  assert.equal(sectionOf('2201'), 'financing');
  // A short-term loan sits with the current liabilities but it is a financing decision.
  assert.equal(sectionOf('2106'), 'financing');
});

test('each entry lands in its own section and a transfer between the box and the bank is skipped', async () => {
  const report = await cashFlow(db, companyId, { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(report.opening, 0);
  assert.equal(report.totals.financing, 500000, 'capital paid in is not financing');
  assert.equal(report.totals.investing, -180000, 'the machine is not investing, or not an outflow');
  assert.equal(report.totals.operating, -40000, 'the rent is not operating');
  // 500,000 in - 180,000 - 40,000 out. The 50,000 transfer is in the closing balance but in no
  // section, because it moved the money from one pocket to the other.
  assert.equal(report.netChange, 280000);
  assert.equal(report.closing, 280000);
});

test('the closing balance agrees with the trial balance, read by a different path', async () => {
  const report = await cashFlow(db, companyId, { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(report.check.agrees, true, 'the cash-flow closing balance and the trial balance disagree');
  assert.equal(report.check.fromTrialBalance, report.closing);
});

test('the months carry a running balance that ends where the range ends', async () => {
  const report = await cashFlow(db, companyId, { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(report.months.map((m) => m.month), ['2026-03', '2026-04', '2026-05']);
  assert.equal(report.months[0].closing, 500000);
  assert.equal(report.months[1].closing, 320000);
  assert.equal(report.months[2].closing, 280000);
});

test('a range that starts later opens on what was already there', async () => {
  const report = await cashFlow(db, companyId, { from: '2026-05-01', to: '2026-12-31' });
  assert.equal(report.opening, 320000, 'the opening balance does not carry what came before');
  assert.equal(report.closing, 280000);
  assert.equal(report.totals.financing, 0, 'financing from March leaked into a May-to-December report');
});

test('the screen opens with the three sections, the months and the check', async () => {
  const res = await get('/reports/cash-flow?from=01/01/2026&to=31/12/2026');
  assert.equal(res.status, 200, 'the cash-flow screen is not a page');
  const html = await res.text();
  assert.match(html, /التدفقات النقدية/);
  assert.match(html, /التشغيل/);
  assert.match(html, /الاستثمار/);
  assert.match(html, /التمويل/);
  assert.match(html, /5,000\.00/, 'the capital line is missing');
  assert.match(html, /مطابق/, 'the agreement with the trial balance is not shown');
});

test('the report exports with the same three sections', async () => {
  const res = await get('/reports/cash-flow/export?kind=cash-flow&format=csv&from=2026-01-01&to=2026-12-31');
  assert.equal(res.status, 200, 'the cash-flow export is not served');
  const text = await res.text();
  assert.match(text, /التمويل|Financing/);
  // Money leaves as a number, not as text with an apostrophe in front of it: a negative column has
  // to keep adding up in the spreadsheet.
  assert.match(text, /"-400\.00"/, 'a negative amount is not written as a number');
  assert.match(text, /"5000\.00"/, 'the capital line is missing from the export');
});

test('another company sees none of this money', async () => {
  const other = await fetch(base + '/signup', form({ name: 'سارة', company: 'شركة تانية', email: 'owner@cash2.example', password: 'a-long-password', plan: 'growth' }));
  assert.equal(other.status, 302);
  const otherCookie = cookieOf(other);
  const html = await (await fetch(base + '/reports/cash-flow?from=01/01/2026&to=31/12/2026', { headers: { cookie: otherCookie } })).text();
  assert.ok(!html.includes('5,000.00'), 'another company was shown this company\'s money');
  assert.match(html, /0\.00/);
});
