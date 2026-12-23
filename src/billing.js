// Paying for the subscription without a payment gateway: a company transfers to InstaPay or the
// wallet, then records the transaction number here. Nothing is activated automatically - a claim
// is a claim until the platform owner approves it, and the approval is what moves paid_until.
//
// No card, no key, no token, no automatic charge: the only money movement happens in Ahmed's own
// InstaPay app, and the product only records what he confirms.
import { setTenant } from './db.js';

// The number a company transfers to is the owner's, and it changes without the product changing:
// a new wallet number must not need a commit, a gate and a deploy to reach the screen that prints
// it. QAYD_PAY_HANDLE on the server is the one place it is set, and the fallback is the number that
// used to be typed here twice. (GymEG carried a hard-coded gateway phone for weeks.)
export const PAY_HANDLE = String(process.env.QAYD_PAY_HANDLE || '').trim() || '01097905455';

export const METHODS = [
  {
    id: 'instapay',
    ar: 'انستاباي', en: 'InstaPay',
    handle: PAY_HANDLE,
    label: { ar: 'عنوان انستاباي', en: 'InstaPay address' },
  },
  {
    id: 'wallet',
    ar: 'المحفظة الإلكترونية', en: 'Mobile wallet',
    handle: PAY_HANDLE,
    label: { ar: 'رقم المحفظة', en: 'Wallet number' },
  },
];

export class BillingError extends Error {
  constructor(code, messageAr, messageEn) {
    super(code);
    this.code = code;
    this.messageAr = messageAr;
    this.messageEn = messageEn;
  }
}

const CLEAN = (v) => String(v || '').trim();

export async function createClaim(db, companyId, { method, reference, amountCents, note, actor, now = new Date().toISOString() }) {
  await setTenant(db, companyId);
  const id = CLEAN(method);
  if (!METHODS.some((m) => m.id === id)) {
    throw new BillingError('claim_method_invalid', 'اختر طريقة الدفع', 'Choose how you paid');
  }
  // The transaction number is the only thing that lets the owner match a transfer to a company,
  // so a claim without one is not a claim.
  const ref = CLEAN(reference);
  if (ref.length < 4) {
    throw new BillingError('claim_reference_missing', 'اكتب رقم العملية من انستاباي أو المحفظة', 'Enter the transaction number from InstaPay or the wallet');
  }
  const open = await db.prepare(`SELECT id FROM payment_claims WHERE company_id = ? AND status = 'pending' AND reference = ?`).get(companyId, ref);
  if (open) {
    throw new BillingError('claim_duplicate', 'الرقم ده متسجل بالفعل وبانتظار المراجعة', 'That transaction number is already waiting for review');
  }
  const amount = Number.isFinite(Number(amountCents)) && Number(amountCents) > 0 ? Math.round(Number(amountCents)) : null;
  const info = await db.prepare(`INSERT INTO payment_claims (company_id, method, reference, amount_cents, note, status, submitted_by, submitted_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`).run(companyId, id, ref, amount, CLEAN(note).slice(0, 500) || null, actor || null, now);
  return { id: Number(info.lastInsertRowid), method: id, reference: ref, amountCents: amount, status: 'pending' };
}

export async function listClaims(db, companyId, limit = 20) {
  await setTenant(db, companyId);
  return db.prepare(`SELECT id, method, reference, amount_cents, note, status, submitted_at, reviewed_at, review_note
    FROM payment_claims WHERE company_id = ? ORDER BY id DESC LIMIT ?`).all(companyId, Math.min(100, Math.max(1, Number(limit) || 20)));
}

export async function pendingClaims(db) {
  return db.prepare(`SELECT c.id, c.company_id, co.name_ar, co.name_en, c.method, c.reference, c.amount_cents, c.note, c.submitted_at
    FROM payment_claims c JOIN companies co ON co.id = c.company_id
    WHERE c.status = 'pending' ORDER BY c.id ASC LIMIT 200`).all();
}

export async function decideClaim(db, claimId, { approve, note, actor, now = new Date().toISOString() }) {
  const claim = await db.prepare('SELECT * FROM payment_claims WHERE id = ?').get(Number(claimId));
  if (!claim) throw new BillingError('claim_missing', 'الطلب غير موجود', 'That claim does not exist');
  if (claim.status !== 'pending') throw new BillingError('claim_decided', 'الطلب اتراجع قبل كده', 'That claim was already reviewed');
  await setTenant(db, claim.company_id);
  await db.prepare('UPDATE payment_claims SET status = ?, reviewed_at = ?, review_note = ?, reviewed_by = ? WHERE id = ?')
    .run(approve ? 'approved' : 'rejected', now, CLEAN(note).slice(0, 500) || null, actor || null, claim.id);
  return { id: claim.id, companyId: claim.company_id, status: approve ? 'approved' : 'rejected' };
}
