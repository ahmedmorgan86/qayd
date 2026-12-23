# Design rules

Rules that a test or a gate holds us to, so they are checked instead of remembered.

## A control is drawn by the product, never by the browser

A `<select>`, a bare `<button>`, and `input[type=date|month|time|number]` are drawn by Chrome
unless the stylesheet takes them over: the system face, a white field on a dark page, and the
system's own arrow. One shipped that way on the dashboard — two selects beside our own inputs,
in another font and another shape.

So:

1. `appearance` is reset on every `select` and every `button` (`appearance:none`).
2. The face is Cairo (`font-family:inherit` under a Cairo body), never the system default.
3. A select's arrow is ours: an inline SVG in `background-image`, flipped with the direction.
4. `option` and `optgroup` carry an explicit background and ink, because Chrome on Windows
   otherwise paints them with the system's own colours.
5. `color-scheme` follows the theme, so the popup, the caret, the scrollbar and the calendar
   glyph belong to the page they are on.
6. The rules live in both stylesheets — `src/ui.js` (the console shell) and `src/components.js`
   (the `q-*` system) — because a page uses one or the other, and a reset in one leaves the
   other native.

**Checked by** `node scripts/check-native.mjs <base-url>`: it walks the screens that carry
controls, at 390 and 1280, in both languages and both modes, and fails on any select or button
whose computed `appearance` is not `none`, and on any control not set in Cairo.

## An integer column is compared as an integer, on both engines

`postable`, `active`, `is_default` and the rest of the flag columns are `INTEGER NOT NULL DEFAULT 1`
in `schema.pg.sql` and in the SQLite schema. Writing `WHERE postable = TRUE` reads fine and passes on
SQLite, and on Postgres it is `operator does not exist: integer = boolean` — a 500 on the page, found
by `test/banks-http.test.js` on 23 Dec after it had already reached a deploy.

So:

1. A flag column is compared as a number (`postable = 1`), or filtered in code
   (`Number(row.postable) === 1 || row.postable === true`) when the row shape is shared.
2. `boolFlag(db, …)` is the only way a boolean value crosses into SQL.
3. Any new query is run once on Postgres before it is pushed. `test/banks-http.test.js` caught this
   one because it asks the page for a status, not for a string: a screen that answers 500 has a test
   that asks what it answers.

## The whole Postgres suite runs locally before every push, in four shards

241 files is six to eight minutes, which is longer than one command may run here, and the habit of
running "the first sixty-nine files" is exactly how a Postgres-only failure reached CI.

    sh scripts/pg-shards.sh          # all four shards, stops at the first red
    sh scripts/pg-shards.sh 2        # one shard
    sh scripts/pg-shards.sh --list   # which file is in which shard

A file's shard comes from its own name, so adding a test does not move the others between shards.

## A write that outlives the refusal that raised it

The issue path raises an approval request and then throws, and the route runs the whole issue inside
one transaction. On Postgres the throw rolled the request back, so a refused invoice left a company
holding a document nobody could approve and no request anybody could decide. On SQLite each statement
commits on its own, so the same code looked correct for months.

Anything that has to survive the failure of the unit of work that started it is written on a
connection of its own (`withSeparateConnection` in `src/db.js`), and the test that holds it asks over
HTTP - `test/approval-request-survives-refusal.test.js` - because asking the ledger directly commits
on its own and hides the rollback.

## A migration that adds a table turns the health check red until the code that knows it lands

`/api/health` compares the database with the code's own lists (`ID_TABLES`, the tenant list). Apply a
migration that adds a table while the deployed build has never heard of it, and the site answers
`ok:false` with `id_tables: table X has an id column but is not in ID_TABLES` until the new build
serves. Nothing is broken - `blocking:none`, no 5xx - but a red health check is what a monitor alerts
on, and an alert that means "a deploy is in flight" teaches people to ignore alerts.

The order that avoids it: the commit is green in CI first, then the migration is applied as the owner,
then the deploy runs. Measured on 23 Dec with `jobs` (037): red for the length of one deploy.
