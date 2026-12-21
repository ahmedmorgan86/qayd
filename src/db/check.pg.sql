-- Proves the PostgreSQL build keeps the promises, against a real server.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f src/db/check.pg.sql
-- Every case either passes silently or raises and stops the script, so an exit
-- code of 0 means all of them held.
--
-- It rolls back, so the rows it makes are gone afterwards. The identity sequences it
-- consumed are not: they are not transactional. That is fine on a real database (ids are
-- never reused) and it is why this runs after the test suite, not before it.
BEGIN;

-- The application connects as a plain role, never as the owner or a superuser:
-- a superuser bypasses row level security, so testing as one would prove nothing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qayd_app') THEN
    CREATE ROLE qayd_app NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO qayd_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qayd_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qayd_app;
SET ROLE qayd_app;

DO $$
DECLARE
  n int;
  cid bigint;
  eid bigint;
  did bigint;
  saw boolean := false;
BEGIN
  -- 1. No tenant declared: fail closed, nothing visible and nothing writable.
  EXECUTE 'RESET qayd.company_id';
  SELECT count(*) INTO n FROM accounts;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: % accounts visible with no tenant set', n; END IF;

  BEGIN
    INSERT INTO accounts (company_id, code, name_ar, name_en, type, normal_side)
      VALUES (1, '9999', 'x', 'x', 'asset', 'debit');
    RAISE EXCEPTION 'FAIL: insert accepted with no tenant set';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Two companies, each in its own tenant context.
  INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
    VALUES ('أ', 'A', '100000001', '4669', now()) RETURNING id INTO cid;
  PERFORM set_config('qayd.company_id', cid::text, true);
  INSERT INTO accounts (company_id, code, name_ar, name_en, type, normal_side)
    VALUES (cid, '1000', 'أصول', 'Assets', 'asset', 'debit');

  INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
    VALUES ('ب', 'B', '100000002', '4669', now()) RETURNING id INTO cid;

  -- 2. Isolation: company B cannot see company A's account, and cannot write into A.
  PERFORM set_config('qayd.company_id', cid::text, true);
  SELECT count(*) INTO n FROM accounts;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: tenant B sees % rows of tenant A', n; END IF;

  BEGIN
    INSERT INTO accounts (company_id, code, name_ar, name_en, type, normal_side)
      VALUES (cid - 1, '1001', 'x', 'x', 'asset', 'debit');
    RAISE EXCEPTION 'FAIL: tenant B wrote a row into tenant A';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- 3. A posted entry must balance; the deferred constraint catches it at commit time.
  PERFORM set_config('qayd.company_id', (cid - 1)::text, true);
  -- Written the way the product writes one: as a draft, with its lines, then closed. A posted entry
  -- takes no new lines, so the lines have to arrive before the flip.
  INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, status, created_at, posted_at)
    VALUES (cid - 1, 1, 2026, '2026-12-01', '2026-12', 'draft', now(), now()) RETURNING id INTO eid;
  INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents)
    VALUES (cid - 1, eid, 1, '1000', 10000, 0), (cid - 1, eid, 2, '1000', 0, 9000);
  UPDATE journal_entries SET status = 'posted' WHERE id = eid;
  BEGIN
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'FAIL: an unbalanced entry was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;   -- the constraint's own message is expected
  END;

  -- 4. Immutability: a posted entry cannot be changed or deleted.
  BEGIN
    UPDATE journal_entries SET memo = 'tampered' WHERE id = eid;
    RAISE EXCEPTION 'FAIL: a posted entry was updated';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM journal_entries WHERE id = eid;
    RAISE EXCEPTION 'FAIL: a posted entry was deleted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;

  -- 5. An issued document is frozen once it leaves draft.
  INSERT INTO partners (company_id, kind, name_ar, name_en)
    VALUES (cid - 1, 'customer', 'عميل', 'Customer') RETURNING id INTO did;
  INSERT INTO documents (company_id, doc_type, doc_no, year, seq, issue_datetime, partner_id,
                         total_cents, status, created_at)
    VALUES (cid - 1, 'invoice', 'INV-2026-0001', 2026, 1, '2026-12-01T09:00:00Z', did,
            100000, 'issued', now());
  BEGIN
    UPDATE documents SET total_cents = 1 WHERE doc_no = 'INV-2026-0001';
    RAISE EXCEPTION 'FAIL: an issued document total was changed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  END;

  RAISE NOTICE 'all database-level checks held';
END $$;

ROLLBACK;
