# Alerts go to the log and to the agent, not to Ahmed's phone

Decided by the owner on 2026-12-24, after ten alert mails reached his phone overnight about things
that were not outages: «مش على موبايل أحمد. خليها تروح لصندوق الوكيل/اللوج، وأي عطل حقيقي (الموقع
واقع أكتر من 5 دقايق) يوصلك انت وتقولي أنا، وأنا اللي أقرر أبلّغه ولا لأ.»

## What the product does

`src/alerts.js` records every alert it would have sent in the `alerts` table and prints the reason to
the log once per boot. It only sends mail when `QAYD_ALERT_EMAIL` is set and a mail sender is
configured; with neither set the row says `delivered = 0, code = no_recipient` and the log line says
why. The `/platform` card shows the same rows, so "did anything go red overnight" is answerable
without a mailbox.

That means the default is already the decided behaviour: **no recipient, no mail to a person.** The
sender address and any recipient remain the owner's to set; nothing here invents one.

## What reaches the agent, and then the owner

A real outage is a red `/api/health` that persists. The health watch
(`wakeschedule-01MAZC6BATHPE234Z2W6PWJQC`) reads `/api/health` every fifteen minutes through the
waking hours and wakes the builder on 5xx, `ok !== true`, or `blocking !== none`. The builder tells
the owner. The owner decides whether Ahmed hears about it.

So the chain is: the product logs and records → the watch notices → the agent says so → the owner
decides. A mail to a phone is not part of it.

## The lesson that produced the rule

An alerting system that mails a sleeping person about a stale backup teaches them to ignore alerts.
The signal has to cost the person something only when the product is actually down.
