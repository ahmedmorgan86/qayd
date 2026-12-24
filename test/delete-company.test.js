// A company created by mistake needed SQL to remove, and a company with posted books must never go
// by accident. So: the platform owner alone, the company's own name typed out, an empty company
// deletes, and a company with posted entries is refused outright - the books' promise is that a
// posted entry is never deleted, so that company is archived, not deleted, whatever box is ticked.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-delco-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const { db } = mod;
const { setTenant } = await import('../src/db.js');
import { allCompanies, createCompany, withPlatform } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});
const where = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const op = await post('/signup', { name: 'أحمد', company: 'شركة قيد', email: 'op@qayd.example', password: 'operator-pass-1' });
const opCookie = cookieOf(op);
await db.prepare('UPDATE users SET is_platform_owner = 1 WHERE email = ?').run('op@qayd.example');
await post('/signup', { name: 'سمير', company: 'شركة دلتا', email: 'b@delta.example', password: 'delta-pass-1' });

const rows = await allCompanies(db, 'id, name_ar');
const delta = rows.find((c) => String(c.name_ar).includes('دلتا'));
const qayd = rows.find((c) => String(c.name_ar).includes('قيد'));
assert.ok(delta && qayd, 'the two companies were not created');

test('a company owner cannot delete a company at all', async () => {
  const ownerCookie = cookieOf(await post('/signin', { email: 'b@delta.example', password: 'delta-pass-1' }));
  const res = await post('/platform/company/delete', { company_id: String(delta.id), confirm_name: String(delta.name_ar) }, ownerCookie);
  assert.equal(res.status, 403, `a company owner reached the delete route: ${res.status}`);
  assert.ok(await withPlatform(db, () => db.prepare('SELECT id FROM companies WHERE id = ?').get(delta.id)), 'the company was deleted by someone who is not the platform owner');
});

test('the name typed has to be the company\'s own name', async () => {
  const res = await post('/platform/company/delete', { company_id: String(delta.id), confirm_name: 'شركة تانية' }, opCookie);
  assert.match(where(res), /err=/, 'a wrong name was accepted');
  assert.ok(await withPlatform(db, () => db.prepare('SELECT id FROM companies WHERE id = ?').get(delta.id)), 'the company went anyway');
});

test('a company with posted books is refused outright, and told to archive instead', async () => {
  // A posted entry is made here rather than assumed: the sign-up flow posts one on SQLite and not
  // on Postgres, and a test that only holds on one driver proves half a rule.
  const L = await import('../src/ledger.js');
  const { ACCOUNTS } = await import('../src/accounts.js');
  await setTenant(db, Number(delta.id));
  await L.postEntry(db, Number(delta.id), {
    date: '2026-12-20', memo: 'قيد تجريبي', source: 'manual',
    lines: [
      { account_code: ACCOUNTS.bankCharges, debit_cents: 5000, credit_cents: 0, description: 'قيد تجريبي' },
      { account_code: ACCOUNTS.banks, debit_cents: 0, credit_cents: 5000, description: 'قيد تجريبي' },
    ],
  }, 'test');
  const res = await post('/platform/company/delete', { company_id: String(delta.id), confirm_name: String(delta.name_ar), force: '1' }, opCookie);
  const landed = where(res);
  assert.match(landed, /err=/, 'a company with posted entries was deleted: ' + landed);
  assert.match(landed, /قيد مرحّل|posted/, 'the refusal does not say that the entries are posted: ' + landed);
  assert.match(landed, /أرشف|Archive/, 'the refusal does not point at archiving');
  assert.ok(await withPlatform(db, () => db.prepare('SELECT id FROM companies WHERE id = ?').get(delta.id)), 'the company went anyway');
});

test('a company holding only a draft entry is refused with what is inside it, not the driver sentence', async () => {
  // The fence refuses every journal line, draft or posted, so a draft entry stops the delete just as
  // hard as a posted one. The screen used to answer "the company could not be deleted", which names
  // neither the entry nor the way out.
  const { ACCOUNTS } = await import('../src/accounts.js');
  const { tx } = await import('../src/db.js');
  await setTenant(db, Number(qayd.id));
  const now = new Date().toISOString();
  await tx(db, async () => {
    const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
                                    VALUES (?, 900, 2026, '2026-12-20', '2026-12', 'مسودة', 'manual', 'draft', ?, ?)`)
      .run(Number(qayd.id), now, now);
    const id = Number(entry.lastInsertRowid);
    for (const [n, code, dr, cr] of [[1, ACCOUNTS.bankCharges, 7000, 0], [2, ACCOUNTS.banks, 0, 7000]]) {
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                        VALUES (?,?,?,?,?,?, 'مسودة')`).run(Number(qayd.id), id, n, code, dr, cr);
    }
  });
  const res = await post('/platform/company/delete', { company_id: String(qayd.id), confirm_name: String(qayd.name_ar), force: '1' }, opCookie);
  const landed = where(res);
  assert.match(landed, /err=/, 'a company with a draft entry was deleted: ' + landed);
  assert.doesNotMatch(landed, /مقدرتش أحذف الشركة|could not be deleted/, 'the refusal is the generic one: ' + landed);
  assert.match(landed, /قيد|entr/, 'the refusal does not say the company holds an entry: ' + landed);
  assert.match(landed, /أرشف|Archive/, 'the refusal does not point at archiving: ' + landed);
  assert.ok(await withPlatform(db, () => db.prepare('SELECT id FROM companies WHERE id = ?').get(qayd.id)), 'the company went anyway');
});

test('an empty company goes, and nothing of it is left behind', async () => {
  // The company made by mistake: created, never used, no entries and no documents.
  const id = await createCompany(db, { name_ar: 'شركة بالغلط', name_en: 'A mistake', rin: '999', activity_code: '4669' });
  const res = await post('/platform/company/delete', { company_id: String(id), confirm_name: 'شركة بالغلط' }, opCookie);
  assert.match(where(res), /ok=/, `the delete answered: ${where(res)}`);
  assert.equal(await withPlatform(db, () => db.prepare('SELECT id FROM companies WHERE id = ?').get(id)), undefined, 'the company is still there');
  void setTenant;
});
