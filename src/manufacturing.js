// Manufacturing. A bill of materials says what one finished item is made of; a production order says
// how many to make. Completing an order takes the components out of stock and puts the finished item
// in at exactly what those components cost, so a finished item never appears without a cost behind it
// and the stock value does not change when the shape of the stock changes.
//
// The stock check happens before the first movement, so an order that cannot be filled leaves nothing
// half-posted.
import { todayIsoCairo } from './i18n.js';
import { setTenant, tx } from './db.js';
import { nowIso } from './ledger.js';
import { StockError, recordMovement, stockOnHand } from './inventory.js';

const fail = (code, ar, en, status = 400) => new StockError(code, ar, en, status);

async function itemOr404(db, id) {
  const item = await db.prepare('SELECT * FROM v_items WHERE id = ?').get(Number(id));
  if (!item) throw fail('no_item', 'الصنف غير موجود', 'Item not found', 404);
  return item;
}

export async function setBom(db, companyId, itemId, lines, actor = 'owner') {
  await setTenant(db, companyId);
  const finished = await itemOr404(db, itemId);
  const rows = (lines || []).map((l) => ({
    component_item_id: Number(l.component_item_id),
    quantity_milli: Math.round(Number(l.quantity) * 1000),
  }));
  if (!rows.length) throw fail('bom_empty', 'قائمة المكونات فاضية', 'A bill of materials needs at least one component');
  for (const r of rows) {
    if (r.component_item_id === finished.id) throw fail('bom_self', 'الصنف ما يتكونش من نفسه', 'An item cannot be made of itself');
    if (!Number.isFinite(r.quantity_milli) || r.quantity_milli <= 0) throw fail('bom_qty', 'كمية المكوّن لازم تكون أكبر من صفر', 'A component quantity must be more than zero');
    const comp = await itemOr404(db, r.component_item_id);
    if (!comp.track_stock) throw fail('bom_component_not_stocked', 'المكوّن لازم يكون صنف مخزون', 'A component must be a stocked item');
  }
  const ts = await nowIso();
  await db.prepare('DELETE FROM bom_lines WHERE item_id = ?').run(finished.id);
  for (const r of rows) {
    await db.prepare(`INSERT INTO bom_lines (company_id, item_id, component_item_id, quantity_milli, created_at)
                      VALUES (?, ?, ?, ?, ?)`).run(companyId, finished.id, r.component_item_id, r.quantity_milli, ts);
  }
  return { item_id: finished.id, lines: rows.length };
}

export async function getBom(db, companyId, itemId) {
  await setTenant(db, companyId);
  return await db.prepare(`SELECT b.*, i.code AS component_code, i.name_ar AS component_name_ar, i.unit_cost_cents
                           FROM v_bom_lines b JOIN v_items i ON i.id = b.component_item_id
                           WHERE b.item_id = ? ORDER BY b.id`).all(Number(itemId));
}

export async function listOrders(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare(`SELECT o.*, i.code AS item_code, i.name_ar AS item_name_ar, i.name_en AS item_name_en
                           FROM v_production_orders o JOIN v_items i ON i.id = o.item_id
                           ORDER BY o.id DESC`).all();
}

export async function createOrder(db, companyId, { code, item_id, quantity, branch_id, produced_on }, actor = 'owner') {
  await setTenant(db, companyId);
  const finished = await itemOr404(db, item_id);
  const qty = Math.round(Number(quantity) * 1000);
  if (!Number.isFinite(qty) || qty <= 0) throw fail('order_qty', 'الكمية لازم تكون أكبر من صفر', 'Quantity must be more than zero');
  const bom = await getBom(db, companyId, finished.id);
  if (!bom.length) throw fail('order_no_bom', 'الصنف ده ملهاش قائمة مكونات', 'That item has no bill of materials');
  const branch = await db.prepare('SELECT * FROM v_branches WHERE id = ?').get(Number(branch_id));
  if (!branch) throw fail('no_branch', 'الفرع غير موجود', 'Branch not found', 404);
  const orderCode = String(code || '').trim();
  if (!orderCode) throw fail('order_code', 'كود أمر التشغيل مطلوب', 'A production order code is required');
  const dup = await db.prepare('SELECT id FROM v_production_orders WHERE code = ?').get(orderCode);
  if (dup) throw fail('order_exists', 'كود أمر التشغيل مستخدم', 'That order code is already used');
  const date = String(produced_on || todayIsoCairo()).slice(0, 10);
  const info = await db.prepare(`INSERT INTO production_orders
    (company_id, code, item_id, quantity_milli, branch_id, status, produced_on, created_at)
    VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`)
    .run(companyId, orderCode, finished.id, qty, branch.id, date, await nowIso());
  return { id: Number(info.lastInsertRowid), code: orderCode };
}

// How much of each component the order needs, and whether the branch has it.
export async function requirements(db, companyId, orderId) {
  await setTenant(db, companyId);
  const order = await db.prepare('SELECT * FROM v_production_orders WHERE id = ?').get(Number(orderId));
  if (!order) throw fail('order_not_found', 'أمر التشغيل مش موجود', 'That production order does not exist', 404);
  const bom = await getBom(db, companyId, order.item_id);
  const out = [];
  for (const line of bom) {
    const needed = Math.round((Number(line.quantity_milli) * Number(order.quantity_milli)) / 1000);
    const onHand = (await stockOnHand(db, companyId, { itemId: line.component_item_id, branchId: order.branch_id }))
      .reduce((s, r) => s + Number(r.quantity_milli), 0);
    out.push({ component_item_id: line.component_item_id, code: line.component_code, name_ar: line.component_name_ar,
      needed_milli: needed, on_hand_milli: onHand, enough: onHand >= needed, unit_cost_cents: Number(line.unit_cost_cents) });
  }
  return { order, lines: out };
}

// Completing an order is one unit of work. The order is claimed first, inside the transaction, so a
// second completion — a double click, a retry, two people at once — cannot consume the components a
// second time; and because the claim and every movement are in the same transaction, a completion
// that fails halfway leaves neither the claim nor the stock movements behind. Before this, the
// status was flipped at the very end and each movement was its own transaction: an order that failed
// after the first component was consumed had already destroyed that stock, and the retry destroyed
// it again.
export async function completeOrder(db, companyId, orderId, actor = 'owner') {
  const { order, lines } = await requirements(db, companyId, orderId);
  if (order.status !== 'open') throw fail('order_done', 'أمر التشغيل مقفول بالفعل', 'That order is already complete');
  const short = lines.filter((l) => !l.enough);
  if (short.length) {
    const names = short.map((l) => `${l.name_ar} (${l.on_hand_milli / 1000} / ${l.needed_milli / 1000})`).join('، ');
    throw fail('order_short', `مفيش رصيد كافي: ${names}`, `Not enough stock: ${names}`);
  }
  return await tx(db, async () => {
    const ts = await nowIso();
    const claim = await db.prepare(`UPDATE production_orders SET status = 'done', completed_at = ?
                                     WHERE id = ? AND status = 'open'`).run(ts, order.id);
    if (!Number(claim.changes)) throw fail('order_done', 'أمر التشغيل مقفول بالفعل', 'That order is already complete');
    let total = 0;
    const consumed = [];
    for (const l of lines) {
      const moved = await recordMovement(db, companyId, {
        item_id: l.component_item_id, branch_id: order.branch_id, kind: 'out',
        quantity: l.needed_milli / 1000, moved_on: order.produced_on, ref_type: 'production',
        note: `أمر تشغيل ${order.code}`,
      }, actor);
      total += Number(moved.value_cents);
      consumed.push({ component_item_id: l.component_item_id, quantity_milli: l.needed_milli, value_cents: Number(moved.value_cents) });
    }
    const unitCost = Math.round((total * 1000) / Number(order.quantity_milli));
    await recordMovement(db, companyId, {
      item_id: order.item_id, branch_id: order.branch_id, kind: 'in',
      quantity: Number(order.quantity_milli) / 1000, moved_on: order.produced_on, ref_type: 'production',
      unit_cost_cents: unitCost, note: `أمر تشغيل ${order.code}`,
    }, actor);
    await db.prepare('UPDATE production_orders SET cost_cents = ? WHERE id = ?').run(total, order.id);
    return { id: order.id, code: order.code, cost_cents: total, unit_cost_cents: unitCost, consumed };
  });
}
