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

## What not to do

- Do not re-enable Auto-Deploy as a "backstop" and leave it undocumented. If it is ever turned on,
  this page says so, and the reason is written down.
- Do not print, copy or paste the hook URL anywhere but the secret store.

## A local gate failure is a stop

If `npm test` or `npm run gate:ui` fails locally, the push does not happen, whatever CI might say
afterwards. CI passing later does not make the push fine; it means the failure went unseen. If the
local gate is wrong about something - a route that is not a page, a check measuring the wrong thing -
fix the gate first, prove it green locally, then push.

## A schema change needs its migration run before the deploy

`schema.pg.sql` is written so it can be applied to a live database: every column added after the
first release is an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. Nothing runs that file on a deploy,
so a database created before the column existed never gets it.

The app cannot migrate itself at boot. It connects as `qayd_app`, and `ALTER TABLE` needs the table
owner; every table here belongs to `neondb_owner`. What the app does at boot is use the column, so a
database missing one fails like this, from the Render log of 7ef0324:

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

**The proposed permanent fix (not applied; needs the owner's decision):** run that same command as a
step in the Gate workflow, before `deploy to Render`, with the owner connection held in the
repository secret store. That keeps the credential out of the service's start command, keeps the
migrate in the same run that deploys, and means a red migrate blocks the deploy instead of shipping
code that cannot boot. It is deliberately not put in the service start command: the start command
runs as `qayd_app`, which cannot alter a table.

**A missing column is a stop, not a warning.** A deploy whose instance exits on boot has not
deployed, whatever the dashboard's deploy list says. Read `/api/version`; it is the only answer.
