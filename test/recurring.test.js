// Recurring entries: a template posts itself once a month, into an open period, and never twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-recurring-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const R = await import('../src/recurring.js');
const L = await import('../src/ledger.js');
const { ACCOUNTS } = await import('../src/accounts.js');

const company = (await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id;

const rentTemplate = {
  code: 'RENT', name_ar: 'إيجار شهري', name_en: 'Monthly rent', memo: 'إيجار المكتب',
  day_of_month: 1,
  lines: [
    { account_code: ACCOUNTS.admin, side: 'debit', amount_cents: 500_000, description: 'إيجار' },
    { account_code: ACCOUNTS.cash, side: 'credit', amount_cents: 500_000, description: 'إيجار' },
  ],
};

test('a template that does not balance is refused at the door', async () => {
  await assert.rejects(
    () => R.addTemplate(db, company, { ...rentTemplate, code: 'BAD', lines: [
      { account_code: ACCOUNTS.admin, side: 'debit', amount_cents: 100 },
      { account_code: ACCOUNTS.cash, side: 'credit', amount_cents: 90 },
    ] }),
    /recurring_unbalanced/,
  );
});

test('a template needs an account and an amount on every line, and a day between 1 and 28', async () => {
  await assert.rejects(() => R.addTemplate(db, company, { ...rentTemplate, code: 'NODAY', day_of_month: 31 }), /recurring_bad_day/);
  await assert.rejects(() => R.addTemplate(db, company, { ...rentTemplate, code: 'NOACC', lines: [
    { account_code: '', side: 'debit', amount_cents: 100 }, { account_code: ACCOUNTS.cash, side: 'credit', amount_cents: 100 },
  ] }), /recurring_account_required/);
  await assert.rejects(() => R.addTemplate(db, company, { ...rentTemplate, code: 'ZERO', lines: [
    { account_code: ACCOUNTS.admin, side: 'debit', amount_cents: 0 }, { account_code: ACCOUNTS.cash, side: 'credit', amount_cents: 0 },
  ] }), /recurring_amount_required/);
});

test('a template posts one ordinary entry on its day, and only once for that month', async () => {
  await R.addTemplate(db, company, rentTemplate, 'owner');
  // A template whose day has not come is not due, even in the same month.
  await R.addTemplate(db, company, { ...rentTemplate, code: 'LATE', name_ar: 'متأخر', day_of_month: 15 }, 'owner');
  const dueOnFirst = (await R.dueTemplates(db, company, '2026-12-01')).map((t) => t.code);
  assert.deepEqual(dueOnFirst, ['RENT'], 'only the one whose day has come');
  const dueOnFifteenth = (await R.dueTemplates(db, company, '2026-12-15')).map((t) => t.code).sort();
  assert.deepEqual(dueOnFifteenth, ['LATE', 'RENT'], 'both, once the fifteenth arrives');
  const first = await R.postDue(db, company, '2026-12-01', 'owner');
  assert.equal(first.length, 1, 'one template posted');
  assert.ok(first[0].entry_no > 0, 'and it has a server number');

  const again = await R.postDue(db, company, '2026-12-20', 'owner');
  assert.deepEqual(again.map((p) => p.code), ['LATE'], 'later in the month only the template whose day has come');
  const third = await R.postDue(db, company, '2026-12-28', 'owner');
  assert.equal(third.length, 0, 'and nothing posts twice in the same month');

  const { lines } = await L.getEntry(db, company, first[0].entry_id);
  const dr = lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const cr = lines.reduce((s, l) => s + Number(l.credit_cents), 0);
  assert.equal(dr, 500_000);
  assert.equal(dr, cr, 'the posted entry balances');
});

test('the next month posts again, and a closed period refuses', async () => {
  const jan = await R.postDue(db, company, '2027-01-05', 'owner');
  assert.deepEqual(jan.map((p) => p.code), ['RENT'], 'a new month posts the template whose day has come');

  await L.closePeriod(db, company, '2027-02', 'owner');
  await assert.rejects(() => R.postDue(db, company, '2027-02-05', 'owner'), /period_closed/);
  const feb = await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE company_id = ? AND period = '2027-02'").get(company);
  assert.equal(Number(feb.n), 0, 'nothing reached the closed month');
});

test('an inactive template does not post', async () => {
  const t = (await R.listTemplates(db, company)).find((x) => x.code === 'RENT');
  await R.setTemplateActive(db, company, t.id, false);
  const march = await R.postDue(db, company, '2027-03-05', 'owner');
  assert.equal(march.length, 0);
  await R.setTemplateActive(db, company, t.id, true);
});
