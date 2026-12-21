// First in, first out. When a company costs its stock this way, every receipt leaves a layer with the
// quantity it brought and what it cost; an issue eats the oldest layer first and takes that layer's
// cost. A layer is never rewritten backwards: what an issue consumed is subtracted from what was left.
//
// The layer engine is separate from the ledger on purpose. It answers one question - what did these
// units cost - and the caller posts the entry. That keeps the costing testable without a document.
import { setTenant, tx } from './db.js';
import { DomainError, getSetting, nowIso, setSetting } from './ledger.js';

const fail = (code, ar, en) => new DomainError(code, ar, en);

export const COST_METHOD_KEY = 'stock_cost_method';

export async function costMethod(db, companyId) {
  const value = String(await getSetting(db, companyId, COST_METHOD_KEY, 'average') || 'average');
  return value === 'fifo' ? 'fifo' : 'average';
}

export async function setCostMethod(db, companyId, method, actor = 'owner') {
  const m = String(method || '');
  if (!['average', 'fifo'].includes(m)) throw fail('cost_method_invalid', 'طريقة التكلفة غير معروفة', 'Unknown costing method');
  await setSetting(db, companyId, COST_METHOD_KEY, m);
  return { method: m };
}

// A receipt becomes a layer.
export async function addLayer(db, companyId, { item_id, branch_id, movement_id = null, moved_on, quantity_milli, unit_cost_cents }) {
  await setTenant(db, companyId);
  const qty = Math.round(Number(quantity_milli));
  const cost = Math.round(Number(unit_cost_cents));
  if (!Number.isFinite(qty) || qty <= 0) throw fail('layer_qty', 'الكمية لازم تكون أكبر من صفر', 'A layer needs a quantity above zero');
  if (!Number.isFinite(cost) || cost < 0) throw fail('layer_cost', 'التكلفة غير صحيحة', 'The layer cost is invalid');
  const date = String(moved_on || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail('layer_date', 'تاريخ الحركة مطلوب', 'The movement date is required');
  const info = await db.prepare(`INSERT INTO stock_layers
    (company_id, item_id, branch_id, movement_id, moved_on, quantity_milli, remaining_milli, unit_cost_cents, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, Number(item_id), Number(branch_id), movement_id ? Number(movement_id) : null, date, qty, qty, cost, await nowIso());
  return { id: Number(info.lastInsertRowid) };
}

// A lookup is per item and per branch, and both are required. A caller that passes the keys under
// another name - `item_id` where this wants `itemId` - used to be read as "this item has no layers",
// which quietly valued the issue at the caller's fallback cost and left the layers holding units the
// books had already written off. Refusing here turns that mistake into an error at the call site.
export async function layers(db, companyId, { itemId, branchId }) {
  await setTenant(db, companyId);
  const item = Number(itemId);
  const branch = Number(branchId);
  if (!(item > 0) || !(branch > 0)) {
    throw fail('layer_bad_key', 'قراءة الطبقات محتاجة صنف وفرع صحيحين', 'A layer lookup needs a real item and branch');
  }
  return await db.prepare(`SELECT * FROM v_stock_layers WHERE item_id = ? AND branch_id = ? AND remaining_milli > 0
                           ORDER BY moved_on, id`).all(item, branch);
}

export async function stockValue(db, companyId, { itemId = null, branchId = null } = {}) {
  await setTenant(db, companyId);
  // One of the two is not a narrower question, it is a different one: the value of an item everywhere
  // is not the value of that item in a branch. Refuse rather than answer something else.
  if ((itemId === null) !== (branchId === null)) {
    throw fail('layer_bad_key', 'قيمة الطبقات محتاجة الصنف والفرع مع بعض', 'Stock value needs the item and the branch together, or neither');
  }
  const rows = itemId && branchId
    ? await layers(db, companyId, { itemId, branchId })
    : await db.prepare('SELECT * FROM v_stock_layers WHERE remaining_milli > 0').all();
  return rows.reduce((sum, l) => sum + Math.round((Number(l.remaining_milli) * Number(l.unit_cost_cents)) / 1000), 0);
}

// Take units out of the oldest layers, inside a transaction the caller already opened. `allowShort`
// lets a caller value the rest of an issue at its own unit cost instead of stopping: a company that
// switches to FIFO has stock on hand that never had a layer, and refusing to sell it would be worse
// than valuing it honestly and saying so.
export async function takeFromLayers(db, companyId, { itemId, branchId, quantity_milli, allowShort = false }) {
  const qty = Math.round(Number(quantity_milli));
  if (!Number.isFinite(qty) || qty <= 0) throw fail('issue_qty', 'الكمية لازم تكون أكبر من صفر', 'The issue quantity must be above zero');
  const open = await layers(db, companyId, { itemId, branchId });
  const available = open.reduce((s, l) => s + Number(l.remaining_milli), 0);
  if (available < qty && !allowShort) {
    throw fail('layer_short', `الطبقات المتاحة ${available / 1000} أقل من المطلوب ${qty / 1000}`, `The layers hold ${available / 1000}, less than the ${qty / 1000} asked for`);
  }
  let left = qty;
  let cost = 0;
  const used = [];
  for (const layer of open) {
    if (left <= 0) break;
    const take = Math.min(left, Number(layer.remaining_milli));
    const value = Math.round((take * Number(layer.unit_cost_cents)) / 1000);
    cost += value;
    left -= take;
    used.push({ layer_id: layer.id, quantity_milli: take, unit_cost_cents: Number(layer.unit_cost_cents), value_cents: value });
    await db.prepare('UPDATE stock_layers SET remaining_milli = remaining_milli - ? WHERE id = ?').run(take, layer.id);
  }
  return { quantity_milli: qty, covered_milli: qty - left, short_milli: left, cost_cents: cost, layers: used };
}

export async function consume(db, companyId, { itemId, branchId, quantity_milli }) {
  return await tx(db, async () => await takeFromLayers(db, companyId, { itemId, branchId, quantity_milli }));
}

// One place that answers "what did these units cost" for a movement, whichever method the company
// uses. The ledger and the manual stock screen both go through here, so a company on fifo cannot end
// up with one path taking the layer cost and another taking the item's average.
export async function costForMovement(db, companyId, { kind, itemId, branchId, quantity_milli, unitCostCents }) {
  const method = await costMethod(db, companyId);
  const qty = Math.round(Number(quantity_milli));
  const unit = Math.round(Number(unitCostCents) || 0);
  if (kind === 'out' && method === 'fifo') {
    const taken = await takeFromLayers(db, companyId, { itemId, branchId, quantity_milli: qty, allowShort: true });
    // Units that no layer covers are costed at the caller's fallback (the item's cost). Counting
    // them is honest: the alternative is a sale with no cost at all.
    const value = taken.cost_cents + Math.round((taken.short_milli * unit) / 1000);
    return { method, value_cents: value, unit_cost_cents: qty > 0 ? Math.round((value * 1000) / qty) : unit, layers: taken };
  }
  return { method, value_cents: Math.round((qty * unit) / 1000), unit_cost_cents: unit, layers: null };
}

// A receipt leaves a layer when the company costs by fifo. Called after the movement row exists, so
// the layer points at the movement that created it.
export async function layerForReceipt(db, companyId, { method, kind, itemId, branchId, movementId, date, quantity_milli, unitCostCents }) {
  if (method !== 'fifo' || kind !== 'in') return null;
  return await addLayer(db, companyId, { item_id: itemId, branch_id: branchId, movement_id: movementId,
    moved_on: date, quantity_milli, unit_cost_cents: unitCostCents });
}
