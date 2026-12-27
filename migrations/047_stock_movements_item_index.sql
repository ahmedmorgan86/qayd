-- The cost of a unit is read from the movements of one item (src/stock-cost.js), and every sale and
-- every count now reads it. Without this index that read walks the company's whole movement history.
CREATE INDEX IF NOT EXISTS ix_stock_movements_item ON stock_movements (company_id, item_id);
