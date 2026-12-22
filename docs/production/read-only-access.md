# Reading production without write access

**Written 23 December 2026.** This is the documented read path. It exists so nobody has to reach for
the owner credential to answer a question about the live database.

## The connection facts (not secrets)

- Host: `ep-misty-dew-bguwqikd.c-9.eu-central-1.aws.neon.tech`
- Database: `neondb`
- Neon project `curly-dawn-89139670`, branch `production`
- Read-only role: **`qayd_drift`** — `LOGIN`, `SELECT` on every table in `public`, `USAGE` on
  `public`, and nothing else. Created 22 Dec 2026 for the schema drift job; the proof and the
  rollback are in `qayd_drift-read-only-role-2026-12-22.md`.
- App role: `qayd_app` — the role the product runs as. It can write, so it is not the read path.

The role's password is in the Neon console (Connect -> role) for as long as the role exists, and in
the repository's `DATABASE_URL` secret. It is not in the vault. When it should be, it goes in a vault
login named `qayd prod read-only`; it must not be copied into a chat, a document, or a commit.

## Rules for a read

1. `SELECT` only. No `INSERT`, `UPDATE`, `DELETE`, no DDL, no `TRUNCATE`. `qayd_drift` cannot do them,
   which is the point of using it.
2. Nothing that starts a transaction and leaves it open, and nothing that takes a lock for longer
   than a statement.

## The thing that will look broken: row-level security

`accounts`, `documents`, `payments` and the other tenant tables have `ENABLE ROW LEVEL SECURITY` **and**
`FORCE ROW LEVEL SECURITY`, so the policies apply to every role, including the table owner. The
policy reads the tenant from the connection:

```sql
SELECT set_config('qayd.company_id', '<company id>', false);
SELECT count(*) FROM accounts;   -- the rows for that company only
```

Measured on a database built from `src/db/schema.pg.sql` as `qayd_app` on 23 Dec 2026: with no
`qayd.company_id` set, `SELECT count(*) FROM accounts` and `... FROM documents` both answered **0**,
not an error. So a read with no tenant set looks like an empty company rather than a refusal, and a
number taken from it is wrong in the direction of "nothing is there".

A cross-company question therefore has to loop the company ids one connection at a time, or run as a
role the policies do not apply to. Neither `qayd_app` nor `qayd_drift` is that role.
