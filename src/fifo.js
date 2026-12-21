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

// ---- carrying stock on hand into layers
//
// A company that starts on Qayd with stock already on the shelf has opening stock and no layers, so
// FIFO has nothing to cost an issue from and falls back to the item's own price. Every new company
// that imports opening stock meets this, so it is an onboarding step rather than a repair: one
// deliberate action, run by the owner, that writes an opening layer for each item that has stock with
// no layer behind it, at the item's carried cost.
//
// It writes layers only. No entry, no balance moves: the stock is already in the account - what is
// missing is the record of what it cost. And it refuses rather than guesses: if the layers it would
// write do not make the subledger equal the account, the difference is a question about the item
// costs, and the owner is told so instead of being handed a tidier-looking set of books.
export async function carryPreview(db, companyId) {
  await setTenant(db, companyId);
  const method = await costMethod(db, companyId);
  const onHand = await db.prepare(`SELECT m.item_id, m.branch_id,
      SUM(CASE WHEN m.kind = 'in' THEN m.quantity_milli ELSE -m.quantity_milli END) AS quantity_milli
    FROM v_stock_movements m GROUP BY m.item_id, m.branch_id`).all();
  const covered = await db.prepare(`SELECT item_id, branch_id, SUM(remaining_milli) AS quantity_milli
    FROM v_stock_layers WHERE remaining_milli > 0 GROUP BY item_id, branch_id`).all();
  const have = new Map(covered.map((r) => [`${r.item_id}:${r.branch_id}`, Number(r.quantity_milli)]));
  const lines = [];
  for (const row of onHand) {
    const open = have.get(`${row.item_id}:${row.branch_id}`) || 0;
    const missing = Number(row.quantity_milli) - open;
    if (missing <= 0) continue;
    const item = await db.prepare('SELECT code, name_ar, name_en, unit_cost_cents FROM v_items WHERE id = ?').get(row.item_id);
    if (!item) continue;
    const unit = Math.max(0, Math.round(Number(item.unit_cost_cents) || 0));
    lines.push({
      item_id: Number(row.item_id), branch_id: Number(row.branch_id),
      code: String(item.code), name_ar: String(item.name_ar), name_en: String(item.name_en),
      quantity_milli: missing, unit_cost_cents: unit,
      value_cents: Math.round((missing * unit) / 1000),
    });
  }
  const total = lines.reduce((s, l) => s + l.value_cents, 0);
  const layers = await stockValue(db, companyId);
  const accountRow = await db.prepare(`SELECT COALESCE(SUM(debit_cents - credit_cents), 0) AS bal
                                          FROM v_journal_lines WHERE account_code = ?`).get('110509');
  const account = Number(accountRow && accountRow.bal) || 0;
  const after = layers + total;
  return {
    method, lines, total_cents: total,
    layers_cents: layers, account_cents: account, after_cents: after,
    // Nothing to write, or the account is what the layers would become.
    reconciles: lines.length > 0 && after === account,
    already: lines.length === 0,
  };
}

export async function carryInto(db, companyId, { confirm } = {}, actor = 'owner') {
  await setTenant(db, companyId);
  if (confirm !== true) {
    throw fail('carry_confirm', 'لازم تأكيد قبل ما تتكتب الطبقات', 'The layers are written only after an explicit confirmation');
  }
  const preview = await carryPreview(db, companyId);
  if (preview.method !== 'fifo') {
    throw fail('carry_not_fifo', 'الطبقات بتتكوّن للشركات اللي بتكلّف بالوارد أولًا', 'Layers are for a company that costs first in, first out');
  }
  if (preview.already) {
    throw fail('carry_nothing', 'مفيش مخزون من غير طبقة، فمفيش حاجة تتكتب', 'No stock is missing a layer, so there is nothing to write');
  }
  if (!preview.reconciles) {
    const diff = preview.account_cents - preview.after_cents;
    throw fail('carry_does_not_reconcile',
      `الطبقات اللي هتتكتب بتخلي الإجمالي ${preview.after_cents / 100} وحساب المخزون ${preview.account_cents / 100}: الفرق ${Math.abs(diff) / 100}. التكلفة المسجلة على الأصناف مش مطابقة للحساب، فراجع تكاليف الأصناف الأول.`,
      `The layers this would write leave the total at ${preview.after_cents / 100} against an account of ${preview.account_cents / 100}: a difference of ${Math.abs(diff) / 100}. The costs carried on the items do not match the account, so the item costs need to be looked at first.`);
  }
  const date = String(await nowIso()).slice(0, 10);
  const written = await tx(db, async () => {
    const rows = [];
    for (const line of preview.lines) {
      const made = await addLayer(db, companyId, {
        item_id: line.item_id, branch_id: line.branch_id, movement_id: null,
        moved_on: date, quantity_milli: line.quantity_milli, unit_cost_cents: line.unit_cost_cents,
      });
      rows.push({ ...line, layer_id: made.id });
    }
    await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                      VALUES (?, 'stock_layers', ?, 'carry_on_hand', ?, ?, ?)`)
      .run(companyId, String(preview.total_cents), String(actor || 'owner'), await nowIso(),
        JSON.stringify({ lines: rows.map((r) => ({ item_id: r.item_id, branch_id: r.branch_id, quantity_milli: r.quantity_milli, unit_cost_cents: r.unit_cost_cents, value_cents: r.value_cents, layer_id: r.layer_id })), total_cents: preview.total_cents }));
    return rows;
  });
  return { wrote: written.length, total_cents: preview.total_cents, lines: written, account_cents: preview.account_cents };
}
