// What one unit of stock costs, read from the stock itself.
//
// `items.unit_cost_cents` is a running average that the purchase-invoice path writes and nothing
// else does: a receipt written another way - a backfilled movement, an import, a stock-take - leaves
// it behind, and it then disagrees with the account it is supposed to describe (company 11's SKU-001
// stood at 238.46 against a balance worth 215.15 a unit). A sale or a count that reads that field
// moves the wrong amount of money into cost of sales or into a stock adjustment, so both read the
// balance here instead: what the stock is worth, divided by how much of it there is.
export async function balanceUnitCost(db, companyId, itemId) {
  const row = await db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN kind = 'in' THEN value_cents ELSE -value_cents END), 0) AS value_cents,
      COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS quantity_milli
    FROM v_stock_movements WHERE item_id = ?`).get(itemId);
  const qty = Number(row && row.quantity_milli) || 0;
  const value = Number(row && row.value_cents) || 0;
  // No stock, no average: the caller falls back to the item's own cost, which is all there is to go on.
  if (qty <= 0) return null;
  return Math.round((value * 1000) / qty);
}
