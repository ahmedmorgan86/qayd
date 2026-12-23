// Approvals: a rule says which documents need one and from what amount, and the decision is a row of
// its own. Two rules make this a control rather than a formality: the person who raised the request
// cannot decide it, and a decided request cannot be decided again. Nothing here approves a document
// by itself; a document asks needsApproval and refuses to post while the answer is pending.
import { setTenant } from './db.js';
import { DomainError, nowIso } from './ledger.js';

const fail = (code, ar, en) => new DomainError(code, ar, en);

// The rule names a role. A rule that cannot refuse anyone is decoration, so the role is enforced
// here and not only printed on the screen - with one exception that keeps a company moving: the
// owner may always decide, even when the rule names another role.
const ROLE_AR = { owner: 'المالك', manager: 'مدير', accountant: 'محاسب', cashier: 'كاشير', storekeeper: 'أمين مخزن', viewer: 'مشاهدة فقط' };
const ROLE_EN = { owner: 'the owner', manager: 'a manager', accountant: 'an accountant', cashier: 'a cashier', storekeeper: 'a storekeeper', viewer: 'a viewer' };

export async function setRule(db, companyId, { doc_type, min_amount_cents, approver_role, min_discount_percent }) {
  await setTenant(db, companyId);
  const type = String(doc_type || '').trim();
  if (!type) throw fail('rule_doc_type_required', 'نوع المستند مطلوب', 'A document type is required');
  const min = Math.round(Number(min_amount_cents));
  if (!Number.isFinite(min) || min < 0) throw fail('rule_amount_invalid', 'الحد الأدنى للمبلغ غير صحيح', 'The amount is invalid');
  const role = String(approver_role || '').trim();
  if (!role) throw fail('rule_role_required', 'الصلاحية المطلوبة للاعتماد مطلوبة', 'The approving role is required');
  const ts = await nowIso();
  // A discount rule is a percentage of the line total; the amount rule is cents. Both live on the
  // same row because they are the same control on the same document type.
  const disc = Math.max(0, Math.min(100, Number(min_discount_percent || 0)));
  const existing = await db.prepare('SELECT id FROM v_approval_rules WHERE doc_type = ?').get(type);
  if (existing) {
    await db.prepare('UPDATE approval_rules SET min_amount_cents = ?, approver_role = ?, min_discount_percent = ? WHERE id = ?').run(min, role, disc, existing.id);
    return { id: existing.id, updated: true };
  }
  const info = await db.prepare(`INSERT INTO approval_rules (company_id, doc_type, min_amount_cents, min_discount_percent, approver_role, created_at)
                                 VALUES (?, ?, ?, ?, ?, ?)`).run(companyId, type, min, disc, role, ts);
  return { id: Number(info.lastInsertRowid), updated: false };
}

export async function listRules(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_approval_rules ORDER BY doc_type').all();
}

// Does this document need an approval? A rule with no amount covers every document of its type.
// The discount is the second half of the control: a total under the amount rule with a discount over
// the percentage rule is the case a salesperson can move without moving the total.
export async function needsApproval(db, companyId, docType, amountCents, { discountPercent = 0 } = {}) {
  await setTenant(db, companyId);
  const rule = await db.prepare('SELECT * FROM v_approval_rules WHERE doc_type = ?').get(String(docType));
  if (!rule) return { needed: false };
  const overAmount = Number(amountCents) >= Number(rule.min_amount_cents);
  const limit = Number(rule.min_discount_percent || 0);
  const overDiscount = limit > 0 && Number(discountPercent) >= limit;
  if (!overAmount && !overDiscount) return { needed: false, rule };
  return { needed: true, rule, reason: overAmount && overDiscount ? 'both' : (overAmount ? 'amount' : 'discount'), discountPercent: Number(discountPercent) };
}

export async function requestApproval(db, companyId, { doc_type, doc_id, amount_cents, discount_percent }, actor = 'owner') {
  await setTenant(db, companyId);
  const type = String(doc_type || '');
  const docId = Number(doc_id);
  if (!type || !Number.isInteger(docId) || docId <= 0) throw fail('request_doc_required', 'المستند مطلوب', 'A document is required');
  const check = await needsApproval(db, companyId, type, amount_cents, { discountPercent: Number(discount_percent || 0) });
  if (!check.needed) throw fail('approval_not_required', 'المستند ده مش محتاج اعتماد', 'This document does not need an approval');
  const dup = await db.prepare('SELECT id FROM v_approval_requests WHERE doc_type = ? AND doc_id = ?').get(type, docId);
  if (dup) throw fail('approval_already_requested', 'فيه طلب اعتماد للمستند ده بالفعل', 'An approval was already requested for this document');
  const ts = await nowIso();
  const info = await db.prepare(`INSERT INTO approval_requests
    (company_id, doc_type, doc_id, amount_cents, status, requested_by, requested_at)
    VALUES (?, ?, ?, ?, 'pending', ?, ?)`).run(companyId, type, docId, Math.round(Number(amount_cents) || 0), actor, ts);
  return { id: Number(info.lastInsertRowid), status: 'pending' };
}

// The decision. The requester may not decide their own request, and a decided request stays decided.
// The actor column has been written in three shapes over the product's life: an id, the user's email
// (the routes used to pass one), and the word 'owner' for a request raised with no session. Comparing
// the raw values let a person approve a request they had raised themselves, because an id never equals
// an email. This puts every shape into one key so the comparison is about people and not about text.
//
// A value that cannot be resolved to a person is not guessed at: the caller refuses the decision,
// because the only safe reading of "I do not know who raised this" is that nobody may sign it.
export async function resolveActor(db, value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return { known: false, key: 'empty' };
  if (/^\d+$/.test(raw)) return { known: true, key: `id:${raw}` };
  if (raw.includes('@')) {
    const u = await db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(raw);
    return u ? { known: true, key: `id:${u.id}` } : { known: false, key: `email:${raw.toLowerCase()}` };
  }
  // A name or a role ('owner', 'system'): the same word on both sides is the same actor, which is what
  // the product meant before it had user ids on these rows.
  return { known: true, key: `role:${raw.toLowerCase()}` };
}

export async function decide(db, companyId, requestId, { approve, note, role } = {}, actor = 'owner') {
  await setTenant(db, companyId);
  const req = await db.prepare('SELECT * FROM v_approval_requests WHERE id = ?').get(Number(requestId));
  if (!req) throw fail('approval_not_found', 'طلب الاعتماد مش موجود', 'That approval request does not exist');
  if (req.status !== 'pending') throw fail('approval_already_decided', 'الطلب ده اتقرر خلاص', 'This request has already been decided');
  const requester = await resolveActor(db, req.requested_by);
  const decider = await resolveActor(db, actor);
  if (!requester.known || !decider.known) {
    // One of the two cannot be matched to a person. The only safe reading is that nobody may sign it:
    // allowing the decision here is exactly how a request gets approved by the person who raised it.
    throw fail('approval_actor_unknown',
      'مش قادرين نحدد مين طلب الاعتماد ده، فمش هينفع يتعتمد من هنا',
      'We cannot tell who raised this request, so it cannot be decided here');
  }
  if (requester.key === decider.key) {
    throw fail('approval_self', 'اللي طلب الاعتماد ما يعتمدش لنفسه', 'The person who raised a request cannot decide it');
  }
  // Which role signs off this kind of document, and is the person deciding one of them?
  const rule = await db.prepare('SELECT * FROM v_approval_rules WHERE doc_type = ?').get(String(req.doc_type));
  const needed = rule ? String(rule.approver_role) : '';
  const mine = String(role || '');
  if (needed && mine !== 'owner' && mine !== needed) {
    throw fail('approval_role',
      `القاعدة دي بتطلب اعتماد ${ROLE_AR[needed] || needed}`,
      `This rule asks for ${ROLE_EN[needed] || needed} to approve it`);
  }
  const status = approve ? 'approved' : 'rejected';
  const ts = await nowIso();
  await db.prepare('UPDATE approval_requests SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?')
    .run(status, actor, ts, note ? String(note) : null, req.id);
  return { id: req.id, status, decided_by: actor, decided_at: ts };
}

export async function pending(db, companyId) {
  await setTenant(db, companyId);
  // The screen printed the requester as a bare id - "7" - which is a number nobody can act on. The
  // label resolves whatever was stored: an id to the person's name, an email to itself. A request
  // raised with no session stored the word 'owner', and the page names that one in the reader's
  // language rather than showing the English word in an Arabic table.
  const rows = await db.prepare(`SELECT r.*, u.name, u.email FROM approval_requests r
      LEFT JOIN users u ON CAST(u.id AS TEXT) = r.requested_by
      WHERE r.status = 'pending' ORDER BY r.requested_at`).all();
  return rows.map((r) => ({
    ...r,
    requested_label: r.name || r.email || null,
    requested_is_owner: String(r.requested_by || '') === 'owner',
  }));
}

export async function history(db, companyId, docType, docId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_approval_requests WHERE doc_type = ? AND doc_id = ? ORDER BY id DESC').all(String(docType), Number(docId));
}

// How many people hold each role, so a rule that asks for a role nobody has can say so on the
// screen instead of quietly refusing everyone but the owner.
export async function roleCounts(db, companyId) {
  await setTenant(db, companyId);
  const rows = await db.prepare('SELECT role, count(*) AS n FROM memberships WHERE company_id = ? GROUP BY role').all(companyId);
  return Object.fromEntries(rows.map((r) => [r.role, Number(r.n)]));
}

// The decisions already taken, newest first: a control that only shows what is waiting hides the
// answer to "who let this through?".
export async function decided(db, companyId, limit = 20) {
  await setTenant(db, companyId);
  return await db.prepare("SELECT * FROM v_approval_requests WHERE status <> 'pending' ORDER BY decided_at DESC LIMIT ?")
    .all(Number(limit) || 20);
}
