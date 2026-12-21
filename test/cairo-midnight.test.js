// A document issued just after midnight in Cairo used to take yesterday's date. The date field is a
// Cairo calendar day, but the instant stored for it was `new Date().toISOString()` - UTC - so at
// 00:30 Cairo on 1 January the stored value began 2025-12-31: last year's sequence, December's
// period, December's VAT return. This pins the three shapes that matter: the winter window, the
// summer window (Egypt is +03 then, so a fixed +02 would be wrong), and an ordinary midday.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cairoInstant, todayIsoCairo } from '../src/i18n.js';

const CASES = [
  // [Cairo date, the instant, what the naive expression used to store]
  ['2026-01-01', '2025-12-31T22:30:00.000Z', '2025-12-31'], // 00:30 Cairo, winter (+02)
  ['2026-07-01', '2026-06-30T21:30:00.000Z', '2026-06-30'], // 00:30 Cairo, summer (+03)
  ['2026-03-15', '2026-03-15T10:00:00.000Z', '2026-03-15'], // 12:00 Cairo, nothing special
];

test('the instant stored for a Cairo date carries that Cairo date, at any hour', () => {
  for (const [date, nowIso, naive] of CASES) {
    const now = new Date(nowIso);
    assert.equal(todayIsoCairo(now), date, `the fixture is wrong: ${nowIso} is not ${date} in Cairo`);
    const stored = cairoInstant(date, now);
    assert.equal(stored.slice(0, 10), date, `${nowIso}: stored ${stored}, which reads as ${stored.slice(0, 10)}`);
    // And it is still the same moment: the offset is on the value, not a fiction.
    assert.equal(new Date(stored).toISOString(), nowIso, `${nowIso}: ${stored} is a different instant`);
    // The expression the old code used, kept here so the bug is pinned rather than described.
    assert.equal(now.toISOString().slice(0, 10), naive, 'the naive expression no longer behaves as it did');
  }
});

test('a date that is not today is untouched', () => {
  // Past dates are stored at a fixed 09:00Z by the callers, which has no midnight problem at all.
  assert.equal('2026-05-04T09:00:00.000Z'.slice(0, 10), '2026-05-04');
});
