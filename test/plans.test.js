// The plans are the product's own record of what it sells. A feature that works must read as
// included, and a feature that does not work end to end must still read as coming: the page
// underselling is a smaller fault than a customer finding it missing after paying.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PLANS, annualEgp, yearlySavingEgp, annualLabel, seatLabel, EXTRA_USER_EGP, YEAR_PAYS_MONTHS } from '../src/plans.js';

const byCode = (code) => PLANS.find((p) => p.code === code);
const has = (list, word) => list.some((x) => x.includes(word));

test('stock and branches are included, not coming', () => {
  const growth = byCode('growth');
  assert.ok(has(growth.featuresAr, 'المخزون') && has(growth.featuresEn, 'Stock'), 'stock reads as included');
  assert.ok(!has(growth.comingAr, 'المخزون') && !has(growth.comingEn, 'Stock'), 'and no longer as coming');
});

test('the point of sale and payroll are included; the authority link is not sold yet', () => {
  const pro = byCode('pro');
  assert.ok(has(pro.featuresAr, 'نقطة البيع') && has(pro.featuresEn, 'Point of sale'), 'the till is built and reads as included');
  // 21 Dec: the condition the 18 Dec decision set is met. The tax table is read from Law 7 of
  // 2024 and the insurance shares from Law 148 of 2019 Article 19 (src/payroll.js,
  // PAYROLL_RATES.verified), and a run posts a balanced entry once the company confirms its own
  // insurance rate, so payroll reads as included and the condition prints under the grid.
  assert.ok(has(pro.featuresAr, 'الرواتب') && has(pro.featuresEn, 'Payroll'), 'payroll is sold');
  assert.ok(!has(pro.comingAr, 'الرواتب') && !has(pro.comingEn, 'Payroll'), 'and no longer as coming');
  // 18 Dec: the authority link is a real POST in the code, but it has never run against the
  // authority (no credentials, no sandbox run), so it is not sold either.
  assert.ok(!has(pro.featuresAr, 'المصلحة'), 'the authority link is not sold');
  assert.ok(has(pro.comingAr, 'المصلحة'), 'and it is named as coming with what it waits for');
  assert.ok(pro.comingAr.every((c) => typeof c === 'string' && c.length > 0), 'every coming line says what it is');
});

test('nothing is both included and coming in the same plan', () => {
  for (const plan of PLANS) {
    const overlap = plan.featuresAr.filter((f) => plan.comingAr.includes(f));
    assert.deepEqual(overlap, [], `${plan.code} lists a feature twice`);
    const overlapEn = plan.featuresEn.filter((f) => plan.comingEn.includes(f));
    assert.deepEqual(overlapEn, [], `${plan.code} lists a feature twice in English`);
  }
});

test('the seat price and the ten-month year are proposals, and no page prints them', () => {
  // Neither number is the owner's. The only message he sent about prices approves 450 / 950 / 1,900
  // (18 December, 11:40:53); the seat price and the ten-month year first appear ten seconds later in
  // the agent's own message. They stay in the product as proposals and the labels built from them
  // print nothing, so an unapproved price cannot reach a page. The arithmetic stays, so the offer can
  // come back the day he sets it.
  assert.deepEqual(PLANS.map((p) => annualEgp(p)), [4500, 9500, 19000]);
  assert.deepEqual(PLANS.map((p) => yearlySavingEgp(p)), [900, 1900, 3800]);
  assert.equal(EXTRA_USER_EGP, 150);
  assert.equal(YEAR_PAYS_MONTHS, 10);
  for (const p of PLANS) {
    assert.equal(annualLabel(p, 'ar'), '', 'no year is printed for ' + p.code);
    assert.equal(annualLabel(p, 'en'), '', 'no year is printed for ' + p.code);
  }
  // Saying nothing was the other failure: a missing line reads as an unfinished page, and the
  // customer has to ask. The label now says the price is on request, in both languages, and still
  // names no figure - so the unapproved number cannot reach a page while the answer is still given.
  assert.equal(seatLabel('ar'), 'المقعد الزيادة عن حدود الباقة سعره عند الطلب.', 'the Arabic line asks for the price, and prints none');
  assert.equal(seatLabel('en'), 'An extra seat beyond the plan is priced on request.', 'the English line does the same');
  assert.doesNotMatch(seatLabel('ar') + seatLabel('en'), /\d/, 'and no digit appears in either');
});

test('the price, the name and the limits are untouched by the truthfulness fix', () => {
  assert.deepEqual(PLANS.map((p) => [p.code, p.egpPerMonth]), [['starter', 450], ['growth', 950], ['pro', 1900]]);
  // 18 Dec: a plan sells companies as well as seats, for the accountants who run several.
  assert.deepEqual(PLANS.map((p) => [p.companies, p.users]), [[1, 1], [3, 3], [10, null]]);
  assert.match(byCode('starter').featuresAr.join(' '), /شركة واحدة ومستخدم واحد/);
  assert.match(byCode('growth').featuresAr.join(' '), /ثلاث شركات وثلاثة مستخدمين/);
  assert.match(byCode('pro').featuresAr.join(' '), /عشر شركات ومستخدمون بلا حد/);
});

test('no seat price is named in the refusal or the response until the owner sets one', async () => {
  // The limit stays enforced; the money does not appear. A number in the message would be a price
  // nobody approved, and it would reach a customer through the API rather than a page.
  const src = readFileSync(new URL('../src/plan-limits.js', import.meta.url), 'utf8');
  assert.ok(!/EXTRA_USER_EGP/.test(src), 'the refusal no longer reads the seat price');
  assert.match(src, /extraUserEgp:\s*null/, 'the response carries no seat price');
  const { canAddMember } = await import('../src/plan-limits.js');
  assert.equal(typeof canAddMember, 'function');
  // The member refusal specifically: the file holds more than one refusal now (branches next to
  // seats), and reading the first message in the file read the wrong one.
  const member = src.slice(src.indexOf('export async function canAddMember'));
  const msg = member.match(/messageAr: `([^`]+)`/)[1] + member.match(/messageEn: `([^`]+)`/)[1];
  assert.ok(!/\d+\s*(جنيه|EGP)/.test(msg), 'no price in the refusal: ' + msg);
  assert.match(msg, /كلّمنا لزيادة الحد|talk to us to raise it/, 'the refusal still says what to do');
});
