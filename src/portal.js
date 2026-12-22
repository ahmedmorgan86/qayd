// The customer portal: one page a customer opens from a link, showing their own invoices,
// what they paid, and what is still open. No account, no password, no session.
//
// The link is the permission. It is signed with a secret the installation holds, it names
// one company and one partner, and it expires; a link that is edited, reused on another
// partner, or kept for a year does not open. That is the whole security model, and it is
// why the page shows nothing beyond the partner the link names.
import crypto from 'node:crypto';
import { setTenant } from './db.js';
import { LIVE_SQL } from './document-status.js';

// The theme travels with the link: a customer who is sent a statement from a dark session should
// not open a white page. It is inside the signature, so the link cannot be repainted by editing it,
// and it is optional so every link minted before today keeps working.
const payloadOf = (companyId, partnerId, seconds, theme) =>
  `${companyId}:p:${partnerId}:${seconds}${theme ? ':' + theme : ''}`;
// An invoice link is a different thing from a portal link: it opens one document, not a
// statement, and its own payload says so. Keeping the two apart means a link for a customer
// can never be turned into a link for a document or the other way round.
const invoicePayload = (companyId, docId, seconds) => `${companyId}:i:${docId}:${seconds}`;

export function signInvoiceLink(companyId, docId, expiresAt, secret) {
  if (!secret) throw new Error('portal_link_secret_missing');
  const seconds = Math.floor(expiresAt / 1000);
  return `${seconds}.${crypto.createHmac('sha256', secret).update(invoicePayload(companyId, docId, seconds)).digest('base64url')}`;
}

export function verifyInvoiceLink(companyId, docId, token, secret, now = Date.now()) {
  if (!secret) return false;
  const [stamp, mac] = String(token || '').split('.');
  const seconds = Number(stamp);
  if (!Number.isFinite(seconds) || !mac || seconds * 1000 < now) return false;
  const expected = crypto.createHmac('sha256', secret).update(invoicePayload(companyId, docId, seconds)).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function signPartnerLink(companyId, partnerId, expiresAt, secret, theme = '') {
  if (!secret) throw new Error('portal_link_secret_missing');
  const seconds = Math.floor(expiresAt / 1000);
  const mac = crypto.createHmac('sha256', secret).update(payloadOf(companyId, partnerId, seconds, theme)).digest('base64url');
  return theme ? `${seconds}.${theme}.${mac}` : `${seconds}.${mac}`;
}

// A token is <seconds>.<mac>, or <seconds>.<theme>.<mac> when the link carries a theme.
function partsOf(token) {
  const parts = String(token || '').split('.');
  if (parts.length === 2) return { seconds: Number(parts[0]), theme: '', mac: parts[1] };
  if (parts.length === 3) return { seconds: Number(parts[0]), theme: parts[1], mac: parts[2] };
  return null;
}

// Three answers, not two: a forged link and a link that simply got old are different things
// to the person holding it, and only the second one is worth telling them to ask for a new one.
export function checkPartnerLink(companyId, partnerId, token, secret, now = Date.now()) {
  if (!secret) return 'invalid';
  const parts = partsOf(token);
  if (!parts || !Number.isFinite(parts.seconds) || !parts.mac) return 'invalid';
  const expected = crypto.createHmac('sha256', secret)
    .update(payloadOf(companyId, partnerId, parts.seconds, parts.theme)).digest('base64url');
  const a = Buffer.from(parts.mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return 'invalid';
  return parts.seconds * 1000 < now ? 'expired' : 'ok';
}

// The theme a verified link names, or null. Read only after the signature checked out: an unsigned
// token says nothing, and a token whose theme was edited fails the check above.
export function partnerLinkTheme(companyId, partnerId, token, secret, now = Date.now()) {
  if (checkPartnerLink(companyId, partnerId, token, secret, now) !== 'ok') return null;
  return partsOf(token)?.theme || null;
}

export function verifyPartnerLink(companyId, partnerId, token, secret, now = Date.now()) {
  return checkPartnerLink(companyId, partnerId, token, secret, now) === 'ok';
}

// What the customer sees, read from the same views the screens read: issued invoices,
// credit notes against them, and the payments recorded on each.
export async function partnerStatement(db, companyId, partnerId) {
  await setTenant(db, companyId);
  const partner = await db.prepare('SELECT id, kind, name_ar, name_en, rin, code, governate, region_city, street, building_number FROM v_partners WHERE id = ?').get(partnerId);
  if (!partner) return null;
  // A supplier's account is the purchase invoices issued in their name; a customer's is the sales
  // invoices. Reading the wrong side would show a supplier a page of zeros.
  const side = partner.kind === 'supplier' ? 'purchase_invoice' : 'invoice';
  const docs = await db.prepare(`SELECT id, doc_type, doc_no, issue_datetime, currency,
      net_cents, tax_cents, total_cents
    FROM v_documents WHERE partner_id = ? AND status IN ${LIVE_SQL}
    ORDER BY issue_datetime DESC, id DESC`).all(partnerId);
  const payments = await db.prepare(`SELECT document_id, SUM(amount_cents) AS paid_cents, MAX(paid_on) AS last_paid
    FROM v_payments GROUP BY document_id`).all();
  const paidBy = new Map(payments.map((p) => [Number(p.document_id), Number(p.paid_cents)]));

  const invoices = docs.filter((d) => d.doc_type === side).map((d) => {
    const paid = paidBy.get(Number(d.id)) || 0;
    return { ...d, paid_cents: paid, open_cents: Math.max(0, Number(d.total_cents) - paid) };
  });
  const credits = docs.filter((d) => d.doc_type === 'credit_note');
  const billed = invoices.reduce((s, d) => s + Number(d.total_cents), 0);
  const credited = credits.reduce((s, d) => s + Number(d.total_cents), 0);
  const paid = invoices.reduce((s, d) => s + d.paid_cents, 0);
  return {
    partner,
    invoices,
    credits,
    totals: {
      billed, credited, paid,
      // What is still owed after the credit notes: the number the customer is calling about.
      open: billed - credited - paid,
    },
  };
}
