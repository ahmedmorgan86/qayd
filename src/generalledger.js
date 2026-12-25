// The general ledger: every posted entry in a period, account by account, with what each account
// held before the period, what moved through it, and what it holds at the end.
//
// It reads the same lines the trial balance reads and filters nothing by entry status, so the
// closing balance of every account here is the balance the trial balance prints for it. A ledger
// that quietly dropped reversed entries would disagree with the balance sheet, and the accountant
// would be the one to find out.
import { setTenant } from './db.js';

export async function generalLedger(db, companyId, { from, to, code = null } = {}) {
  await setTenant(db, companyId);
  const start = String(from).slice(0, 10);
  const end = String(to).slice(0, 10);
  // Every account, not only the ones a new entry may be posted to. The report used to list
  // `postable = 1` accounts alone, which is the list the entry form offers - and a line posted to a
  // parent account before the chart was tidied is then in the book but not in the ledger. The ledger
  // read 103,219.00 against 8,536.00 while the trial balance was level, because 26,347.00 of debits
  // and 121,030.00 of credits sat on parent accounts the report refused to show. A report that hides
  // lines is worse than one that shows an account nobody should have posted to: the second is a
  // mistake you can see.
  const accountRows = await db.prepare(`SELECT code, name_ar, name_en, normal_side, type, postable
    FROM v_accounts ${code ? 'WHERE code = ?' : ''} ORDER BY code`).all(...(code ? [code] : []));
  const meta = new Map(accountRows.map((a) => [String(a.code), a]));

  // What each account held before the first day, in one pass.
  const before = new Map((await db.prepare(`SELECT l.account_code AS code,
      COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE e.entry_date < ? GROUP BY l.account_code`).all(start))
    .map((r) => [String(r.code), Number(r.net)]));

  const lines = await db.prepare(`SELECT l.account_code AS code, e.id AS entry_id, e.entry_no, e.year,
      e.entry_date, e.source, e.memo, l.description, l.debit_cents, l.credit_cents, l.cost_center
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE e.entry_date >= ? AND e.entry_date <= ? ${code ? 'AND l.account_code = ?' : ''}
    ORDER BY l.account_code, e.entry_date, e.id, l.line_no`).all(...(code ? [start, end, code] : [start, end]));

  const byCode = new Map();
  for (const row of lines) {
    const key = String(row.code);
    if (!byCode.has(key)) byCode.set(key, []);
    byCode.get(key).push(row);
  }

  // Which accounts the book prints: every postable one, plus every account that carries an opening
  // balance or a line in the period, parent or not.
  const printed = new Set();
  if (code) printed.add(String(code));
  else for (const a of accountRows) if (Number(a.postable) === 1) printed.add(String(a.code));
  if (!code) {
    for (const k of before.keys()) if (Number(before.get(k)) !== 0) printed.add(k);
    for (const k of byCode.keys()) printed.add(k);
  }

  const result = [];
  let totalDebit = 0;
  let totalCredit = 0;
  for (const code of [...printed].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))) {
    const a = meta.get(code) || { code, name_ar: code, name_en: code, normal_side: 'debit', type: 'unknown' };
    const sign = a.normal_side === 'debit' ? 1 : -1;
    const opening = sign * (before.get(code) || 0);
    const rows = byCode.get(code) || [];
    let running = opening;
    let debit = 0;
    let credit = 0;
    const entries = rows.map((r) => {
      debit += Number(r.debit_cents);
      credit += Number(r.credit_cents);
      running += sign * (Number(r.debit_cents) - Number(r.credit_cents));
      return {
        entry_id: Number(r.entry_id), entry_no: Number(r.entry_no), year: Number(r.year),
        date: String(r.entry_date).slice(0, 10), source: r.source, memo: r.memo, description: r.description,
        debit: Number(r.debit_cents), credit: Number(r.credit_cents), balance: running,
      };
    });
    // An account with nothing before the period and nothing in it is not part of this book.
    if (!entries.length && opening === 0) continue;
    totalDebit += debit;
    totalCredit += credit;
    result.push({
      code, name_ar: a.name_ar, name_en: a.name_en, normal_side: a.normal_side, type: a.type,
      opening, entries, debit, credit, closing: running,
    });
  }
  return { from: start, to: end, code, accounts: result, totals: { debit: totalDebit, credit: totalCredit } };
}
