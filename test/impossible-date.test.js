// 31 February was a date the product accepted. parseDayFirst checked day <= 31 and month <= 12 and
// never that the day exists in that month, so an entry posted dated 2026-02-31 in period 2026-02,
// an invoice issued with the same date, and 29 February 2026 was accepted in a year that is not a
// leap year. Worse than the nonsense date: new Date('2026-02-31T09:00:00.000Z') rolls over to
// 2026-03-03, so the payload sent to the authority carried a different date from the document.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDayFirst } from '../src/i18n.js';

const IMPOSSIBLE = ['31/02/2026', '30/02/2026', '29/02/2026', '31/04/2026', '31/06/2026', '00/01/2026',
  '01/00/2026', '32/01/2026', '01/13/2026', '2026-02-31', '2026-02-29', '2026-04-31'];

test('a date that does not exist is refused, in both shapes', () => {
  for (const value of IMPOSSIBLE) {
    assert.throws(() => parseDayFirst(value), /invalid date/, `${value} was accepted`);
  }
});

test('real dates still parse, including a leap day in a leap year', () => {
  assert.equal(parseDayFirst('01/01/2026'), '2026-01-01');
  assert.equal(parseDayFirst('29/02/2028'), '2028-02-29', 'a real leap day was refused');
  assert.equal(parseDayFirst('31/12/2026'), '2026-12-31');
  assert.equal(parseDayFirst('2026-02-28'), '2026-02-28');
  assert.equal(parseDayFirst('30/04/2025'), '2025-04-30');
});
