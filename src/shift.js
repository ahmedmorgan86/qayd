// The cash drawer: a shift that opens with a float, collects what came in while it was open,
// and closes against a counted amount. The difference is the number this exists for.
//
// The rule that makes it worth having: a shift cannot be closed with a difference and no
// explanation. "الخزينة ناقصة 200" is a fact; why it is short is the thing a person writes
// down while they still remember.
import { setTenant } from './db.js';
import { ACCOUNTS } from './accounts.js';

export class ShiftError extends Error {
  constructor(code, messageAr, messageEn) {
    super(messageEn || code);
    this.code = code;
    this.messageAr = messageAr;
    this.messageEn = messageEn;
  }
}

const cents = (value) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new ShiftError('bad_amount', 'المبلغ غير صحيح', 'That amount is not valid');
  return n;
};

// The drawer's history lives in the same audit log as everything else, with the name, the
// moment and the difference: a shift that came up short is a fact somebody signed.
async function audit(db, companyId, id, action, actor, now, details) {
  await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                    VALUES (?, 'cash_shift', ?, ?, ?, ?, ?)`)
    // String() on the actor, like every other audit write: without it SQLite stores the numeric 1 as
    // "1.0" and the audit screen prints 1.0 where a user id belongs, while Postgres stores "1". Two
    // databases disagreeing about what a user id looks like is a defect waiting for a join.
    .run(companyId, String(id), action, String(actor == null || actor === '' ? 'system' : actor), now.toISOString(), JSON.stringify(details));
}

export async function currentShift(db, companyId) {
  await setTenant(db, companyId);
  return db.prepare(`SELECT * FROM cash_shifts WHERE company_id = ? AND closed_at IS NULL
                      ORDER BY id DESC LIMIT 1`).get(companyId);
}

export async function openShift(db, companyId, { openingCents = 0, actor = 0, now = new Date() } = {}) {
  await setTenant(db, companyId);
  const open = await currentShift(db, companyId);
  if (open) {
    throw new ShiftError('shift_already_open',
      'فيه وردية مفتوحة بالفعل. اقفلها الأول.', 'A shift is already open. Close it first.');
  }
  const opening = cents(openingCents);
  const info = await db.prepare(`INSERT INTO cash_shifts (company_id, opened_at, opened_by, opening_cents, status)
                                 VALUES (?, ?, ?, ?, 'open')`)
    .run(companyId, now.toISOString(), actor, opening);
  const id = Number(info.lastInsertRowid);
  await audit(db, companyId, id, 'open', actor, now, { opening_cents: opening });
  return id;
}

// What the drawer should hold: the float plus every payment that went into the cash account while
// the shift was open. The account decides, not the method label: a collection recorded as cash but
// posted to another account never entered this drawer, and a payment recorded as a card but posted
// to the cash account did. The cash account is النقدية and its sub-accounts, which is why the match
// is on the code's prefix rather than on one exact code.
export async function shiftTotals(db, companyId, shift) {
  await setTenant(db, companyId);
  const rows = await db.prepare(`SELECT p.method, p.account_code, COALESCE(SUM(p.amount_cents), 0) AS total, COUNT(*) AS n
                                   FROM v_payments p
                                  WHERE p.created_at >= ? AND COALESCE(p.created_at <= ?, true)
                                  GROUP BY p.method, p.account_code`).all(shift.opened_at, shift.closed_at);
  const isCashAccount = (code) => String(code || '') === ACCOUNTS.cash || String(code || '').startsWith(`${ACCOUNTS.cash}-`)
    || String(code || '').startsWith(ACCOUNTS.cash) && String(code || '').length > ACCOUNTS.cash.length;
  const cashIn = rows.filter((r) => isCashAccount(r.account_code)).reduce((s, r) => s + Number(r.total), 0);
  const otherIn = rows.filter((r) => !isCashAccount(r.account_code)).reduce((s, r) => s + Number(r.total), 0);
  const movements = await db.prepare(`SELECT p.id, p.paid_on, p.method, p.amount_cents, p.document_id, d.doc_no
                                        FROM v_payments p LEFT JOIN v_documents d ON d.id = p.document_id
                                       WHERE p.created_at >= ? AND COALESCE(p.created_at <= ?, true)
                                       ORDER BY p.created_at, p.id`)
    .all(shift.opened_at, shift.closed_at);
  return {
    cashIn,
    otherIn,
    expectedCents: Number(shift.opening_cents) + cashIn,
    movements: movements.map((m) => ({ ...m, amount_cents: Number(m.amount_cents) })),
  };
}

export async function closeShift(db, companyId, { id, countedCents, note = '', actor = 0, now = new Date() } = {}) {
  await setTenant(db, companyId);
  const shift = await db.prepare('SELECT * FROM cash_shifts WHERE company_id = ? AND id = ? AND closed_at IS NULL')
    .get(companyId, id);
  if (!shift) throw new ShiftError('shift_not_open', 'الوردية غير مفتوحة', 'That shift is not open');
  const counted = cents(countedCents);
  const totals = await shiftTotals(db, companyId, shift);
  const difference = counted - totals.expectedCents;
  const reason = String(note || '').trim();
  if (difference !== 0 && reason.length < 3) {
    throw new ShiftError('shift_note_required',
      'في فرق في الخزينة: اكتب سبب الفرق قبل الإقفال', 'The drawer does not match: write the reason before closing');
  }
  await db.prepare(`UPDATE cash_shifts
                       SET closed_at = ?, closed_by = ?, counted_cents = ?, expected_cents = ?,
                           difference_cents = ?, note = ?, status = 'closed'
                     WHERE company_id = ? AND id = ?`)
    .run(now.toISOString(), actor, counted, totals.expectedCents, difference, reason.slice(0, 500), companyId, id);
  await audit(db, companyId, id, 'close', actor, now, {
    expected_cents: totals.expectedCents, counted_cents: counted, difference_cents: difference,
  });
  return { countedCents: counted, expectedCents: totals.expectedCents, differenceCents: difference, cashIn: totals.cashIn };
}

export async function listShifts(db, companyId, limit = 12) {
  await setTenant(db, companyId);
  return db.prepare(`SELECT * FROM cash_shifts WHERE company_id = ? ORDER BY id DESC LIMIT ?`)
    .all(companyId, Math.min(60, Math.max(1, limit)));
}
