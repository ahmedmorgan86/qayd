# Permission migrations, in order, with what changed

A membership stores its own copy of the permission matrix, written when the person accepts the
invitation. That copy does not follow a later change to the role defaults, so a change to what a
role may do reaches new invitations only. Every such change needs a one-off migration against the
rows that still hold the old default, and a line here. This file is the record: the console session
that applied it is gone, the row state is not.

The rule for every migration below: change a membership only when its stored matrix is **equal to
the old default in full** (`perms::jsonb = '<old json>'::jsonb`). A membership that differs by a
single key was set by hand and is left alone.

## 2026-12-18 - an accountant no longer manages people

Decision: an accountant keeps the books. Managing who is in the company is not that work, so
`people` closes completely; `settings` stays readable (the chart and the tax setup have to be
visible to whoever posts entries) and unwritable (a POST needs `create`, which the read-only
matrix does not have).

Old default for `accountant`, in full:

```json
{"invoices":{"view":true,"create":true,"edit":true,"delete":true},"pos":{"view":true,"create":true,"edit":true,"delete":true},"stock":{"view":true,"create":true,"edit":true,"delete":true},"partners":{"view":true,"create":true,"edit":true,"delete":true},"accounts":{"view":true,"create":true,"edit":true,"delete":true},"reports":{"view":true,"create":true,"edit":true,"delete":true},"payroll":{"view":true,"create":false,"edit":false,"delete":false},"settings":{"view":true,"create":false,"edit":false,"delete":false},"people":{"view":true,"create":false,"edit":false,"delete":false}}
```

New default: the same with `people` set to `{"view":false,"create":false,"edit":false,"delete":false}`.

Preview over production, all 9 memberships:

| company | user | role | stored perms | action |
| --- | --- | --- | --- | --- |
| 11 | 7, 8 | owner | null | none, reads the defaults |
| 11 | 9 | accountant | null | none, reads the defaults |
| 11 | 14 | viewer | custom | left alone |
| 14 | 9 | owner | null | none |
| 21 | 17 | owner | null | none |
| 21 | 18 | accountant | equal to the old default | **changed** |
| 21 | 19 | cashier | custom | left alone |
| 21 | 20 | storekeeper | custom | left alone |

Exactly one row matched. The update, with the full-equality guard in the WHERE:

```sql
SET qayd.company_id = '21';
SET qayd.user_id = '18';
UPDATE memberships SET perms = '<new json>'
WHERE company_id = 21 AND user_id = 18 AND role = 'accountant'
  AND perms IS NOT NULL AND perms::jsonb = '<old json>'::jsonb;
-- UPDATE 1
```

What the two `SET` lines are for: `memberships` is forced through row-level security, and without a
company on the session the write is refused with `TENANT_VIOLATION: row for company 21, session is
on none`. A `CREATE TABLE ... AS SELECT` over `memberships` fails for the same reason, which is why
this migration has no backup table: the old value is written here instead, in full.

Verified on the running site afterwards, signed in as each person:

| who | /people | /settings (read) | POST /settings | /entries/new |
| --- | --- | --- | --- | --- |
| accountant | 403 | 200 | 403 | 200 |
| owner | 200 | 200 | - | 200 |

Nothing else changed: the five memberships with a null matrix already read the new default, and the
three with a custom matrix were left exactly as they were.
