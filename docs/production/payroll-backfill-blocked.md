# The payroll `source_id` backfill cannot run: posted entries are immutable

Measured on production 23 Dec 2026, branch `br-weathered-lab-bg0w7kep`, after `035_payroll_entry_check`
added `payroll_entry_has_run CHECK (source <> 'payroll' OR source_id IS NOT NULL) NOT VALID`.

    payroll entries: 2
    without a run link: 2
    named by a run (payroll_runs.journal_entry_id): 1
    named by nothing: 1  -> entry 50, company 32, date 2026-11-30, period 2026-11, entry_no 13, memo "رواتب 11-2026"
    runs pointing at more than one entry: 0

The backfill was written and run, and the database refused it:

    ERROR: IMMUTABLE: posted journal entries cannot be changed or deleted (SQLSTATE P0001)

That refusal is the product working as designed: a posted entry is history and the trigger protects
it. So the backfill is not a migration problem, it is a decision:

1. **Leave it.** The check stays `NOT VALID` for good. Every new payroll entry must name its run; the
   two entries written before the link existed sit outside it, exactly as they sit outside the partial
   index from 029. Nothing is at risk and nothing is cleaned up.
2. **A controlled one-off.** Inside one transaction: disable the immutability trigger, run the update,
   re-enable it. This edits posted books, so it needs the owner's explicit yes and a written record of
   the two rows it touched.
3. **Resolve the orphan first.** Entry 50 is on the proof company and no run names it: it is the
   duplicate the double-post defect left behind. Deleting or reversing it is a book decision, and it
   is the owner's.

Until one of those is chosen, `VALIDATE CONSTRAINT` cannot run: one row still has no run, so the
validate would fail on the data rather than on the code.

## The decision: option 1, and it is final until the owner says otherwise

The owner chose to leave it, on 23 Dec 2026, in these terms: do not touch posted books.

- `payroll_entry_has_run` **stays `NOT VALID` permanently**. Every new payroll entry must name its run;
  the two entries written before the link existed sit outside the constraint, the same way they sit
  outside the partial index from 029.
- **No `VALIDATE CONSTRAINT`**, no trigger disabled, no posted row edited.
- Entry 50 stays exactly as it is: not reversed, not deleted. Resolving it is a book decision that
  belongs to the owner and is not urgent.

The check is therefore a fence for everything written from 23 Dec 2026 onward, not a statement about
what was written before. If a payroll entry is ever written without `source_id` after 035, that is a
defect in the code and it is worth a report the same day.
