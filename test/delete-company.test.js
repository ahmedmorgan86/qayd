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

const rows = await db.prepare('SELECT id, name_ar FROM companies ORDER BY id').all();
const delta = rows.find((c) => String(c.name_ar).includes('دلتا'));
const qayd = rows.find((c) => String(c.name_ar).includes('قيد'));
assert.ok(delta && qayd, 'the two companies were not created');

test('a company owner cannot delete a company at all', async () => {
  const ownerCookie = cookieOf(await post('/signin', { email: 'b@delta.example', password: 'delta-pass-1' }));
  const res = await post('/platform/company/delete', { company_id: String(delta.id), confirm_name: String(delta.name_ar) }, ownerCookie);
  assert.equal(res.status, 403, `a company owner reached the delete route: ${res.status}`);
  assert.ok(await db.prepare('SELECT id FROM companies WHERE id = ?').get(delta.id), 'the company was deleted by someone who is not the platform owner');
});

test('the name typed has to be the company\'s own name', async () => {
  const res = await post('/platform/company/delete', { company_id: String(delta.id), confirm_name: 'شركة تانية' }, opCookie);
  assert.match(where(res), /err=/, 'a wrong name was accepted');
  assert.ok(await db.prepare('SELECT id FROM companies WHERE id = ?').get(delta.id), 'the company went anyway');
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
  assert.ok(await db.prepare('SELECT id FROM companies WHERE id = ?').get(delta.id), 'the company went anyway');
});

test('an empty company goes, and nothing of it is left behind', async () => {
  // The company made by mistake: created, never used, no entries and no documents.
  const made = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                                 VALUES ('شركة بالغلط', 'A mistake', '999', '4669', ?)`)
    .run(new Date().toISOString());
  const id = Number(made.lastInsertRowid);
  const res = await post('/platform/company/delete', { company_id: String(id), confirm_name: 'شركة بالغلط' }, opCookie);
  assert.match(where(res), /ok=/, `the delete answered: ${where(res)}`);
  assert.equal(await db.prepare('SELECT id FROM companies WHERE id = ?').get(id), undefined, 'the company is still there');
  void setTenant;
});
