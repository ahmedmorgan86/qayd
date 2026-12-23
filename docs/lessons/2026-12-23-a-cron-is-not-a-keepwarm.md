# A cron on GitHub is not a keepwarm

Measured 23 Dec 2026, on this repository, the hard way.

## What we believed

`.github/workflows/keep-warm.yml` runs `*/10 6-23 * * *`: 108 pings a day at the site's
`/api/health`, so the free Render instance never sleeps during the hours people use the product.

## What actually happened

The run history for the last two days:

| run | created |
| --- | --- |
| 17 | 2026-12-23 00:26Z |
| 16 | 2026-12-22 20:01Z |
| 15 | 2026-12-22 13:39Z |
| 14 | 2026-12-22 03:22Z |
| 13 | 2026-12-21 22:13Z |
| 12 | 2026-12-21 14:32Z |

Three or four runs a day, not 108. GitHub delays and drops scheduled runs, more so on a busy
account, and it does it silently: the workflow shows `active`, the schedule shows the right cron,
and nothing anywhere says "I did not run". The instance slept from 00:26Z onwards, and the first
person to open the app after that paid for a cold start without knowing why.

## The rule

**A keepwarm must live outside the thing being kept warm, and outside any scheduler that is
allowed to skip.** A Cloudflare Worker cron, a cron on a machine we control, a paid uptime pinger.
GitHub Actions scheduled workflows are best-effort by design and are not a heartbeat.

Two corollaries from the same afternoon:

- A cron that runs is not a cron that ran. Check the run list and count the runs against the
  schedule, not the green badge on the workflow.
- Keep the pinger's target the *app*, not the provider behind it. On 23 Dec the WhatsApp provider
  was answering in 0.55s while the app itself had been asleep for twelve hours; the person at the
  screen read that as "WhatsApp is down".
