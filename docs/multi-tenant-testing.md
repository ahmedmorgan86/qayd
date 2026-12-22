# Testing what is multi-tenant

Qayd is multi-tenant in the database, not in the application: every table carries a row policy that
compares `company_id` with the tenant on the connection, and `setTenant()` sets that tenant. A test
that reads one company in a clean context proves the policy works. It does not prove that a screen
which walks over several companies reads the right one for each.

That gap shipped a real defect on 21 December. The `/platform` page built its cards with
`Promise.all` over every company. Each read sets the tenant before it reads, and a request holds one
connection, so the reads interleaved: the last tenant set won for all of them, and three companies
with no settings rows at all each showed another company's plan and trial date. The single-company
isolation test was green the whole time, because it never asked the page.

## The rules

1. **A screen that loops over more than one tenant gets a test that asks the screen.** Render the
   page (or call the route) with at least two tenants that have different data, and assert that each
   one shows its own. `test/platform-settings-race.test.js` is the model: three companies, one with
   settings, two emptied, and the page's own HTML counted.
2. **Never start tenant-scoped reads together on one connection.** `Promise.all` is right for
   independent work and wrong for work that sets shared connection state first. Where a loop must
   read per tenant, run it in order (`sequentially` in `src/server.js`). If a loop genuinely needs
   to run concurrently, give each item its own connection with `withConnection`, and say why in a
   comment.
3. **Watch the new test fail on the old code.** A test written after the fix passes for a reason
   nobody checked. Revert the fix locally, run the test, read the failure, then restore. The
   `/platform` test reports "the trial is drawn on 0 cards, not one" against the old route.
4. **A test that pins its own database must say so explicitly.** Set `QAYD_DB` when the test needs
   SQLite; set or leave `DATABASE_URL` when it must run on Postgres. A file that sets `QAYD_DB` and
   leaves `DATABASE_URL` to the environment measures whichever one the environment happened to have.
5. **Name the template when reporting a Postgres result.** `scripts/pg-parallel.sh` builds its
   template from `src/db/schema.pg.sql` + `roles.pg.sql` (the CI shape) or from `scripts/migrate.mjs`
   (the production shape). Two templates, two answers; a number without its template is not a
   measurement.
6. **A cluster that is not UTF8 lies about text.** `length()` counts bytes on SQL_ASCII, so a query
   that measures an Arabic description returns 27 where UTF8 returns 20. `pg-suite.sh` and
   `pg-parallel.sh` create their databases with `ENCODING 'UTF8' TEMPLATE template0`; a hand-built
   database must do the same.

## The suite

- SQLite, the whole suite: `node --test --test-concurrency=8` (serial exceeds the command limit).
- Postgres, the whole suite in parallel: `PGBIN=/tmp/pg16x/bin PAR=10 sh scripts/pg-parallel.sh`.
  Results append to `/tmp/qayd-par-out/results.txt`, so a sweep killed by a timeout keeps what it
  found. `PG_SINGLE=1` (default) matches CI; `PG_SINGLE=0` is the pool production runs.
- One file on Postgres: `sh scripts/pg-parallel.sh --one test/whatever.test.js`.

## Proving a refusal on Postgres

A refused statement aborts the transaction it ran in, and every statement after it on that
connection fails with `25P02` whatever it was. A test that attempts several refusals in one
transaction therefore reports four refusals where it measured one, and a green run can mean the
first refusal worked and nothing after it was tried.

Give each attempt its own connection. Measured on 22 December while checking that a posted entry
cannot take new lines: on one connection the insert was refused by the trigger and the three
statements after it failed as `25P02`; on one connection each, the trigger refused the insert, the
grant refused the update (`permission denied for table journal_lines`), the trigger refused the
entry update and the line delete, and `audit_log` refused its update the same way.
