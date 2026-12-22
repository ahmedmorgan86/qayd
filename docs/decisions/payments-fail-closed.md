# A database without the payment guard takes no payments

**Decided:** 23 December 2026. **Applies to:** `recordPayment` in `src/ledger.js`.

## The rule

A collection carries a token from the form it was submitted from. The token is written to
`payment_tokens (company_id, token)` inside the same transaction as the payment, and the primary key
on that pair is what refuses a double submit: the second request dies on the key before a second
payment exists.

If that insert fails because the table is not there, or the role may not write it, **the payment is
refused**. The caller gets `payment_guard_missing` with status 503, the person at the till gets a
sentence that names the missing table and asks for the migrations to be run, and `/api/health`
answers `reasons.other` with a line saying collections are refused on this database. No payment row
and no journal entry is written.

## Why this and not the weaker check

Until 23 December the code fell back to a duplicate check on the payment itself: same document,
amount, day and method, read under the document lock. That fallback is wrong in both directions. It
cannot stop two collections a second apart with the same shape from being the *second* one that is
refused when both were genuine, and it is not the guarantee the guard gives. More importantly, the
failure it is meant to prevent is a customer being charged twice, and that is the one failure in this
product that cannot be undone by an edit: the money has left the account.

So the choice is between stopping collections and risking a double collection. Collections stop.

## What it costs

If production loses `payment_tokens` or its write grant, nobody can record a payment until the
migrations run. That is loud, it is visible on the health check before anyone phones, and it is
recoverable in one statement. A double collection is not.

## What it does not change

- A request with no token at all still uses the same-document fallback. That is a different case: the
  guard table is there and the client sent nothing to put in it.
- The guard row is still linked to the payment it guarded, so a refused replay can be traced.
- Refunds, invoices, and every other write are untouched.

## Where it is enforced and measured

- `src/ledger.js` — the refusal, and the comment that explains it at the line.
- `src/server.js` — the `/api/health` line a monitor reads.
- `test/payment-token-missing.test.js` — takes the table away and pays an invoice, on SQLite by
  dropping it and on Postgres by staging the driver's answer, and asserts no payment row survives.
