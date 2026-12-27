// Inventory. Stock is a list of movements, never a number someone edits: every change is a
// row with a direction, a quantity and a cost, and the balance is the signed sum. Each
// movement that changes what the books say posts its own journal entry, so the stock report
// and the ledger cannot drift apart.
//
//   opening stock      Dr 1300 Inventory      Cr 3200 Retained earnings
//   stock found        Dr 1300 Inventory      Cr 5100 Cost of goods sold
//   stock lost/broken  Dr 5100 Cost of goods sold   Cr 1300 Inventory
//
// A purchase invoice already debits inventory through its line account, and a sales invoice
// adds its cost of goods sold lines when it is issued, so those movements carry the entry id
// of the document rather than posting a second one.
import { todayIsoCairo } from './i18n.js';
import { setTenant, tx, flag, boolFlag, isTrue } from './db.js';
import { postEntry, nowIso, audit } from './ledger.js';
import { addLayer, costMethod, takeFromLayers } from './fifo.js';

import { ACCOUNTS } from './accounts.js';
import { balanceUnitCost, syncItemCost } from './stock-cost.js';

const INVENTORY = ACCOUNTS.inventory;
const COGS = ACCOUNTS.cogs;
const OPENING_EQUITY = ACCOUNTS.openingEquity;

// The units a new company starts with. An item's unit is one of these codes.
export const DEFAULT_UNITS = [
  ['EA', 'قطعة', 'Piece'],
  ['KG', 'كيلو', 'Kilogram'],
  ['L', 'لتر', 'Litre'],
  ['M', 'متر', 'Metre'],
  ['BOX', 'كرتونة', 'Box'],
  ['PK', 'باكو', 'Pack'],
];

export class StockError extends Error {
  constructor(code, ar, en, status = 400) {
    super(code);
    this.code = code;
    this.ar = ar;
    this.en = en;
    this.status = status;
  }
}

// A company always has a default branch and the standard units. Called when a company is
// made and before the first stock write, so an older company gets them too.
export async function ensureInventory(db, companyId) {
  await setTenant(db, companyId);
  const branch = await db.prepare('SELECT * FROM v_branches ORDER BY is_default DESC, id LIMIT 1').get();
  if (!branch) {
    await db.prepare(`INSERT INTO branches (company_id, code, name_ar, name_en, is_default, created_at)
                      VALUES (?, 'MAIN', 'الفرع الرئيسي', 'Main branch', ?, ?)`)
      .run(companyId, boolFlag(db, true), await nowIso());
  }
  const units = await db.prepare('SELECT count(*) AS n FROM v_units').get();
  if (!Number(units.n)) {
    for (const [code, ar, en] of DEFAULT_UNITS) {
      await db.prepare('INSERT INTO units (company_id, code, name_ar, name_en) VALUES (?, ?, ?, ?)')
        .run(companyId, code, ar, en);
    }
  }
  return await db.prepare('SELECT * FROM v_branches ORDER BY is_default DESC, id').all();
}

export async function listBranches(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_branches ORDER BY is_default DESC, id').all();
}

export async function listUnits(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_units ORDER BY id').all();
}

export async function addBranch(db, companyId, { code, name_ar, name_en }) {
  await setTenant(db, companyId);
  const clean = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{2,12}$/.test(clean)) throw new StockError('bad_code', 'كود الفرع غير صحيح', 'Branch code is not valid');
  if (!String(name_ar || '').trim()) throw new StockError('bad_name', 'اسم الفرع مطلوب', 'Branch name is required');
  const exists = await db.prepare('SELECT id FROM v_branches WHERE code = ?').get(clean);
  if (exists) throw new StockError('branch_exists', 'كود الفرع مستخدم', 'That branch code is already used', 409);
  const info = await db.prepare(`INSERT INTO branches (company_id, code, name_ar, name_en, is_default, created_at)
                                 VALUES (?, ?, ?, ?, ?, ?)`)
    .run(companyId, clean, String(name_ar).trim(), String(name_en || name_ar).trim(), boolFlag(db, false), await nowIso());
  return Number(info.lastInsertRowid);
}

// Stock on hand per item, and per branch when a branch is given. The sign comes from kind,
// so a report never has to trust a negative quantity written by mistake.
export async function stockOnHand(db, companyId, { branchId = null, itemId = null } = {}) {
  await setTenant(db, companyId);
  const where = [];
  const args = [];
  if (branchId) { where.push('branch_id = ?'); args.push(Number(branchId)); }
  if (itemId) { where.push('item_id = ?'); args.push(Number(itemId)); }
  const sql = `SELECT item_id, branch_id,
                      SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END) AS quantity_milli,
                      SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END) AS value_cents
                 FROM v_stock_movements ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                GROUP BY item_id, branch_id`;
  return await db.prepare(sql).all(...args);
}

export async function listMovements(db, companyId, { itemId = null, branchId = null, limit = 100 } = {}) {
  await setTenant(db, companyId);
  const where = [];
  const args = [];
  if (itemId) { where.push('m.item_id = ?'); args.push(Number(itemId)); }
  if (branchId) { where.push('m.branch_id = ?'); args.push(Number(branchId)); }
  return await db.prepare(`SELECT m.*, i.name_ar AS item_name_ar, i.name_en AS item_name_en, i.code AS item_code,
                                  b.name_ar AS branch_name_ar, b.name_en AS branch_name_en
                             FROM v_stock_movements m
                             LEFT JOIN v_items i ON i.id = m.item_id
                             LEFT JOIN v_branches b ON b.id = m.branch_id
                            ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                            ORDER BY m.moved_on DESC, m.id DESC LIMIT ?`).all(...args, Number(limit));
}

const today = () => todayIsoCairo();

// Record one movement and post what it does to the books. The value is the quantity at the
// cost given, rounded to the piastre, so the entry always balances.
export async function recordMovement(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const itemId = Number(input.item_id);
  const item = itemId ? await db.prepare('SELECT * FROM v_items WHERE id = ?').get(itemId) : null;
  if (!item) throw new StockError('no_item', 'الصنف غير موجود', 'Item not found', 404);

  const branches = await ensureInventory(db, companyId);
  const branchId = Number(input.branch_id) || Number(branches[0] && branches[0].id);
  const branch = await db.prepare('SELECT * FROM v_branches WHERE id = ?').get(branchId);
  if (!branch) throw new StockError('no_branch', 'الفرع غير موجود', 'Branch not found', 404);

  if (!isTrue(item.track_stock)) {
    throw new StockError('not_tracked', 'هذا الصنف خدمة ولا يُخزَّن', 'That item is a service and is not stocked');
  }
  const kind = input.kind === 'out' ? 'out' : 'in';
  const qty = Math.round(Number(input.quantity) * 1000);
  if (!Number.isFinite(qty) || qty <= 0) throw new StockError('bad_qty', 'الكمية لازم تكون أكبر من صفر', 'Quantity must be more than zero');
  const date = String(input.moved_on || today()).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new StockError('bad_date', 'التاريخ غير صحيح', 'Invalid date');
  // A movement that names no cost takes the balance's own cost, the figure a sale takes, when it is
  // taking stock out; the item's stored cost is the last resort, and only for a receipt. Pricing an
  // issue at the item's cost withdraws value the balance does not hold and drives the item negative.
  const named = input.unit_cost_cents != null && input.unit_cost_cents !== '';
  let cost = named ? Math.max(0, Math.round(Number(input.unit_cost_cents) || 0))
    : (kind === 'out' ? ((await balanceUnitCost(db, itemId)) ?? Math.max(0, Math.round(Number(item.unit_cost_cents) || 0)))
      : Math.max(0, Math.round(Number(item.unit_cost_cents) || 0)));
  if (kind === 'out') {
    const onHand = (await stockOnHand(db, companyId, { itemId, branchId }))
      .reduce((sum, r) => sum + Number(r.quantity_milli), 0);
    if (qty > onHand) {
      throw new StockError('no_stock',
        `لا يوجد رصيد كافٍ في ${branch.name_ar}: المتاح ${(onHand / 1000)}`,
        `Not enough stock in ${branch.name_en}: ${onHand / 1000} on hand`);
    }
  }
  // Under FIFO an issue is costed by the layers it eats, not by the item's stored cost. A company that
  // switched to FIFO has stock on hand that never had a layer; that part is valued at the item's own
  // cost rather than refusing to move stock that really exists.
  const method = await costMethod(db, companyId);
  const fifo = kind === 'out' && method === 'fifo';

  const refType = ['opening', 'adjustment', 'production'].includes(input.ref_type) ? input.ref_type : 'adjustment';

  return await tx(db, async () => {
    let taken = null;
    let movementCost = cost;
    let value = Math.round((qty * cost) / 1000);
    if (fifo) {
      taken = await takeFromLayers(db, companyId, { itemId, branchId, quantity_milli: qty, allowShort: true });
      taken.cost_cents += Math.round((taken.short_milli * cost) / 1000);
      value = taken.cost_cents;
      movementCost = Math.round((value * 1000) / qty);
    }
    let entryId = null;
    if (value > 0) {
      const lines = kind === 'in'
        ? [{ account_code: INVENTORY, debit_cents: value, credit_cents: 0, description: item.name_ar },
           { account_code: refType === 'opening' ? OPENING_EQUITY : COGS, debit_cents: 0, credit_cents: value, description: item.name_ar }]
        : [{ account_code: COGS, debit_cents: value, credit_cents: 0, description: item.name_ar },
           { account_code: INVENTORY, debit_cents: 0, credit_cents: value, description: item.name_ar }];
      const entry = await postEntry(db, companyId, {
        date,
        memo: `${kind === 'in' ? 'إضافة' : 'صرف'} مخزون: ${item.name_ar} (${branch.name_ar})`,
        source: 'stock',
        lines,
      }, actor || 'system');
      entryId = entry.id;
    }
    const info = await db.prepare(`INSERT INTO stock_movements
      (company_id, item_id, branch_id, moved_on, kind, ref_type, ref_id, quantity_milli, unit_cost_cents, value_cents, journal_entry_id, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, itemId, branchId, date, kind, refType, null, qty, movementCost, value, entryId, String(input.note || '') || null, await nowIso());
    const movementId = Number(info.lastInsertRowid);
    // A stock movement moves money as well as goods: it posts an entry when it carries a value. The
    // audit trail is where an auditor asks who took the goods out, and a movement with no row there
    // was a gap between the ledger and the log that nothing else filled.
    await audit(db, companyId, 'stock_movement', movementId, kind === 'in' ? 'receive' : 'issue',
      actor || 'system', { item_id: itemId, branch_id: branchId, quantity_milli: qty, value_cents: value,
        journal_entry_id: entryId });
    if (kind === 'in' && method === 'fifo') {
      await addLayer(db, companyId, { item_id: itemId, branch_id: branchId, movement_id: movementId,
        moved_on: date, quantity_milli: qty, unit_cost_cents: movementCost });
    }
    // A movement changes what the shelf is worth, so the item's stored cost is refreshed here too:
    // it is a cache of the balance, and every writer keeps it current.
    await syncItemCost(db, companyId, itemId);
    return { id: movementId, journal_entry_id: entryId, value_cents: value, quantity_milli: qty,
      fifo: fifo ? { covered_milli: taken.covered_milli, short_milli: taken.short_milli } : null };
  });
}
