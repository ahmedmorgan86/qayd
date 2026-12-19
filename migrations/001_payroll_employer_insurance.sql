-- payroll_runs was created before employer_insurance_cents existed, and CREATE TABLE IF NOT EXISTS
-- never adds a column to a table that is already there. Production answered every payroll run with
-- 'column "employer_insurance_cents" of relation "payroll_runs" does not exist' and the screen only
-- said "تعذر ترحيل المرتب".
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS employer_insurance_cents INTEGER NOT NULL DEFAULT 0;
