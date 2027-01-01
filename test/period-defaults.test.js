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

process.env.QAYD_DB = tempDb('period');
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
const companyId = Number(await companyIdOf(db, 'owner@period.example'));

const { setTenant, tx } = await import('../src/db.js');
// The month these tests talk about is the month the product talks about, read from the same function
// the screens read it from. A calendar month typed into a test is a test that goes red on the first
// of the next one - which is what happened here on 1 January.
const { currentPeriod, defaultPeriod } = await import('../src/ledger.js');
const now = currentPeriod();
const monthBefore = (period, back) => {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
// A periods row for a month with nothing in it, the way a company ends up with one.
const emptyPeriod = monthBefore(now, 3);
import { companyIdOf } from './support/tenant.js';
import { tempDb } from './support/tmp.js';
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
                                  VALUES (?, 1, 2026, '2026-12-15', '2026-12', 'قيد ديسمبر', 'manual', 'draft', ?, ?)`)
    .run(companyId, now, now);
  const id = Number(entry.lastInsertRowid);
  for (const [n, code, dr, cr] of [[1, '1000', 126700, 0], [2, '4000', 0, 126700]]) {
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                      VALUES (?,?,?,?,?,?, 'قيد')`).run(companyId, id, n, code, dr, cr);
  }
  await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ?").run(id);
});

await db.prepare('INSERT INTO periods (company_id, period, status) VALUES (?, ?, ?)').run(companyId, emptyPeriod, 'open');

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
  assert.equal(chosen[1], now, 'the report opens on the month it is, not on the month of the last entry');
});

test('the dashboard opens on the same month as the report', async () => {
  const dash = await (await get('/')).text();
  const chosen = selectedOf(dash, 'dash-period');
  assert.equal(chosen, now, 'the dashboard and the report agree on the month');
});

// The rule the owner set: the screen opens on the month it is, not on the month of the latest entry
// and never on a month in the future. The old rule took the latest posted entry, so one future-dated
// entry moved every screen into a month with nothing in it.
test('the month it is wins even when nothing has happened in it yet', async () => {
  // A company whose only entry is in an earlier month: the screens still open on this month.
  const earlier = await db.prepare(`SELECT substr(?, 1, 7) AS p`).get(`${Number(now.slice(0, 4)) - 1}-06`);
  await tx(db, async () => {
    const ts = new Date().toISOString();
    const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
                                    VALUES (?, 2, 2025, ?, ?, 'قيد قديم', 'manual', 'draft', ?, ?)`)
      .run(companyId, `${earlier.p}-10`, earlier.p, ts, ts);
    const id = Number(entry.lastInsertRowid);
    for (const [n, code, dr, cr] of [[1, '1000', 500, 0], [2, '4000', 0, 500]]) {
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                        VALUES (?,?,?,?,?,?, 'قيد')`).run(companyId, id, n, code, dr, cr);
    }
    await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ?").run(id);
  });
  const L = await import('../src/ledger.js');
  const chosen = await L.defaultPeriod(db, companyId);
  assert.equal(chosen, now, 'the default is this month, not the month of the only entry');
});

test('a month in the future is never the default', async () => {
  // A posted entry dated in the future: this is what moved every screen into a month with nothing
  // in it, because the old default was the month of the latest posted entry.
  const next = `${Number(now.slice(0, 4)) + 1}-06`;
  await db.prepare('INSERT INTO periods (company_id, period, status) VALUES (?, ?, ?)').run(companyId, next, 'open');
  await tx(db, async () => {
    const ts = new Date().toISOString();
    const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
                                    VALUES (?, 3, ?, ?, ?, 'قيد مستقبلي', 'manual', 'draft', ?, ?)`)
      .run(companyId, Number(next.slice(0, 4)), `${next}-10`, next, ts, ts);
    const id = Number(entry.lastInsertRowid);
    for (const [n, code, dr, cr] of [[1, '1000', 900, 0], [2, '4000', 0, 900]]) {
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                        VALUES (?,?,?,?,?,?, 'قيد')`).run(companyId, id, n, code, dr, cr);
    }
    await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ?").run(id);
  });
  const L = await import('../src/ledger.js');
  assert.equal(await L.defaultPeriod(db, companyId), now, 'a future month never becomes the default');
});

test('a closed current month stays on the screen and is not skipped', async () => {
  await db.prepare('INSERT INTO periods (company_id, period, status, closed_at) VALUES (?, ?, ?, ?)')
    .run(companyId, now, 'closed', new Date().toISOString());
  const L = await import('../src/ledger.js');
  assert.equal(await L.defaultPeriod(db, companyId), now, 'closed is shown as closed, not jumped over');
});
