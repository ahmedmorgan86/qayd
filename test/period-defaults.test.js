// Which month a screen opens on, and whether the control above the figures says the same month the
// figures are for. Both screens have to answer the same way: a dashboard and a report that open on
// different months is the bug the owner reported - "1,267 due" on one screen and a report that
// opened on a month with nothing in it and read zero.
//
// The shape that produced it: a periods row for a month with no entries, and the books in the month
// before. The report was computed for the month of the latest posted entry but its select was built
// from the periods table alone, so the control showed one month and the numbers were another.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-period-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة الفترة', email: 'owner@period.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const get = (p) => fetch(base + p, { headers: { cookie } });
const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);

const { setTenant, tx } = await import('../src/db.js');
await setTenant(db, companyId);

// Two accounts, because a journal line points at one.
for (const [code, ar, en, type, side] of [['1000', 'النقدية', 'Cash', 'asset', 'debit'], ['4000', 'الإيراد', 'Revenue', 'revenue', 'credit']]) {
  await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, postable, normal_side)
                    VALUES (?, ?, ?, ?, ?, 1, ?)`).run(companyId, code, ar, en, type, side);
}

// The books: one posted entry in December 2026.
await tx(db, async () => {
  const now = new Date().toISOString();
  const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
                                  VALUES (?, 1, 2026, '2026-12-15', '2026-12', 'قيد ديسمبر', 'manual', 'posted', ?, ?)`)
    .run(companyId, now, now);
  const id = Number(entry.lastInsertRowid);
  for (const [n, code, dr, cr] of [[1, '1000', 126700, 0], [2, '4000', 0, 126700]]) {
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                      VALUES (?,?,?,?,?,?, 'قيد')`).run(companyId, id, n, code, dr, cr);
  }
});

// A periods row for a month with nothing in it, the way a company ends up with one.
await db.prepare("INSERT INTO periods (company_id, period, status) VALUES (?, '2027-01', 'open')").run(companyId);

const selectedOf = (html, id) => {
  const m = html.match(new RegExp(`<select[^>]*id="${id}"[^>]*>([\\s\\S]*?)</select>`));
  if (!m) return null;
  const chosen = m[1].match(/<option value="([^"]*)"[^>]*selected/);
  return chosen ? chosen[1] : null;
};

test('the report opens on the month the books are in, and says so above the figures', async () => {
  const html = await (await get('/reports/income')).text();
  const period = html.match(/<select[^>]*name="period"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(period, 'the report has a period control');
  const chosen = period[1].match(/<option value="([^"]*)"[^>]*selected/);
  assert.ok(chosen, 'one month is shown as chosen, not left blank');
  assert.equal(chosen[1], '2026-12', 'the report opens on the month of the latest posted entry');
});

test('the dashboard opens on the same month as the report', async () => {
  const dash = await (await get('/')).text();
  const chosen = selectedOf(dash, 'dash-period');
  assert.equal(chosen, '2026-12', 'the dashboard and the report agree on the month');
});
