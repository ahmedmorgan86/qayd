# The `companies` tenant-scoped pass: what is done, what is left, and why

`companies` is the last tenant-shaped table without row level security. The policy is written and
measured in `migrations/042_companies_rls.sql` (branch `companies-rls-042-pending`), and it cannot
be applied until the code and the tests stop reading `companies` with nothing set: with the policy
on, such a read returns **no rows**, so an assertion about a company passes on an empty list.

Measured on Postgres with the policy applied, one file per database (`scripts/pg-parallel.sh`):
**266 test files, 144 failing at the start of the pass, 0 now.**

## The three shapes, and the one answer for each

A test needs a company id for one of three reasons. The answer differs, and using the wrong one is
worse than leaving the test red, because a test that runs against the wrong company passes.

| Shape | The question the test is really asking | Answer |
|---|---|---|
| Sign-in path | "the company of the person who signed up here" | `companyIdOf(db, email)` - reads the membership under that person's `qayd.user_id`, the way sign-in does, and leaves the tenant set |
| Seed | "the company the seed made" | `allCompanyIds(db)` / `allCompanies(db, cols)` - the seed itself asks for the platform grant before it looks for an empty installation, so its companies are installation-wide facts |
| Platform owner | "every company", or "a company that is not mine" | `withPlatform(db, fn)` - `setPlatformListing`, the grant the policy names, not a bare SELECT |

Fixtures that create a company use `createCompany(db, fields)`: the signup window
(`qayd.company_new`) for one statement, and the id back from `RETURNING`. A bare
`INSERT INTO companies` is refused by a row-level secured table, and forcing it would mean the test
no longer creates companies the way the product does.

## How a converted test is checked

Removing the policy and watching the test pass proves nothing: these are functional tests, and
without the policy everything works. The check that catches a test measuring nothing is to **break
the helper** and watch the test fail:

* `companyIdOf` answering with a company that does not exist -> `notifications`,
  `platform-settings-isolation` fail;
* `allCompanyIds` answering with an empty list -> `assets`, `approvals` fail;
* `setPlatformListing` doing nothing, **with the policy applied** -> `audit-immutable`, `platform`,
  `demo-banner` fail.

The platform class is the one that has to be measured *with* the policy on: without it the grant has
no meaning.

## Reverted on purpose: a wrong company is worse than a red test

These were converted mechanically, failed, and were put back rather than forced. Each needs a
company the helper cannot infer: a named second company, a company created mid-test, or the company
of a specific one of several signed-up people.

| File | Why the mechanical answer was wrong |
|---|---|
| `audit-actor-label` | the row must be written by the second user, not the first sign-up |
| `entries-duplicate` | the entry belongs to a company created after the first sign-up |
| `feature-gate-pos` | the account is the platform owner; "the company that person belongs to" is not the one meant |
| `approvals-actor-shape` | two people, two companies; the assertion is about the second |
| `chart-codes`, `chart-renumber` | a company is created inside the test and its chart is what is measured |
| `fx-documents` | three sign-ups; the documents belong to a named one |
| `notification-prefs` | reads a second company by name (`شركة تانية`) |
| `payment-lock` | two reads, two different companies across the file |
| `payments-http`, `supplier-payment` | a second company by name (`شركة أخرى` / `شركة تانية`) |
| `password-change` | the company is set from the newest row at a point where the actor is not the signer |
| `projects-http`, `session-revoke-audit`, `stocktake`, `recurring` | several sign-ups; the subject is one of the later companies |

Four more failed the conversion and are not yet classified - `payment-token-missing`,
`pg-lock-control`, `refusal-readonly`, `chart-codes` - because the mechanical answer *should* have
been right for them. They are the first thing to look at next, not a category.

## The measurement trap: a sweep without the policy measures nothing

The sweep builds its template database from the working tree (`src/db/schema.pg.sql`, then
`roles.pg.sql`, then `scripts/migrate.mjs`). `migrations/042_companies_rls.sql` lives on
`companies-rls-042-pending`, not on the batch branches, so a sweep run from a batch branch builds a
template **without the policy** and every test that reads `companies` with nothing set passes.

Two batches were measured that way and five files looked green while they were not. The rule, from
that: **put the file in the tree before the sweep** (`git checkout companies-rls-042-pending --
migrations/042_companies_rls.sql`, uncommitted, removed again before the commit) and check the
template once:

    psql -tAc "SELECT relrowsecurity FROM pg_class WHERE relname='companies'" qayd_par_template

`t` is the only answer that means the run below it measured anything.

## Three files that were never failing because of the policy

`app-nav`, `assistant-fab` and `companies-new` are red on Postgres **on `main`, with no policy at
all**. They are not part of this pass and fixing them is not a step in it:

- `app-nav` and `assistant-fab` render a page on an installation that has no company. SQLite seeds
  a demo company, Postgres does not, so the request answered `500 no company seeded` before it
  reached the navigation or the assistant button. The fix is the test's: make one company through
  `createCompany` and make no user, so the installation stays in its first-run state, which is what
  those checks are about.
- `companies-new` counted `memberships` and read a company's own rows with nothing set. The count
  goes through the person's own grant (the membership policy names `qayd.user_id` as well as the
  company, because sign-in asks "which companies do I belong to" before a company is chosen), and
  the per-company reads go inside that company.

## Where the pass stands

**Done: 0 failing.** Batches 1-19 are merged or in review (PRs #16-#37); batch 20 is PR #38 and
carries the last 23 files plus the three above.

Measured on Postgres with `migrations/042_companies_rls.sql` in the tree: one sweep of all 266
files gave 263 ok and 3 red (`portal`, `phone-primary-above-tabbar`, `whatsapp-start-message`),
and those three pass one at a time and passed in an earlier full sweep of the same tree - they are
flaky under parallel load, not policy failures. `app.test.js` was the last red one and is green
after its own commit.

The three shapes above still hold, and one rule joins them: a test that passes because it measured
nothing is worse than a red one. The check that catches it is to break the helper and watch the
test fail; removing the policy is not that check, because a functional test passes without it.
