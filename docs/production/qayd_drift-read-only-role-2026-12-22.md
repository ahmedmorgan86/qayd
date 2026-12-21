# The read-only role behind the schema drift check

The drift job in `.github/workflows/gate.yml` compares the production database with
`src/db/schema.pg.sql`. Until 22 Dec it had no `DATABASE_URL` secret, so it printed SKIPPED and
measured nothing. This is the role that secret connects as, and how to undo it.

Database: Neon project `curly-dawn-89139670`, branch `production`, database `neondb`,
host `ep-misty-dew-bguwqikd.c-9.eu-central-1.aws.neon.tech`.

## What was created (22 Dec 2026, 01:55 EET)

```sql
CREATE ROLE qayd_drift LOGIN PASSWORD '<generated in the console, not written here>';
GRANT USAGE ON SCHEMA public TO qayd_drift;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO qayd_drift;
```

Nothing existing was altered or dropped. No data was read beyond `SELECT 1` and a `count(*)` on
`accounts`, and no value was returned from any row.

## What proves it

- `pg_roles`: `qayd_drift` has `rolcanlogin = true`, `rolsuper = false`, `rolcreaterole = false`.
- Read as the role: `SET ROLE qayd_drift; SELECT 1 AS ok, count(*) AS accounts_rows FROM accounts;`
  answered one row (`ok = 1`) with no permission error.
- `has_table_privilege('qayd_drift','public.accounts','SELECT')` = true,
  `... 'INSERT'` = false, `... 'DELETE'` = false, `has_schema_privilege(...,'USAGE')` = true.
- The secret `DATABASE_URL` in the repository now carries this role's connection string, so the
  drift job runs instead of skipping.

## One thing that is Neon's, not ours

`pg_auth_members` shows `qayd_drift -> neondb_owner` with grantor `cloud_admin` (Neon's own
control plane adds the creating role as a member when a role is made in the console). A
`REVOKE qayd_drift FROM neondb_owner` issued as `neondb_owner` succeeds with a warning and
changes nothing, because the grantor is not that role. It grants nothing new - the owner already
holds every privilege on the database - and dropping the role removes the membership with it.

## Rollback

```sql
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM qayd_drift;
REVOKE USAGE ON SCHEMA public FROM qayd_drift;
DROP ROLE qayd_drift;
```

Then delete the `DATABASE_URL` secret in the repository (Settings -> Secrets and variables ->
Actions), or the drift job goes red on a connection that no longer exists.

The role's password can be read again in the Neon console (Connect -> the role) for as long as the
role exists; it is not stored anywhere else.
