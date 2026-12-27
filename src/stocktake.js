// Stock counts: what the books say, what somebody counted, and the entry that makes them agree.
// A count is a draft until it is posted, and posting it is one entry: the value of what is missing
// goes to the count-difference expense, the value of what is extra comes back out of it, and the
// inventory account moves by the difference. Nothing posts into a closed month.
import { setTenant, tx } from './db.js';
import { DomainError, ensurePeriodOpen, nowIso, postEntry, periodOf } from './ledger.js';
import { stockOnHand } from './inventory.js';
import { balanceUnitCost, syncItemCost } from './stock-cost.js';
import { costMethod, addLayer, takeFromLayers } from './fifo.js';
import { ACCOUNTS } from './accounts.js';

const fail = (code, ar, en) => new DomainError(code, ar, en);

export async function listCounts(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_stock_counts ORDER BY counted_on DESC, id DESC').all();
}

export async function countLines(db, companyId, countId) {
  await setTenant(db, companyId);
  return await db.prepare(`SELECT l.*, i.code AS item_code, i.name_ar, i.name_en
                           FROM v_stock_count_lines l JOIN v_items i ON i.id = l.item_id
                           WHERE l.count_id = ? ORDER BY i.code`).all(countId);
}

// A sheet is opened for one branch on one day: every item that has a balance there is on it, with
// the book quantity frozen at that moment, because the books keep moving while the count happens.
export async function openCount(db, companyId, { code, branch_id, counted_on }, actor = 'owner') {
  await setTenant(db, companyId);
  const c = String(code || '').trim();
  if (!c) throw fail('count_code_required', 'كود محضر الجرد مطلوب', 'A count code is required');
  const on = String(counted_on || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw fail('count_date_required', 'تاريخ الجرد مطلوب', 'The count date is required');
  const branch = await db.prepare('SELECT id FROM branches WHERE company_id = ? AND id = ?').get(companyId, branch_id);
  if (!branch) throw fail('count_branch_missing', 'الفرع مش موجود', 'That branch is not here');
  const dup = await db.prepare('SELECT 1 AS x FROM v_stock_counts WHERE code = ?').get(c);
  if (dup) throw fail('count_code_taken', 'الكود مستخدم لمحضر تاني', 'That code is already used');

  const onHand = await stockOnHand(db, companyId, { branchId: branch_id });
  const withStock = onHand.filter((r) => Number(r.quantity_milli) !== 0);
  if (!withStock.length) throw fail('count_nothing_to_count', 'مفيش أصناف ليها رصيد في الفرع ده', 'No item has a balance in that branch');
  const ts = await nowIso();
  const id = await tx(db, async () => {
    const info = await db.prepare(`INSERT INTO stock_counts (company_id, code, branch_id, counted_on, status, created_at)
                                   VALUES (?, ?, ?, ?, 'draft', ?)`)
      .run(companyId, c, branch_id, on, ts);
    const cid = Number(info.lastInsertRowid);
    for (const row of withStock) {
      // The sheet's cost is the balance's own cost, the same figure a sale takes, so a difference a
      // count finds is worth what the stock is worth. The item's stored cost is written only by the
      // purchase path and can stand older than the shelf.
      const fromBalance = await balanceUnitCost(db, row.item_id);
      const item = fromBalance == null ? await db.prepare('SELECT unit_cost_cents FROM v_items WHERE id = ?').get(row.item_id) : null;
      const unitCost = fromBalance == null ? (Number(item && item.unit_cost_cents) || 0) : fromBalance;
      await db.prepare(`INSERT INTO stock_count_lines (company_id, count_id, item_id, book_milli, counted_milli, unit_cost_cents)
                        VALUES (?, ?, ?, ?, NULL, ?)`)
        .run(companyId, cid, row.item_id, Number(row.quantity_milli), unitCost);
    }
    return cid;
  });
  return { id, code: c, lines: withStock.length };
}

// What was counted. A line that was never counted stays NULL and is not a difference: silence is
// not zero, and a count that treats it as zero writes off stock nobody looked at.
export async function setCounted(db, companyId, countId, itemId, countedMilli) {
  await setTenant(db, companyId);
  const count = await db.prepare('SELECT * FROM v_stock_counts WHERE id = ?').get(countId);
  if (!count) throw fail('count_not_found', 'محضر الجرد مش موجود', 'That count is not here');
  if (count.status === 'posted') throw fail('count_already_posted', 'المحضر مرحّل ومش بيتعدل', 'That count is already posted');
  const line = await db.prepare('SELECT id FROM v_stock_count_lines WHERE count_id = ? AND item_id = ?').get(countId, itemId);
  if (!line) throw fail('count_line_missing', 'الصنف مش في المحضر', 'That item is not on this count');
  const value = countedMilli === null || countedMilli === '' ? null : Math.round(Number(countedMilli));
  if (value !== null && !Number.isFinite(value)) throw fail('count_bad_quantity', 'الكمية غير صحيحة', 'That quantity is not a number');
  await db.prepare('UPDATE stock_count_lines SET counted_milli = ? WHERE id = ?').run(value, line.id);
  return { count_id: countId, item_id: itemId, counted_milli: value };
}

const diffMilli = (l) => (l.counted_milli === null || l.counted_milli === undefined ? 0 : Number(l.counted_milli) - Number(l.book_milli));

export async function countSummary(db, companyId, countId) {
  const lines = await countLines(db, companyId, countId);
  const counted = lines.filter((l) => l.counted_milli !== null && l.counted_milli !== undefined);
  const differences = counted.filter((l) => diffMilli(l) !== 0);
  const valueCents = differences.reduce((s, l) => s + Math.round((diffMilli(l) * Number(l.unit_cost_cents)) / 1000), 0);
  return { lines: lines.length, counted: counted.length, differences: differences.length, value_cents: valueCents };
}

// Posting: the difference is valued at each line's own unit cost, one entry for the whole sheet.
// A sheet with nothing counted, or with nothing different, posts nothing and says why.
//
// The entry is the accounting, and the stock ledger has to move with it. Posting used to write the
// entry and stop there: the count said eight units while the stock ledger still said fifteen, the
// next count found a phantom difference, and the inventory subledger stopped agreeing with the
// account it feeds. Each difference now writes its own movement, pointing at this entry instead of
// posting a second one.
export async function postCount(db, companyId, countId, actor = 'owner') {
  await setTenant(db, companyId);
  const count = await db.prepare('SELECT * FROM v_stock_counts WHERE id = ?').get(countId);
  if (!count) throw fail('count_not_found', 'محضر الجرد مش موجود', 'That count is not here');
  if (count.status === 'posted') throw fail('count_already_posted', 'المحضر مرحّل بالفعل', 'That count is already posted');
  const period = await periodOf(count.counted_on);
  await ensurePeriodOpen(db, companyId, period);
  const lines = await countLines(db, companyId, countId);
  const counted = lines.filter((l) => l.counted_milli !== null && l.counted_milli !== undefined);
  if (!counted.length) throw fail('count_nothing_counted', 'مفيش صنف اتعدّ، فمفيش حاجة تترحّل', 'Nothing was counted, so there is nothing to post');
  const differences = counted.filter((l) => diffMilli(l) !== 0);
  if (!differences.length) throw fail('count_no_difference', 'الجرد مطابق للدفاتر، مفيش قيد', 'The count matches the books, so there is no entry');

  const branchId = Number(count.branch_id);
  const method = await costMethod(db, companyId);
  const ts = await nowIso();
  return await tx(db, async () => {
    // The status change is the claim, and it happens before anything is written to the books. A read
    // decides nothing: two requests both read 'draft' and both posted, and the count sheet showed one
    // document pointing at one entry while the books held two - stock and the count-difference
    // expense both doubled. The same shape as src/manufacturing.js, on purpose.
    const claim = await db.prepare("UPDATE stock_counts SET status = 'posted', posted_at = ? WHERE id = ? AND status <> 'posted'")
      .run(ts, countId);
    if (!claim.changes) throw fail('count_already_posted', 'المحضر مرحّل بالفعل', 'That count is already posted');
    // What each difference is worth, before anything is written. Under FIFO a shortage eats layers
    // like any other issue, so its value is what those layers cost rather than the figure frozen on
    // the sheet; units with no layer behind them are valued at the sheet's own cost, the same way an
    // issue is when a company switched to FIFO with stock already on hand.
    // The keys below are the ones the layer engine asks for. They were once the sheet's own column
    // names, so every shortage read as "no layers for this item": the count wrote stock off and left
    // the layers holding it, and the subledger stopped agreeing with the inventory account by exactly
    // the shortage. The guard in fifo.layers() now refuses that shape instead of costing it at zero.
    const costed = [];
    for (const l of differences) {
      const delta = diffMilli(l);
      const qty = Math.abs(delta);
      const sheetCost = Math.max(0, Math.round(Number(l.unit_cost_cents) || 0));
      let value = Math.round((qty * sheetCost) / 1000);
      if (method === 'fifo' && delta < 0 && qty) {
        const taken = await takeFromLayers(db, companyId, {
          itemId: Number(l.item_id), branchId, quantity_milli: qty, allowShort: true,
        });
        value = Number(taken.cost_cents) + Math.round((Number(taken.short_milli) * sheetCost) / 1000);
      }
      // The movement's value is the figure the entry moves, to the piastre; the unit cost is carried
      // for the record, derived from it, so the two can never round apart.
      costed.push({ line: l, delta, qty, value, cost: qty > 0 ? Math.round((value * 1000) / qty) : sheetCost });
    }
    // A shortage takes value out of inventory and puts it in the difference expense; a surplus does
    // the opposite. One net figure keeps the entry to two lines, and the sheet keeps the detail.
    let valueCents = 0;
    for (const c of costed) valueCents += c.delta > 0 ? c.value : -c.value;
    const entry = await postEntry(db, companyId, {
      date: count.counted_on,
      memo: `تسوية جرد ${count.code}`,
      source: 'stock_count',
      source_id: countId,
      lines: valueCents >= 0
        ? [
          { account_code: ACCOUNTS.inventory, debit_cents: valueCents, description: `زيادة جرد ${count.code}` },
          { account_code: ACCOUNTS.stockAdjustment, credit_cents: valueCents, description: `فروق جرد ${count.code}` },
        ]
        : [
          { account_code: ACCOUNTS.stockAdjustment, debit_cents: -valueCents, description: `فروق جرد ${count.code}` },
          { account_code: ACCOUNTS.inventory, credit_cents: -valueCents, description: `عجز جرد ${count.code}` },
        ],
    }, actor);
    for (const c of costed) {
      const kind = c.delta > 0 ? 'in' : 'out';
      const info = await db.prepare(`INSERT INTO stock_movements
        (company_id, item_id, branch_id, moved_on, kind, ref_type, ref_id, quantity_milli, unit_cost_cents, value_cents, journal_entry_id, note, created_at)
        VALUES (?, ?, ?, ?, ?, 'adjustment', ?, ?, ?, ?, ?, ?, ?)`)
        .run(companyId, Number(c.line.item_id), branchId, String(count.counted_on).slice(0, 10), kind, countId,
          c.qty, c.cost, c.value, entry.id, `جرد ${count.code}`, ts);
      if (method === 'fifo' && kind === 'in') {
        await addLayer(db, companyId, {
          item_id: Number(c.line.item_id), branch_id: branchId, movement_id: Number(info.lastInsertRowid),
          moved_on: String(count.counted_on).slice(0, 10), quantity_milli: c.qty, unit_cost_cents: c.cost,
        });
      }
      // The count moved stock, so the item's stored cost follows the balance like it does after any
      // other movement.
      await syncItemCost(db, companyId, Number(c.line.item_id));
    }
    await db.prepare('UPDATE stock_counts SET journal_entry_id = ? WHERE id = ?').run(entry.id, countId);
    return { count_id: countId, entry_no: entry.entry_no, entry_id: entry.id, value_cents: valueCents, differences: differences.length };
  });
}
