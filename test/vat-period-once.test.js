// The VAT screen printed the period twice: once in the selector at the top, and again as the note
// under the "net due" figure right below it. On a phone the two stack, so the same words appeared
// one over the other, which is what the owner saw and reported. The period is chosen in one place on
// this screen; everywhere else it is a label on a number that already has a meaning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { vatBody } from '../src/pages-docs.js';
import { fmtPeriod } from '../src/i18n.js';

const report = (over = {}) => ({
  period: '2026-12',
  outputTax: 151200, inputTax: 56000, net: 95200, withheld: 0, withheldByPartner: [],
  ledgerOutput: 151200, ledgerInput: 56000, reconciles: true,
  outRate: [{ rate_bp: 1400, base: 1080000, tax: 151200 }],
  inRate: [{ rate_bp: 1400, base: 400000, tax: 56000 }],
  pending: [], pendingCount: 0, unsubmitted: [],
  ...over,
});

const count = (hay, needle) => hay.split(needle).length - 1;

for (const lang of ['ar', 'en']) {
  test(`the period appears once on the VAT screen (${lang})`, () => {
    const html = vatBody({ lang, report: report(), periods: [{ period: '2026-12', status: 'open' }] });
    const label = fmtPeriod('2026-12', lang);
    assert.equal(count(html, label), 1, `"${label}" should be the selector's own text and nothing else`);
  });

  test(`a credit period still says where the credit goes, without the month (${lang})`, () => {
    const html = vatBody({ lang, report: report({ net: -4000 }), periods: [{ period: '2026-12', status: 'open' }] });
    const label = fmtPeriod('2026-12', lang);
    assert.equal(count(html, label), 1);
  });
}
