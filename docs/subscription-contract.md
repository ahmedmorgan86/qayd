# The subscription contract

The owner's words, recorded before anything is built, so the build starts from his decision
and not from a paraphrase of it.

## What the customer sees

- The days left on the subscription are shown inside the app.
- The app tells them before it ends, at **seven days, three days and one day**.
- When it ends, the app **locks them out completely**: no login at all. Not read-only.
- The owner is told that the subscription ended.
- The owner has a screen to re-activate or stop it by hand, with an end date.

## What is never allowed

- **Data is never deleted.** The lock is on access, not on the record. Re-activating restores
  the same books, the same entries, the same invoices.
- No cascade, no cleanup job, no "expired accounts" sweep that removes anything. There is no
  code path in this product that deletes a company's data because of a date.
- The lock is not a UI-only hide. It is checked **on the server, on every authenticated
  route**, so a stale tab or a typed URL cannot walk past it.
- A live session ends at the moment the subscription ends: the next authenticated request
  answers with the locked state, and the client leaves the screen and shows the expiry message
  instead of failing quietly or retrying in a loop.

## What the locked state must do

- Say why, in the person's language, and who to contact.
- Offer the way out: the owner can reach manual activation from the locked screen itself, or
  from a link in the message he receives.

## How money works for now

Manual activation, because there is no payment gateway. The owner marks a company paid until a
date on a screen, and the account reads that date. Paymob stays untouched until it is out of
review and the owner decides otherwise. A lot of Egyptian SaaS starts this way, and it is
honest as long as the customer knows what they are buying.

## How to test it

The way the owner would: sign in, keep the tab open, move the end date past now, then act in
that tab. The first action lands on the locked screen.
