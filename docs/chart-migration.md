# Folding the old flat codes into the workbook's chart

Two live companies (11 and 12) were created before the chart work and kept two parallel trees: the
workbook's own accounts and a set of flat accounts at Qayd's first numbering (1000, 1200, 4100 …).
The postings sat on the flat ones, so the chart showed two accounts named الأصول and two named
العملاء, and a reader could not tell which one held the balance.

The workbook's numbering wins: the flat accounts were folded into the workbook's codes and deleted.

## What ran, on 2026-12-18

One transaction per company, with the immutability trigger on `journal_lines` disabled inside that
transaction only (`ALTER TABLE … DISABLE TRIGGER immut_line_upd`, then `SET CONSTRAINTS ALL
IMMEDIATE`, then re-enabled) because the account code of a posted line had to change and the trigger
refuses every update. Nothing else about a line was touched: no amount, no entry, no date.

Guards inside each transaction, all of which would have aborted the whole thing:

- every target code exists in that company's accounts;
- after the move the entry totals still balance (debit = credit);
- the company's trial-balance total is the same number it was measured at before the move;
- no line points at an account that no longer exists.

| company | journal lines moved | items | document lines | payments | parent links | accounts deleted | trial total (cents) before = after |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 11 | 49 | 3 | 11 | 1 | 19 | 24 | 12,869,200 |
| 12 | 3 | 1 | 1 | 0 | 19 | 24 | 570,000 |

Audit rows: `audit_log` entity `chart`, action `merge_flat_codes`, one per company, with the counts
and the trial total in `details`.

## The map (flat code → workbook code)

1000→1, 1100→1101, 1200→1103, 1300→1105, 1400→110801, 1500→12, 2000→2, 2100→2101, 2200→210501,
2300→210502, 2400→210503, 3000→3, 3100→3101, 3200→310301, 4000→4, 4100→4101, 4200→4201,
4900→4102, 5000→5, 5100→51, 5200→53, 5300→52, 5400→5304, 5500→540102.

`1110` is deliberately not in the map: that account is already the workbook's own «أعمال منفذة لم
تُفوتر», correctly placed under 11, and it keeps its five lines.

## After

- `/accounts` shows 220 accounts for each company, one root named الأصول, workbook codes only.
- Trial balance is unchanged to the piaster: 128,692.00 for company 11, 5,700.00 for company 12.
- `test/chart-codes.test.js` now checks that every account code used by journal lines, items,
  document lines and payments exists in `accounts`, so this cannot come back unnoticed.
