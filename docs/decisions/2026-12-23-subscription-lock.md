# An ended subscription makes the books read-only, never locked

Decided 2026-12-23 by a 3-0 internal vote. It is a product decision, not the owner's,
because it is already written down as a promise and a decision that breaks a published
promise is not a free choice.

## The decision

A company whose trial ends or whose subscription lapses keeps every screen, every print
and every export. It stops taking new work: adding, editing, posting and issuing answer
403 with a screen that says so. No session is invalidated and no one is shown a door.

## The votes

- **Build agent — read-only.** The promise is published on the signup page in the owner's
  own words: if the trial ends without payment the account stays readable and its data
  stays, it is not closed (`subscriptionTerms` in `src/plans.js`). A lockout would make the
  product contradict itself on its first day, and it would hold a customer's own books —
  theirs by law — behind a payment wall.
- **Audit agent — read-only.** The code already says it: `subscription.js` answers
  `readOnly: true` at expiry, and the comment above it states that a company with no date
  at all must not have its books closed.
- **Coordination — read-only.** A published promise made in the owner's name does not get
  changed by an internal decision.

## What is already built, so nothing changes tonight

`src/server.js:1373`: every write from a company whose subscription ended answers 403 with
the read-only screen. Reads, printing and exporting stay open. The platform operator is
exempt because turning the subscription back on is their job, and signing out is exempt
because a person must always be able to leave.

## What a lockout would have cost, if it had won

The 403 path would become a lock screen, sessions would be invalidated at expiry, and the
signup copy would have to be rewritten — a change to a published promise, which needs the
owner's word, not a vote.
