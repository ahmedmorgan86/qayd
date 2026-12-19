# Production data notes

Read-only observations about rows already in the production database. Nothing here is a
decision to change data: every entry says what was seen, how it was seen, and what was
decided about it.

## Company id 12 - شركة دلتا للخدمات (Delta Services)

**Verdict: demo seed, not a customer's company. Leave it alone.**

Seen on 19 Dec 2026 by reading the production database directly (Neon SQL editor, read-only
SELECTs). The evidence:

- The row is the second demo tenant created by `src/seed.js` in `seedIfEmpty`. Name, RIN
  `700800900`, activity code `6201` and phone `+20 100 111 1111` all match that file exactly.
- Created `2026-12-16T13:19:30Z`, six seconds after company id 11 (the first seed tenant,
  `13:19:24Z`). One seed run created both.
- Contents match the seed: 1 item, 1 partner, 1 document, 1 journal entry, 220 accounts.
  That entry carries `created_by = 'seed'` and `source = 'invoice'`.
- It has no memberships, which is how the seed builds it: the second company exists so
  tenant isolation is visible, not to be signed into.

The owner was told this is demo data and said not to touch it. Do not delete it, do not add
a member to it, do not rename it.

## Accounts in the production users table

Five users were present on 19 Dec 2026: the owner, two accounts created during invite and
role work on 16 Dec (each a member of one company), and two accounts with obviously test
names, one created 16 Dec and one on 18 Dec alongside a company named "role test".

Reported to the owner as an observation only. No row was changed.
