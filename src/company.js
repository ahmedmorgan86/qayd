// Deleting a company. The tenant policy hides rows from a statement that runs without the
// company set, so a plain "DELETE FROM companies" removes the company and leaves its settings,
// members and history behind - invisible until someone counts them. This removes everything a
// company owns with the tenant set, in one transaction, and returns what it removed so the
// caller can see it.
import { tx, setTenant, TENANT_TABLES } from './db.js';

export async function deleteCompany(db, companyId) {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('bad_company');
  return tx(db, async () => {
    await setTenant(db, id);
    const removed = {};
    for (const table of TENANT_TABLES) {
      const r = await db.prepare(`DELETE FROM ${table} WHERE company_id = ?`).run(id);
      if (r.changes) removed[table] = r.changes;
    }
    const members = await db.prepare('DELETE FROM memberships WHERE company_id = ?').run(id);
    if (members.changes) removed.memberships = members.changes;
    const company = await db.prepare('DELETE FROM companies WHERE id = ?').run(id);
    removed.companies = company.changes;
    return removed;
  });
}
