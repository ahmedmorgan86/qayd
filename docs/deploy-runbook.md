# Deploying Qayd

## The one path to production

A push to `main` runs the Gate workflow. When **both** jobs pass - `tests`, and `ui at 390 and 1280` -
the `deploy to Render` job calls the service's Deploy Hook and Render deploys that commit. Nothing
else deploys. Auto-Deploy on the Render service is **Off**.

- The hook URL lives in the repository secret `RENDER_DEPLOY_HOOK`. It is never written into a
  workflow file, a log, a document or a message. The workflow echoes only the HTTP status Render
  answers, because curl's own error text repeats the URL.
- A red run never reaches the deploy job: `needs: [tests, ui]` means a failed job skips it.

## If the hook fails

1. Open the failed run and read the `deploy to Render` job. The step prints the status code.
   - `401` or `403`: the hook was regenerated in Render and the secret is stale. Copy the new hook
     from the service's Settings page and replace the secret.
   - `404`: the service or its hook is gone. Check the service still exists.
   - No code at all: the network call failed before an answer.
2. Whatever the cause, **deploy manually from the dashboard** rather than leaving a green commit
   undeployed: service `qayd` (`srv-dch8d77lot8c73a9rsfg`) -> Manual Deploy -> Deploy latest commit.
   That is the fallback, and it is the same commit the hook would have deployed.
3. Then fix the hook and prove it with one more green push.

## Proving a change is live

`/api/version` on the service answers the commit it is serving. A deploy takes about 25 seconds
after Render accepts it. If `/api/version` still shows an older commit a few minutes after a green
run, the hook did not deploy: work through the section above.

## Who runs the installation

`/platform` (the companies, the subscriptions, the backup and restore screen) belongs to one account,
the one with `is_platform_owner = 1`. Nothing used to set that flag, so on a real installation every
one of those screens answered 403 to the person who owns the product, including the button that makes
a backup by hand. Two ways to set it, both owned by whoever runs the install:

- `QAYD_PLATFORM_OWNER_EMAIL=owner@example.com` in the service's environment. The boot reads it and
  says in the log what it found: `flagged`, `no_such_user` (the address has no account yet) or
  `unset`. The same check runs when that address signs in, so setting it before the account exists
  is fine: the flag lands on the first sign-in.
- `node scripts/platform-owner.mjs owner@example.com` against the same `DATABASE_URL`, for when the
  host's settings are out of reach. `--show` prints who holds it now; `--clear <email>` takes it back.

A backup is one encrypted dump of every company, so a company owner is refused on purpose and the
settings screen does not offer them the link. What a company owner can do with their own books is
export them; the whole-installation file stays with the operator.

## How the service finds its database

Two shapes, both supported on purpose:

- `DATABASE_URL` - the whole string. It wins whenever it is set, and nothing about that path changes.
- `PGHOST` + `PGUSER` + `PGPASSWORD` + `PGDATABASE` (+ optional `PGPORT`) - assembled into the same
  string by `resolveDatabaseUrl()` in `src/db.js`, with `sslmode=require` added, because Neon
  refuses a plain connection.

The parts exist for one reason: only the password is secret, and a short secret can be moved through
the vault instead of through a message, a log or a screenshot. On Render the service is meant to run
on the parts, so the password can be filled from the vault into the dashboard field by a browser
that never shows it.

With neither shape the service refuses to start on the platform rather than falling back to a SQLite
file on an ephemeral disk - a fallback that looks healthy and loses the books on the next deploy.

## What not to do

- Do not re-enable Auto-Deploy as a "backstop" and leave it undocumented. If it is ever turned on,
  this page says so, and the reason is written down.
- Do not print, copy or paste the hook URL anywhere but the secret store.

## A test command is never piped

`npm test | tail` reports the exit code of `tail`. Twice in round three a failing suite was
committed because the failure was hidden behind a pipe, and both times the commit looked
verified. So:

- run `npm run test:safe`. It writes the full log to /tmp/qayd-test.log, prints the last 14
  lines itself, and exits with the test runner's own code.
- never put `| tail`, `| grep`, `| head` or `| tee` on a test or gate command, and never read
  the result from a pipe. Read `$?`, or read the `exit N` line test:safe prints.
- `npm run verify` runs the unit tests and then the UI gate against a server it starts and
  stops itself, and exits with the first failure. Use it as the pre-push check: one command,
  no pipe, one exit code.
- CI does the same: `.github/workflows/gate.yml` runs the two commands as separate steps, so a
  failure stops the job and the deploy job never runs.

## A local gate failure is a stop

If `npm test` or `npm run gate:ui` fails locally, the push does not happen, whatever CI might say
afterwards. CI passing later does not make the push fine; it means the failure went unseen. If the
local gate is wrong about something - a route that is not a page, a check measuring the wrong thing -
fix the gate first, prove it green locally, then push.

## Applying the migration when the owner credential cannot leave the console

The owner password must never be typed into a message, a log or a file the agent can read. When
the owner connection is not already available, the same statements can be applied from the Neon
console's SQL editor in the signed-in browser: open the project, the `production` branch, SQL
Editor, paste the statements, Run. The connection string never leaves the browser, and the editor
runs as the project owner, which is the role a schema change needs.

That is an approved alternative, not a different procedure: apply exactly the statements the
migration carries, then prove the result. The proof used on 2026-12-18 was a before/after listing
of `information_schema.columns` for the whole schema - 522 columns, and the diff was the four
columns the migration adds, nothing else.

Note that the console role is the table owner and bypasses row level security, so a query there
cannot prove that the app role is isolated. Isolation is proved by the schema (RLS enabled and
forced, a policy present) and by the app role's own attributes (not owner, no BYPASSRLS).

### A migration that creates anything must be applied by the owner before the deploy

The boot runs the numbered migrations as the **app** role, and that role has no `CREATE` on
`schema public`. That is deliberate: the role the server runs as must not be able to change the
schema, so a compromise of the running app cannot drop a table.

The consequence is a rule, not a preference: a migration that creates or alters an object (DDL) is
applied from the Neon console as the owner **before** the deploy, and the boot then finds the objects
present and records the migration as applied without running it. A migration that only writes data
(DML, like the trial backfill in 040) runs fine as the app role and needs no separate step.

Measured on 2026-12-23 with migration 041 (`alerts`): two deploys of `19ddaea` failed identically at
boot with

    migrations: this role cannot change the schema (migration 041_alerts cannot run as this role
    (permission denied for schema public) and its objects are not in the database yet. ...)
    schema: the migration failed and 1 object(s) are missing, so the server will not start: table alerts

The guard did exactly what it was built to do - it stopped rather than serving a schema the code
expects and the database does not have - and the previous instance kept serving throughout. After
the table, its grants and its index were applied from the console, the next deploy booted and the
migration was recorded as applied.

**The decision, and its cost.** The owner credential stays out of the deploy environment: no
`DATABASE_URL` with owner rights in a build container, no migration step that can rewrite the
database if the build is compromised. The cost is that a DDL migration shipped without the console
step fails one deploy, loudly, and must be applied and redeployed. That cost is paid by us, once,
and is visible in a minute; the other trade - putting the owner credential where the app's
environment can read it - is paid by every future compromise of that environment.

### A new table is five places, not two

Measured the hard way on 2026-12-22, twice: the morning shipped migration 026 with no ledger row and
the preflight refused the deploy; the afternoon shipped migration 027 with the ledger row but no
schema entry, and the health check read five tables it had never heard of and refused every write
(`blocking:"work"`, reads served). Both were the same mistake - a table recorded in two of the five
places that have to agree.

For any table a migration adds:

1. `migrations/0NN_*.sql` - the statement that creates it.
2. A row in `schema_migrations` with the checksum `src/migrations.js` computes from that file.
3. `src/db/schema.pg.sql` - the same DDL, **declared above the pass that turns row level security
   on**, because that pass loops over a list of table names and reaches them in order. A table
   declared after the loop fails the build with `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`.
4. `ID_TABLES` in `src/db.js` - or a new row's id comes back undefined on Postgres.
5. `TENANT_TABLES` in `src/db.js` **and** the array in the schema's fence pass, or the table has no
   policy and no `tenant_guard` and the isolation check counts it as a hole.

The checks that catch each one already exist (`schema-order`, `tenant-registry`, `tenant-rls`,
`pg-parity`, `schema-drift`); read them before pushing rather than after.

**Changed an expression or a field name in `src/server.js`? Update `test/pg-parity.test.js` in the
same commit.** That check pins the health answer's shape on purpose, and it went red three times on
22 Dec for changes that were correct and left the guard to be surprised. The guard is doing its job;
the commit is what has to move with it. And the order still
matters: the commit that carries 1-5 has to be green before the migration is applied, because the
deployed code compares the database against the schema file in both directions.

### The console runs the statements; it does not write the ledger

**A deploy is refused while that ledger row is missing, and the check that fails is
`schema drift on production` - not a schema error.** Read the failure that way: the schema is
usually fine and the row is what is absent.

The SQL editor applies DDL and records nothing in `schema_migrations`. The preflight that guards
every deploy reads that table, so a migration applied from the console and not recorded looks
*unapplied* to CI: the deploy is refused with `migration(s) in this commit are not applied to
production`. That happened on 2026-12-22 with `026_document_states` - the constraint was in the
database and the deploy was still blocked.

So applying a migration is two statements in the console, not one:

```sql
-- 1. the migration, exactly as the file carries it
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check
  CHECK (status IN ('draft','approved','issued','submitted','accepted','cancelled','returned'));

-- 2. the ledger row, with the checksum the migrator computes from the file
INSERT INTO schema_migrations (version, applied_at, checksum)
VALUES ('026_document_states', '2026-12-22T09:25:00.000Z', '<sha256 of the file text>')
ON CONFLICT (version) DO NOTHING;
```

The checksum is not invented and the file is never edited to match: it is
`crypto.createHash('sha256').update(<file text>).digest('hex')`, the same line the migrator runs
(`src/migrations.js:39`). Get it with:

```sh
node -e 'import("./src/migrations.js").then(m => console.log(m.listMigrations().map(x => `${x.version} ${x.checksum}`).join("\n")))'
```

Then prove both: the object the migration creates (catalog query) **and** the row
(`SELECT version, checksum FROM schema_migrations WHERE version = '...'`). A deploy that follows
must show `schema drift on production: success`; that check failing is the ledger row missing, not
a schema problem.

**Every migration is therefore a manual step by whoever holds the console.** `qayd_drift` is
read-only and `qayd_app` does not own the tables, so CI cannot do it and must never try.

## What production held on 2026-12-18

Measured in the Neon SQL editor after the cleanup of the accidental role-test company (id 20,
user 16), not remembered:

| table | rows | note |
| --- | --- | --- |
| companies | 3 | ids 11, 12, 14 |
| users | 4 | |
| memberships | 5 | 4 on company 11, 1 on company 14 |
| documents | 10 | company 11: 8 invoices + 1 purchase invoice; company 12: 1 invoice |
| accounts | 708 | the chart is mounted per company |
| journal_entries | 17 | |
| sessions | 141 | 133 before the role test; the sign-ins of the four test accounts added 8 |
| audit_log | 43 | |

All ten documents carry a 2026-12-16 timestamp, so none of them came from the rounds on the 18th.

The role test company (id 21, users 17-20, the four role accounts) was created and then deleted on
2026-12-18: the same one-transaction delete as company 20, with `SET qayd.company_id = '21'` first
because the tenant tables refuse a write without it. After it, every count above is back to the
measured value except sessions, which keeps the eight sign-ins the test made.

An earlier version of this table said "3 documents (one per company)". That was an assumption
dressed as a record: the real count was 10, and every one of them was created on the 16th, before
that line was written. A number in this file has to come from a query, or it does not belong here.

## A tenant table refuses a write until the session names a company

`memberships` (and every other tenant table with a forced policy) refuses an UPDATE from the SQL
editor with `TENANT_VIOLATION: row for company N, session is on none` until the session says who it
is working for:

```sql
SET qayd.company_id = '21';
SET qayd.user_id = '18';
```

The same applies to a `CREATE TABLE ... AS SELECT` over a tenant table, which is why a migration on
one of them has no backup table: the old value goes into `docs/perm-migrations.md` instead, in full.
A plain SELECT over `memberships` also fails without the SET.

## A table that becomes tenant-scoped needs its policy before the deploy, not after

The app checks isolation at boot: `assertIsolation` reads `pg_class` and refuses to start when any
tenant table is not both RLS-enabled and forced. So the order for a change that turns a table into
a tenant table is:

1. apply the schema statements to the database (see the two routes above),
2. then deploy.

Doing it the other way round fails the way 8099ce9 failed on 2026-12-18: the build succeeded, the
instance started, and it exited in under a second with

    Error: isolation check: row level security is not enabled and forced on memberships.
    Run src/db/schema.pg.sql first.

That failure is the guard working, not a bug: a version of the app that believes a table is
isolated must never serve requests against a database where it is not. The live instance keeps
running the previous commit, so the site stays up while the deploy is retried.

There is a short window in the other direction too: once a policy is applied, an older instance
that does not set the new session setting can stop seeing rows. Apply the schema and trigger the
deploy back to back, and check sign-in as soon as the new commit is live.
## A schema change needs its migration run before the deploy

`schema.pg.sql` is written so it can be applied to a live database: every column added after the
first release is an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. Nothing runs that file on a deploy,
so a database created before the column existed never gets it.

The app does try to apply the file at boot, and it cannot: it connects as `qayd_app`, and
`ALTER TABLE` needs the table owner; every table here belongs to `neondb_owner`. The boot logs that
and carries on, and the drift check decides whether the process may serve. Before that guard existed,
a database missing a column failed on its first query, from the Render log of 7ef0324:

    error: column "notes" of relation "accounts" does not exist
        at ... mountHandsChartAll (src/chart-mount.js:84)
    ==> Exited with status 1
    ==> Instance srv-dch8d77lot8c73a9rsfg-mzvd8 restarted

The build was green and the deploy hook answered 200. The process died on its first query, Render
kept the previous instance live, and `/api/version` stayed on the old commit. That is what a schema
drift looks like from the outside: a green Gate run, a healthy site, and the new code nowhere.

**Before deploying a change that touches `schema.pg.sql`:**

    DATABASE_URL=<owner connection> npm run migrate

It is idempotent: it applies the whole schema with `IF NOT EXISTS`, creates or updates the app role
when the provider allows it, and exits non-zero if isolation is not fully in place. Then deploy.

### Who can apply a migration, and why the answer is not "the CI"

On 2026-12-22 migration `026_document_states` shipped without being applied. The app booted, found
it pending, could not run it as its own role, and refused every write for twelve minutes
(`blocking:"work"`, reads served) until `main` was reverted. The schema and the data were untouched:
the migration never ran.

The lesson is not "let the CI apply it". The app role's inability to alter tables is the guard that
keeps a bad migration out, and handing that ability to a workflow would remove the guard. What was
missing was the step that refuses to deploy a migration the database does not have — and that step
exists now:

    scripts/migrate-preflight.mjs   # runs in the schema job, read-only, fails the deploy

It connects with the `DATABASE_URL` secret, which today is the read-only role **`qayd_drift`** — the
preflight only reads `schema_migrations`, so that secret is enough for it and **is not enough to
apply a migration**, and the two must stay different secrets. The preflight prints the role it
connected as, as a `::notice::`, so the answer to "what is this secret" comes from a run rather than
from anyone reading a secret.

### The migrator role: designed, waiting for the owner connection

Nothing below can be executed by an agent: it needs the owner connection, which only the owner
holds. Steps, ready for the day it exists:

1. **Create the role, as the owner** (Neon console → SQL editor on the project, or any owner
   connection):

        CREATE ROLE qayd_migrator LOGIN PASSWORD '<generated>';
        GRANT USAGE ON SCHEMA public TO qayd_migrator;
        GRANT CREATE, ALTER ON SCHEMA public TO qayd_migrator;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qayd_migrator;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qayd_migrator;
        GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO qayd_migrator;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qayd_migrator;

   It is `ALTER` on the schema's own objects, not `SUPERUSER`, and not the owner role itself.

2. **Store it as a separate secret**, `MIGRATE_DATABASE_URL`, never as `DATABASE_URL`: the deploy
   preflight must keep running as `qayd_drift`.

3. **Add a manual workflow**, `.github/workflows/migrate.yml`, `on: workflow_dispatch` only, that
   checks out, runs `npm run migrate` with `MIGRATE_DATABASE_URL`, and prints which migration it
   applied. No `push:` trigger, no schedule: a migration happens when a person asks for it, and the
   run records who asked and when.

4. **After it runs**, the ordinary Gate deploy goes through, because the preflight finds nothing
   pending.

**Until then:** a unit that needs a schema change is blocked. `9ccee72` holds the document-states
unit, waiting on `026_document_states`.

**What the app does about it now (applied 2026-12-18, commit 5337786):**

- At boot it applies `schema.pg.sql` when the connection is allowed to, and when the role cannot
  change the schema it logs one line and carries on instead of dying.
- It then compares the file with the database (tables, views, functions) and prints what is missing.
  A missing object stops the boot only when the migration itself failed as well.
- `GET /api/health` answers 200 with `missing_schema_objects: []`, or 500 with the list. It is the
  one endpoint to watch after a deploy.
- `npm run schema-drift` runs the same comparison against `DATABASE_URL` and exits 1 on drift; run
  it after every deploy.

The owner connection is still the only way to apply a change, because the app role cannot alter a
table. Keeping that migrate in the Gate workflow, with the credential in the repository secret
store, is still the parent's call and is not implemented.

**A missing column is a stop, not a warning.** A deploy whose instance exits on boot has not
deployed, whatever the dashboard's deploy list says. Read `/api/version`; it is the only answer.

## Before you say production is stopped, write to production

`/api/health` reports what the schema check found. It does not prove a person was affected. On
2026-12-22 a drift of five tables the schema file had not learned yet set `blocking:"work"` and two
reports to the owner said production was closed for writing. Measured at the time: a draft invoice
was created through the form at 10:12:07Z while the same minute's health answer read `ok:false`,
`blocking:"work"`, `columns_extra: 5`. The write went through; the report was wrong.

So the claim needs a write, not an inference:

1. Read `/api/health` and note `commit` and `checked_at`.
2. Make one real, reversible write on a test company through the product's own form (a draft
   document is the cheapest: it posts no entry and carries no number).
3. Report both: the health answer and the write's result, with the two timestamps.

The answer now says what it measures. `drift_level` is how much work is left (`none` / `work`);
`impact` is what it costs a person (`none` / `reads_degraded` / `writes_degraded`); `blocking` is the
old name for `drift_level`, kept until the monitors that read it move, and **removed on 29 Dec
2026** - a field that says "stopped" while the product writes is worse than no field. Nothing in the code refuses a
write because of drift - only a query that names a missing column or object fails, which is
`writes_degraded`, not "blocked".

## A migration is not applied until CI is green on the commit that needs it

Measured on 2026-12-23, and it cost ten minutes of a red health answer on production.

The order that looks careful — apply the migration, then push the code — is the wrong one. The
running build compares the database against its own `ID_TABLES` list on **every** `/api/health`
request, not once at boot. So the moment `038_api_keys` created `api_keys` on Neon, the live build
answered:

    ok:false  warnings:["id_tables: table api_keys has an id column but is not in ID_TABLES"]

That answer was true and it was the wrong build's question. It stayed red for ten minutes because the
first push carried a failing test (the tenant registry wants a view of every tenant table), so the
deploy never started and the window stretched.

The rule, from now on:

1. **CI green first.** All jobs on the commit that needs the migration: `tests`, `tests on Postgres`,
   `ui at 390 and 1280`, `schema drift on production`.
2. **The migration is part of the same change** as the code that reads the table — one commit, one
   push, not a migration tonight and the code tomorrow.
3. **Apply, then deploy inside the same few minutes.** The window between the two is red, and its
   length is the deploy's length. Nothing shortens it except not failing CI.
4. **Write the `schema_migrations` row by hand** with the file's own sha256
   (`sha256sum migrations/<file>.sql`), or the runner will try to apply an already-applied file and
   the checksum check will refuse it on the next boot.
5. **A red `id_tables` warning after a migration is expected, not a defect.** It clears when the build
   that knows the table lands. Confirm it with `/api/version` returning the new sha and the warning
   list empty, not with a restart.

## What has been verified on live, and what has not

Written 2026-12-24 so a later reader does not mistake "the header is right" for "the page works".

Verified in a real browser on `4893810` (`/`, `/invoices`, `/accounts`, `/settings/whatsapp`, `/pos`,
`/reports/vat`, `/reports/vat-year/export?format=print`): the CSP header is enforcing, every inline
script on each page has its sha256 in `script-src`, no `unsafe-inline`, no external script outside
the policy. On the print export, clicking `[data-print]` called `window.print` once and did not
navigate, and the table rendered 13 rows.

**Not verified: the customer portal.** `/partners/1/portal` on live redirected to a portal URL whose
token had expired and answered «الرابط غير صحيح». That is the token's state, not a finding about the
portal. The portal counts as unverified until someone opens it with a freshly minted token and walks
it; do not describe it as working before that.
