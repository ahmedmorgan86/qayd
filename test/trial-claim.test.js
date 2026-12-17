// The product has no billing, and nothing reads trial_ends_at. A 30-day trial promised on the
// pricing page, the plan cards or the signup is therefore a step that never arrives: the person
// signs up expecting to be asked to pay on day 31 and is never asked. The column and the write
// stay, because they are the first half of the feature if it is ever built; the promise goes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const files = ['../src/ui.js', '../src/pages-landing.js', '../src/pages-core.js'];
const source = files
  .map((f) => { try { return fs.readFileSync(new URL(f, import.meta.url), 'utf8'); } catch { return ''; } })
  .join('\n');

test('no page promises a trial with a number of days in it', () => {
  for (const pattern of [/تجربة\s*\$\{TRIAL_DAYS\}/, /trial with no card/i, /-day trial/i, /تجربة 30/, /30 يومًا/, /ابدأ التجربة/, /Start the trial/]) {
    assert.ok(!pattern.test(source), `the trial promise is gone: ${pattern}`);
  }
});

test('nothing in the copy says starting is free', () => {
  assert.ok(!/ابدأ مجانًا/.test(source), 'no "start free" button');
  assert.ok(!/Start free/.test(source), 'in English either');
});

test('the database write stays, because it is the first half of the feature', () => {
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /trial_ends_at/, 'signup still records the date');
  assert.match(server, /TRIAL_DAYS/, 'from the one constant');
});
