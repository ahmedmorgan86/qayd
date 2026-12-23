// Every class in this file is a defect GymEG shipped and then fixed, asked again of Qayd: a version
// label a person had to trust instead of read, a phone number typed into the payment path, Arabic
// numerals in a sentence beside a Latin number field, and a working feature sold under «قريبًا».
// A rule that is only remembered comes back, so each one is held here by code that runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/;

test('the build line names the commit the process runs, read from the environment', async () => {
  process.env.QAYD_COMMIT = 'a8058be40596a1b3774117faa9e5472cfdac22b9';
  const build = await import('../src/build.js');
  assert.equal(build.BUILD_COMMIT, 'a8058be40596a1b3774117faa9e5472cfdac22b9');
  const line = build.buildLine('ar', '2026-12-23T12:00:00Z');
  assert.match(line, /a8058be/, 'the short sha a person compares with the deploy page');
  assert.match(line, /الإصدار/);
  assert.match(line, /23 \u062f\u064a\u0633\u0645\u0628\u0631 2026/, 'when this process started, in the product\'s own format');
  assert.doesNotMatch(line, /\d{4}-\d{2}-\d{2}T/, 'never a raw ISO stamp on a screen');
  assert.match(build.buildLine('en', ''), /Build/);
});

test('the number a company transfers to comes from the server, not from a commit', async () => {
  process.env.QAYD_PAY_HANDLE = '01000000000';
  const { METHODS } = await import('../src/billing.js?handle=1');
  assert.deepEqual(METHODS.map((m) => m.handle), ['01000000000', '01000000000']);
});

test('a sentence that carries a number carries it in Latin digits', async () => {
  const keys = await import('../src/api-keys.js');
  await assert.rejects(() => keys.create(null, 1, { name: 'x'.repeat(61), scopes: 'admin' }), (err) => {
    assert.equal(err.code, 'long_name');
    assert.match(err.ar, /60/);
    assert.doesNotMatch(err.ar, ARABIC_DIGITS, 'Ahmed, 11 Dec: الأرقام كلها إنجليزي');
    return true;
  });

  const L = await import('../src/ledger.js');
  const stub = { prepare: () => ({ get: async () => ({ id: 1, name_ar: 'شركة', rin: '' }) }) };
  await assert.rejects(() => L.updateCompany(stub, 1, { rin: '12' }), (err) => {
    assert.equal(err.code, 'bad_rin');
    assert.match(err.ar, /9/);
    assert.doesNotMatch(err.ar, ARABIC_DIGITS);
    return true;
  });
});
