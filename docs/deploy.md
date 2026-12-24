# Deploying Qayd

The steps that are not obvious, in the order they matter. The runbook next door
(`deploy-runbook.md`) covers the host, the hook and the rollback; this page covers the database and
the checks after a deploy.

## A migration that creates something runs as the owner, before the deploy

`migrations/NNN_*.sql` files that create a table, an index, a policy or a function are applied by
hand, as `neondb_owner`, in the Neon SQL editor, **before** the deploy:

1. Open the Neon project, the branch the service uses, and the SQL editor.
2. Run the file exactly as it is. Every migration is written to be safe twice: `CREATE TABLE IF NOT
   EXISTS`, `CREATE INDEX IF NOT EXISTS`, `DROP POLICY IF EXISTS` before `CREATE POLICY`.
3. Check it landed: the table, index or policy is there, and `schema_migrations` has no row for it
   yet - the deploy writes that row itself.

The deploy then boots, the migration runner sees the object already exists, records the file as
applied without running it, and the health check answers `schema: no drift`.

Why not let the boot do it: the boot runs the migrations as the **application role**, and that role
must not be able to change the schema it runs on. A role that can rewrite its own tables can rewrite
its own permissions. On 21 Dec a boot as that role stopped with "permission denied for schema
public" and the service exited - the rule working, not failing.

## What not to do

- **Do not give `qayd_app` `CREATE` on `public`.** The application must not be able to change the
  schema it runs on. A migration that needs `CREATE` goes through the owner, by hand, before the
  deploy.
- **Do not put the owner's connection string in the application service.** The owner is for the SQL
  editor and for `scripts/restore.mjs`, run by a person. The service gets `qayd_app`, or the parts
  (`PGHOST`/`PGUSER`/`PGPASSWORD`/`PGDATABASE`) with that role's password.
- **Do not skip the check after a deploy.**

## After every deploy

    curl -s https://<host>/api/health | jq '{ok, drift_level, blocking, migrations: .reasons.migrations}'

- `ok: true`
- `drift_level: "none"`
- `blocking: "none"`
- `reasons.migrations: []`

Anything else is a deploy that did not finish, whatever the build log says. `/api/version` answers
the commit being served, which is the only proof that the deploy is the one that was asked for.

`ok` also requires that the newest backup is on the durable target with a matching hash: a copy that
is only on the container's own filesystem is gone on the next deploy, and a green light over a file
nobody can open is worse than a red one.

## Restoring a backup: the owner, the barriers, and the round trips

`scripts/restore.mjs` is the restore for a Postgres installation. The app's own restore screen
restores SQLite; on Postgres it writes a rescue snapshot and points here.

**It runs as the owner, and only as the owner.** The rows have to go into tables the migrations
place under FORCE row level security (60 of them), and the ledger triggers refuse a delete of a
posted entry. The app role can do neither. `DATABASE_URL` (or the `PG*` parts) must be the owner's
connection.

**What the script switches off, and puts back.** Three guards stand between a restore and the rows,
and each is an explicit step rather than a surprise:

| guard | why it blocks a restore | what the script does |
|---|---|---|
| `FORCE ROW LEVEL SECURITY` on a table | the policy applies to the table's owner too, and with `row_security = off` Postgres answers with an error, not a bypass | `NO FORCE ROW LEVEL SECURITY` on every forced table before the deletes, `FORCE` again before the commit |
| the ledger and tenant triggers | they refuse a delete of a posted entry, and a row for any company but the active one | `DISABLE TRIGGER USER` for the length of the transaction, `ENABLE` before the commit |
| the revokes on `audit_log` and `journal_lines` (migrations 008, 021) | nothing, for the owner | nothing: the revokes name `qayd_app`, so the owner writes those rows without touching a grant |

Everything above is DDL inside the one transaction, so a rollback puts every guard back. Measured on
a seed with the policy forced, as a role that is neither superuser nor `BYPASSRLS`: with the
`NO FORCE` step the restore loads 2,647 rows and `relforcerowsecurity` is `true` again afterwards;
with that one step removed it stops at the first table with `query would be affected by row-level
security policy for table "accounts"` and changes nothing.

**The cost of a restore is round trips, not query time.** The load used to be one `INSERT` per row:
the 2,197-row production backup was 2,197 statements, and on a hosted database at 30-50 ms per round
trip that is over a minute before anything else. Rows now go in as multi-row statements, chunked so
no statement asks for more than 60,000 bound parameters (Postgres refuses above 65,535): the same
backup is **12 statements**. Measured on a 2,647-row / 68-table dump: 2,647 statements -> 12, and a
local restore 589 ms -> 395 ms. The local number barely moves because a localhost round trip is
about 0.2 ms - the round-trip count is the number that matters, and it is the one a hosted database
multiplies.

`COPY ... FROM STDIN` would be marginally faster still, and was deliberately not used: it needs a
new production dependency (`pg-copy-streams`) and its own escaping and type rules in the one path
that has to be right, for a gain that disappears once the round trips are gone.

## The app role exists before the baseline runs

`schema.pg.sql` grants to `qayd_app`, and `roles.pg.sql` is what creates it. On an empty cluster the
baseline therefore ran before the role existed and stopped at the first `GRANT` with `role
"qayd_app" does not exist` - which is the first minute of a new Neon project, and it is also where a
restore would have begun. `scripts/migrate.mjs` now creates the role itself, before the first step,
and says so rather than failing at a grant.

Measured on a cluster with the role dropped: with that step, migrations finish (72 tables, 60 forced
RLS, 49 security-invoker views) and `qayd_app` is created by the migration; with the step removed,
the same run stops at `schema.pg.sql failed: role "qayd_app" does not exist`.

This is not covered by the parallel test suite on purpose: it needs a cluster where the role does not
exist, and the role is cluster-wide, so a test that dropped it would break every other test running
beside it.
