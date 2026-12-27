// What one unit of stock costs, read from the stock itself.
//
// `items.unit_cost_cents` is a cache of this figure. It used to be written only when a purchase
// invoice was posted, so a receipt written another way - a backfilled movement, an import, a
// stock-take - left it behind, and it then disagreed with the account it describes (company 11's
// SKU-001 stood at 238.46 against a balance worth 215.15 a unit). Every movement now refreshes that
// cache through `syncItemCost`, and the sale path reads the balance here rather than the cache, so a
// field that is somehow still stale cannot price a sale.
export async function balanceUnitCost(db, itemId) {
  const row = await db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS value_cents,
      COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS quantity_milli
    FROM v_stock_movements WHERE item_id = ?`).get(itemId);
  const qty = Number(row && row.quantity_milli) || 0;
  const value = Number(row && row.value_cents) || 0;
  // Nothing on the shelf: there is no average to take, so the caller falls back to the item's cost.
  if (qty <= 0) return null;
  const unit = Math.round((value * 1000) / qty);
  // Stock on the shelf that the books say is worth nothing - or worth less than half a piastre a
  // unit, which rounds to nothing - cannot price a unit. The cost is then the balance's own answer,
  // zero, and never the item's stored cost: taking that would withdraw value the balance does not
  // hold and leave the item at a negative value on the units still there. The receipt that recorded
  // no cost is the defect, and it is named in the log rather than priced by guesswork.
  if (value <= 0 || unit <= 0) {
    console.warn(`[stock-cost] item ${itemId}: ${qty / 1000} on hand worth ${(value / 100).toFixed(2)} - the balance cannot price a unit, costing at zero`);
    return 0;
  }
  return unit;
}

// The item's stored cost is a cache of the balance's cost, not a second opinion. Refresh it after
// every movement so the screens, the count sheet and the manufacturing path read the same figure a
// sale would, and so a movement written outside the purchase path cannot leave it behind.
export async function syncItemCost(db, companyId, itemId) {
  const unit = await balanceUnitCost(db, itemId);
  // A balance that cannot price a unit says nothing about the item, so the cache is left alone
  // rather than set to zero.
  if (unit == null || unit === 0) return null;
  await db.prepare('UPDATE items SET unit_cost_cents = ? WHERE company_id = ? AND id = ?').run(unit, companyId, itemId);
  return unit;
}
