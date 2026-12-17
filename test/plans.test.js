// The plans are the product's own record of what it sells. A feature that works must read as
// included, and a feature that does not work end to end must still read as coming: the page
// underselling is a smaller fault than a customer finding it missing after paying.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PLANS } from '../src/plans.js';

const byCode = (code) => PLANS.find((p) => p.code === code);
const has = (list, word) => list.some((x) => x.includes(word));

test('stock and branches are included, not coming', () => {
  const growth = byCode('growth');
  assert.ok(has(growth.featuresAr, 'المخزون') && has(growth.featuresEn, 'Stock'), 'stock reads as included');
  assert.ok(!has(growth.comingAr, 'المخزون') && !has(growth.comingEn, 'Stock'), 'and no longer as coming');
});

test('the point of sale is included, and payroll still is not', () => {
  const pro = byCode('pro');
  assert.ok(has(pro.featuresAr, 'نقطة البيع') && has(pro.featuresEn, 'Point of sale'), 'the till is built and reads as included');
  // Payroll refuses to run until the rates are confirmed, so it stays "coming" rather than
  // being sold as a feature a customer can use.
  assert.ok(has(pro.comingAr, 'الرواتب') && has(pro.comingEn, 'Payroll'), 'payroll still reads as coming');
  assert.ok(has(pro.comingAr, 'مصلحة الضرائب') && has(pro.comingEn, 'ETA'), 'and so does the authority link');
});

test('nothing is both included and coming in the same plan', () => {
  for (const plan of PLANS) {
    const overlap = plan.featuresAr.filter((f) => plan.comingAr.includes(f));
    assert.deepEqual(overlap, [], `${plan.code} lists a feature twice`);
    const overlapEn = plan.featuresEn.filter((f) => plan.comingEn.includes(f));
    assert.deepEqual(overlapEn, [], `${plan.code} lists a feature twice in English`);
  }
});

test('the price, the name and the limits are untouched by the truthfulness fix', () => {
  assert.deepEqual(PLANS.map((p) => [p.code, p.egpPerMonth]), [['starter', 450], ['growth', 950], ['pro', 1900]]);
  assert.match(byCode('starter').featuresAr.join(' '), /مستخدم واحد/);
  assert.match(byCode('growth').featuresAr.join(' '), /ثلاثة مستخدمين/);
  assert.match(byCode('pro').featuresAr.join(' '), /مستخدمون بلا حد/);
});
