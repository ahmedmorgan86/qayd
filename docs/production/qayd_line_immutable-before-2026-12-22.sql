-- Production definition of public.qayd_line_immutable(), read from the Qayd production database
-- (Neon project curly-dawn-89139670, branch production, database neondb) at 2026-12-22 01:36 EET,
-- BEFORE replacing its message. Rollback: run exactly this statement in the SQL editor.
--
-- Captured with: SELECT pg_get_functiondef('qayd_line_immutable'::regproc);
CREATE OR REPLACE FUNCTION public.qayd_line_immutable() RETURNS trigger LANGUAGE plpgsql AS $function$ BEGIN IF TG_OP = 'UPDATE' AND current_setting('qayd.line_backfill', true) = 'on' AND OLD.fixed_asset_id IS NULL AND NEW.fixed_asset_id IS NOT NULL AND NEW.id = OLD.id AND NEW.company_id = OLD.company_id AND NEW.entry_id = OLD.entry_id AND NEW.line_no = OLD.line_no AND NEW.account_code = OLD.account_code AND NEW.debit_cents = OLD.debit_cents AND NEW.credit_cents = OLD.credit_cents AND NEW.description IS NOT DISTINCT FROM OLD.description AND NEW.cost_center IS NOT DISTINCT FROM OLD.cost_center AND NEW.partner_id IS NOT DISTINCT FROM OLD.partner_id AND NEW.tax_code_id IS NOT DISTINCT FROM OLD.tax_code_id THEN RETURN NEW; END IF; RAISE EXCEPTION 'IMMUTABLE: posted journal lines cannot be changed or deleted'; END $function$
