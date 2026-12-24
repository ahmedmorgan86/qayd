# The `companies` tenant-scoped pass: what is done, what is left, and why

`companies` is the last tenant-shaped table without row level security. The policy is written and
measured in `migrations/042_companies_rls.sql` (branch `companies-rls-042-pending`), and it cannot
be applied until the code and the tests stop reading `companies` with nothing set: with the policy
on, such a read returns **no rows**, so an assertion about a company passes on an empty list.

Measured on Postgres with the policy applied, one file per database (`scripts/pg-parallel.sh`):
**266 test files, 144 failing at the start of the pass, 48 now.**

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

## Where the pass stands

Done and merged or in review: batches 1-17 (PRs #16-#34), 144 -> 48. The 48 that remain are
hand work, grouped by shape rather than by file: platform grant, named company, or a fixture that
creates its own company.
