-- The payment form has carried a token since c3b881c and the INSERT names it, but the column was
-- added only to src/db/schema.pg.sql. That file is sent as one multi-statement query, so a single
-- failing statement anywhere in it rolls the whole thing back and a database that already has
-- payments never gains a column added to it. Production answered every payment with
-- 500 'column "token" of relation "payments" does not exist' from 14:33Z, and /api/health knew:
-- it reported columns_missing: ["payments.token"], blocking: work.
--
-- This file is the mechanism that works: numbered, run once, in its own transaction, before the
-- column check. The column and the index land together, so the app can never see one without the
-- other. The index is partial so rows written before the column existed, and the paths that carry
-- no token at all, never collide with each other.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS token text;
CREATE UNIQUE INDEX IF NOT EXISTS ux_payments_token ON payments (company_id, token) WHERE token IS NOT NULL;
