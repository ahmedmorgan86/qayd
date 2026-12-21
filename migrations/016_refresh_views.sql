-- A view made with SELECT * froze its column list when it was created. Migration 015 added
-- journal_lines.fixed_asset_id, the table gained the column, and v_journal_lines did not: production
-- answered /api/health with `views_stale: ["v_journal_lines is missing journal_lines.fixed_asset_id"]`
-- and closed writing for everyone (blocking: work) while the books themselves were fine.
--
-- The views are recreated here from the same list the schema uses, with the same options, so each one
-- is `SELECT *` over its table again and picks up the columns the table has now. Nothing else about a
-- view changes: same name, same security_invoker, and the columns it already had stay in the same
-- order with the new one at the end.
--
-- This is the migration every later column needs too, so it is written as a loop rather than a list
-- of statements: adding a column to a table whose view is not in this list is the same defect again.
-- test/views-current.test.js fails when a view and its table disagree, so the next one is caught
-- before a deploy rather than by /api/health on a live installation.
-- One statement is written out rather than left to the loop: the migration runner decides whether a
-- refused migration is already applied by looking for the objects its text creates, and a loop that
-- builds names with format() creates nothing it can see. v_journal_lines is the view this migration
-- exists for, so it is the one named here.
CREATE OR REPLACE VIEW v_journal_lines WITH (security_invoker = true) AS SELECT * FROM journal_lines;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounts',
                           'tax_codes',
                           'partners',
                           'items',
                           'number_sequences',
                           'periods',
                           'journal_entries',
                           'journal_lines',
                           'documents',
                           'document_lines',
                           'eta_submissions',
                           'audit_log',
                           'company_settings',
                           'cost_centers',
                           'eta_notifications',
                           'notifications',
                           'wa_messages',
                           'wa_optins',
                           'wa_sessions',
                           'cash_shifts',
                           'payment_claims',
                           'recurring_entries',
                           'recurring_lines',
                           'bank_accounts',
                           'bank_reconciliations',
                           'stock_counts',
                           'stock_count_lines',
                           'fixed_assets',
                           'depreciation_runs',
                           'approval_rules',
                           'approval_requests',
                           'currencies',
                           'fx_rates',
                           'projects',
                           'bom_lines',
                           'production_orders',
                           'stock_layers',
                           'notification_prefs',
                           'bank_recon_items',
                           'eta_callbacks']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE c.relname = 'v_' || t AND c.relkind = 'v' AND n.nspname = 'public')
       AND EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE c.relname = t AND c.relkind = 'r' AND n.nspname = 'public') THEN
      EXECUTE format('CREATE OR REPLACE VIEW v_%I WITH (security_invoker = true) AS SELECT * FROM %I', t, t);
    END IF;
  END LOOP;
END $$;
