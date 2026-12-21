-- The message was wrong, not the fence. qayd_line_immutable() refuses every journal line, draft or
-- posted - and it said "posted journal lines cannot be changed or deleted", so the person who hit it
-- (and whoever reads the log a month later) was told the rule was about posted lines when it is about
-- all of them. The trigger keeps exactly the behaviour it had; only the sentence changes.
--
-- This is a replacement, so it cannot be proved by a name: the function is there before and after. The
-- runner compares the body in the database with the body below (comments, whitespace and case ignored)
-- and records the migration as applied when they match - which is what lets the owner run it first and
-- the deploy land afterwards, instead of the boot stopping on a migration it cannot perform.
CREATE OR REPLACE FUNCTION public.qayd_line_immutable() RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'UPDATE'
     AND current_setting('qayd.line_backfill', true) = 'on'
     AND OLD.fixed_asset_id IS NULL AND NEW.fixed_asset_id IS NOT NULL
     AND NEW.id = OLD.id AND NEW.company_id = OLD.company_id AND NEW.entry_id = OLD.entry_id
     AND NEW.line_no = OLD.line_no AND NEW.account_code = OLD.account_code
     AND NEW.debit_cents = OLD.debit_cents AND NEW.credit_cents = OLD.credit_cents
     AND NEW.description IS NOT DISTINCT FROM OLD.description
     AND NEW.cost_center IS NOT DISTINCT FROM OLD.cost_center
     AND NEW.partner_id IS NOT DISTINCT FROM OLD.partner_id
     AND NEW.tax_code_id IS NOT DISTINCT FROM OLD.tax_code_id THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'IMMUTABLE: journal lines cannot be changed or deleted';
END $function$;
