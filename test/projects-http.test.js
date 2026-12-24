// The projects screen over HTTP: a budget and a cost centre, and what the project actually cost read
// from the entries posted against that centre - never typed in. Over budget says so, and a closed
// project refuses new work.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-projects-http-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const { setTenant, tx } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';

const form = (f) => {
  const b = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) b.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b.toString(), redirect: 'manual' };
};
const flashOf = (res) => decodeURIComponent(String(res.headers.get('location') || ''));

const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة المشاريع', email: 'owner@prj.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const get = (p) => fetch(base + p, { headers: { cookie } });
const post = (p, f) => fetch(base + p, { ...form(f), headers: { ...form(f).headers, cookie } });

const company = await companyIdOf(db, 'owner@prj.example');
await setTenant(db, company);
// A project is a budget and a cost centre, so the centre has to exist before a project can name it.
await L.addCostCenter(db, company, { code: 'PRJ-CC', name_ar: 'مركز المشاريع' }, 'owner');

test('the screen opens and says there are no projects yet', async () => {
  const res = await get('/projects');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /المشاريع/, 'the page title is missing');
  assert.match(html, /مفيش مشاريع بعد/, 'the empty state is missing');
});

test('a project needs a cost centre that exists, and a budget', async () => {
  const bad = await post('/projects', { code: 'PRJ-0', name_ar: 'بلا مركز', cost_center: 'NOPE', budget: '1000' });
  assert.match(flashOf(bad), /مركز التكلفة مش موجود/, 'a missing cost centre is refused in words');
  const centre = await db.prepare('SELECT code FROM v_cost_centers ORDER BY code LIMIT 1').get();
  const ok = await post('/projects', { code: 'PRJ-1', name_ar: 'مشروع النيل', cost_center: centre.code, budget: '50000' });
  assert.equal(ok.status, 302);
  assert.match(flashOf(ok), /تم إضافة المشروع PRJ-1/, 'the project was added');
});

test('spent is read from the posted entries, not typed in', async () => {
  const project = await db.prepare("SELECT * FROM v_projects WHERE code = 'PRJ-1'").get();
  const expense = await db.prepare("SELECT code FROM v_accounts WHERE type = 'expense' AND postable = 1 ORDER BY code LIMIT 1").get();
  const cash = await db.prepare("SELECT code FROM v_accounts WHERE type = 'asset' AND postable = 1 ORDER BY code LIMIT 1").get();
  await tx(db, async () => {
    const ts = new Date().toISOString();
    const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
                                    VALUES (?, 1, 2026, '2026-12-10', '2026-12', 'مصروف المشروع', 'manual', 'draft', ?, ?)`)
      .run(company, ts, ts);
    const id = Number(entry.lastInsertRowid);
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, cost_center, debit_cents, credit_cents, description)
                      VALUES (?,?,1,?,?,600000,0,'مصروف')`).run(company, id, expense.code, project.cost_center);
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                      VALUES (?,?,2,?,0,600000,'دفع')`).run(company, id, cash.code);
    await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ?").run(id);
  });
  const html = await (await get('/projects')).text();
  assert.match(html, /6,000\.00/, 'the spent figure comes from the entry that was posted');
  assert.match(html, /44,000\.00/, 'and the remaining budget follows it');
});

test('a project over its budget says so', async () => {
  const centre = await db.prepare('SELECT code FROM v_cost_centers ORDER BY code LIMIT 1').get();
  await post('/projects', { code: 'PRJ-2', name_ar: 'مشروع صغير', cost_center: centre.code, budget: '100' });
  const project = await db.prepare("SELECT * FROM v_projects WHERE code = 'PRJ-2'").get();
  const expense = await db.prepare("SELECT code FROM v_accounts WHERE type = 'expense' AND postable = 1 ORDER BY code LIMIT 1").get();
  const cash = await db.prepare("SELECT code FROM v_accounts WHERE type = 'asset' AND postable = 1 ORDER BY code LIMIT 1").get();
  await tx(db, async () => {
    const ts = new Date().toISOString();
    const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
                                    VALUES (?, 2, 2026, '2026-12-11', '2026-12', 'تجاوز', 'manual', 'draft', ?, ?)`)
      .run(company, ts, ts);
    const id = Number(entry.lastInsertRowid);
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, cost_center, debit_cents, credit_cents, description)
                      VALUES (?,?,1,?,?,50000,0,'مصروف')`).run(company, id, expense.code, project.cost_center);
    await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                      VALUES (?,?,2,?,0,50000,'دفع')`).run(company, id, cash.code);
    await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ?").run(id);
  });
  const html = await (await get('/projects')).text();
  assert.match(html, /تجاوز الميزانية/, 'a project over its budget is marked');
});

test('closing a project is a status change and it refuses new work', async () => {
  const res = await post('/projects/close', { code: 'PRJ-1', note: 'مفيش إيراد، اتقفل بالخسارة' });
  assert.equal(res.status, 302);
  assert.match(flashOf(res), /تم إقفال PRJ-1/, 'the screen says it closed');
  const row = await db.prepare("SELECT status FROM v_projects WHERE code = 'PRJ-1'").get();
  assert.equal(row.status, 'closed');
  const PR = await import('../src/projects.js');
  await assert.rejects(() => PR.assertOpen(db, company, 'PRJ-1'), /project_closed/);
});
