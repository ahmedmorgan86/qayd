-- A Postgres view keeps the columns it was born with. v_approval_rules was made when the table had
-- three columns, so the min_discount_percent added in 033 was invisible through it: the rule screen
-- would show an empty column and a rule saved with a discount would lose it. Remaking the view is
-- the whole fix, and the live health check named it before the deploy did.
CREATE OR REPLACE VIEW v_approval_rules WITH (security_invoker = true) AS SELECT * FROM approval_rules;
