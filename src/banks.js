// Bank accounts and the monthly reconciliation. A bank account here is a name for one of the
// company's asset accounts; the reconciliation compares what the bank says the balance is at a
// month end with what the books say, and it will not be signed off while the two disagree and
// nobody has written down why. That note is the whole point: a difference that is explained is
// information, and a difference that is not is a number someone will discover later.
import { setTenant } from './db.js';
import { DomainError, ensurePeriodOpen, nowIso } from './ledger.js';

const fail = (code, ar, en) => new DomainError(code, ar, en);

export async function listBankAccounts(db, companyId) {
  await setTenant(db, companyId);
  const rows = await db.prepare('SELECT * FROM v_bank_accounts ORDER BY code').all();
  return rows.map((r) => ({ ...r, active: Boolean(Number(r.active) || r.active === true) }));
}

export async function addBankAccount(db, companyId, input, actor = 'owner') {
  await setTenant(db, companyId);
  const code = String(input.code || '').trim();
  const nameAr = String(input.name_ar || '').trim();
  const accountCode = String(input.account_code || '').trim();
  if (!code) throw fail('bank_code_required', 'كود الحساب البنكي مطلوب', 'A bank account code is required');
  if (!nameAr) throw fail('bank_name_required', 'اسم الحساب البنكي مطلوب', 'A bank account name is required');
  const account = await db.prepare('SELECT code, type, postable FROM v_accounts WHERE code = ?').get(accountCode);
  if (!account) throw fail('bank_account_missing', 'الحساب ده مش موجود في دليل الحسابات', 'That account is not in the chart');
  if (String(account.type) !== 'asset') throw fail('bank_account_not_asset', 'حساب البنك لازم يكون من الأصول', 'A bank account has to be an asset account');
  if (!(Number(account.postable) || account.postable === true)) throw fail('bank_account_not_postable', 'الحساب ده حساب رئيسي مش بيتحرك', 'That is a header account and cannot take postings');
  const dup = await db.prepare('SELECT 1 AS x FROM v_bank_accounts WHERE code = ?').get(code);
  if (dup) throw fail('bank_code_taken', 'الكود مستخدم لحساب بنكي تاني', 'That code is already used');
  const info = await db.prepare(`INSERT INTO bank_accounts (company_id, code, name_ar, name_en, account_code, currency, active, created_at)
                                 VALUES (?, ?, ?, ?, ?, ?, TRUE, ?)`)
    .run(companyId, code, nameAr, String(input.name_en || nameAr), accountCode,
      String(input.currency || 'EGP').toUpperCase().slice(0, 3), await nowIso());
  return { id: Number(info.lastInsertRowid), code };
}

// What the books say the account holds at the end of a day, from posted entries only.
export async function bookBalance(db, companyId, accountCode, throughDate) {
  await setTenant(db, companyId);
  const row = await db.prepare(`SELECT
      COALESCE(SUM(l.debit_cents), 0) AS dr, COALESCE(SUM(l.credit_cents), 0) AS cr
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE l.account_code = ? AND e.status = 'posted' AND e.entry_date <= ?`)
    .get(accountCode, String(throughDate).slice(0, 10));
  return Number(row.dr) - Number(row.cr);
}

const endOfPeriod = (period) => {
  const [y, m] = String(period).split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export async function listReconciliations(db, companyId, bankAccountId) {
  await setTenant(db, companyId);
  const rows = bankAccountId
    ? await db.prepare('SELECT * FROM v_bank_reconciliations WHERE bank_account_id = ? ORDER BY period DESC').all(bankAccountId)
    : await db.prepare('SELECT * FROM v_bank_reconciliations ORDER BY period DESC').all();
  return rows;
}

// Signing off a month. The book balance is read at the moment of the act, not taken from the screen,
// so a posting made in between cannot leave a reconciliation that agrees with a stale number.
export async function reconcile(db, companyId, { bank_account_id, period, statement_cents, note }, actor = 'owner') {
  await setTenant(db, companyId);
  const p = String(period || '');
  if (!/^\d{4}-\d{2}$/.test(p)) throw fail('bad_period', 'الشهر غير صحيح', 'Invalid month');
  await ensurePeriodOpen(db, companyId, p);
  const account = await db.prepare('SELECT * FROM v_bank_accounts WHERE id = ?').get(bank_account_id);
  if (!account) throw fail('bank_not_found', 'الحساب البنكي مش موجود', 'That bank account is not here');
  const statement = Math.round(Number(statement_cents));
  if (!Number.isFinite(statement)) throw fail('bank_statement_required', 'رصيد كشف البنك مطلوب', 'The statement balance is required');
  const book = await bookBalance(db, companyId, account.account_code, endOfPeriod(p));
  const difference = statement - book;
  const why = note ? String(note).trim() : '';
  if (difference !== 0 && !why) {
    throw fail('bank_difference_unexplained',
      `الفرق ${(difference / 100).toFixed(2)} جنيه ومفيش سبب مكتوب. اكتب السبب قبل الاعتماد`,
      `The difference is ${(difference / 100).toFixed(2)} and no reason is written. Explain it before signing off`);
  }
  const at = await nowIso();
  const existing = await db.prepare('SELECT id FROM v_bank_reconciliations WHERE bank_account_id = ? AND period = ?').get(bank_account_id, p);
  if (existing) {
    await db.prepare(`UPDATE bank_reconciliations SET statement_cents = ?, book_cents = ?, difference_cents = ?, note = ?, done_by = ?, done_at = ?
                      WHERE id = ?`).run(statement, book, difference, why || null, actor, at, existing.id);
  } else {
    await db.prepare(`INSERT INTO bank_reconciliations (company_id, bank_account_id, period, statement_cents, book_cents, difference_cents, note, done_by, done_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, bank_account_id, p, statement, book, difference, why || null, actor, at);
  }
  await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                    VALUES (?, 'bank_reconciliations', ?, 'reconcile', ?, ?, ?)`)
    .run(companyId, bank_account_id, actor, at, JSON.stringify({ period: p, statement_cents: statement, book_cents: book, difference_cents: difference }));
  return { period: p, statement_cents: statement, book_cents: book, difference_cents: difference, note: why || null };
}

export async function bookBalanceForPeriod(db, companyId, accountCode, period) {
  return bookBalance(db, companyId, accountCode, endOfPeriod(period));
}

// ---------- the movements behind the balance ----------
// A reconciliation that only compares two totals asks a person to trust it. These are the lines the
// book balance is made of for one month, each with the tick a person puts on it after finding it on
// the statement. Nothing here changes the ledger: a tick is a note about the paper, not a posting.

const monthBounds = (period) => {
  const [y, m] = String(period).split('-').map(Number);
  const from = `${period}-01`;
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { from, to };
};

export async function reconMovements(db, companyId, bankAccountId, period) {
  await setTenant(db, companyId);
  const account = await db.prepare('SELECT * FROM v_bank_accounts WHERE id = ?').get(bankAccountId);
  if (!account) throw fail('bank_not_found', 'الحساب البنكي مش موجود', 'That bank account is not here');
  const p = String(period || '');
  if (!/^\d{4}-\d{2}$/.test(p)) throw fail('bad_period', 'الشهر غير صحيح', 'Invalid month');
  const { from, to } = monthBounds(p);
  const rows = await db.prepare(`SELECT e.id AS entry_id, e.entry_no, e.year, e.entry_date, e.memo, e.source,
        l.line_no, l.description, l.debit_cents, l.credit_cents,
        i.ticked_at, i.ticked_by
      FROM v_journal_lines l
      JOIN v_journal_entries e ON e.id = l.entry_id
      LEFT JOIN v_bank_recon_items i
        ON i.entry_id = l.entry_id AND i.line_no = l.line_no AND i.bank_account_id = ?
       AND i.period = ?
      WHERE l.account_code = ? AND e.entry_date >= ? AND e.entry_date <= ?
      ORDER BY e.entry_date, e.id, l.line_no`).all(bankAccountId, p, account.account_code, from, to);
  let running = await bookBalance(db, companyId, account.account_code, from);
  const opening = running;
  let inTotal = 0;
  let outTotal = 0;
  let tickedIn = 0;
  let tickedOut = 0;
  const lines = rows.map((r) => {
    const debit = Number(r.debit_cents);
    const credit = Number(r.credit_cents);
    running += debit - credit;
    inTotal += debit;
    outTotal += credit;
    if (r.ticked_at) { tickedIn += debit; tickedOut += credit; }
    return {
      entry_id: Number(r.entry_id), entry_no: Number(r.entry_no), year: Number(r.year),
      date: String(r.entry_date).slice(0, 10), memo: r.memo, source: r.source, line_no: Number(r.line_no),
      description: r.description, debit, credit, balance: running, ticked: Boolean(r.ticked_at),
    };
  });
  return {
    account, period: p, from, to, opening, lines,
    inTotal, outTotal, closing: running,
    tickedIn, tickedOut,
    // What is left to find on the statement: the movements nobody has ticked yet.
    untickedIn: inTotal - tickedIn,
    untickedOut: outTotal - tickedOut,
    tickedCount: lines.filter((l) => l.ticked).length,
  };
}

export async function tickItem(db, companyId, { bank_account_id, period, entry_id, line_no, ticked }, actor = 'owner') {
  await setTenant(db, companyId);
  const account = await db.prepare('SELECT * FROM v_bank_accounts WHERE id = ?').get(bank_account_id);
  if (!account) throw fail('bank_not_found', 'الحساب البنكي مش موجود', 'That bank account is not here');
  const p = String(period || '');
  if (!/^\d{4}-\d{2}$/.test(p)) throw fail('bad_period', 'الشهر غير صحيح', 'Invalid month');
  const { from, to } = monthBounds(p);
  // The line has to be this account's line, inside this month: a tick that pointed anywhere else
  // would make the ticked total describe a month it does not belong to.
  const line = await db.prepare(`SELECT l.entry_id, l.line_no, l.account_code, e.entry_date
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
      WHERE l.entry_id = ? AND l.line_no = ?`).get(Number(entry_id), Number(line_no));
  if (!line || String(line.account_code) !== String(account.account_code)) {
    throw fail('recon_line_not_bank', 'السطر ده مش على الحساب البنكي', 'That line is not on this bank account');
  }
  const day = String(line.entry_date).slice(0, 10);
  if (day < from || day > to) {
    throw fail('recon_line_other_month', `السطر ده بتاريخ ${day}، مش في ${p}`, `That line is dated ${day}, not in ${p}`);
  }
  const at = await nowIso();
  const existing = await db.prepare(`SELECT id FROM v_bank_recon_items
      WHERE bank_account_id = ? AND period = ? AND entry_id = ? AND line_no = ?`).get(bank_account_id, p, Number(entry_id), Number(line_no));
  if (ticked) {
    if (!existing) {
      await db.prepare(`INSERT INTO bank_recon_items
        (company_id, bank_account_id, period, entry_id, line_no, ticked_at, ticked_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(companyId, bank_account_id, p, Number(entry_id), Number(line_no), at, actor);
    }
  } else if (existing) {
    await db.prepare('DELETE FROM bank_recon_items WHERE id = ?').run(existing.id);
  }
  await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                    VALUES (?, 'bank_recon_items', ?, 'tick', ?, ?, ?)`)
    .run(companyId, bank_account_id, actor, at, JSON.stringify({ period: p, entry_id: Number(entry_id), line_no: Number(line_no), ticked: Boolean(ticked) }));
  return { period: p, entry_id: Number(entry_id), line_no: Number(line_no), ticked: Boolean(ticked) };
}
