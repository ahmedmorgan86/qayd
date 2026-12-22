# Putting row level security on `companies` - design, not applied

**Drafted 23 December 2026.** Nothing here is executed yet. Measured facts first, then the policy,
then what has to be true before it can be applied.

## What is true now (measured)

- `companies` is the only tenant-shaped table with `relrowsecurity = false`; the other 57 tables have
  it on **and** forced. Measured on production 23 Dec (Neon, `neondb`) and on a database built from
  `src/db/schema.pg.sql`.
- The application connects as **`qayd_app`**, `rolbypassrls = false` (5 connections on production
  when measured). The owner role `neondb_owner` has `rolbypassrls = true` and is only used by the
  console and by migrations. So RLS does protect the application.
- `memberships` already carries the read a policy needs:
  `tenant_read` = `company_id = current_setting('qayd.company_id')` **or**
  `user_id = current_setting('qayd.user_id')`.
- `setTenant` / `setActor` in `src/db.js` set `qayd.company_id` / `qayd.user_id` transaction-locally
  inside a request, and refuse to run outside `withConnection()`.

## Who reads `companies`, and with what set

| code path | what it reads | connection state |
| --- | --- | --- |
| `Auth` session load (`src/auth.js:187`, memberships join companies) | the companies the person belongs to | `qayd.user_id` |
| `L.listCompanies` for the platform owner (`src/server.js:1213`) | every company | nothing |
| `L.getCompany`, document headers, backup, chart-mount | one company | `qayd.company_id` |
| signup (`src/server.js:937`) | INSERT one company | nothing yet - the row does not exist |
| `plan-limits.js`, `company.js` archive/delete | one company | `qayd.company_id` |

Two paths read more than one company row, and only one of them is the platform owner. The login path
is legitimate for any person: it is how the company switcher knows what to offer.

## The policy

```sql
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_read ON companies FOR SELECT
  USING (
    id = NULLIF(current_setting('qayd.company_id', true), '')::bigint
    OR current_setting('qayd.platform', true) = 'on'
    OR id IN (SELECT m.company_id FROM memberships m
               WHERE m.user_id = NULLIF(current_setting('qayd.user_id', true), '')::bigint)
  );

CREATE POLICY tenant_write ON companies FOR ALL
  USING (id = NULLIF(current_setting('qayd.company_id', true), '')::bigint
         OR current_setting('qayd.platform', true) = 'on')
  WITH CHECK (id = NULLIF(current_setting('qayd.company_id', true), '')::bigint
              OR current_setting('qayd.platform', true) = 'on'
              OR current_setting('qayd.company_new', true) = 'on');
```

The subquery on `memberships` is itself filtered by `memberships`' own policy, which is why it needs
`qayd.user_id` set rather than a new grant: the two policies agree instead of one opening the other.

## The two code changes that must land with it

1. `qayd.platform = 'on'`, transaction-local, set in the same `withConnection` that lists companies
   for the platform owner, and nowhere else. A session-level flag left on would open every row for
   the rest of that connection's life, which is the mistake this whole item is about.
2. `qayd.company_new = 'on'`, transaction-local, set only around the signup INSERT, so the one write
   that legitimately has no tenant yet is named instead of being allowed by an empty `current_setting`.

## What has to be measured before it is applied

On a database built from `schema.pg.sql`, as `qayd_app`, never as the owner:

1. Signup still creates a company (the `company_new` path), and the same signup read back with
   `qayd.company_id` set finds it.
2. `SELECT * FROM companies` with **no** setting returns 0 rows, not an error.
3. With `qayd.company_id = 11`, only company 11's row comes back; company 32's row does not.
4. With `qayd.user_id = <a member of 11 and 12>` and no tenant, exactly 11 and 12 come back - the
   company switcher's query, unchanged.
5. With `qayd.platform = 'on'`, every company comes back - the platform page.
6. A write to another company's row (`UPDATE companies SET name_ar=... WHERE id=32` with tenant 11)
   changes nothing and is refused, not silently ignored.
7. The full suite on Postgres, and `/api/health` still green afterwards.

## Found while preparing the code: three installation-wide readers

Enabling the policy changes what `SELECT ... FROM companies` answers on a connection with nothing
set, and three jobs read that table as an installation rather than as a company:

| where | what it does | why it breaks under the policy |
| --- | --- | --- |
| `src/backup.js:196` | lists every company id to dump them | a dump with no grant would hold **no company at all** |
| `src/chart-mount.js:81` | mounts the chart for every company | a first run would mount nothing |
| `src/seed.js:10` | counts companies to decide whether to seed | an empty count on a database that has books |

Each of them is the platform owner's work, not a company's, so each must set the same
`qayd.platform` grant inside its own transaction before the read - and the backup one is the reason
this cannot be applied in the same breath as the code: a policy that quietly turns backups into
empty files is worse than the exposure it closes. They are listed here so the measurement list above
grows by three before anything is applied:

8. A backup taken under the policy still contains every company (row count compared with the same
   dump before the policy).
9. `chart-mount` on a fresh database mounts the chart for every company.
10. `seed` sees the companies that exist.

## What this does not fix

It does not stop the owner role from reading everything, and it should not: migrations need that. It
narrows what a compromised **application** connection can read to the person's own companies, which
is the exposure the verifier named.

## Status: measured, not shipped (23 December 2026, 01:00 EET)

The policy is written and the ten measurements were run on a database built the way production is
built (`schema.pg.sql` + `roles.pg.sql` + the numbered migrations) as `qayd_app`:

| measurement | result |
| --- | --- |
| signup INSERT inside the named window, with `RETURNING id` | works (id returned) |
| the same INSERT with no window | refused, `new row violates row-level security policy` |
| `SELECT * FROM companies` with nothing set | **0 rows, not an error** |
| with `qayd.company_id = 1` | 1 row, id 1 |
| with `qayd.user_id = <member of 1 and 2>` and no tenant | 2 rows - the company switcher's query |
| with `qayd.platform = 'on'` | every company |
| `UPDATE companies ... WHERE id = 2` with tenant 1 | 0 rows changed, no error |
| backup before the policy vs after | rows 8 = 8, companies 5 = 5, identical |
| that same after-copy restored into an empty database | 8 rows restored, companies 5, memberships 2 |
| chart-mount and seed under the policy | 5 companies, 5 applied; seed left 5 |

Two things were found while doing it, and both are recorded in the SQL:

1. `INSERT ... RETURNING` also reads the row back, so the signup window has to be on the **SELECT**
   policy as well as the write policy. Without that the signup fails with "new row violates row-level
   security policy" and the message says nothing about why.
2. The dump's company list runs on the lighter writer handle that `onOwnConnection()` builds, which
   carries `prepare` and not the driver's helpers; the grant falls back to a `set_config` through
   `prepare`, inside that writer's transaction.

**Why it is not applied:** with the policy in place, **26 of 40 test files fail on Postgres**, because
they (and a few code paths) read `companies` with nothing set - `SELECT id FROM companies ORDER BY id
DESC LIMIT 1` in a fixture, a company list in a route. That is the policy working, and it is a
code-wide pass: each of those reads has to say which of the three grants it is using. The migration
therefore sits at `docs/production/companies-rls-031.sql.pending` and is not in `migrations/`, so
nothing applies it by accident - a migration in that directory runs on every boot and on every test
database.

The work that remains, in order: the test helpers that read `companies` as a fixture, then the routes
that list companies, then the twenty-six files one at a time until the Postgres suite is green with
the policy applied, and only then does it become migration 031.
