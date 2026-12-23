-- An approval rule could only watch an amount, so a company could set "invoices over 1,000 need the
-- manager" and a 40% discount on a 900 invoice went through untouched. The discount is the other
-- half of what a control watches: it is the number a salesperson can move without changing the
-- total, and the one that costs the margin.
--
-- Zero means "no discount rule here", which is every existing row: nothing changes for a company
-- that never sets one.
ALTER TABLE approval_rules ADD COLUMN IF NOT EXISTS min_discount_percent INTEGER NOT NULL DEFAULT 0;
GRANT SELECT, INSERT, UPDATE, DELETE ON approval_rules TO qayd_app;
