// Bank accounts and the monthly reconciliation. A bank account here is a name for one of the
// company's asset accounts; the reconciliation compares what the bank says the balance is at a
// month end with what the books say, and it will not be signed off while the two disagree and
// nobody has written down why. That note is the whole point: a difference that is explained is
// information, and a difference that is not is a number someone will discover later.
import { setTenant } from './db.js';
import { DomainError, ensurePeriodOpen, nowIso, postEntry } from './ledger.js';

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

// A transfer between two of the company's own accounts. The money does not leave the company, it
// changes place, so there is no counterparty and no payment: one entry, two asset lines, the same
// amount on each side. Without it the only way to move cash between the till and the bank was a
// manual journal entry, which is the one place a person can move money between two accounts and get
// the direction wrong with nothing on screen to catch it.
export async function recordTransfer(db, companyId, input, actor = 'owner') {
  await setTenant(db, companyId);
  const from = String(input.from_account || '').trim();
  const to = String(input.to_account || '').trim();
  const amount = Number(input.amount_cents || 0);
  const date = String(input.date || '').slice(0, 10);
  if (!from || !to) throw fail('transfer_accounts_required', 'اختر الحساب اللي منه واللي إليه', 'Choose the account it leaves and the account it reaches');
  if (from === to) throw fail('transfer_same_account', 'الحسابين نفس الحساب، مفيش تحويل', 'Both sides are the same account');
  if (!Number.isSafeInteger(amount) || amount <= 0) throw fail('transfer_amount_invalid', 'المبلغ لازم يكون أكبر من صفر', 'The amount has to be more than zero');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail('transfer_date_invalid', 'التاريخ غير صحيح', 'Invalid date');
  for (const code of [from, to]) {
    const acc = await db.prepare('SELECT code, type, postable FROM v_accounts WHERE code = ?').get(code);
    if (!acc) throw fail('transfer_account_missing', `الحساب ${code} مش موجود في الدليل`, `Account ${code} is not in the chart`);
    // Two refusals, named apart: an account that is not an asset at all is a different mistake from
    // an asset that is not money, and the person reading the sentence needs to know which it is.
    if (String(acc.type) !== 'asset') {
      throw fail('transfer_not_asset', 'التحويل بين حسابات الشركة اللي هي أصول بس', "A transfer moves between the company's asset accounts");
    }
    if (!/^110[12]/.test(String(code))) {
      throw fail('transfer_not_cash', 'التحويل بين الخزنة والبنك بس، مش أي حساب أصول', 'A transfer moves between a till and a bank, not any asset account');
    }
    if (!(Number(acc.postable) || acc.postable === true)) throw fail('transfer_not_postable', `الحساب ${code} حساب رئيسي مش بيتحرك`, `${code} is a header account and cannot take postings`);
  }
  const note = String(input.note || '').trim();
  const entry = await postEntry(db, companyId, {
    date,
    memo: note || `تحويل من ${from} إلى ${to}`,
    source: 'transfer',
    client_token: input.client_token ? String(input.client_token) : null,
    lines: [
      { account_code: to, debit_cents: amount, credit_cents: 0, description: note || `تحويل وارد من ${from}` },
      { account_code: from, debit_cents: 0, credit_cents: amount, description: note || `تحويل صادر إلى ${to}` },
    ],
  }, actor);
  return { entry, from, to, amount_cents: amount, date };
}

// The accounts a transfer can use: the postable asset accounts, which is where a till and a bank
// both live. The screen names them the way the chart does.
export async function transferAccounts(db, companyId) {
  await setTenant(db, companyId);
  // postable is an integer column, not a boolean: `postable = TRUE` is "operator does not exist:
  // integer = boolean" on Postgres and the screen answers 500. Filtered in code so both engines
  // read the same row shape they already return.
  // Cash and banks only. The list used to be every asset account, so a transfer could be made into
  // customers, inventory, land or work in progress: the money would leave the till and land in a
  // balance that is not money at all, and the bank screen could not reconcile either side.
  const rows = await db.prepare(`SELECT code, name_ar, name_en, type, postable FROM v_accounts
                                  WHERE type = 'asset' AND (code LIKE '1101%' OR code LIKE '1102%')
                                  ORDER BY code`).all();
  return rows.filter((a) => Number(a.postable) === 1 || a.postable === true);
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
  // What the books say at that month end *now*, beside the figure stored at sign-off. A posting
  // dated back into a month that was already signed off changes the first and not the second, and a
  // reconciliation that quietly stopped agreeing with the ledger is the number someone finds later.
  const accounts = await db.prepare('SELECT * FROM v_bank_accounts').all();
  const byId = new Map(accounts.map((a) => [String(a.id), a]));
  const out = [];
  for (const r of rows) {
    const a = byId.get(String(r.bank_account_id));
    const now = a ? await bookBalance(db, companyId, a.account_code, endOfPeriod(r.period)) : null;
    out.push({ ...r, book_now_cents: now, stale: now !== null && Number(now) !== Number(r.book_cents) });
  }
  return out;
}

// The movements the books have and the bank statement does not, at a month end: every line on the
// bank account dated on or before that day which nobody has ticked in any month. That is the
// arithmetic a reconciliation is. A cheque written in November and cleared in December is
// outstanding at the end of November and cleared at the end of December, which is what the tick in
// either month records, so the list is read from every month's ticks rather than one month's.
export async function outstandingItems(db, companyId, bankAccountId, period) {
  await setTenant(db, companyId);
  const account = await db.prepare('SELECT * FROM v_bank_accounts WHERE id = ?').get(bankAccountId);
  if (!account) throw fail('bank_not_found', 'الحساب البنكي مش موجود', 'That bank account is not here');
  const p = String(period || '');
  if (!/^\d{4}-\d{2}$/.test(p)) throw fail('bad_period', 'الشهر غير صحيح', 'Invalid month');
  const through = endOfPeriod(p);
  // A tick dated after this month end does not clear the movement for this month: on the 31st the
  // bank had still not seen it, which is exactly what this list is for. Only a tick in this month or
  // an earlier one clears it.
  const rows = await db.prepare(`SELECT e.id AS entry_id, e.entry_no, e.year, e.entry_date, e.memo,
        l.line_no, l.description, l.debit_cents, l.credit_cents
      FROM v_journal_lines l
      JOIN v_journal_entries e ON e.id = l.entry_id
      LEFT JOIN v_bank_recon_items i
        ON i.bank_account_id = ? AND i.entry_id = l.entry_id AND i.line_no = l.line_no AND i.period <= ?
      WHERE l.account_code = ? AND e.status = 'posted' AND e.entry_date <= ? AND i.id IS NULL
      ORDER BY e.entry_date, e.id, l.line_no`).all(bankAccountId, p, account.account_code, through);
  let inTotal = 0;
  let outTotal = 0;
  let inCount = 0;
  let outCount = 0;
  const items = rows.map((r) => {
    const debit = Number(r.debit_cents);
    const credit = Number(r.credit_cents);
    inTotal += debit;
    outTotal += credit;
    if (debit) inCount += 1;
    if (credit) outCount += 1;
    return {
      entry_id: Number(r.entry_id), entry_no: Number(r.entry_no), year: Number(r.year),
      date: String(r.entry_date).slice(0, 10), line_no: Number(r.line_no),
      description: r.description || r.memo || '', debit, credit,
    };
  });
  const book = await bookBalance(db, companyId, account.account_code, through);
  return {
    account, period: p, through, book, items, count: items.length, inTotal, outTotal, inCount, outCount,
    // What the statement has to say for the difference to be the outstanding items and nothing else.
    // The book balance already holds every posted line, ticked or not, so what the bank has not seen
    // yet comes *out* of it: a deposit in transit is money the books have and the statement does not,
    // and a cheque not presented is money the statement still shows and the books have spent.
    expectedStatement: book - inTotal + outTotal,
  };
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
  // The difference has to be the movements that are in the books and not yet on the statement.
  // Until now a sentence was enough to sign off any figure, and a sentence is not a proof: the
  // number is now held to the arithmetic, and what is left over is named.
  const outstanding = await outstandingItems(db, companyId, bank_account_id, p);
  const residual = statement - outstanding.expectedStatement;
  if (residual !== 0) {
    const say = (cents) => `${cents < 0 ? '-' : ''}${(Math.abs(cents) / 100).toFixed(2)}`;
    throw fail('bank_bridge_off',
      `الفرق مش متفسّر بحركات لسه ما اتعلّمش عليها: الدفاتر ${say(book)} − معلّق داخل ${say(outstanding.inTotal)} + معلّق خارج ${say(outstanding.outTotal)} = ${say(outstanding.expectedStatement)}، والكشف ${say(statement)}. الباقي ${say(residual)}. علّم على الحركة اللي في الكشف، أو سجّل الحركة الناقصة في الدفاتر`,
      `The difference is not explained by the movements not yet ticked: books ${say(book)} - outstanding in ${say(outstanding.inTotal)} + outstanding out ${say(outstanding.outTotal)} = ${say(outstanding.expectedStatement)}, statement ${say(statement)}. Left over ${say(residual)}. Tick the movement you found on the statement, or post the one the books are missing`);
  }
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
  return { period: p, statement_cents: statement, book_cents: book, difference_cents: difference, note: why || null,
    outstanding_in_cents: outstanding.inTotal, outstanding_out_cents: outstanding.outTotal, outstanding_count: outstanding.count };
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
    // The bridge the sign-off is held to, over every month up to this one: closing + outstanding in
    // - outstanding out is the statement balance that would agree with the books.
    outstanding: await outstandingItems(db, companyId, bankAccountId, p),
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
  // A movement is ticked in the month the bank showed it, which is not always the month it was
  // written: a cheque dated in May can clear in June. What cannot happen is the other way round, a
  // movement dated after the month being reconciled, because the statement for May cannot show it.
  const day = String(line.entry_date).slice(0, 10);
  if (day > to) {
    throw fail('recon_line_other_month', `السطر ده بتاريخ ${day}، بعد ${p}، فمش ممكن يكون في كشفه`,
      `That line is dated ${day}, after ${p}, so it cannot be on that statement`);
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
