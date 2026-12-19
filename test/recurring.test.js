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
