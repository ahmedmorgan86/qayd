// The dashboard's revenue chart summed a list of two account codes, so a company that added its own
// revenue account - "other revenue", an export account, scrap sales - saw that money missing from the
// first screen while every other report counted it. Revenue is every account the chart calls revenue.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-dashrev-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant } = await import('../src/db.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const company = Number((await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id);
await setTenant(db, company);
const period = '2026-12';

test('the revenue chart counts a revenue account the company added itself', { timeout: 30000 }, async () => {
  // The seeded company already has revenue in this period, so the test measures the change rather
  // than a total: a number that depends on the seed would pass or fail for the seed's reasons.
  const before = (await L.revenueSeries(db, company, 12, period)).find((r) => r.period === period);
  const start = before ? Number(before.revenue) : 0;
  // An account this product does not ship, marked as revenue the way the chart screen marks one.
  await L.createAccount(db, company, { code: '4300', name_ar: 'إيرادات أخرى', name_en: 'Other revenue', type: 'revenue' }, 'test');
  await L.postEntry(db, company, {
    date: `${period}-10`, memo: 'بيع خردة', client_token: 'dash-rev-1',
    lines: [
      { account_code: ACCOUNTS.cash, debit_cents: 123400, credit_cents: 0, description: 'خردة' },
      { account_code: '4300', debit_cents: 0, credit_cents: 123400, description: 'خردة' },
    ],
  }, 'test');
  // And one on an account the product does ship, so the test also proves the ordinary path.
  await L.postEntry(db, company, {
    date: `${period}-11`, memo: 'خدمة', client_token: 'dash-rev-2',
    lines: [
      { account_code: ACCOUNTS.cash, debit_cents: 50000, credit_cents: 0, description: 'خدمة' },
      { account_code: ACCOUNTS.serviceRevenue, debit_cents: 0, credit_cents: 50000, description: 'خدمة' },
    ],
  }, 'test');

  const series = await L.revenueSeries(db, company, 12, period);
  const month = series.find((r) => r.period === period);
  assert.ok(month, `the series has no row for ${period}`);
  assert.equal(Number(month.revenue) - start, 173400, `the chart moved by ${Number(month.revenue) - start} instead of 173400 (1,234.00 on the company's own account + 500.00 on a shipped one)`);
});
