// Buying: the order, what arrived, and the bill that settles them.
//
// A supplier bill on its own tells the books what was owed; it says nothing about what was ordered
// or what actually turned up in the store. This module is that chain, and its one rule is the one a
// client asks for on the first day: a bill that came from an order is not posted until a receipt
// says the goods are here. A bill typed in without an order keeps working exactly as it did.
//
// The tables are migration 027. Nothing here posts money: the invoice still posts through
// src/ledger.js, and this module only answers whether it is allowed to.
import { setTenant, tx } from './db.js';
import { DomainError, nextNumber, audit } from './ledger.js';

const PO_STATES = ['draft', 'approved', 'ordered', 'partially_received', 'received', 'cancelled'];
// Which state may follow which. Written out rather than implied, so a transition that is not listed
// is refused instead of happening quietly.
const PO_NEXT = {
  draft: ['approved', 'ordered', 'cancelled'],
  approved: ['ordered', 'cancelled'],
  ordered: ['partially_received', 'received', 'cancelled'],
  partially_received: ['partially_received', 'received'],
  received: [],
  cancelled: [],
};

const yearOf = (date) => Number(String(date || '').slice(0, 4));
const dayOrThrow = (date, ar = 'التاريخ غير صحيح', en = 'Invalid date') => {
  const day = String(date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new DomainError('bad_date', ar, en);
  return day;
};

async function partnerOf(db, companyId, partnerId, kind) {
  const partner = await db.prepare('SELECT id, kind, name_ar, name_en, active FROM partners WHERE company_id = ? AND id = ?')
    .get(companyId, Number(partnerId));
  if (!partner) throw new DomainError('missing_partner', 'الطرف غير موجود', 'That party does not exist', 404);
  if (kind && partner.kind !== kind) {
    throw new DomainError('wrong_partner_kind',
      kind === 'supplier' ? 'أمر الشراء يكون لمورد' : 'الفاتورة تكون لعميل',
      kind === 'supplier' ? 'A purchase order belongs to a supplier' : 'An invoice belongs to a customer');
  }
  return partner;
}

export async function createPurchaseOrder(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const partner = await partnerOf(db, companyId, input.partner_id, 'supplier');
  const orderDate = dayOrThrow(input.order_date);
  const expected = input.expected_date ? dayOrThrow(input.expected_date) : null;
  if (expected && expected < orderDate) {
    throw new DomainError('expected_before_order', 'تاريخ التوريد المتوقع قبل تاريخ الأمر', 'The expected date is before the order date');
  }
  const lines = (input.lines || []).filter((l) => l && l.description && Number(l.quantity_milli) > 0);
  if (!lines.length) throw new DomainError('no_lines', 'أمر الشراء يحتاج سطرًا واحدًا على الأقل', 'A purchase order needs at least one line');
  const year = yearOf(orderDate);
  const poNo = await nextNumber(db, companyId, 'PO', year);
  const now = new Date().toISOString();
  const token = input.client_token ? String(input.client_token).slice(0, 64) : null;
  if (token) {
    const already = await db.prepare('SELECT id, po_no, year FROM purchase_orders WHERE company_id = ? AND client_token = ?').get(companyId, token);
    if (already) return { id: Number(already.id), po_no: Number(already.po_no), year: Number(already.year), replayed: true };
  }
  const info = await db.prepare(`INSERT INTO purchase_orders
      (company_id, year, po_no, partner_id, order_date, expected_date, status, notes, created_at, created_by, client_token)
      VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)
      ON CONFLICT (company_id, client_token) DO NOTHING
      RETURNING id`)
    .run(companyId, year, poNo, partner.id, orderDate, expected, String(input.notes || '').slice(0, 500), now, actor || 0, token);
  const id = Number(info.lastInsertRowid);
  if (!Number.isFinite(id) || id === 0) {
    // ON CONFLICT DO NOTHING returned no row: the only thing that can have happened is the same
    // form arriving twice with the same token, and the token is what finds the first one.
    const already = token
      ? await db.prepare('SELECT id, po_no, year FROM purchase_orders WHERE company_id = ? AND client_token = ?').get(companyId, token)
      : null;
    if (!already) throw new DomainError('po_not_created', 'أمر الشراء لم يُكتب', 'The purchase order was not written', 500);
    return { id: Number(already.id), po_no: Number(already.po_no), year: Number(already.year), replayed: true };
  }
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    await db.prepare(`INSERT INTO purchase_order_lines
        (company_id, po_id, line_no, item_id, description, quantity_milli, unit_price_cents, tax_code_id, account_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, id, i + 1, l.item_id ? Number(l.item_id) : null, String(l.description).slice(0, 300),
        Math.round(Number(l.quantity_milli)), Math.round(Number(l.unit_price_cents) || 0),
        l.tax_code_id ? Number(l.tax_code_id) : null, l.account_code ? String(l.account_code).slice(0, 20) : null);
  }
  await audit(db, companyId, 'purchase_order', id, 'create', actor || 0, { po_no: poNo, year, partner_id: partner.id });
  return { id, po_no: poNo, year };
}

export async function setPurchaseOrderStatus(db, companyId, id, status, actor) {
  await setTenant(db, companyId);
  const po = await db.prepare('SELECT * FROM purchase_orders WHERE company_id = ? AND id = ?').get(companyId, Number(id));
  if (!po) throw new DomainError('missing', 'أمر الشراء غير موجود', 'That purchase order does not exist', 404);
  if (!PO_STATES.includes(status)) throw new DomainError('bad_status', 'حالة غير معروفة', 'Unknown status');
  if (status === po.status) return { id: Number(po.id), status };
  if (!PO_NEXT[po.status].includes(status)) {
    throw new DomainError('bad_transition', `مش مسموح: ${po.status} ← ${status}`, `Not allowed: ${po.status} → ${status}`, 409);
  }
  await db.prepare('UPDATE purchase_orders SET status = ? WHERE company_id = ? AND id = ?').run(status, companyId, Number(id));
  await audit(db, companyId, 'purchase_order', Number(id), status, actor || 0, { from: po.status });
  return { id: Number(id), status };
}

export async function createReceipt(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const po = await db.prepare('SELECT * FROM purchase_orders WHERE company_id = ? AND id = ?').get(companyId, Number(input.po_id));
  if (!po) throw new DomainError('missing', 'أمر الشراء غير موجود', 'That purchase order does not exist', 404);
  if (po.status === 'cancelled') throw new DomainError('cancelled_po', 'أمر الشراء ملغي', 'That purchase order is cancelled', 409);
  if (po.status === 'draft' || po.status === 'approved') {
    throw new DomainError('po_not_ordered', 'الأمر لم يُرسل للمورد بعد', 'The order has not been sent to the supplier yet', 409);
  }
  const receivedAt = dayOrThrow(input.received_at);
  const wanted = (input.lines || []).filter((l) => l && Number(l.quantity_milli) > 0);
  if (!wanted.length) throw new DomainError('no_lines', 'إذن الاستلام يحتاج سطرًا واحدًا على الأقل', 'A receipt needs at least one line');
  // Every line must belong to this order, and none may arrive in a quantity the order never asked for.
  for (const l of wanted) {
    const poLine = await db.prepare('SELECT * FROM purchase_order_lines WHERE company_id = ? AND po_id = ? AND id = ?')
      .get(companyId, Number(po.id), Number(l.po_line_id));
    if (!poLine) throw new DomainError('wrong_line', 'سطر مش تابع للأمر ده', 'That line does not belong to this order', 409);
    const left = Number(poLine.quantity_milli) - Number(poLine.received_milli);
    if (Math.round(Number(l.quantity_milli)) > left) {
      throw new DomainError('over_receipt',
        `المستلم أكبر من المتبقي في السطر ${poLine.line_no}: باقي ${left / 1000}`,
        `More than is left on line ${poLine.line_no}: ${left / 1000} remaining`, 409);
    }
  }
  const year = yearOf(receivedAt);
  const receiptNo = await nextNumber(db, companyId, 'GR', year);
  const now = new Date().toISOString();
  const token = input.client_token ? String(input.client_token).slice(0, 64) : null;
  const info = await db.prepare(`INSERT INTO goods_receipts
      (company_id, year, receipt_no, po_id, partner_id, received_at, status, notes, created_at, created_by, client_token)
      VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)
      ON CONFLICT (company_id, client_token) DO NOTHING
      RETURNING id`)
    .run(companyId, year, receiptNo, Number(po.id), Number(po.partner_id), receivedAt,
      String(input.notes || '').slice(0, 500), now, actor || 0, token);
  const id = Number(info.lastInsertRowid);
  if (!Number.isFinite(id) || id === 0) {
    const already = token
      ? await db.prepare('SELECT id, receipt_no, year FROM goods_receipts WHERE company_id = ? AND client_token = ?').get(companyId, token)
      : null;
    if (!already) throw new DomainError('receipt_not_created', 'إذن الاستلام لم يُكتب', 'The receipt was not written', 500);
    return { id: Number(already.id), receipt_no: Number(already.receipt_no), year: Number(already.year), replayed: true };
  }
  for (const l of wanted) {
    await db.prepare(`INSERT INTO goods_receipt_lines (company_id, receipt_id, po_line_id, quantity_milli)
                      VALUES (?, ?, ?, ?)`)
      .run(companyId, id, Number(l.po_line_id), Math.round(Number(l.quantity_milli)));
  }
  await audit(db, companyId, 'goods_receipt', id, 'create', actor || 0, { receipt_no: receiptNo, year, po_id: Number(po.id) });
  return { id, receipt_no: receiptNo, year };
}

// Posting a receipt is the only place the ordered quantity moves. It is one-way: a posted receipt
// is history, and a mistake is corrected by a second receipt, not by editing this one.
export async function postReceipt(db, companyId, id, actor) {
  await setTenant(db, companyId);
  // The receipt row is locked, and its status is read, inside the transaction that moves the
  // quantities. Read outside one, two requests both see 'draft', both add the ordered quantity and
  // both mark it posted: the stock arrives twice while the receipt says it arrived once. The lock
  // serialises them, so the second request reads 'posted' and answers with the receipt that is
  // already there. The CHECK on purchase_order_lines only stops the quantity going past what was
  // ordered; it says nothing about the same receipt being posted twice.
  return await tx(db, async () => {
  const receipt = await db.prepare('SELECT * FROM goods_receipts WHERE company_id = ? AND id = ?').get(companyId, Number(id));
  if (!receipt) throw new DomainError('missing', 'إذن الاستلام غير موجود', 'That receipt does not exist', 404);
  if (receipt.status === 'posted') return { id: Number(receipt.id), status: 'posted', replayed: true };
  if (receipt.status !== 'draft') throw new DomainError('bad_status', 'الإذن مش مسودة', 'That receipt is not a draft', 409);
  const lines = await db.prepare('SELECT * FROM goods_receipt_lines WHERE company_id = ? AND receipt_id = ?').all(companyId, Number(id));
  // Everything the receipt can be refused for is checked before anything moves, so the claim below
  // is the only thing that decides which request owns this receipt.
  for (const line of lines) {
    const poLine = await db.prepare('SELECT * FROM purchase_order_lines WHERE company_id = ? AND id = ?').get(companyId, Number(line.po_line_id));
    const left = Number(poLine.quantity_milli) - Number(poLine.received_milli);
    if (Number(line.quantity_milli) > left) {
      throw new DomainError('over_receipt', 'المستلم أكبر من المتبقي في الأمر', 'More received than the order has left', 409);
    }
  }
  // The claim is one statement that can succeed once: draft becomes posted, and only the request
  // whose UPDATE matched a draft row goes on to move quantities. A second request's UPDATE matches
  // nothing (the row it waited on is posted now) and answers with the receipt that is already
  // there, instead of receiving the same goods a second time.
  const claim = await db.prepare("UPDATE goods_receipts SET status = 'posted' WHERE company_id = ? AND id = ? AND status = 'draft'").run(companyId, Number(id));
  if (!claim.changes) return { id: Number(id), status: 'posted', replayed: true };
  for (const line of lines) {
    try {
      await db.prepare('UPDATE purchase_order_lines SET received_milli = received_milli + ? WHERE company_id = ? AND id = ?')
        .run(Number(line.quantity_milli), companyId, Number(line.po_line_id));
    } catch (err) {
      // Two receipts racing for the last of a line: the loser hits the CHECK that keeps
      // received_milli <= quantity_milli. That is an over-receipt, and it says so in words.
      if (String(err && err.code) === '23514' || /check constraint/i.test(String(err && err.message))) {
        throw new DomainError('over_receipt', 'المستلم أكبر من المتبقي في الأمر', 'More received than the order has left', 409);
      }
      throw err;
    }
  }
  const poLines = await db.prepare('SELECT quantity_milli, received_milli FROM purchase_order_lines WHERE company_id = ? AND po_id = ?')
    .all(companyId, Number(receipt.po_id));
  const allIn = poLines.every((l) => Number(l.received_milli) >= Number(l.quantity_milli));
  const anyIn = poLines.some((l) => Number(l.received_milli) > 0);
  const poStatus = allIn ? 'received' : anyIn ? 'partially_received' : 'ordered';
  await db.prepare('UPDATE purchase_orders SET status = ? WHERE company_id = ? AND id = ?').run(poStatus, companyId, Number(receipt.po_id));
  await audit(db, companyId, 'goods_receipt', Number(id), 'post', actor || 0, { po_id: Number(receipt.po_id), po_status: poStatus });
  return { id: Number(id), status: 'posted', po_status: poStatus };
  });
}

export async function linkBill(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const documentId = Number(input.document_id);
  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(documentId);
  if (!doc) throw new DomainError('missing', 'المستند غير موجود', 'Document not found', 404);
  if (doc.doc_type !== 'purchase_invoice') {
    throw new DomainError('not_a_bill', 'الربط لفاتورة مورد فقط', 'Only a supplier bill can be linked');
  }
  const po = await db.prepare('SELECT * FROM purchase_orders WHERE company_id = ? AND id = ?').get(companyId, Number(input.po_id));
  if (!po) throw new DomainError('missing', 'أمر الشراء غير موجود', 'That purchase order does not exist', 404);
  if (Number(po.partner_id) !== Number(doc.partner_id)) {
    throw new DomainError('wrong_partner', 'الأمر والفاتورة لطرفين مختلفين', 'The order and the bill are for different parties', 409);
  }
  let receiptId = input.receipt_id ? Number(input.receipt_id) : null;
  if (receiptId) {
    const receipt = await db.prepare('SELECT * FROM goods_receipts WHERE company_id = ? AND id = ?').get(companyId, receiptId);
    if (!receipt) throw new DomainError('missing', 'إذن الاستلام غير موجود', 'That receipt does not exist', 404);
    if (Number(receipt.po_id) !== Number(po.id)) {
      throw new DomainError('wrong_receipt', 'الإذن مش تابع للأمر ده', 'That receipt belongs to another order', 409);
    }
    if (receipt.status !== 'posted') {
      throw new DomainError('receipt_not_posted', 'الإذن لسه مسودة', 'That receipt is still a draft', 409);
    }
  }
  // One receipt settles one bill. Without this the same goods are billed twice, paid twice and
  // stocked twice, and every later check agrees with itself because both bills point at the same
  // receipt (measured on 22 Dec: two bills of 1,000.00 on receipt 1, both accepted).
  if (receiptId) {
    const taken = await db.prepare(`SELECT l.document_id, d.doc_no, d.year FROM supplier_bill_links l
        LEFT JOIN v_documents d ON d.id = l.document_id
       WHERE l.company_id = ? AND l.receipt_id = ? AND l.document_id <> ?`).get(companyId, receiptId, documentId);
    if (taken) {
      // A bill that has not been issued has no number yet, so the refusal names it as the draft it
      // is rather than as a bare id nobody can look up.
      const label = taken.doc_no ? `${taken.doc_no}` : (taken.document_id ? `مسودة #${taken.document_id}` : 'فاتورة تانية');
      throw new DomainError('receipt_already_billed',
        `إذن الاستلام ده مربوط بفاتورة تانية (${label}): الإذن الواحد بيتحاسب مرة واحدة`,
        `That receipt is already settled by another bill (${label}): one receipt is billed once`, 409);
    }
  }
  const now = new Date().toISOString();
  try {
    await db.prepare(`INSERT INTO supplier_bill_links (company_id, document_id, po_id, receipt_id, created_at)
                      VALUES (?, ?, ?, ?, ?)
                      ON CONFLICT (company_id, document_id) DO UPDATE SET po_id = ?, receipt_id = ?`)
      .run(companyId, documentId, Number(po.id), receiptId, now, Number(po.id), receiptId);
  } catch (err) {
    // Two bills linking the same receipt at the same instant both pass the check above; the
    // unique index ux_supplier_bill_links_receipt is what stops the second. Say so in words
    // instead of letting a raw 23505 reach the screen.
    if (receiptId && (String(err && err.code) === '23505' || /unique constraint/i.test(String(err && err.message)))) {
      const taken = await db.prepare(`SELECT l.document_id, d.doc_no FROM supplier_bill_links l
          LEFT JOIN v_documents d ON d.id = l.document_id
         WHERE l.company_id = ? AND l.receipt_id = ? AND l.document_id <> ?`).get(companyId, receiptId, documentId);
      const label = taken && taken.doc_no ? `${taken.doc_no}` : (taken && taken.document_id ? `مسودة #${taken.document_id}` : 'فاتورة تانية');
      throw new DomainError('receipt_already_billed',
        `إذن الاستلام ده مربوط بفاتورة تانية (${label}): الإذن الواحد بيتحاسب مرة واحدة`,
        `That receipt is already settled by another bill (${label}): one receipt is billed once`, 409);
    }
    throw err;
  }
  await audit(db, companyId, 'supplier_bill', documentId, receiptId ? 'link' : 'link_awaiting_receipt', actor || 0,
    { po_id: Number(po.id), receipt_id: receiptId });
  return { document_id: documentId, po_id: Number(po.id), receipt_id: receiptId, awaiting_receipt: !receiptId };
}

// What the issue path asks before it posts a bill that came from an order. A bill with no link at
// all is a bill typed in by hand, and it keeps the behaviour it always had.
export async function billReceiptState(db, companyId, documentId) {
  await setTenant(db, companyId);
  const link = await db.prepare('SELECT * FROM supplier_bill_links WHERE company_id = ? AND document_id = ?')
    .get(companyId, Number(documentId));
  if (!link) return { linked: false, awaiting_receipt: false, already_billed: false };
  return {
    linked: true,
    awaiting_receipt: !link.receipt_id,
    // The receipt this bill points at is settled by this bill and no other; the flag exists so a
    // reader can ask the question rather than assume the answer.
    already_billed: !!link.receipt_id,
    po_id: Number(link.po_id),
    receipt_id: link.receipt_id ? Number(link.receipt_id) : null,
  };
}

export async function listPurchaseOrders(db, companyId, { status = '', partnerId = '', limit = 100 } = {}) {
  await setTenant(db, companyId);
  const where = ['company_id = ?'];
  const params = [companyId];
  if (status) { where.push('status = ?'); params.push(status); }
  if (partnerId) { where.push('partner_id = ?'); params.push(Number(partnerId)); }
  const rows = await db.prepare(`SELECT * FROM purchase_orders WHERE ${where.join(' AND ')} ORDER BY year DESC, po_no DESC LIMIT ?`)
    .all(...params, Math.min(500, Math.max(1, Number(limit) || 100)));
  return rows;
}
