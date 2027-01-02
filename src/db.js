// Storage. One data layer, two drivers: SQLite for the local demo, PostgreSQL for
// the service. Both are async so the same call sites work on either.
//
// Isolation model:
//   SQLite  - every business table carries company_id, reads go through v_* views
//             filtered by the tenant row, and triggers refuse a write outside it.
//   Postgres- the same tables with row level security ENABLED and FORCED, policies
//             comparing company_id to the tenant the connection declared.
// Application code never filters by company; the database does.
//
// The tenant lives on the connection, not in a module variable: withConnection()
// checks out one client for the whole request, so two requests cannot swap tenants
// under each other. That is why the driver is async.
import { DatabaseSync } from 'node:sqlite';
import { ACCOUNTS, SYSTEM_ACCOUNTS, SYSTEM_NOTE, sideFor } from './accounts.js';
import { HANDS_CHART } from './chart-hands.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const als = new AsyncLocalStorage();
// The person a request acts as, for the one table that has to be read before a company is
// chosen: memberships, where the sign-in asks which companies this person belongs to. It is set
// by the function that needs it, on the connection it is about to use, inside the same
// transaction - never inherited from a previous request, because a pooled connection would
// carry it to the next one.
export async function setActor(db, userId) {
  const id = userId == null || userId === '' ? null : Number(userId);
  if (db.driver !== 'postgres' || !Number.isSafeInteger(id) || id <= 0) return;
  const store = als.getStore();
  const local = !!(store && store.client);
  // Same rule as the tenant: inside a request the actor is set for that transaction only. A test
  // or a script that drives the code directly has no transaction to scope it to, and runs on the
  // one dedicated connection (QAYD_SINGLE_CLIENT), so there it is session level on that connection.
  // Without the dedicated connection this still refuses: a setting that would not apply is worse
  // than an error, because the next statement would run as the previous actor.
  if (!local && !process.env.QAYD_SINGLE_CLIENT) {
    throw new Error('setActor outside withConnection(): the setting would not apply');
  }
  await db.client().query('SELECT set_config($1, $2, $3)', ['qayd.user_id', String(id), local]);
}


export const TENANT_TABLES = [
  'accounts', 'tax_codes', 'partners', 'items', 'number_sequences', 'periods',
  'journal_entries', 'journal_lines', 'documents', 'document_lines',
  'eta_submissions', 'audit_log', 'company_settings', 'cost_centers', 'eta_notifications',
  'notifications', 'notification_prefs', 'units', 'branches', 'stock_movements', 'payments',
  'payment_tokens', 'employees', 'payroll_runs', 'payroll_lines', 'invitations', 'recurring_entries', 'recurring_lines',
  'bank_accounts', 'bank_reconciliations', 'bank_recon_items', 'stock_counts', 'stock_count_lines',
  'refunds',
  'fixed_assets', 'depreciation_runs', 'approval_rules', 'approval_requests',
  'currencies', 'fx_rates', 'projects', 'bom_lines', 'production_orders', 'stock_layers',
  'purchase_orders', 'purchase_order_lines', 'goods_receipts', 'goods_receipt_lines', 'supplier_bill_links',
  'depreciation_line_answers',
  // A callback token names a company to the authority, which holds no session with us. The row
  // is tenant-scoped like every other one; the one lookup that crosses tenants is the SQL
  // function companyByCallbackToken calls on Postgres, and it returns the id alone.
  'eta_callbacks',
  // WhatsApp: the queue of what will be sent, the record of who agreed to be messaged, and the
  // session a company sends from. One session per company, so one company's phone is never used
  // to send another company's invoice.
  'wa_messages', 'wa_optins', 'wa_sessions', 'jobs',
  // A key is one company's, and the only read that crosses tenants is the hash lookup on Postgres.
  'api_keys',
  // A trial belongs to one company and is read by that company's own scope.
  'trials',
  // The cash drawer: one open shift at a time, and its counted total at the close.
  'cash_shifts',
  // A subscription paid by transfer: the claim a company files, and the owner's decision on it.
  'payment_claims',
  // A membership is read before a company is chosen - the sign-in has to find which companies a
  // person belongs to - so on Postgres its policy allows the row by person as well as by company,
  // and writes stay inside the active company. Here the tenant triggers are the same as the rest:
  // a write for another company is refused.
  'memberships',
];

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS companies (
  id            INTEGER PRIMARY KEY,
  name_ar       TEXT NOT NULL,
  name_en       TEXT NOT NULL,
  rin           TEXT NOT NULL,
  activity_code TEXT NOT NULL,
  branch_id     TEXT NOT NULL DEFAULT '0',
  country       TEXT NOT NULL DEFAULT 'EG',
  governate     TEXT,
  region_city   TEXT,
  street        TEXT,
  building_number TEXT,
  postal_code   TEXT,
  phone         TEXT,
  currency      TEXT NOT NULL DEFAULT 'EGP',
  created_at    TEXT NOT NULL,
  archived_at   TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_platform_owner INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memberships (
  user_id INTEGER NOT NULL REFERENCES users(id),
  company_id INTEGER NOT NULL REFERENCES companies(id),
  role TEXT NOT NULL CHECK (role IN ('owner','manager','accountant','cashier','storekeeper','viewer')),
  perms TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, company_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

-- Failed sign-ins, per email. A record and not a counter in memory: a restart must not hand
-- an attacker a fresh five tries. Global, like users: it is about the door, not a company.
-- A second factor per person, kept outside the company boundary: it protects the door, not the books.
-- The short life between a correct password and a correct code. A row here is not a session: it can
-- only be spent once, it expires in minutes, and until the code is right it opens nothing.
CREATE TABLE IF NOT EXISTS pending_2fa (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  ip         TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Recovery codes: eight one-time strings, stored as hashes, each usable once. A lost phone must not
-- mean a locked owner, and a code that has been used must not work again.
CREATE TABLE IF NOT EXISTS user_recovery_codes (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  code_hash  TEXT PRIMARY KEY,
  used_at    TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_totp (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id),
  secret       TEXT NOT NULL,
  confirmed_at TEXT,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  email        TEXT PRIMARY KEY,
  count        INTEGER NOT NULL,
  first_at     TEXT NOT NULL,
  locked_until TEXT
);

CREATE TABLE IF NOT EXISTS app_state (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_ctx (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  company_id INTEGER
);

INSERT OR IGNORE INTO tenant_ctx (id, company_id) VALUES (1, NULL);

-- Backup history. Installation-wide, not per company: one file holds every company's
-- books, so the record of the runs belongs above the tenant line.
CREATE TABLE IF NOT EXISTS alerts (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  kind      TEXT NOT NULL,
  reason    TEXT NOT NULL,
  sent_at   TEXT NOT NULL,
  delivered INTEGER NOT NULL,
  code      TEXT
);
CREATE TABLE IF NOT EXISTS backup_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  kind        TEXT NOT NULL,
  status      TEXT NOT NULL,
  file        TEXT,
  bytes       INTEGER,
  sha256      TEXT,
  engine      TEXT,
  rows        INTEGER,
  error       TEXT
);
CREATE TABLE IF NOT EXISTS backup_blobs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id     INTEGER NOT NULL,
  name       TEXT NOT NULL,
  sha256     TEXT NOT NULL,
  bytes      INTEGER NOT NULL,
  body       BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_backup_blobs_run ON backup_blobs (run_id);

-- Background delivery: a long operation answers with a request id, and the worker does the work.
-- request_id is unique, which is the idempotency: a retry cannot create a second job.
CREATE TABLE IF NOT EXISTS jobs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id   TEXT NOT NULL UNIQUE,
  company_id   INTEGER NOT NULL,
  kind         TEXT NOT NULL,
  payload      TEXT,
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  result       TEXT,
  error        TEXT,
  created_at   TEXT NOT NULL,
  started_at   TEXT,
  finished_at  TEXT
);
CREATE INDEX IF NOT EXISTS ix_jobs_queue ON jobs (status, id);
CREATE INDEX IF NOT EXISTS ix_jobs_company ON jobs (company_id, created_at);

-- A scoped API key: one company, the powers the owner wrote down, and a hash instead of a secret.
CREATE TABLE IF NOT EXISTS api_keys (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id   INTEGER NOT NULL,
  name         TEXT NOT NULL,
  prefix       TEXT NOT NULL,
  hash         TEXT NOT NULL UNIQUE,
  scopes       TEXT NOT NULL,
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS ix_api_keys_company ON api_keys (company_id, created_at);

-- The trial as a row of dates: it began on a day and it ends on a day.
CREATE TABLE IF NOT EXISTS trials (
  company_id INTEGER PRIMARY KEY,
  starts_at  TEXT NOT NULL,
  ends_at    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS company_settings (
  company_id INTEGER NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT,
  PRIMARY KEY (company_id, key)
);

CREATE TABLE IF NOT EXISTS accounts (
  id          INTEGER PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  code        TEXT NOT NULL,
  name_ar     TEXT NOT NULL,
  name_en     TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense')),
  parent_code TEXT,
  postable    INTEGER NOT NULL DEFAULT 1,
  normal_side TEXT NOT NULL CHECK (normal_side IN ('debit','credit')),
  active      INTEGER NOT NULL DEFAULT 1,
  notes       TEXT,
  UNIQUE (company_id, code),
  UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS tax_codes (
  id          INTEGER PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  code        TEXT NOT NULL,
  eta_type    TEXT NOT NULL,
  eta_subtype TEXT,
  name_ar     TEXT NOT NULL,
  name_en     TEXT NOT NULL,
  rate_bp     INTEGER NOT NULL,
  creditable  INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL DEFAULT '2026-01-01',
  UNIQUE (company_id, code),
  UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS partners (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('customer','supplier')),
  name_ar      TEXT NOT NULL,
  name_en      TEXT NOT NULL,
  rin          TEXT,
  activity_code TEXT,
  country      TEXT NOT NULL DEFAULT 'EG',
  governate    TEXT,
  region_city  TEXT,
  street       TEXT,
  building_number TEXT,
  phone        TEXT,
  code         TEXT,
  account_code TEXT,
  opening_cents INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1,
  UNIQUE (company_id, id)
);

CREATE TABLE IF NOT EXISTS items (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  code         TEXT NOT NULL,
  egs_code     TEXT,
  item_type    TEXT NOT NULL DEFAULT 'EGS' CHECK (item_type IN ('EGS','GS1')),
  name_ar      TEXT NOT NULL,
  name_en      TEXT NOT NULL,
  unit         TEXT NOT NULL DEFAULT 'EA',
  tax_code_id  INTEGER NOT NULL,
  account_code TEXT NOT NULL DEFAULT '410108',
  unit_price_cents INTEGER NOT NULL DEFAULT 0,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  track_stock INTEGER NOT NULL DEFAULT 1,
  UNIQUE (company_id, code),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, tax_code_id) REFERENCES tax_codes (company_id, id)
);

-- Units of measure per company. The code on an item is one of these.
CREATE TABLE IF NOT EXISTS units (
  id        INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL,
  code      TEXT NOT NULL,
  name_ar   TEXT NOT NULL,
  name_en   TEXT NOT NULL,
  UNIQUE (company_id, code)
);

-- Branches. Stock is kept per branch, and a document belongs to the branch that issued it.
CREATE TABLE IF NOT EXISTS branches (
  id         INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL,
  code       TEXT NOT NULL,
  name_ar    TEXT NOT NULL,
  name_en    TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (company_id, code),
  UNIQUE (company_id, id)
);

-- Every change to stock is a movement. Quantity is always positive; the direction is in
-- kind, so a report is a signed sum and never a guess. Value is the movement's cost.
CREATE TABLE IF NOT EXISTS stock_movements (
  id              INTEGER PRIMARY KEY,
  company_id      INTEGER NOT NULL,
  item_id         INTEGER NOT NULL,
  branch_id       INTEGER NOT NULL,
  moved_on        TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('in','out')),
  ref_type        TEXT NOT NULL,
  ref_id          INTEGER,
  quantity_milli  INTEGER NOT NULL CHECK (quantity_milli > 0),
  unit_cost_cents INTEGER NOT NULL DEFAULT 0,
  value_cents     INTEGER NOT NULL DEFAULT 0,
  journal_entry_id INTEGER,
  note            TEXT,
  created_at      TEXT NOT NULL,
  FOREIGN KEY (company_id, item_id) REFERENCES items (company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branches (company_id, id)
);
CREATE INDEX IF NOT EXISTS ix_stock_movements_item ON stock_movements (company_id, item_id);

-- Money received against a document. A payment is its own record and its own entry: the
-- invoice says what was sold, the payment says what was collected and where it went.
CREATE TABLE IF NOT EXISTS payment_tokens (
  company_id INTEGER NOT NULL,
  token      TEXT NOT NULL,
  payment_id INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, token)
);

-- A depreciation line that belongs to no asset, and the answer the accountant gave: either it was
-- linked to its asset (a column on the line, not a row here) or it was excluded with a reason, so it
-- stops asking the same question every month.
CREATE TABLE IF NOT EXISTS depreciation_line_answers (
  company_id  INTEGER NOT NULL,
  line_id     INTEGER NOT NULL,
  kind        TEXT    NOT NULL,
  asset_id    INTEGER,
  reason      TEXT,
  answered_by TEXT    NOT NULL,
  answered_at TEXT    NOT NULL,
  PRIMARY KEY (company_id, line_id)
);

CREATE TABLE IF NOT EXISTS payments (
  id               INTEGER PRIMARY KEY,
  company_id       INTEGER NOT NULL,
  document_id      INTEGER NOT NULL,
  -- The branch the money came into. A document carries its branch; a payment that did not copy it
  -- made a per-branch cash report wrong by counting every collection everywhere.
  branch_id        INTEGER,
  paid_on          TEXT NOT NULL,
  method           TEXT NOT NULL CHECK (method IN ('cash','card','bank','wallet')),
  account_code     TEXT NOT NULL,
  amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
  journal_entry_id INTEGER,
  note             TEXT,
  created_at       TEXT NOT NULL
);

-- Money given back against an invoice. A payment's amount is always above zero, so a refund is its
-- own row: the sums that ask "what has been paid" subtract it, and the ledger keeps the two events.
CREATE TABLE IF NOT EXISTS refunds (
  id               INTEGER PRIMARY KEY,
  company_id       INTEGER NOT NULL,
  document_id      INTEGER NOT NULL,
  branch_id        INTEGER,
  paid_on          TEXT NOT NULL,
  method           TEXT NOT NULL CHECK (method IN ('cash','card','bank','wallet')),
  account_code     TEXT NOT NULL,
  amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
  journal_entry_id INTEGER,
  note             TEXT,
  created_at       TEXT NOT NULL
);

-- Buying: the order, what arrived, and the link from a supplier bill to both. The Postgres shape is
-- migration 027; this is the same five tables for the SQLite database the demo runs on, because a
-- demo that cannot buy is a demo that cannot show the chain.
CREATE TABLE IF NOT EXISTS purchase_orders (
  id            INTEGER PRIMARY KEY,
  company_id    INTEGER NOT NULL,
  year          INTEGER NOT NULL,
  po_no         INTEGER NOT NULL,
  partner_id    INTEGER NOT NULL,
  order_date    TEXT NOT NULL,
  expected_date TEXT,
  status        TEXT NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft','approved','ordered','partially_received','received','cancelled')),
  currency      TEXT NOT NULL DEFAULT 'EGP',
  notes         TEXT,
  created_at    TEXT NOT NULL,
  created_by    INTEGER,
  client_token  TEXT,
  UNIQUE (company_id, year, po_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_purchase_orders_client_token ON purchase_orders (company_id, client_token);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id               INTEGER PRIMARY KEY,
  company_id       INTEGER NOT NULL,
  po_id            INTEGER NOT NULL,
  line_no          INTEGER NOT NULL,
  item_id          INTEGER,
  description      TEXT NOT NULL,
  quantity_milli   INTEGER NOT NULL CHECK (quantity_milli > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  tax_code_id      INTEGER,
  account_code     TEXT,
  received_milli   INTEGER NOT NULL DEFAULT 0 CHECK (received_milli >= 0),
  CHECK (received_milli <= quantity_milli),
  UNIQUE (company_id, po_id, line_no)
);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  year         INTEGER NOT NULL,
  receipt_no   INTEGER NOT NULL,
  po_id        INTEGER NOT NULL,
  partner_id   INTEGER NOT NULL,
  received_at  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','cancelled')),
  notes        TEXT,
  created_at   TEXT NOT NULL,
  created_by   INTEGER,
  client_token TEXT,
  UNIQUE (company_id, year, receipt_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_goods_receipts_client_token ON goods_receipts (company_id, client_token);

CREATE TABLE IF NOT EXISTS goods_receipt_lines (
  id             INTEGER PRIMARY KEY,
  company_id     INTEGER NOT NULL,
  receipt_id     INTEGER NOT NULL,
  po_line_id     INTEGER NOT NULL,
  quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0)
);

CREATE TABLE IF NOT EXISTS supplier_bill_links (
  id          INTEGER PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  document_id INTEGER NOT NULL,
  po_id       INTEGER,
  receipt_id  INTEGER,
  created_at  TEXT NOT NULL,
  CHECK (receipt_id IS NULL OR po_id IS NOT NULL),
  UNIQUE (company_id, document_id)
);
-- One receipt settles one supplier bill (migration 028). Partial: a bill with no receipt yet may
-- wait, and any number of bills may wait.
CREATE UNIQUE INDEX IF NOT EXISTS ux_supplier_bill_links_receipt
  ON supplier_bill_links (company_id, receipt_id) WHERE receipt_id IS NOT NULL;

-- Employees, and the payroll runs that pay them. A run is a record of one month: the
-- figures it computed, the entry it posted, and nothing that can be edited afterwards.
CREATE TABLE IF NOT EXISTS employees (
  id            INTEGER PRIMARY KEY,
  company_id    INTEGER NOT NULL,
  code          TEXT NOT NULL,
  name_ar       TEXT NOT NULL,
  name_en       TEXT NOT NULL,
  hired_on      TEXT,
  gross_cents   INTEGER NOT NULL DEFAULT 0,
  insured       INTEGER NOT NULL DEFAULT 1,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id               INTEGER PRIMARY KEY,
  company_id       INTEGER NOT NULL,
  period           TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted')),
  gross_cents      INTEGER NOT NULL DEFAULT 0,
  insurance_cents  INTEGER NOT NULL DEFAULT 0,
  tax_cents        INTEGER NOT NULL DEFAULT 0,
  net_cents        INTEGER NOT NULL DEFAULT 0,
  employer_insurance_cents INTEGER NOT NULL DEFAULT 0,
  journal_entry_id INTEGER,
  created_at       TEXT NOT NULL,
  UNIQUE (company_id, period)
);

CREATE TABLE IF NOT EXISTS payroll_lines (
  id              INTEGER PRIMARY KEY,
  company_id      INTEGER NOT NULL,
  run_id          INTEGER NOT NULL,
  employee_id     INTEGER NOT NULL,
  gross_cents     INTEGER NOT NULL,
  insurance_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents       INTEGER NOT NULL DEFAULT 0,
  net_cents       INTEGER NOT NULL,
  note            TEXT
);

-- An invitation is a link the owner can hand to someone who has no account yet: it names
-- the company, the role and the switches, and it stops working once it is used or expired.
CREATE TABLE IF NOT EXISTS invitations (
  id          INTEGER PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  email       TEXT NOT NULL,
  role        TEXT NOT NULL,
  perms       TEXT,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  invited_by  INTEGER,
  accepted_at TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS number_sequences (
  company_id INTEGER NOT NULL,
  doc_type   TEXT NOT NULL,
  year       INTEGER NOT NULL,
  next_value INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, doc_type, year)
);

CREATE TABLE IF NOT EXISTS periods (
  company_id INTEGER NOT NULL,
  period     TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_at  TEXT,
  closed_by  TEXT,
  PRIMARY KEY (company_id, period)
);

-- FIFO layers. Every receipt that arrives while the company costs stock first-in-first-out leaves a
-- layer with what is left of it; an issue eats the oldest layers first. The remaining quantity is a
-- column because a layer is partly consumed, and a layer is never edited backwards.
CREATE TABLE IF NOT EXISTS stock_layers (
  id              INTEGER PRIMARY KEY,
  company_id      INTEGER NOT NULL,
  item_id         INTEGER NOT NULL,
  branch_id       INTEGER NOT NULL,
  movement_id     INTEGER,
  moved_on        TEXT NOT NULL,
  quantity_milli  INTEGER NOT NULL CHECK (quantity_milli > 0),
  remaining_milli INTEGER NOT NULL CHECK (remaining_milli >= 0),
  unit_cost_cents INTEGER NOT NULL,
  created_at      TEXT NOT NULL
);

-- Manufacturing. A bill of materials says what one finished item is made of; a production order
-- says how many of it to make. Completing an order takes the components out of stock and puts the
-- finished item in at what those components cost, so nothing appears from nowhere.
CREATE TABLE IF NOT EXISTS bom_lines (
  id                INTEGER PRIMARY KEY,
  company_id        INTEGER NOT NULL,
  item_id           INTEGER NOT NULL,
  component_item_id INTEGER NOT NULL,
  quantity_milli    INTEGER NOT NULL CHECK (quantity_milli > 0),
  created_at        TEXT NOT NULL,
  UNIQUE (company_id, item_id, component_item_id)
);

CREATE TABLE IF NOT EXISTS production_orders (
  id               INTEGER PRIMARY KEY,
  company_id       INTEGER NOT NULL,
  code             TEXT NOT NULL,
  item_id          INTEGER NOT NULL,
  quantity_milli   INTEGER NOT NULL CHECK (quantity_milli > 0),
  branch_id        INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('open','done')) DEFAULT 'open',
  produced_on      TEXT,
  cost_cents       INTEGER,
  created_at       TEXT NOT NULL,
  completed_at     TEXT,
  UNIQUE (company_id, code)
);

-- A project is a piece of work with a budget and a cost centre of its own. What it has actually
-- cost is not a column here: it is the sum of the posted journal lines that carry its cost centre,
-- so the figure can always be traced back to the entries behind it.
CREATE TABLE IF NOT EXISTS projects (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  code         TEXT NOT NULL,
  name_ar      TEXT NOT NULL,
  name_en      TEXT NOT NULL,
  cost_center  TEXT NOT NULL,
  budget_cents INTEGER NOT NULL,
  starts_on    TEXT,
  ends_on      TEXT,
  status       TEXT NOT NULL CHECK (status IN ('active','closed')) DEFAULT 'active',
  created_at   TEXT NOT NULL,
  UNIQUE (company_id, code)
);

-- Money in another currency: the rate and the day it was entered, never a rate computed from memory.
-- A rate is EGP per one unit of the currency, and a document is converted with the latest rate on or
-- before its own date. No rate means no conversion, not a rate of one.
CREATE TABLE IF NOT EXISTS currencies (
  id         INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL,
  code       TEXT NOT NULL,
  name_ar    TEXT NOT NULL,
  name_en    TEXT NOT NULL,
  decimals   INTEGER NOT NULL,
  is_base    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS fx_rates (
  id             INTEGER PRIMARY KEY,
  company_id     INTEGER NOT NULL,
  currency_code  TEXT NOT NULL,
  rate_date      TEXT NOT NULL,
  rate_to_egp    TEXT NOT NULL,
  source         TEXT,
  entered_by     TEXT,
  entered_at     TEXT NOT NULL,
  UNIQUE (company_id, currency_code, rate_date)
);

-- Who has to approve what. A rule names a document type and the amount from which an approval is
-- needed; no rule means no approval. The decision is a row, never a flag on the document, so the
-- person, the day and the note survive even when the document changes afterwards.
CREATE TABLE IF NOT EXISTS approval_rules (
  id                INTEGER PRIMARY KEY,
  company_id        INTEGER NOT NULL,
  doc_type          TEXT NOT NULL,
  min_amount_cents  INTEGER NOT NULL,
  -- A discount above this percentage of the line total needs the same approval an amount does.
  -- Zero means the discount is not a rule here and the amount alone decides.
  min_discount_percent INTEGER NOT NULL DEFAULT 0,
  approver_role     TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  UNIQUE (company_id, doc_type)
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id            INTEGER PRIMARY KEY,
  company_id    INTEGER NOT NULL,
  doc_type      TEXT NOT NULL,
  doc_id        INTEGER NOT NULL,
  amount_cents  INTEGER NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  requested_by  TEXT NOT NULL,
  requested_at  TEXT NOT NULL,
  decided_by    TEXT,
  decided_at    TEXT,
  note          TEXT,
  UNIQUE (company_id, doc_type, doc_id)
);

-- A fixed asset is a cost, the day it entered service, and the group the tax law puts it in. The
-- group decides the rate and the method; the asset decides which accounts it lives in.
CREATE TABLE IF NOT EXISTS fixed_assets (
  -- AUTOINCREMENT, not a plain rowid: SQLite reuses the id of the highest row when it is deleted, so
  -- a new asset could take a retired asset's id and inherit its depreciation history by id. Postgres
  -- identity never reuses, and the two engines have to agree about what an id means.
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id       INTEGER NOT NULL,
  code             TEXT NOT NULL,
  name_ar          TEXT NOT NULL,
  name_en          TEXT NOT NULL,
  grp              TEXT NOT NULL CHECK (grp IN ('buildings','intangible','computers','other')),
  cost_cents       INTEGER NOT NULL,
  acquired_on      TEXT NOT NULL,
  account_code     TEXT NOT NULL,
  accumulated_code TEXT NOT NULL,
  expense_code     TEXT NOT NULL,
  disposed_on      TEXT,
  created_at       TEXT NOT NULL,
  UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS depreciation_runs (
  id          INTEGER PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  period      TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  journal_entry_id INTEGER,
  posted_by   TEXT,
  posted_at   TEXT NOT NULL,
  UNIQUE (company_id, period)
);

-- A stock count is a snapshot of what the books say, the quantities somebody counted, and the
-- difference between the two. Posting it is what turns the difference into an entry, so the count
-- sheet and the books cannot disagree silently.
CREATE TABLE IF NOT EXISTS stock_counts (
  id          INTEGER PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  code        TEXT NOT NULL,
  branch_id   INTEGER NOT NULL,
  counted_on  TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted')),
  journal_entry_id INTEGER,
  created_at  TEXT NOT NULL,
  posted_at   TEXT,
  UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS stock_count_lines (
  id              INTEGER PRIMARY KEY,
  company_id      INTEGER NOT NULL,
  count_id        INTEGER NOT NULL,
  item_id         INTEGER NOT NULL,
  book_milli      INTEGER NOT NULL,
  counted_milli   INTEGER,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0
);

-- A bank account is a name for one of the company's asset accounts, plus what the bank itself says
-- the balance is at a month end. Reconciliation is the act of saying the two agree, or of writing
-- down why they do not: the row keeps the difference, the note and who signed it off.
CREATE TABLE IF NOT EXISTS bank_accounts (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  code         TEXT NOT NULL,
  name_ar      TEXT NOT NULL,
  name_en      TEXT NOT NULL,
  account_code TEXT NOT NULL,
  currency     TEXT NOT NULL DEFAULT 'EGP',
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL,
  UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS bank_reconciliations (
  id               INTEGER PRIMARY KEY,
  company_id       INTEGER NOT NULL,
  bank_account_id  INTEGER NOT NULL,
  period           TEXT NOT NULL,
  statement_cents  INTEGER NOT NULL,
  book_cents       INTEGER NOT NULL,
  difference_cents INTEGER NOT NULL,
  note             TEXT,
  done_by          TEXT,
  done_at          TEXT NOT NULL,
  UNIQUE (company_id, bank_account_id, period)
);

-- Which notifications a person wants. One row per person, per kind, per company; a missing row means
-- the kind is on, so a new kind arrives switched on rather than silently switched off.
CREATE TABLE IF NOT EXISTS notification_prefs (
  id         INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL,
  user_id    INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, user_id, kind)
);

-- The movements a person has ticked off against the bank statement. A tick is not a change to the
-- ledger: the entry stays exactly as it was posted, and this row only records that this line was
-- seen on the statement for that month. Deleting the tick is the same act in reverse.
CREATE TABLE IF NOT EXISTS bank_recon_items (
  id              INTEGER PRIMARY KEY,
  company_id      INTEGER NOT NULL,
  bank_account_id INTEGER NOT NULL,
  period          TEXT NOT NULL,
  entry_id        INTEGER NOT NULL,
  line_no         INTEGER NOT NULL,
  ticked_at       TEXT NOT NULL,
  ticked_by       TEXT,
  UNIQUE (company_id, bank_account_id, period, entry_id, line_no)
);

-- A recurring entry is a template plus the day it falls on each month. Posting it creates an
-- ordinary journal entry, so a template that has posted looks exactly like anything typed by hand.
CREATE TABLE IF NOT EXISTS recurring_entries (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  code         TEXT NOT NULL,
  name_ar      TEXT NOT NULL,
  name_en      TEXT NOT NULL,
  memo         TEXT,
  day_of_month INTEGER NOT NULL DEFAULT 1,
  active       INTEGER NOT NULL DEFAULT 1,
  last_posted_period TEXT,
  created_at   TEXT NOT NULL,
  UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS recurring_lines (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  template_id  INTEGER NOT NULL,
  account_code TEXT NOT NULL,
  side         TEXT NOT NULL CHECK (side IN ('debit','credit')),
  amount_cents INTEGER NOT NULL,
  description  TEXT
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  entry_no     INTEGER NOT NULL,
  year         INTEGER NOT NULL,
  entry_date   TEXT NOT NULL,
  period       TEXT NOT NULL,
  memo         TEXT,
  source       TEXT NOT NULL DEFAULT 'manual',
  source_id    INTEGER,
  status       TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('draft','posted','reversed')),
  reversal_of  INTEGER,
  created_at   TEXT NOT NULL,
  posted_at    TEXT NOT NULL,
  created_by   TEXT,
  client_token TEXT,
  UNIQUE (company_id, year, entry_no),
  UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_entries_client_token ON journal_entries (company_id, client_token);

-- A payroll run posts exactly one entry, and the entry carries the run's id in source_id: the second
-- entry for one run is refused by the database, not by the code path that happened to ask.
CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_one_entry_per_run ON journal_entries (company_id, source_id)
  WHERE source = 'payroll' AND source_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS eta_notifications (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id    INTEGER NOT NULL,
  kind          TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  document_uuid TEXT,
  payload       TEXT,
  received_at   TEXT NOT NULL,
  UNIQUE (company_id, kind, correlation_id)
);
CREATE TABLE IF NOT EXISTS eta_callbacks (
  token      TEXT PRIMARY KEY,
  company_id INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cost_centers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL,
  code       TEXT NOT NULL,
  name_ar    TEXT NOT NULL,
  name_en    TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (company_id, code)
);
CREATE TABLE IF NOT EXISTS journal_lines (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  entry_id     INTEGER NOT NULL,
  line_no      INTEGER NOT NULL,
  account_code TEXT NOT NULL,
  debit_cents  INTEGER NOT NULL DEFAULT 0 CHECK (debit_cents >= 0),
  credit_cents INTEGER NOT NULL DEFAULT 0 CHECK (credit_cents >= 0),
  description  TEXT,
  cost_center  TEXT,
  partner_id   INTEGER,
  tax_code_id  INTEGER,
  CHECK ((debit_cents = 0) <> (credit_cents = 0)),
  FOREIGN KEY (company_id, entry_id) REFERENCES journal_entries (company_id, id),
  FOREIGN KEY (company_id, account_code) REFERENCES accounts (company_id, code),
  FOREIGN KEY (company_id, cost_center) REFERENCES cost_centers (company_id, code)
);

CREATE TABLE IF NOT EXISTS documents (
  id            INTEGER PRIMARY KEY,
  company_id    INTEGER NOT NULL,
  doc_type      TEXT NOT NULL CHECK (doc_type IN ('invoice','credit_note','purchase_invoice','purchase_credit_note')),
  doc_no        TEXT,
  year          INTEGER,
  seq           INTEGER,
  issue_datetime TEXT NOT NULL,
  partner_id    INTEGER NOT NULL,
  currency      TEXT NOT NULL DEFAULT 'EGP',
  fx_rate       REAL NOT NULL DEFAULT 1,
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  net_cents     INTEGER NOT NULL DEFAULT 0,
  tax_cents     INTEGER NOT NULL DEFAULT 0,
  total_cents   INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','issued','submitted','accepted','cancelled','returned')),
  eta_state     TEXT NOT NULL DEFAULT 'not_submitted',
  internal_id   TEXT,
  branch_id     INTEGER,
  eta_uuid      TEXT,
  eta_long_id   TEXT,
  eta_submitted_at TEXT,
  journal_entry_id INTEGER,
  reference_document_id INTEGER,
  notes         TEXT,
  -- The number the document carried in the system it came from: a supplier's invoice number on a
  -- purchase, an old system's number on a sale. The product's own number is still assigned at
  -- issue; this one is what the other side will quote on the phone.
  external_no   TEXT,
  -- Withholding tax (خصم وإضافة) kept off the document: the supplier is paid the net, and the tax
  -- sits in 110802 until it is paid with the monthly 41.
  withheld_cents INTEGER NOT NULL DEFAULT 0,
  client_token TEXT,
  created_at    TEXT NOT NULL,
  issued_at     TEXT,
  UNIQUE (company_id, doc_type, year, seq),
  UNIQUE (company_id, id),
  UNIQUE (company_id, internal_id),
  FOREIGN KEY (company_id, partner_id) REFERENCES partners (company_id, id)
);

CREATE TABLE IF NOT EXISTS document_lines (
  id            INTEGER PRIMARY KEY,
  company_id    INTEGER NOT NULL,
  document_id   INTEGER NOT NULL,
  line_no       INTEGER NOT NULL,
  item_id       INTEGER,
  description   TEXT NOT NULL,
  item_type     TEXT NOT NULL DEFAULT 'EGS',
  item_code     TEXT,
  unit          TEXT NOT NULL DEFAULT 'EA',
  quantity_milli INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  net_cents     INTEGER NOT NULL,
  tax_code_id   INTEGER NOT NULL,
  tax_rate_bp   INTEGER NOT NULL,
  tax_cents     INTEGER NOT NULL,
  total_cents   INTEGER NOT NULL,
  account_code  TEXT NOT NULL DEFAULT '4101',
  FOREIGN KEY (company_id, document_id) REFERENCES documents (company_id, id)
);

CREATE TABLE IF NOT EXISTS eta_submissions (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL,
  document_id  INTEGER NOT NULL,
  attempt      INTEGER NOT NULL,
  state        TEXT NOT NULL,
  request_json TEXT,
  response_json TEXT,
  http_status  INTEGER,
  error        TEXT,
  created_at   TEXT NOT NULL,
  FOREIGN KEY (company_id, document_id) REFERENCES documents (company_id, id)
);

-- A notification is a record a person can open, mark read and count. One row per person
-- per event, keyed by what caused it, so the same event cannot notify twice and the bell's
-- number is a count of these rows rather than a figure worked out again on every render.
-- WhatsApp outbox. A message is a row before it is a send: the queue survives a restart,
-- a failure keeps its reason, and the retry has a time on it.
CREATE TABLE IF NOT EXISTS wa_messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id   INTEGER NOT NULL,
  partner_id   INTEGER,
  doc_id       INTEGER,
  kind         TEXT NOT NULL,
  lang         TEXT NOT NULL DEFAULT 'ar',
  phone        TEXT NOT NULL,
  body         TEXT NOT NULL,
  status       TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  next_at      TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  sent_at      TEXT,
  provider_ref TEXT,
  error        TEXT,
  actor        INTEGER
);
CREATE INDEX IF NOT EXISTS wa_messages_due ON wa_messages (company_id, status, next_at);

-- Consent is a state per partner, written when it changes, never inferred.
CREATE TABLE IF NOT EXISTS wa_optins (
  company_id INTEGER NOT NULL,
  partner_id INTEGER NOT NULL,
  state      TEXT NOT NULL CHECK (state IN ('in', 'out')),
  changed_at TEXT NOT NULL,
  actor      INTEGER,
  PRIMARY KEY (company_id, partner_id)
);

-- The WhatsApp session a company sends from: its own session name, its state, and the QR a person
-- scans from the company's phone. One row per company, written when the state changes. The four
-- states are the only ones the product knows: disconnected, waiting_scan, connected, failed.
CREATE TABLE IF NOT EXISTS wa_sessions (
  company_id   INTEGER PRIMARY KEY,
  session_name TEXT NOT NULL,
  state        TEXT NOT NULL CHECK (state IN ('disconnected', 'waiting_scan', 'connected', 'failed')),
  qr_data_url  TEXT,
  phone        TEXT,
  last_error   TEXT,
  updated_at   TEXT NOT NULL
);

-- Cash drawer shifts. One open shift per company at a time, enforced in the code that opens
-- it; the close keeps both numbers - what should have been there and what was counted - so
-- the difference is a fact on the record and not a memory.
CREATE TABLE IF NOT EXISTS cash_shifts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id       INTEGER NOT NULL,
  opened_at        TEXT NOT NULL,
  opened_by        INTEGER,
  opening_cents    INTEGER NOT NULL DEFAULT 0,
  closed_at        TEXT,
  closed_by        INTEGER,
  counted_cents    INTEGER,
  expected_cents   INTEGER,
  difference_cents INTEGER,
  note             TEXT,
  status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed'))
);

-- A subscription paid by transfer. The company files the transaction number it paid with; the
-- platform owner approves it by hand. Nothing here charges anyone: the money moved in the owner's
-- own InstaPay app, and this is the record of what he confirmed.
CREATE TABLE IF NOT EXISTS payment_claims (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id    INTEGER NOT NULL,
  method        TEXT NOT NULL CHECK (method IN ('instapay', 'wallet')),
  reference     TEXT NOT NULL,
  amount_cents  INTEGER,
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_by  INTEGER,
  submitted_at  TEXT NOT NULL,
  reviewed_by   INTEGER,
  reviewed_at   TEXT,
  review_note   TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_claims_open_ref ON payment_claims (company_id, reference) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY,
  company_id  INTEGER NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('invoice','partner','member','tax_deadline')),
  ref         TEXT NOT NULL,
  title_ar    TEXT NOT NULL,
  title_en    TEXT NOT NULL,
  body_ar     TEXT NOT NULL,
  body_en     TEXT NOT NULL,
  href        TEXT,
  created_at  TEXT NOT NULL,
  read_at     TEXT,
  UNIQUE (company_id, user_id, kind, ref)
);

CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications (company_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  action     TEXT NOT NULL,
  actor      TEXT,
  -- What the actor was called when the act happened, stored once. Postgres fills it with a trigger
  -- (migrations/012); this driver leaves it NULL and the screen shows the id, which is the same thing
  -- an old row looks like. The column is here so the two schemas stay the same shape.
  actor_label TEXT,
  at         TEXT NOT NULL,
  details    TEXT
);

-- Posted entries and issued documents are immutable at the storage layer,
-- not only in the application.
-- Posting is the one transition: an entry is written as a draft, its lines are written, and it is
-- closed by flipping the status. Everything else on a journal entry is refused.
DROP TRIGGER IF EXISTS immut_entry_upd;
CREATE TRIGGER immut_entry_upd BEFORE UPDATE ON journal_entries
WHEN NOT (OLD.status = 'draft' AND NEW.status = 'posted'
  AND NEW.id IS OLD.id AND NEW.company_id IS OLD.company_id AND NEW.entry_no IS OLD.entry_no
  AND NEW.year IS OLD.year AND NEW.entry_date IS OLD.entry_date AND NEW.period IS OLD.period
  AND NEW.memo IS OLD.memo AND NEW.source IS OLD.source AND NEW.source_id IS OLD.source_id
  AND NEW.reversal_of IS OLD.reversal_of AND NEW.created_at IS OLD.created_at
  AND NEW.posted_at IS OLD.posted_at AND NEW.created_by IS OLD.created_by
  AND NEW.client_token IS OLD.client_token)
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: posted journal entry cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS immut_entry_del BEFORE DELETE ON journal_entries
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: posted journal entry cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS immut_line_upd BEFORE UPDATE ON journal_lines
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: posted journal line cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS immut_line_del BEFORE DELETE ON journal_lines
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: posted journal line cannot be deleted'); END;
-- A posted entry takes no new lines. UPDATE and DELETE were refused and INSERT was not, so a line
-- could be added to an entry that was already posted and the trial balance went on looking right.
DROP TRIGGER IF EXISTS immut_line_ins;
CREATE TRIGGER immut_line_ins BEFORE INSERT ON journal_lines
WHEN (SELECT status FROM journal_entries WHERE id = NEW.entry_id) = 'posted'
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: a posted entry takes no new lines'); END;
-- A line may not land on a header account. The service refuses it too, but a script or a backfill
-- that writes journal_lines directly never asks the service, and the balance then shows in two
-- places for the same money. Rows already on a parent account stay where they are: posted entries
-- are never edited, and they are corrected by reversing entries.
DROP TRIGGER IF EXISTS parent_account_ins;
CREATE TRIGGER parent_account_ins BEFORE INSERT ON journal_lines
WHEN (SELECT postable FROM accounts WHERE company_id = NEW.company_id AND code = NEW.account_code) = 0
BEGIN SELECT RAISE(ABORT, 'PARENT: the account is a header account and takes no postings'); END;
-- Postgres checks this with a deferred constraint trigger (balance_entry). SQLite has no deferred
-- constraints, so the check happens at the only moment it can: when the entry is closed. An entry
-- whose lines do not balance cannot become posted.
DROP TRIGGER IF EXISTS bal_entry_post;
CREATE TRIGGER bal_entry_post AFTER UPDATE ON journal_entries
WHEN NEW.status = 'posted' AND OLD.status = 'draft'
 AND (SELECT COALESCE(SUM(debit_cents), 0) FROM journal_lines WHERE entry_id = NEW.id)
  <> (SELECT COALESCE(SUM(credit_cents), 0) FROM journal_lines WHERE entry_id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'UNBALANCED: the entry does not balance, so it cannot be posted'); END;
CREATE TRIGGER IF NOT EXISTS immut_doc_upd BEFORE UPDATE ON documents
WHEN OLD.status <> 'draft' AND (
     NEW.doc_no IS NOT OLD.doc_no
  OR NEW.internal_id IS NOT OLD.internal_id
  OR NEW.issue_datetime <> OLD.issue_datetime
  OR NEW.partner_id <> OLD.partner_id
  OR NEW.net_cents <> OLD.net_cents
  OR NEW.tax_cents <> OLD.tax_cents
  OR NEW.total_cents <> OLD.total_cents
  OR NEW.status = 'draft'
)
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: issued document cannot be changed'); END;

CREATE TRIGGER IF NOT EXISTS immut_doc_del BEFORE DELETE ON documents
WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: issued document cannot be deleted'); END;

CREATE TRIGGER IF NOT EXISTS immut_docline_upd BEFORE UPDATE ON document_lines
WHEN (SELECT status FROM documents WHERE id = OLD.document_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: issued document lines cannot be changed'); END;

CREATE TRIGGER IF NOT EXISTS company_guard BEFORE DELETE ON companies
WHEN EXISTS (SELECT 1 FROM accounts WHERE company_id = OLD.id)
  OR EXISTS (SELECT 1 FROM documents WHERE company_id = OLD.id)
  OR EXISTS (SELECT 1 FROM journal_entries WHERE company_id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'GUARDED: company has accounts, documents or entries and cannot be deleted'); END;

CREATE INDEX IF NOT EXISTS ix_doc_company_date ON documents (company_id, doc_type, issue_datetime);
CREATE UNIQUE INDEX IF NOT EXISTS ux_documents_client_token ON documents (company_id, client_token);
CREATE INDEX IF NOT EXISTS ix_lines_company_doc ON document_lines (company_id, document_id);
CREATE INDEX IF NOT EXISTS ix_jlines_company_entry ON journal_lines (company_id, entry_id);
CREATE INDEX IF NOT EXISTS ix_jlines_company_account ON journal_lines (company_id, account_code);
CREATE INDEX IF NOT EXISTS ix_entries_company_period ON journal_entries (company_id, period);
CREATE INDEX IF NOT EXISTS ix_entries_company_date ON journal_entries (company_id, entry_date);
CREATE INDEX IF NOT EXISTS ix_doc_company_issued ON documents (company_id, issue_datetime DESC, id DESC);
-- The document list walks by cursor, not by page offset. This is that list's order exactly
-- (date, number, id), so any page is one seek whatever its depth, and a deep page no longer
-- makes the database walk every row above it.
CREATE INDEX IF NOT EXISTS ix_doc_keyset ON documents (company_id, issue_datetime DESC, COALESCE(doc_no, '') DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_jlines_company_account_entry ON journal_lines (company_id, account_code, entry_id);
`;

function tenantObjects(db) {
  for (const t of TENANT_TABLES) {
    db.exec(`CREATE VIEW IF NOT EXISTS v_${t} AS SELECT * FROM ${t}
             WHERE company_id = (SELECT company_id FROM tenant_ctx WHERE id = 1);`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS tenant_ins_${t} BEFORE INSERT ON ${t}
             WHEN NEW.company_id IS NOT (SELECT company_id FROM tenant_ctx WHERE id = 1)
             BEGIN SELECT RAISE(ABORT, 'TENANT_VIOLATION: insert outside active company'); END;`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS tenant_upd_${t} BEFORE UPDATE ON ${t}
             WHEN NEW.company_id IS NOT (SELECT company_id FROM tenant_ctx WHERE id = 1)
               OR OLD.company_id IS NOT (SELECT company_id FROM tenant_ctx WHERE id = 1)
             BEGIN SELECT RAISE(ABORT, 'TENANT_VIOLATION: update outside active company'); END;`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS tenant_del_${t} BEFORE DELETE ON ${t}
             WHEN OLD.company_id IS NOT (SELECT company_id FROM tenant_ctx WHERE id = 1)
             BEGIN SELECT RAISE(ABORT, 'TENANT_VIOLATION: delete outside active company'); END;`);
  }
}

// ---------- SQLite driver ----------
// Columns added after the first release. SQLite has no "ADD COLUMN IF NOT EXISTS", so the
// table is asked what it already has.
function addMissingColumns(raw) {
  const wanted = [
    ['items', 'unit_cost_cents', 'INTEGER NOT NULL DEFAULT 0'],
    ['items', 'track_stock', 'INTEGER NOT NULL DEFAULT 1'],
    ['documents', 'branch_id', 'INTEGER'],
    ['documents', 'external_no', 'TEXT'],
    ['payments', 'branch_id', 'INTEGER'],
    ['memberships', 'perms', 'TEXT'],
    ['sessions', 'ip', 'TEXT'],
    ['sessions', 'user_agent', 'TEXT'],
    ['sessions', 'last_seen_at', 'TEXT'],
    ['partners', 'code', 'TEXT'],
    ['partners', 'account_code', 'TEXT'],
    ['partners', 'opening_cents', 'INTEGER NOT NULL DEFAULT 0'],
    ['accounts', 'notes', 'TEXT'],
    ['payroll_runs', 'employer_insurance_cents', 'INTEGER NOT NULL DEFAULT 0'],
    ['companies', 'archived_at', 'TEXT'],
    ['journal_entries', 'client_token', 'TEXT'],
    ['documents', 'client_token', 'TEXT'],
    ['journal_lines', 'fixed_asset_id', 'INTEGER'],
  ];
  const widened = new Set();
  for (const [table, column, type] of wanted) {
    const cols = raw.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) {
      raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      widened.add(table);
    }
  }
  // A view made with SELECT * froze its column list when it was created: a database that gained a
  // column still reads the old view, and a query that names the new column fails on it. The view is
  // dropped here and rebuilt by tenantObjects below, from the table as it is now.
  for (const table of widened) raw.exec(`DROP VIEW IF EXISTS v_${table}`);
  // A partner's own code is the code of its sub-account in the chart, so it is unique per company
  // and stays empty for partners entered by hand without one. It is indexed after the columns
  // above, because an older database does not have the column until they run.
  raw.exec('CREATE UNIQUE INDEX IF NOT EXISTS partners_code_uq ON partners (company_id, code) WHERE code IS NOT NULL');
}

function openSqlite(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  // A busy database is a wait, not a failure. The WAL switch takes an exclusive lock for a moment,
  // and a full parallel suite on a container filesystem made that moment collide: test/aging.test.js
  // died before its first test with "database is locked" (CI, 22 Dec) and the job went red on a
  // commit that only added a document. The timeout is set first, because a busy handler that is not
  // there yet is the same as no wait at all.
  raw.exec('PRAGMA busy_timeout = 5000;');
  try {
    raw.exec('PRAGMA journal_mode = WAL;');
  } catch (error) {
    // Busy after the whole timeout, or a filesystem that cannot do WAL: the default journal mode is
    // slower, not wrong, and a database that opens is worth more than a service that will not start.
    if (!error || error.errcode !== 5) throw error;
    console.warn('qayd: the database stayed busy switching to WAL, so it runs in the default journal mode');
  }
  raw.exec(SCHEMA);
  addMissingColumns(raw);
  // A payment made before the column existed takes its branch from the document it pays, once.
  raw.exec(`UPDATE payments SET branch_id = (SELECT d.branch_id FROM documents d WHERE d.id = payments.document_id)
             WHERE branch_id IS NULL`);
  tenantObjects(raw);
  const cache = new Map();
  const stmt = (sql) => {
    if (!cache.has(sql)) cache.set(sql, raw.prepare(sql));
    return cache.get(sql);
  };
  const handle = {
    driver: 'sqlite',
    prepare: (sql) => ({
      get: async (...p) => stmt(sql).get(...p),
      all: async (...p) => stmt(sql).all(...p),
      run: async (...p) => {
        const r = stmt(sql).run(...p);
        return { changes: r.changes, lastInsertRowid: Number(r.lastInsertRowid) };
      },
    }),
    exec: async (sql) => { raw.exec(sql); },
    setTenant: async (companyId) => {
      raw.prepare('UPDATE tenant_ctx SET company_id = ? WHERE id = 1').run(companyId);
    },
    async close() { raw.close(); },
  };
  return handle;
}

// ---------- PostgreSQL driver ----------
export const ID_TABLES = new Set(['companies', 'accounts', 'tax_codes', 'partners', 'items', 'jobs', 'api_keys',
  'journal_entries', 'journal_lines', 'documents', 'document_lines', 'eta_submissions', 'audit_log',
  // a refund reads its id back to point the row at the entry it posted
  'refunds',
  // the purchasing tables take their ids back the same way: an order is created and its lines
  // written against the id the database returned.
  'purchase_orders', 'purchase_order_lines', 'goods_receipts', 'goods_receipt_lines', 'supplier_bill_links',
  // accounts slice: a new user needs its id back on Postgres too, or the row it just
  // wrote cannot be read back and the sign-up fails with a misleading error.
  'users',
  // inventory and payments: a movement, a branch, a unit and a payment all need their id
  // back on Postgres, or the row that was just written cannot be referenced by the entry.
  'stock_movements', 'branches', 'units', 'payments',
  // The modules that were written but never wired: a count, a bank reconciliation, a fixed asset,
  // a recurring template, an approval and the rest all read their new row's id back. On Postgres
  // that id only exists if the INSERT carries RETURNING, so every one of these has to be here or
  // the feature works in SQLite and fails on production. That is exactly what happened to the
  // stock count the first time it ran live.
  'stock_counts', 'stock_count_lines', 'bank_accounts', 'bank_reconciliations', 'bank_recon_items', 'fixed_assets',
  'depreciation_runs', 'recurring_entries', 'recurring_lines', 'approval_rules', 'approval_requests',
  'currencies', 'fx_rates', 'projects', 'bom_lines', 'production_orders', 'stock_layers',
  'notifications', 'notification_prefs', 'cash_shifts', 'payment_claims', 'wa_messages',
  // company_settings and wa_sessions were on this list and have no id column: their primary key
  // is (company_id, key) and (company_id, session_name). Every write to either one asked Postgres
  // for `RETURNING id` and got `column "id" does not exist`, which is what a settings save
  // answered 500 with in production while the SQLite suite was green. A test now holds this list
  // and the schema file to the same rule in both directions.
  'cost_centers', 'employees', 'payroll_runs', 'payroll_lines', 'eta_notifications',
  'invitations', 'backup_runs', 'alerts', 'backup_blobs']);

// The app writes `?` placeholders; PostgreSQL wants $1..$n. Scan instead of replace
// so a question mark inside a string literal is left alone.
// Turns the ? placeholders the code writes into the $1, $2 Postgres expects. Exported because a
// short transaction of its own (a backup's history row) needs the same conversion.
export function toPg(sql) {
  let out = '';
  let n = 0;
  let quote = null;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote && sql[i + 1] === quote) { out += sql[i + 1]; i += 1; }
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    if (ch === '?') { n += 1; out += `$${n}`; continue; }
    out += ch;
  }
  let text = out.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
  const ignored = /INSERT\s+OR\s+IGNORE/i.test(sql);
  const table = (sql.match(/INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+([a-z_]+)/i) || [])[1];
  const wantsId = table && ID_TABLES.has(table) && !/RETURNING/i.test(sql);
  if (wantsId) text += ' RETURNING id';
  if (ignored && !/ON\s+CONFLICT/i.test(sql)) text = text.replace(/ RETURNING id$/, '') + ' ON CONFLICT DO NOTHING' + (wantsId ? ' RETURNING id' : '');
  return text;
}

async function openPostgres(url) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(20, (v) => (v == null ? null : Number(v)));   // int8 -> number
  pg.types.setTypeParser(1700, (v) => (v == null ? null : Number(v))); // numeric -> number
  // A hosted Postgres (Neon and friends) sits behind a transaction pooler, so the app
  // keeps its own pool small and never relies on connection state: see setTenant below.
  // TLS comes from the URL (?sslmode=verify-full&sslrootcert=...); nothing is turned off
  // here, so a bad certificate fails the connection instead of silently downgrading.
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.QAYD_PG_POOL || (process.env.VERCEL ? 3 : 10)),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    application_name: 'qayd',
  });
  await pool.query('SELECT 1');
  // Tests and scripts run on one connection so the tenant set by one statement is
  // still there for the next. The server never uses this: it takes a connection per
  // request, so two requests cannot swap tenants under each other.
  let single = null;
  if (process.env.QAYD_SINGLE_CLIENT === '1') single = await pool.connect();
  // In single-client mode everything shares one connection, which is what a script or a test wants.
  // Two units of work on that one connection interleave their statements — that is how an entry came
  // to be written with debits and no credits — so in this mode a unit of work takes a lock and runs
  // alone. The server never sets this mode: it takes a connection per request from the pool, so a
  // request and the scheduled worker can never share one. The lock is re-entrant through the
  // async-local store, because a unit of work calls other units of work.
  let lockChain = Promise.resolve();
  const alone = (fn) => {
    const store = als.getStore();
    if (!single || (store && store.aloneHeld)) return fn();
    const run = lockChain.then(() => als.run({ client: null, aloneHeld: true }, fn),
      () => als.run({ client: null, aloneHeld: true }, fn));
    lockChain = run.then(() => {}, () => {});
    return run;
  };
  const clientOf = () => {
    const store = als.getStore();
    if (store && store.client) return store.client;
    if (single) return single;
    throw new Error('query outside withConnection(): the tenant would be undefined');
  };
  const handle = {
    driver: 'postgres',
    pool,
    alone,
    client: clientOf,
    prepare: (sql) => {
      const text = toPg(sql);
      // A statement that fails is named in the log before it is rethrown. Postgres keeps the
      // transaction aborted after the first failure, so the statement that broke it is the only
      // one worth reading, and the caller that swallows the error never says which it was.
      const fail = (error) => {
        const why = String((error && (error.code || error.message)) || error).slice(0, 120);
        console.error(`db: statement failed (${why}): ${text.replace(/\s+/g, ' ').slice(0, 140)}`);
        throw error;
      };
      const q = async (p) => {
        try { return await clientOf().query(text, p); } catch (error) { return fail(error); }
      };
      return {
        get: async (...p) => (await q(p)).rows[0],
        all: async (...p) => (await q(p)).rows,
        run: async (...p) => {
          const r = await q(p);
          return { changes: r.rowCount, lastInsertRowid: r.rows[0] && r.rows[0].id != null ? Number(r.rows[0].id) : undefined };
        },
      };
    },
    exec: async (sql) => { await clientOf().query(sql); },
    setTenant: async (companyId) => {
      // Inside a request the tenant is set for the transaction only. A session setting
      // would be wrong the moment the connection is pooled: the next request could
      // inherit the previous tenant. Outside a request (a script, a test driving the
      // ledger directly) there is no transaction to scope it to, so it is session level
      // on that one dedicated connection.
      const store = als.getStore();
      const local = !!(store && store.client);
      await clientOf().query('SELECT set_config($1, $2, $3)', ['qayd.company_id', String(companyId), local]);
    },
    // The two narrow grants the companies policy needs, and nothing else uses them: the platform
    // owner's listing, and the one INSERT at signup that has no company yet. Same scoping rule as
    // the tenant, for the same reason - a pooled connection must never inherit either.
    setFlag: async (name, value) => {
      const store = als.getStore();
      const local = !!(store && store.client);
      await clientOf().query('SELECT set_config($1, $2, $3)', [name, String(value), local]);
    },
    async close() { if (single) { single.release(); single = null; } await pool.end(); },
  };
  return handle;
}

// Refuses to serve if the database is not actually isolating tenants: a superuser or a
// BYPASSRLS role ignores every policy, and a table without FORCE still lets its owner
// through. On a hosted database the app may well be connecting as the project owner, and
// that is fine only because the tables are FORCEd. This check is what makes that safe
// instead of assumed.
export async function assertIsolation(db) {
  if (db.driver !== 'postgres') return { driver: 'sqlite' };
  const client = await db.pool.connect();
  try {
    const who = (await client.query(
      'SELECT current_user AS role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user')).rows[0];
    if (!who) throw new Error('isolation check: cannot read the connected role');
    if (who.rolsuper || who.rolbypassrls) {
      throw new Error(`isolation check: connected as ${who.role}, which is ${who.rolsuper ? 'a superuser' : 'BYPASSRLS'}. Row level security would not apply. Connect as a plain role.`);
    }
    const rows = (await client.query(
      `SELECT c.relname, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY($1)`, [TENANT_TABLES])).rows;
    const absent = [];
    const unprotected = [];
    for (const t of TENANT_TABLES) {
      const r = rows.find((x) => x.relname === t);
      if (!r) { absent.push(t); continue; }
      if (!r.enabled) unprotected.push(`${t} (row level security is not enabled)`);
      else if (!r.forced) unprotected.push(`${t} (row level security is not forced, so the owner bypasses it)`);
    }
    // A table that has not been created yet holds no rows, so it cannot leak any. Failing on it made
    // a first boot on an empty database report the same thing as an unprotected one; it is reported
    // and the boot goes on. A table that exists without its fence is the failure.
    if (absent.length) {
      console.warn(`isolation: ${absent.length} tenant table(s) do not exist yet, so there is nothing to `
        + `isolate: ${absent.join(', ')}`);
    }
    if (unprotected.length) {
      throw new Error(`isolation check: ${unprotected.join('; ')}. The fence is ALTER TABLE ... ENABLE `
        + 'ROW LEVEL SECURITY plus FORCE, and the tenant_isolation policy. Base tables get it in '
        + 'src/db/schema.pg.sql; a table added later gets it in its own file in migrations/, so the '
        + 'file to run is the one that creates that table, and the role has to own it.');
    }
    return { driver: 'postgres', role: who.role, tables: TENANT_TABLES.length, absent: absent.length };
  } finally {
    client.release();
  }
}

// The connection string, from one variable or from its parts.
//
// A whole DATABASE_URL is one long secret, and a secret that long has to be copied by hand from one
// place to another. The parts let the one part that is actually secret - the password - be the only
// thing that has to move, and let it move through the vault instead of through a message, a log or a
// screenshot. Both shapes are supported on purpose:
//   DATABASE_URL  wins when it is set, and nothing about that path changes;
//   PGHOST/PGUSER/PGPASSWORD/PGDATABASE/PGPORT  are assembled into the same string when it is not.
// On Neon the assembled string carries sslmode=require: the database refuses a plain connection, and
// a string that omits it fails at connect time with a message about the server, not about the setting.
export function resolveDatabaseUrl(env = process.env) {
  const whole = env.DATABASE_URL;
  if (whole) return whole;
  const host = env.PGHOST || '';
  const user = env.PGUSER || '';
  const database = env.PGDATABASE || '';
  if (!host || !user || !database) return '';
  const password = env.PGPASSWORD || '';
  const port = env.PGPORT || '5432';
  const auth = password
    ? `${encodeURIComponent(user)}:${encodeURIComponent(password)}`
    : encodeURIComponent(user);
  // TLS by default, because Neon refuses a plain connection. A loopback host is the exception: the
  // local server in the tests does not offer TLS at all, and a string that demands it there fails
  // with a message about the server rather than about the setting. PGSSLMODE overrides both.
  const local = /^(localhost|127\.0\.0\.1|::1)$/.test(host);
  const ssl = env.PGSSLMODE !== undefined ? String(env.PGSSLMODE) : (local ? '' : 'require');
  const query = ssl ? `?sslmode=${encodeURIComponent(ssl)}` : '';
  return `postgres://${auth}@${host}:${port}/${database}${query}`;
}

// The precedence every reader of the connection uses, in one place.
//
// DATABASE_URL first, then POSTGRES_URL (the name some hosts set), then the parts. It lives here so
// the scripts and the server cannot drift: a script that read DATABASE_URL alone would see nothing on
// a host that names its database by PGHOST, and a service that boots without applying its migrations
// is worse than one that does not boot - it looks healthy and writes against an old schema.
export function databaseUrlFor(env = process.env) {
  return env.DATABASE_URL || env.POSTGRES_URL || resolveDatabaseUrl(env);
}

export async function openDb(file) {
  const url = resolveDatabaseUrl(process.env);
  // Production is Postgres (Neon). A missing DATABASE_URL on the platform used to fall through to a
  // SQLite file on an ephemeral disk: the service starts, looks healthy, takes writes, and loses
  // every book on the next deploy. That is worse than being down, so it refuses to start instead.
  if (!url && (process.env.RENDER || process.env.NODE_ENV === 'production')) {
    throw new Error('qayd: DATABASE_URL is not set on the platform. Production runs on Postgres (Neon); '
      + 'starting on a SQLite file here would look healthy and lose the books on the next deploy. '
      + 'Refusing to start. — قيد بيرفض يقوم على SQLite في الإنتاج: متغير DATABASE_URL مش متظبّط.');
  }
  return url ? openPostgres(url) : openSqlite(file || process.env.QAYD_DB || 'data/qayd.db');
}

// Work that outlives the request that started it must not inherit the request's connection.
//
// A background job launched inside a handler runs in the handler's async-local store, so every
// withConnection() inside it is re-entrant and reuses the request's client. The request then commits
// and hands that client back to the pool while the job is still writing on it, and two flows on one
// client is two savepoint stacks on one connection: the outer RELEASE takes the inner savepoint with
// it and the inner one dies with 3B001. Measured 2 Jan 2027: a GET of the WhatsApp screen answered
// 500 with "savepoint qayd_nested_1 does not exist" because a POST had started a code wait that was
// still polling behind it. als.exit() gives the job a context with no client, so its writes take
// their own connection and its own transaction, and the request's is nobody else's business.
export function detach(fn) {
  return als.exit(fn);
}

// One connection per request. The tenant is set on it, so a second request cannot
// change it while the first is still working.
export async function withConnection(db, fn) {
  if (db.driver !== 'postgres') {
    return als.run({ client: null }, fn);
  }
  // Re-entrant: a request that already owns a connection owns a transaction on it, so a
  // nested call has to reuse that connection instead of taking a second one. Taking a
  // second connection per nested call halves the concurrency the pool can serve, and
  // under load the pool starves and requests are dropped with a connect timeout.
  const open = als.getStore();
  if (open && open.client) {
    // Nested inside a request that already owns a transaction. Postgres aborts the whole
    // transaction on one failed statement and then answers 25P02 to everything after it, so a
    // caller that catches an error and carries on used to leave the request dead: every later
    // write in it failed, including a backup's own history row. A savepoint around the nested
    // work makes the failure local, and the reason is logged instead of disappearing.
    if (db.driver === 'postgres') {
      // The name carries the nesting depth: a fixed name made a nested call's RELEASE release the
      // outer call's savepoint, and the outer one then failed with 3B001 (savepoint does not exist)
      // after its work had already been done - the request died for a name, not for a reason.
      open.nestedDepth = (open.nestedDepth || 0) + 1;
      const sp = `qayd_nested_${open.nestedDepth}`;
      await open.client.query(`SAVEPOINT ${sp}`);
      try {
        const out = await fn();
        await open.client.query(`RELEASE SAVEPOINT ${sp}`);
        return out;
      } catch (err) {
        try { await open.client.query(`ROLLBACK TO SAVEPOINT ${sp}`); } catch { /* the transaction is gone */ }
        const why = String((err && (err.code || err.message)) || err).slice(0, 200);
        console.error(`db: a nested step failed inside a request and was rolled back to a savepoint: ${why}`);
        throw err;
      } finally {
        open.nestedDepth -= 1;
      }
    }
    return await fn();
  }
  return await db.alone(async () => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const out = await als.run({ client }, fn);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* connection already gone */ }
    throw err;
  } finally {
    client.release();
  }
  });
}

// A unit of work that has to survive the rollback of the request that started it: the approval
// request a refusal raises, and then throws. Nested inside an open transaction the same work rides
// that transaction and disappears with its ROLLBACK, which on Postgres left a company holding a
// document nobody could approve and no request anybody could decide - and on SQLite, where each
// statement commits on its own, the same code looked fine. This takes a connection of its own, sets
// the tenant on it, and commits before the caller's failure is reported.
export async function withSeparateConnection(db, fn) {
  if (db.driver !== 'postgres') return fn();
  // Deliberately not db.alone(): that takes the single-client lock, and the unit of work that is
  // rolling back already holds it, so waiting for it here would deadlock the request.
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const out = await als.run({ client }, fn);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* connection already gone */ }
    throw err;
  } finally {
    client.release();
  }
}

// A true/false column is BOOLEAN in Postgres and INTEGER in SQLite, and neither driver
// accepts the other's value. One place decides which one to write.
// The other direction: Postgres hands back a boolean, SQLite a number, and a value that came
// through JSON or a form can be the string "true" or "0". One reading, so a stocked item is
// never mistaken for a service.
export function isTrue(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value === null || value === undefined) return false;
  const s = String(value).trim().toLowerCase();
  return s === '1' || s === 'true' || s === 't' || s === 'yes' || s === 'on';
}

// A column that is an integer on both engines takes 1 or 0; a column that is a real boolean on
// Postgres takes true or false, because Postgres refuses an integer for a boolean and refuses the
// string 'true' for an integer. One helper cannot serve both, so there are two, and each call site
// names the column type it is writing.
export function flag(db, value) {
  return value ? 1 : 0;
}

export function boolFlag(db, value) {
  return db.driver === 'postgres' ? Boolean(value) : (value ? 1 : 0);
}

export async function setTenant(db, companyId) {
  await db.setTenant(companyId);
}

// `companies` carries row level security like every other tenant table, and two reads are wider
// than one company: the platform owner's list of every company, and the signup that inserts a row
// before any tenant exists. Each is named, and each is scoped to the transaction it is set in.
// Two shapes of handle reach these: the driver handle (setFlag) and the lighter writer that
// onOwnConnection() builds for a job that needs its own transaction (no helpers, only prepare). The
// fallback runs the same set_config through prepare, inside that transaction, so neither shape can
// silently do nothing - a grant that does not apply is worse than an error.
async function grantFor(db, name, value) {
  if (db.driver !== 'postgres') return;
  if (typeof db.setFlag === 'function') { await db.setFlag(name, value); return; }
  // Literals, not parameters: the two names and two values are constants in this file, and the
  // writer handle's placeholder rewriting is not something a grant should depend on.
  await db.prepare(`SELECT set_config('${String(name).replaceAll("'", "''")}', '${String(value).replaceAll("'", "''")}', true)`).all();
}

export async function setPlatformListing(db, on = true) {
  await grantFor(db, 'qayd.platform', on ? 'on' : '');
}

export async function setSignupWindow(db, on = true) {
  await grantFor(db, 'qayd.company_new', on ? 'on' : '');
}

const sqliteDepth = new WeakMap();

export async function tx(db, fn) {
  if (db.driver === 'postgres') {
    // Inside a request there is already a transaction, so a unit of work is a savepoint.
    // Outside one (a script, a test driving the ledger directly) the same call has to
    // open and close its own transaction, or the work would land half-written.
    const store = als.getStore();
    if (store && store.client) {
      // Depth in the name, for the same reason as the nested savepoint above: two units of work
      // nested inside one request used to share one name, and the inner RELEASE took the outer
      // savepoint with it - a post that had already written its rows then died with 3B001.
      store.txDepth = (store.txDepth || 0) + 1;
      const sp = `qayd_tx_${store.txDepth}`;
      await store.client.query(`SAVEPOINT ${sp}`);
      try {
        const out = await fn();
        await store.client.query(`RELEASE SAVEPOINT ${sp}`);
        return out;
      } catch (err) {
        try { await store.client.query(`ROLLBACK TO SAVEPOINT ${sp}`); } catch { /* the transaction is gone */ }
        throw err;
      } finally {
        store.txDepth -= 1;
      }
    }
    // Outside a request there is no store to hang the transaction on, and a unit of work can still
    // call another one: importing an opening balance opens a transaction and then posts an entry,
    // which opens its own. Two BEGINs on one connection are a no-op and the second COMMIT commits
    // the first one's work, so the rollback that was meant to undo a preview undid nothing and the
    // preview wrote to the books. The depth lives on the connection the outermost call took: the
    // first call owns the transaction, every nested call is a savepoint on it.
    // The outermost unit of work outside a request takes the connection lock when everything shares
    // one connection, so two units cannot interleave their statements. Nested calls are already
    // inside it (the async-local store says so) and run straight through.
    return await db.alone(async () => {
    if (!db.txClient) db.txClient = db.client();
    const client = db.txClient;
    const depth = (db.txDepth = (db.txDepth || 0) + 1);
    try {
      if (depth === 1) await client.query('BEGIN');
      else await client.query('SAVEPOINT qayd_tx');
      const out = await fn();
      if (depth === 1) await client.query('COMMIT');
      else await client.query('RELEASE SAVEPOINT qayd_tx');
      return out;
    } catch (err) {
      try {
        if (depth === 1) await client.query('ROLLBACK');
        else await client.query('ROLLBACK TO SAVEPOINT qayd_tx');
      } catch { /* connection already gone */ }
      throw err;
    } finally {
      db.txDepth = depth - 1;
      if (depth === 1) db.txClient = null;
    }
    });
  }
  // SQLite: the outermost call owns the transaction, a nested one is a savepoint. Without
  // this a unit of work that calls another unit of work (a stock movement that posts an
  // entry) fails with "cannot start a transaction within a transaction".
  const depth = (sqliteDepth.get(db) || 0) + 1;
  sqliteDepth.set(db, depth);
  const name = `qayd_tx_${depth}`;
  await db.exec(depth === 1 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`);
  try {
    const out = await fn();
    await db.exec(depth === 1 ? 'COMMIT' : `RELEASE SAVEPOINT ${name}`);
    return out;
  } catch (err) {
    try { await db.exec(depth === 1 ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${name}`); } catch { /* already rolled back */ }
    throw err;
  } finally {
    sqliteDepth.set(db, depth - 1);
  }
}

export function newInternalId() {
  return randomUUID();
}

const COA = [
  ['1000', 'الأصول', 'Assets', 'asset', null, 0, 'debit'],
  [ACCOUNTS.cash, 'النقدية بالصندوق', 'Cash on hand', 'asset', '1000', 1, 'debit'],
  [ACCOUNTS.banks, 'البنك', 'Bank', 'asset', '1000', 1, 'debit'],
  [ACCOUNTS.ar, 'العملاء', 'Accounts receivable', 'asset', '1000', 1, 'debit'],
  [ACCOUNTS.inventory, 'المخزون', 'Inventory', 'asset', '1000', 1, 'debit'],
  [ACCOUNTS.vatInput, 'ضريبة القيمة المضافة - مدخلات', 'VAT input', 'asset', '1000', 1, 'debit'],
  ['1500', 'أصول ثابتة', 'Fixed assets', 'asset', '1000', 1, 'debit'],
  ['2000', 'الالتزامات', 'Liabilities', 'liability', null, 0, 'credit'],
  [ACCOUNTS.payable, 'الموردون', 'Accounts payable', 'liability', '2000', 1, 'credit'],
  [ACCOUNTS.vatOutput, 'ضريبة القيمة المضافة - مخرجات', 'VAT output', 'liability', '2000', 1, 'credit'],
  [ACCOUNTS.payrollTax, 'ضريبة كسب العمل', 'Payroll tax payable', 'liability', '2000', 1, 'credit'],
  [ACCOUNTS.socialInsurance, 'التأمينات الاجتماعية', 'Social insurance payable', 'liability', '2000', 1, 'credit'],
  ['3000', 'حقوق الملكية', 'Equity', 'equity', null, 0, 'credit'],
  [ACCOUNTS.capital, 'رأس المال', 'Capital', 'equity', '3000', 1, 'credit'],
  [ACCOUNTS.retained, 'الأرباح المحتجزة', 'Retained earnings', 'equity', '3000', 1, 'credit'],
  ['4000', 'الإيرادات', 'Revenue', 'revenue', null, 0, 'credit'],
  [ACCOUNTS.sales, 'إيرادات المبيعات', 'Sales revenue', 'revenue', '4000', 1, 'credit'],
  [ACCOUNTS.serviceRevenue, 'إيرادات الخدمات', 'Service revenue', 'revenue', '4000', 1, 'credit'],
  [ACCOUNTS.salesReturns, 'مردودات ومسموحات المبيعات', 'Sales returns', 'revenue', '4000', 1, 'debit'],
  ['5000', 'المصروفات', 'Expenses', 'expense', null, 0, 'debit'],
  [ACCOUNTS.cogs, 'تكلفة البضاعة المباعة', 'Cost of goods sold', 'expense', '5000', 1, 'debit'],
  [ACCOUNTS.admin, 'مصروفات عمومية وإدارية', 'General and administrative', 'expense', '5000', 1, 'debit'],
  [ACCOUNTS.selling, 'مصروفات بيع', 'Selling expenses', 'expense', '5000', 1, 'debit'],
  ['5400', 'الإهلاك', 'Depreciation', 'expense', '5000', 1, 'debit'],
  [ACCOUNTS.bankCharges, 'مصروفات بنكية', 'Bank charges', 'expense', '5000', 1, 'debit'],
];

// Two cost centres so the demo has somewhere to book against; a real company names its own.
const DEFAULT_COST_CENTERS = [
  ['ADM', 'الإدارة', 'Administration'],
  ['SLS', 'المبيعات', 'Sales'],
];

const TAX_CODES = [
  ['VAT14', 'T1', 'V009', 'ضريبة قيمة مضافة 14%', 'VAT 14%', 1400, 1],
  ['VAT5', 'T1', 'V009', 'ضريبة قيمة مضافة 5% (آلات ومعدات)', 'VAT 5% (machinery)', 500, 1],
  ['EXEMPT', 'T1', 'V003', 'معفاة من الضريبة', 'VAT exempt', 0, 0],
];

export async function ensureAccountingDefaults(db, companyId) {
  await setTenant(db, companyId);
  // The chart a company starts with is the workbook's own chart, in its own order so a parent is
  // written before its children, plus the detail accounts the product needs where the workbook
  // stops at a header. A company therefore has one numbering from its first minute.
  for (const [code, ar, en, type, , postable, side, parent] of HANDS_CHART) {
    await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (company_id, code) DO NOTHING`)
      .run(companyId, code, ar, en, type, parent || null, postable ? 1 : 0, sideFor(type, side));
  }
  for (const a of SYSTEM_ACCOUNTS) {
    await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (company_id, code) DO NOTHING`)
      .run(companyId, a.code, a.name_ar, a.name_en, a.type, a.parent_code, a.postable ? 1 : 0, a.normal_side, SYSTEM_NOTE);
  }
  for (const [code, type, sub, ar, en, rate, creditable] of TAX_CODES) {
    await db.prepare(`INSERT INTO tax_codes (company_id, code, eta_type, eta_subtype, name_ar, name_en, rate_bp, creditable)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (company_id, code) DO NOTHING`)
      .run(companyId, code, type, sub, ar, en, rate, creditable);
  }
}

export async function seedCompany(db, cfg) {
  const now = new Date().toISOString();
  const info = await db.prepare(
    `INSERT INTO companies (name_ar, name_en, rin, activity_code, branch_id, country, governate, region_city, street, building_number, postal_code, phone, created_at)
     VALUES (?, ?, ?, ?, ?, 'EG', ?, ?, ?, ?, ?, ?, ?)`
  ).run(cfg.name_ar, cfg.name_en, cfg.rin, cfg.activity_code, cfg.branch_id || '0',
        cfg.governate || 'الإسكندرية', cfg.region_city || 'سموحة', cfg.street || 'شارع فوزي معاذ',
        cfg.building_number || '12', cfg.postal_code || '21615', cfg.phone || '', now);
  const companyId = Number(info.lastInsertRowid);
  await ensureAccountingDefaults(db, companyId);
  const taxId = async (code) => (await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? AND code = ?').get(companyId, code)).id;
  const items = cfg.items || [];
  for (const it of items) {
    await db.prepare(`INSERT INTO items (company_id, code, egs_code, item_type, name_ar, name_en, unit, tax_code_id, account_code, unit_price_cents, unit_cost_cents, track_stock)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, it.code, it.egs_code, it.item_type || 'EGS', it.name_ar, it.name_en, it.unit || 'EA',
           await taxId(it.tax_code), it.account_code || ACCOUNTS.sales, it.price_cents,
           it.cost_cents || 0, boolFlag(db, it.track_stock !== false));
  }
  for (const p of cfg.partners || []) {
    await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code, governate, region_city, street, building_number)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, p.kind, p.name_ar, p.name_en, p.rin, p.activity_code || '4669',
           p.governate || 'الإسكندرية', p.region_city || 'العجمي', p.street || 'شارع البيطاش', p.building_number || '8');
  }
  for (const [code, ar, en] of (cfg.cost_centers || DEFAULT_COST_CENTERS)) {
    await db.prepare('INSERT INTO cost_centers (company_id, code, name_ar, name_en, active, created_at) VALUES (?, ?, ?, ?, TRUE, ?)')
      .run(companyId, code, ar, en, now);
  }
  await db.prepare('INSERT INTO periods (company_id, period, status) VALUES (?, ?, ?)').run(companyId, '2026-12', 'open');
  // A seeded company says so on every screen that shows its numbers, not in a footnote.
  await db.prepare('INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?)')
    .run(companyId, 'demo_data', '1');
  return companyId;
}
