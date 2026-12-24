// A company that has posted a journal entry is archived, never deleted. The delete refuses by
// name, the books stay, and the archive is a date on the company row rather than a removal.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { allCompanyIds } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-company-archive-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const { deleteCompany, archiveCompany, unarchiveCompany, isArchived } = await import('../src/company.js');

const now = new Date().toISOString();

async function makeCompany(name) {
  const seeded = { id: (await allCompanyIds(db))[0] };
  await db.setTenant(Number(seeded.id));
  const ins = await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES (?,?,?,?,?)")
    .run(name, name, '', '6201', now);
  const id = Number(ins.lastInsertRowid);
  await db.setTenant(id);
  await db.prepare("INSERT INTO accounts (company_id, code, name_ar, name_en, type, normal_side) VALUES (?, '1000', 'نقدية', 'Cash', 'asset', 'debit')").run(id);
  await db.prepare("INSERT INTO accounts (company_id, code, name_ar, name_en, type, normal_side) VALUES (?, '4000', 'إيراد', 'Revenue', 'revenue', 'credit')").run(id);
  return id;
}

async function postEntry(companyId) {
  // One transaction for the entry and both its lines. Postgres checks the balance with a deferred
  // constraint trigger, which fires at commit: written line by line outside a transaction, the
  // first line commits on its own and the entry is unbalanced at that moment. SQLite's trigger does
  // not wait, so the same fixture passed there and failed here.
  const { tx } = await import('../src/db.js');
  return await tx(db, async () => {
    const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
                                    VALUES (?, 1, 2026, ?, '2026-12', 'probe', 'manual', 'draft', ?, ?)`)
      .run(companyId, '2026-12-19', now, now);
    const id = Number(entry.lastInsertRowid);
    for (const [n, code, dr, cr] of [[1, '1000', 10000, 0], [2, '4000', 0, 10000]]) {
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                        VALUES (?,?,?,?,?,?, 'probe')`).run(companyId, id, n, code, dr, cr);
    }
    // Written the way the product writes one: as a draft, with its lines, then closed.
    await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ?").run(id);
    return id;
  });
}

test('a company with a posted entry refuses the delete by name and keeps its books', async () => {
  const id = await makeCompany('شركة مرحّلة');
  await postEntry(id);
  await assert.rejects(() => deleteCompany(db, id), /company_has_posted_entries/);
  const still = await db.prepare('SELECT count(*) AS n FROM companies WHERE id = ?').get(id);
  assert.equal(Number(still.n), 1, 'the company is still there');
  const entries = await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(id);
  assert.equal(Number(entries.n), 1, 'the posted entry survived the refused delete');
});

test('archiving marks the company and leaves every journal row alone', async () => {
  const id = await makeCompany('شركة تتأرشف');
  await postEntry(id);
  assert.equal(await isArchived(db, id), false, 'a new company is not archived');
  assert.equal(await archiveCompany(db, id, new Date('2026-12-19T10:00:00Z')), 1, 'one company archived');
  assert.equal(await isArchived(db, id), true, 'the archive date is set');
  const entries = await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(id);
  assert.equal(Number(entries.n), 1, 'archiving touched no journal row');
  assert.equal(await archiveCompany(db, id), 0, 'archiving twice changes nothing');
  assert.equal(await unarchiveCompany(db, id), 1, 'it can be taken back');
  assert.equal(await isArchived(db, id), false, 'and the date is cleared');
});
