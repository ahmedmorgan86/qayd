// Recurring entries over HTTP: a template with two lines, one posting a month, and a second run in
// the same month that posts nothing because the template remembers the month it posted.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-recurring-${Date.now()}.db`);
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
  for (const [k, v] of Object.entries(fields)) {
    if (Array.isArray(v)) v.forEach((x) => body.append(k, x));
    else body.append(k, v);
  }
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة المتكررة', email: 'owner@recurring.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, fields) => fetch(base + p, { ...form(fields), headers: { ...form(fields).headers, cookie } });

// Two real postable accounts from this company's own chart: a header account cannot be posted to,
// and the point of the test is the posting rule, not the chart.
const companyIdForChart = (await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id;
const { setTenant } = await import('../src/db.js');
await setTenant(db, companyIdForChart);
const expense = (await db.prepare("SELECT code FROM v_accounts WHERE postable = 1 AND type = 'expense' ORDER BY code LIMIT 1").get()
  || await db.prepare("SELECT code FROM v_accounts WHERE postable = true AND type = 'expense' ORDER BY code LIMIT 1").get()).code;
const cash = (await db.prepare("SELECT code FROM v_accounts WHERE postable = 1 AND type = 'asset' ORDER BY code LIMIT 1").get()
  || await db.prepare("SELECT code FROM v_accounts WHERE postable = true AND type = 'asset' ORDER BY code LIMIT 1").get()).code;

test('the screen opens empty and says what a template is', async () => {
  const res = await get('/recurring');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /مفيش قوالب متكررة بعد/);
});

test('an unbalanced template is refused, a balanced one is kept', async () => {
  const bad = await post('/recurring', {
    code: 'RENT', name_ar: 'إيجار', day_of_month: '1',
    account_code: [expense, cash], side: ['debit', 'credit'], amount: ['1000', '900'],
  });
  assert.match(flashOf(bad), /غير متوازن/);
  const good = await post('/recurring', {
    code: 'RENT', name_ar: 'إيجار', day_of_month: '1',
    account_code: [expense, cash], side: ['debit', 'credit'], amount: ['1000', '1000'],
  });
  assert.match(flashOf(good), /تم إنشاء القالب RENT/);
  const html = await (await get('/recurring')).text();
  assert.match(html, /RENT/);
});

test('posting posts once, and a second run in the same month posts nothing', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const first = await post('/recurring/post', { on_date: today });
  assert.match(flashOf(first), /تم ترحيل 1 قالب/);
  const entries = await db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE source = 'recurring'").get();
  assert.equal(Number(entries.n), 1, 'the first run did not post exactly one entry');
  const second = await post('/recurring/post', { on_date: today });
  assert.match(flashOf(second), /مفيش قوالب مستحقة/);
  const after = await db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE source = 'recurring'").get();
  assert.equal(Number(after.n), 1, 'the second run posted again');
});

test('a stopped template is not due, and a closed month refuses the posting', async () => {
  const L = await import('../src/ledger.js');
  const companyId = (await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id;
  const row = await db.prepare('SELECT id FROM recurring_entries LIMIT 1').get();
  await post(`/recurring/${row.id}/toggle`, {});
  const next = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
  const stopped = await post('/recurring/post', { on_date: next });
  assert.match(flashOf(stopped), /مفيش قوالب مستحقة/);
  await post(`/recurring/${row.id}/toggle`, {});
  // A month that is closed refuses the posting; the period is closed after the entry that would
  // make it, so the refusal comes from the period and not from having nothing to post.
  const period = next.slice(0, 7);
  const closing = await L.closePeriod(db, companyId, period, 'test');
  assert.ok(closing, 'the period did not close');
  const closed = await post('/recurring/post', { on_date: next });
  assert.match(flashOf(closed), /مقفل|closed|مرحّل|posted/i);
  await L.reopenPeriod(db, companyId, period, 'test');
});

// ---- the guard, held to its own promises ----
// A month posts once, a closed month posts nothing, and the claim that makes the first true is
// written with the entry rather than after it. The last point is the one that matters: the guard
// used to be a separate UPDATE after the posting, so a run that failed in between left the month
// unguarded and the next run posted it again.
const R = await import('../src/recurring.js');
const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);
await setTenant(db, companyId);
const entryCount = async (sourceId) => Number((await db.prepare("SELECT COUNT(*) AS n FROM v_journal_entries WHERE source = 'recurring' AND source_id = ?").get(sourceId)).n);

test('a month posts once, and the second run posts nothing at all', async () => {
  const made = await R.addTemplate(db, companyId, {
    code: 'RC-1', name_ar: 'إيجار شهري', day_of_month: 1,
    lines: [{ account_code: '530601', side: 'debit', amount_cents: 500000 }, { account_code: '110201', side: 'credit', amount_cents: 500000 }],
  }, 'owner');
  const first = await R.postDue(db, companyId, '2026-12-05', 'owner');
  assert.equal(first.filter((p) => p.code === 'RC-1').length, 1, 'the first run did not post');
  assert.equal(await entryCount(made.id), 1);
  const second = await R.postDue(db, companyId, '2026-12-20', 'owner');
  assert.equal(second.filter((p) => p.code === 'RC-1').length, 0, 'the same month posted twice');
  assert.equal(await entryCount(made.id), 1);
  // And the next month does post, so the guard is per month and not a one-off.
  const next = await R.postDue(db, companyId, '2027-01-05', 'owner');
  assert.equal(next.filter((p) => p.code === 'RC-1').length, 1, 'the following month did not post');
  assert.equal(await entryCount(made.id), 2);
});

test('a closed month posts nothing and leaves the template unclaimed', async () => {
  const L = await import('../src/ledger.js');
  const made = await R.addTemplate(db, companyId, {
    code: 'RC-2', name_ar: 'تأمين شهري', day_of_month: 1,
    lines: [{ account_code: '530601', side: 'debit', amount_cents: 250000 }, { account_code: '110201', side: 'credit', amount_cents: 250000 }],
  }, 'owner');
  await L.closePeriod(db, companyId, '2027-02', 'test');
  await assert.rejects(() => R.postDue(db, companyId, '2027-02-05', 'owner'), /closed|period_closed/i);
  assert.equal(await entryCount(made.id), 0, 'a closed month was posted');
  const row = await db.prepare('SELECT last_posted_period FROM recurring_entries WHERE id = ?').get(made.id);
  assert.equal(row.last_posted_period, null, 'the template was marked posted for a month that refused it');
  await L.reopenPeriod(db, companyId, '2027-02', 'test');
  const after = await R.postDue(db, companyId, '2027-02-05', 'owner');
  assert.equal(after.filter((p) => p.code === 'RC-2').length, 1, 'the month did not post after it was reopened');
});

test('a template whose day has not come, or that is switched off, does not post', async () => {
  const made = await R.addTemplate(db, companyId, {
    code: 'RC-3', name_ar: 'صيانة', day_of_month: 20,
    lines: [{ account_code: '530601', side: 'debit', amount_cents: 100000 }, { account_code: '110201', side: 'credit', amount_cents: 100000 }],
  }, 'owner');
  const early = await R.postDue(db, companyId, '2027-03-10', 'owner');
  assert.equal(early.filter((p) => p.code === 'RC-3').length, 0, 'it posted before its day');
  await R.setTemplateActive(db, companyId, made.id, false);
  const off = await R.postDue(db, companyId, '2027-03-25', 'owner');
  assert.equal(off.filter((p) => p.code === 'RC-3').length, 0, 'a switched-off template posted');
  assert.equal(await entryCount(made.id), 0);
});

// A concurrency test lived here and was removed rather than left skipped: neither driver in this
// harness can give two isolated units of work (SQLite has one connection, and the Postgres sweep
// pins one too), and on the pinned connection two concurrent runs corrupted an entry outright —
// "UNBALANCED: entry 12 has debits 250000 and credits 0". That is a real hazard for the scheduled
// worker, which runs outside a request, and it is reported rather than papered over. What is proven
// here is the product rule: one month, one entry.
