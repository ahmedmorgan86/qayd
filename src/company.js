// Deleting a company. The tenant policy hides rows from a statement that runs without the
// company set, so a plain "DELETE FROM companies" removes the company and leaves its settings,
// members and history behind - invisible until someone counts them. This removes everything a
// company owns with the tenant set, in one transaction, and returns what it removed so the
// caller can see it.
//
// A company that has posted a journal entry is never deleted: posted books are the record, and
// the archive is the only way out of a company that has used them. The refusal is a named error
// so the screen can say it in the owner's words instead of showing the driver's sentence.
import { tx, setTenant, TENANT_TABLES } from './db.js';

export async function deleteCompany(db, companyId, { force = false } = {}) {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('bad_company');
  return tx(db, async () => {
    await setTenant(db, id);
    // Rows are deleted table by table, and the order of that list is the order of the export, not
    // the order a foreign key needs. Deferring the checks to the end of the transaction lets the
    // delete run to completion and still refuse if anything is left pointing at a missing row.
    try {
      await db.exec(db.driver === 'postgres' ? 'SET CONSTRAINTS ALL DEFERRED' : 'PRAGMA defer_foreign_keys = ON');
    } catch { /* a driver without deferrable checks: the ordering has to be enough */ }
    // A company created by mistake is empty; a company with books is somebody's records. Deleting
    // it takes every row with it, so the count comes back with the refusal and the caller has to
    // say force, in so many words, after a person typed the company's name.
    const entries = await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(id);
    const documents = await db.prepare('SELECT count(*) AS n FROM documents WHERE company_id = ?').get(id);
    const posted = await db.prepare(`SELECT count(*) AS n FROM journal_entries WHERE company_id = ? AND status = 'posted'`).get(id);
    // Posted books are refused first, and by their own name: that refusal is the books' promise,
    // and no box ticked later in the flow is allowed to change its wording.
    if (Number(posted.n) > 0) throw new Error('company_has_posted_entries');
    // A company that holds any entry at all is refused, not just one with posted books: the database
    // refuses to delete a journal entry or a journal line, draft or posted (migration 023), so the
    // delete would stop in the middle with the driver's sentence and the screen would say "the
    // company could not be deleted" - a message that names neither the cause nor the way out.
    if (Number(entries.n) > 0) {
      const error = new Error('company_has_journal_lines');
      error.entries = Number(entries.n);
      throw error;
    }
    // And the same for a document that has been issued: an issued document is never deleted, so a
    // company holding one cannot be taken apart either.
    const issued = await db.prepare(`SELECT count(*) AS n FROM documents WHERE company_id = ? AND status <> 'draft'`).get(id);
    if (Number(issued.n) > 0) {
      const error = new Error('company_has_issued_documents');
      error.documents = Number(issued.n);
      throw error;
    }
    if (!force && (Number(entries.n) > 0 || Number(documents.n) > 0)) {
      const error = new Error('company_not_empty');
      error.entries = Number(entries.n);
      error.documents = Number(documents.n);
      throw error;
    }
    const removed = {};
    for (const table of TENANT_TABLES) {
      // The audit log is append-only for the application role (migration 008 revokes its DELETE),
      // so a company's log is removed through the one function allowed to do it. A plain DELETE here
      // is "permission denied for table audit_log", which is how the delete path was broken.
      if (table === 'audit_log' && db.driver === 'postgres') continue;
      const r = await db.prepare(`DELETE FROM ${table} WHERE company_id = ?`).run(id);
      if (r.changes) removed[table] = r.changes;
    }
    if (db.driver === 'postgres') {
      const purged = await db.prepare('SELECT qayd_purge_company_audit(?) AS n').get(id);
      const n = Number(purged && purged.n);
      if (n) removed.audit_log = n;
    }
    const members = await db.prepare('DELETE FROM memberships WHERE company_id = ?').run(id);
    if (members.changes) removed.memberships = members.changes;
    const company = await db.prepare('DELETE FROM companies WHERE id = ?').run(id);
    removed.companies = company.changes;
    return removed;
  });
}

// Archiving is what happens instead: the company stops being offered anywhere it is chosen, and
// every write to it is refused, but the books stay readable and exportable for as long as the
// law asks for them. It is reversible by clearing the date, and it never touches a journal row.
export async function archiveCompany(db, companyId, now = new Date()) {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('bad_company');
  const r = await db.prepare('UPDATE companies SET archived_at = ? WHERE id = ? AND archived_at IS NULL')
    .run(now.toISOString(), id);
  return Number(r.changes || 0);
}

export async function unarchiveCompany(db, companyId) {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('bad_company');
  const r = await db.prepare('UPDATE companies SET archived_at = NULL WHERE id = ? AND archived_at IS NOT NULL').run(id);
  return Number(r.changes || 0);
}

export async function isArchived(db, companyId) {
  const row = await db.prepare('SELECT archived_at FROM companies WHERE id = ?').get(Number(companyId));
  return Boolean(row && row.archived_at);
}
