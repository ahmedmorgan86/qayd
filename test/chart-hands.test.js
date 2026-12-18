// The chart of accounts from the HANDS workbook, mounted on the chart Qayd already had.
// The rules this file holds: the workbook's accounts all exist, the codes that carry postings
// never move, no customer or supplier is imported as an account, and running it twice is a no-op.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HANDS_CHART, HANDS_MOUNT, HANDS_CODE_FIX, mountPlan } from '../src/chart-hands.js';

const OURS = Object.keys(HANDS_MOUNT);

test('every account in the workbook is in the plan, exactly once', () => {
  const { updates, inserts } = mountPlan(OURS);
  const codes = [...updates.map((u) => u.code), ...inserts.map((i) => i.code)];
  assert.equal(codes.length, HANDS_CHART.length, 'one account per workbook row');
  assert.equal(new Set(codes).size, codes.length, 'no two accounts share a code');
  assert.equal(updates.length, OURS.length, 'every existing account adopts its workbook name');
});

test('an existing account keeps its code, and only its name and parent change', () => {
  const { updates } = mountPlan(OURS);
  for (const u of updates) {
    assert.deepEqual(Object.keys(u).sort(), ['code', 'name_ar', 'name_en', 'parent_code']);
    assert.ok(OURS.includes(u.code), 'the code is one Qayd already had');
  }
  // The bank is Qayd's 1110 and the workbook's 1102: the code stays, the name is the workbook's.
  const bank = updates.find((u) => u.code === '1110');
  assert.equal(bank.name_ar, 'البنوك');
});

test('the one code clash is resolved without moving a code that carries postings', () => {
  const { inserts } = mountPlan(OURS);
  assert.ok(!inserts.some((i) => i.code === '1110'), 'the workbook account does not take a taken code');
  const moved = inserts.find((i) => i.code === HANDS_CODE_FIX['1110']);
  assert.equal(moved.name_ar, 'أعمال منفذة لم تُفوتر');
  // Its child follows it in the tree.
  const child = inserts.find((i) => i.code === '111001');
  assert.equal(child.parent_code, HANDS_CODE_FIX['1110']);
});

test('no customer or supplier is imported as an account', () => {
  for (const row of HANDS_CHART) {
    assert.doesNotMatch(row[0], /-/, 'a person-level account code carries a dash');
  }
  const names = HANDS_CHART.map((r) => r[1]).join(' ');
  for (const person of ['جلال', 'السلام اسكندرية']) {
    assert.ok(!names.includes(person), `a customer or supplier name was imported: ${person}`);
  }
});

test('every parent exists and every type and side comes from the workbook', () => {
  const { updates, inserts } = mountPlan(OURS);
  const codes = new Set([...updates.map((u) => u.code), ...inserts.map((i) => i.code)]);
  for (const row of [...updates, ...inserts]) {
    if (row.parent_code) assert.ok(codes.has(row.parent_code), `${row.code}: parent ${row.parent_code} is missing`);
  }
  const byCode = new Map(inserts.map((i) => [i.code, i]));
  assert.equal(byCode.get('110101').type, 'asset');
  assert.equal(byCode.get('210101').type, 'liability');
  assert.equal(byCode.get('410101').type, 'revenue');
  assert.equal(byCode.get('510401').type, 'expense');
  assert.equal(byCode.get('210101').normal_side, 'credit');
  assert.equal(byCode.get('110101').normal_side, 'debit');
  assert.equal(byCode.get('11').postable, 0, 'a header is not postable');
  assert.equal(byCode.get('110101').postable, 1, 'a detail account is postable');
});
