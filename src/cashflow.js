// Cash flow: what actually moved through the cash box and the bank, split by why.
//
// The split is not invented per document type. Every entry that touches cash or a bank account has
// a counterpart, and the counterpart's account family says what the money was for: revenue,
// expenses, receivables and current liabilities are operating; fixed assets are investing; equity
// and long-term debt are financing. A move between the cash box and the bank is not a cash flow at
// all - the money did not leave the company - so an entry whose cash lines net to zero is skipped.
import { setTenant } from './db.js';
import { ACCOUNTS } from './accounts.js';
import * as L from './ledger.js';

// The families, by the first two digits of the code. Anything not named here is operating, which is
// the honest default: most of a trading company's money moves for trading reasons.
const CASH_FAMILIES = ['1101', '1102'];
const INVESTING = new Set(['12']);
const FINANCING = new Set(['22', '31', '32', '33', '3']);

const isCash = (code) => CASH_FAMILIES.some((f) => String(code).startsWith(f));

export function sectionOf(code) {
  const top = String(code).slice(0, 2);
  if (INVESTING.has(top)) return 'investing';
  // A short-term loan is a financing decision even though it sits with the current liabilities.
  if (String(code).startsWith('2106')) return 'financing';
  if (FINANCING.has(top)) return 'financing';
  return 'operating';
}

export async function cashFlow(db, companyId, { from, to }) {
  await setTenant(db, companyId);
  const start = String(from).slice(0, 10);
  const end = String(to).slice(0, 10);
  const cashCodes = CASH_FAMILIES.map((f) => `${f}%`);

  // What the cash and bank held before the first day of the range.
  const openingRow = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS n
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE e.status = 'posted' AND (l.account_code LIKE ? OR l.account_code LIKE ?)
      AND substr(e.entry_date, 1, 10) < ?`).get(cashCodes[0], cashCodes[1], start);
  const opening = Number(openingRow.n);

  // Every posted entry in the range that touches cash or a bank account.
  const entries = await db.prepare(`SELECT DISTINCT e.id, e.entry_date, e.memo
    FROM v_journal_entries e JOIN v_journal_lines l ON l.entry_id = e.id
    WHERE e.status = 'posted' AND substr(e.entry_date, 1, 10) BETWEEN ? AND ?
      AND (l.account_code LIKE ? OR l.account_code LIKE ?)
    ORDER BY e.entry_date, e.id`).all(start, end, cashCodes[0], cashCodes[1]);

  const accounts = new Map();
  for (const a of await db.prepare('SELECT code, name_ar, name_en FROM v_accounts').all()) {
    accounts.set(String(a.code), a);
  }

  const months = new Map();
  const sections = { operating: new Map(), investing: new Map(), financing: new Map() };
  let netChange = 0;
  for (const e of entries) {
    const lines = await db.prepare(`SELECT account_code, debit_cents, credit_cents
      FROM v_journal_lines WHERE entry_id = ? ORDER BY line_no`).all(e.id);
    const cashNet = lines.filter((l) => isCash(l.account_code))
      .reduce((s, l) => s + Number(l.debit_cents) - Number(l.credit_cents), 0);
    if (cashNet === 0) continue; // a transfer between the box and the bank
    const month = String(e.entry_date).slice(0, 7);
    if (!months.has(month)) months.set(month, { month, operating: 0, investing: 0, financing: 0, net: 0 });
    const m = months.get(month);
    for (const l of lines) {
      if (isCash(l.account_code)) continue;
      const section = sectionOf(l.account_code);
      // The counterpart's own movement, signed the way the cash moved: an expense debited while cash
      // was credited is money out.
      const amount = -(Number(l.debit_cents) - Number(l.credit_cents));
      if (!amount) continue;
      m[section] += amount;
      m.net += amount;
      netChange += amount;
      const bucket = sections[section];
      bucket.set(l.account_code, (bucket.get(l.account_code) || 0) + amount);
    }
  }

  const list = (bucket) => [...bucket.entries()]
    .map(([code, amount]) => ({ code, amount, name_ar: accounts.get(code)?.name_ar || code, name_en: accounts.get(code)?.name_en || code }))
    .filter((r) => r.amount !== 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

  // The independent check: the same money read through the trial balance, which knows nothing about
  // this file. If the two disagree, one of them is wrong and the screen says so instead of showing a
  // confident closing figure.
  const tb = await L.trialBalance(db, companyId, end);
  const fromBook = tb.rows.filter((r) => isCash(r.code))
    .reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);

  const monthRows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
  let running = opening;
  for (const row of monthRows) { running += row.net; row.closing = running; }
  const closing = opening + netChange;
  return {
    from: start, to: end, opening, netChange, closing,
    months: monthRows,
    sections: { operating: list(sections.operating), investing: list(sections.investing), financing: list(sections.financing) },
    totals: {
      operating: monthRows.reduce((s, r) => s + r.operating, 0),
      investing: monthRows.reduce((s, r) => s + r.investing, 0),
      financing: monthRows.reduce((s, r) => s + r.financing, 0),
    },
    check: { fromTrialBalance: fromBook, agrees: Math.abs(fromBook - closing) < 1 },
  };
}
