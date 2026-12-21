// Deleting a company must not leave anything behind. The tenant policy hides a company's rows
// from a statement that runs without that company set, which is exactly how settings and
// members survived a company delete once. This holds the delete to "nothing left", counted per
// table, and to "the neighbours are untouched".
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-company-delete-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const { deleteCompany } = await import('../src/company.js');
const { TENANT_TABLES } = await import('../src/db.js');

const countFor = async (table, companyId) => {
  const row = await db.prepare(`SELECT count(*) AS n FROM ${table} WHERE company_id = ?`).get(companyId);
  return Number(row.n);
};

test('deleting a company leaves no row of it in any table, and touches no other company', async () => {
  // The seed gives us one company with settings, members and a chart of accounts.
  const seeded = await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get();
  const other = Number(seeded.id);
  const otherBefore = {};
  for (const t of TENANT_TABLES) otherBefore[t] = await countFor(t, other);

  await db.setTenant(other);
  const ins = await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES ('شركة للحذف','To delete','','6201',?)").run(new Date().toISOString());
  const doomed = Number(ins.lastInsertRowid);
  // Its own rows have to be written with its own tenant set, exactly as the app does.
  await db.setTenant(doomed);
  await db.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (?, 'plan', 'growth')").run(doomed);
  await db.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (?, 'trial_ends_at', '2027-01-15')").run(doomed);
  const user = await db.prepare("INSERT INTO users (email, name, password_hash, created_at) VALUES (?,?,?,?)").run(`doomed-${Date.now()}@example.com`, 'Doomed', 'x', new Date().toISOString());
  await db.prepare('INSERT INTO memberships (user_id, company_id, role, created_at) VALUES (?,?,?,?)').run(Number(user.lastInsertRowid), doomed, 'owner', new Date().toISOString());

  assert.equal(await countFor('company_settings', doomed), 2, 'the company to delete has settings');

  const removed = await deleteCompany(db, doomed);
  assert.ok(removed.companies >= 1, 'the company itself was removed');
  assert.equal(removed.company_settings, 2, 'both settings rows were removed by the delete, not left behind');

  for (const t of TENANT_TABLES) {
    assert.equal(await countFor(t, doomed), 0, `${t} still has rows for the deleted company`);
  }
  const members = await db.prepare('SELECT count(*) AS n FROM memberships WHERE company_id = ?').get(doomed);
  assert.equal(Number(members.n), 0, 'memberships still point at the deleted company');
  const company = await db.prepare('SELECT count(*) AS n FROM companies WHERE id = ?').get(doomed);
  assert.equal(Number(company.n), 0, 'the company row is still there');

  for (const t of TENANT_TABLES) {
    assert.equal(await countFor(t, other), otherBefore[t], `${t} lost rows of the other company`);
  }
});
