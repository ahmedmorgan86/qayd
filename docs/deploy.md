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
