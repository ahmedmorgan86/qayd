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

test('the point of sale, payroll and the authority link are included', () => {
  const pro = byCode('pro');
  assert.ok(has(pro.featuresAr, 'نقطة البيع') && has(pro.featuresEn, 'Point of sale'), 'the till is built and reads as included');
  // The owner corrected this: payroll is built and the authority link is built. Neither is a
  // module waiting to exist. What payroll waits on is the rate table, which is a fact about the
  // table, and the authority link is optional rather than a step the product needs.
  assert.ok(has(pro.featuresAr, 'الرواتب') && has(pro.featuresEn, 'Payroll'), 'payroll reads as included');
  assert.ok(pro.featuresAr.some((f) => f.includes('اختياري')), 'the authority link is listed as optional');
  assert.deepEqual(pro.comingAr, [], 'and nothing on this plan is badged as coming');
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
