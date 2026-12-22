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

// The order rows are removed in comes from the foreign keys themselves, not from a list written by
// hand. The hand-written list was the order of the export, and it put tax_codes before items and
// partners before documents: on Postgres, where the only deferrable constraint in the schema is the
// balance trigger, the first of those keys stopped the delete with 23503 - a company holding one
// item and one tax code could not be deleted at all. SQLite never showed it because it defers every
// key. Reading the graph means a table added later cannot reintroduce the same defect.
const FK_ORDER = new Map();

async function deleteOrder(db) {
  const cached = FK_ORDER.get(db.driver);
  if (cached) return cached;
  const known = new Set(TENANT_TABLES);
  const parents = new Map(TENANT_TABLES.map((t) => [t, new Set()]));
  const bare = (name) => String(name).replace(/^public\./, '').replace(/"/g, '');
  try {
    if (db.driver === 'postgres') {
      const rows = await db.prepare(`SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
                                     FROM pg_constraint WHERE contype = 'f'`).all();
      for (const r of rows) {
        const child = bare(r.child);
        const parent = bare(r.parent);
        if (child !== parent && known.has(child) && known.has(parent)) parents.get(child).add(parent);
      }
    } else {
      for (const t of TENANT_TABLES) {
        const rows = await db.prepare(`PRAGMA foreign_key_list(${t})`).all();
        for (const r of rows) if (r.table && r.table !== t && known.has(r.table)) parents.get(t).add(r.table);
      }
    }
  } catch {
    // No catalog to read: the hand-written list is the fallback, and the deferred checks are what
    // the delete relied on before this.
    return TENANT_TABLES;
  }
  // A table can go once nothing left to delete still points at it. Ties keep the list's own order,
  // so the delete is the same on every run.
  const remaining = new Set(TENANT_TABLES);
  const order = [];
  while (remaining.size) {
    const free = TENANT_TABLES.filter((t) => remaining.has(t)
      && ![...remaining].some((child) => child !== t && parents.get(child).has(t)));
    if (!free.length) break; // a cycle: the rest goes in list order and the deferred checks decide
    for (const t of free) { order.push(t); remaining.delete(t); }
  }
  for (const t of TENANT_TABLES) if (remaining.has(t)) order.push(t);
  FK_ORDER.set(db.driver, order);
  return order;
}

// What a failed delete says to the person who pressed it. The driver's own sentence names a
// constraint and a table in Postgres, and says nothing at all in SQLite; neither tells the operator
// what to do. This turns the one shape we can act on - a foreign key that still points somewhere -
// into words, and returns null for anything else so the route keeps its own fallback.
const TABLE_WORDS = {
  items: ['أصناف', 'items'],
  tax_codes: ['أكواد ضريبية', 'tax codes'],
  partners: ['عملاء وموردين', 'partners'],
  documents: ['مستندات', 'documents'],
  document_lines: ['سطور مستندات', 'document lines'],
  payments: ['مدفوعات', 'payments'],
  refunds: ['مرتجعات', 'refunds'],
  journal_entries: ['قيود', 'entries'],
  journal_lines: ['سطور قيود', 'entry lines'],
  stock_movements: ['حركات مخزون', 'stock movements'],
  fixed_assets: ['أصول ثابتة', 'fixed assets'],
  employees: ['موظفين', 'employees'],
  branches: ['فروع', 'branches'],
  bank_accounts: ['حسابات بنكية', 'bank accounts'],
  approval_requests: ['طلبات موافقة', 'approval requests'],
  production_orders: ['أوامر إنتاج', 'production orders'],
  payroll_runs: ['مسيرات رواتب', 'payroll runs'],
};

export function describeDeleteFailure(error) {
  const message = String((error && error.message) || '');
  const isForeignKey = (error && error.code === '23503') || /FOREIGN KEY constraint failed/.test(message)
    || /violates foreign key constraint/.test(message);
  if (!isForeignKey) return null;
  // Postgres names the table the key points at in the message ("on table \"items\""), and the
  // driver puts the referencing table on the error itself. SQLite says only that a key failed, so
  // there the sentence names no table rather than guessing one.
  const named = (error && error.table) ? String(error.table)
    : (/on table "([^"]+)"/.exec(message) || [])[1] || '';
  const words = TABLE_WORDS[named];
  if (!words) {
    return {
      ar: 'الشركة فيها بيانات مرتبطة لسه، فمفيش حذف. شيل البيانات المرتبطة الأول أو أرشف الشركة.',
      en: 'The company still has related rows, so nothing was deleted. Remove them first, or archive the company.',
    };
  }
  return {
    ar: `الشركة فيها بيانات مرتبطة لسه (${words[0]}), فمفيش حذف. شيلها الأول أو أرشف الشركة.`,
    en: `The company still has related rows (${words[1]}), so nothing was deleted. Remove them first, or archive the company.`,
  };
}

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
    for (const table of await deleteOrder(db)) {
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
