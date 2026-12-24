# Turning on the `companies` policy in production: the order, and the way back

Approved by the owner on 2026-12-24: "نسخة احتياطية كاملة الأول، وبعدها تفعيل ومراقبة أول 10 دقايق".

## Before anything

1. **A backup that has been restored, not a file that exists.** Take one through `/platform` (the
   platform owner's by-hand backup), download it, and load it into a scratch database here. A backup
   nobody opened is not a backup.
2. **The rollback is written and pasted-ready** - `docs/production/companies-rls-rollback.sql`.
3. **The prerequisite is live**: the API-key tenant fix (`#18`, live in `cacb170`). Without it, the
   first request made with a valid key after the policy lands answers 500 instead of working.
4. **The tenant-scoped pass is stopped at a clean point.** Turning the policy on while test files are
   half-converted measures nothing and hides which failures are the policy and which are the pass.

## The order

| Step | What | How it is checked |
|---|---|---|
| 1 | Backup | restore it into a scratch database, count rows against production's own count |
| 2 | Apply `migrations/042_companies_rls.sql` as the owner (Neon SQL editor, `neondb_owner`) | `pg_class.relrowsecurity` and `pg_policy` say the policy is there |
| 3 | Watch for ten minutes | `/api/health` ok, no 5xx in the log, response time before vs after |
| 4 | Walk the four paths by hand | see below |
| 5 | If anything is wrong | paste the rollback, then say so - do not debug first |

## The four paths, walked by hand, not waited for

* **A customer opens their own company** - sign in, load a report, open an invoice.
* **A customer reaches for another company** - the platform page's "open the company" for a company
  that is not theirs must refuse, and a crafted `?company=<id>` must not switch them.
* **A new company signs up** - the signup window is the one INSERT that has no company yet.
* **Reports and invoices** - the two heaviest screens, because a policy that is right but slow is
  also a finding.

## What "slower" would mean

The policy adds a subquery against `memberships` to every read of `companies`. That table is small
and indexed on `user_id`; if a page slows by more than noise, the policy is being evaluated in a way
that needs a look, not a shrug.
