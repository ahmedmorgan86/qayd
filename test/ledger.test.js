// The account ledger is the one screen where a running balance belongs, and the one place a
// person reconciles a column by adding it. So its total row may only total what can be
// totalled: the closing balance is not the sum of the balance column, and printing it under a
// heading that says Total invites a number that does not match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { accountBody } from '../src/pages-docs.js';

const mv = {
  account: { code: '1100', name_ar: 'النقدية بالصندوق', name_en: 'Cash on hand' },
  period: '2026-12', from: '2026-12-01', to: '2026-12-31',
  opening: 0, debit: 25000, credit: 25000, closing: 0,
  lines: [
    { entry_date: '2026-12-17', entry_id: 7, year: 2026, entry_no: 6, description: 'اختبار', memo: '', debit_cents: 25000, credit_cents: 0, balance: 25000 },
    { entry_date: '2026-12-17', entry_id: 7, year: 2026, entry_no: 6, description: 'اختبار', memo: '', debit_cents: 0, credit_cents: 25000, balance: 0 },
  ],
};
const html = accountBody({ lang: 'ar', mv, periods: [{ period: '2026-12' }] });
const foot = html.slice(html.indexOf('<tfoot'), html.indexOf('</tfoot>'));
const footCells = [...foot.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());

test('the totals row totals the debit and credit columns', () => {
  assert.equal(footCells.length, 4, 'a label spanning the first three columns, then debit, credit, and the balance column');
  assert.equal(footCells[1], '250.00');
  assert.equal(footCells[2], '250.00');
});

test('the totals row does not put the closing balance under the word Total', () => {
  assert.equal(footCells[3], '', 'the balance column has no total: its last line is already the closing balance');
  const figures = footCells.slice(1).filter((c) => c !== '');
  assert.deepEqual(figures, ['250.00', '250.00'], 'exactly two figures in the totals row: debit and credit, and nothing in the balance column');
});

test('the closing balance is stated in words, above the table', () => {
  assert.match(html, /الرصيد الختامي/, 'the card names the closing balance');
  assert.match(html, /0\.00/, 'with its figure');
});
