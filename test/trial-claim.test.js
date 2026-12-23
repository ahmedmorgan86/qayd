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

// The number of days is not the problem: a trial with a length and an end date is what a
// customer needs to decide. What must never ship is a promise nothing fulfils - a trial that
// never ends in a choice, or "no card" on a product that takes one. Ahmed, 18 Dec: a trial is
// written with its number and the day it ends.
test('no page promises something the product does not do', () => {
  for (const pattern of [/trial with no card/i, /مجانًا للأبد/, /free forever/i, /without a card/i]) {
    assert.ok(!pattern.test(source), `the trial promise is gone: ${pattern}`);
  }
});

test('nothing in the copy says starting is free', () => {
  assert.ok(!/ابدأ مجانًا/.test(source), 'no "start free" button');
  assert.ok(!/Start free/.test(source), 'in English either');
});

test('the database write stays, because it is the first half of the feature', () => {
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  // The date moved from a setting to a row: the signup still records it, through startTrial.
  assert.match(server, /startTrial\(db, companyId\)/, 'signup still records the dates');
  assert.match(server, /startTrial\(db, newId\)/, 'and a company made on the platform gets them too');
  assert.match(server, /TRIAL_DAYS/, 'from the one constant');
});
