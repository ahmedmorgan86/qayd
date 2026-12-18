// The audit that counts pages on the old design generation has to tell the two shells apart, or
// the number it prints is worthless.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../scripts/design-audit.mjs';

test('it tells the new shell, the old shell, a mixed page and a missing page apart', () => {
  assert.equal(classify('<main class="q-shell"><aside class="q-shell-side">'), 'new');
  assert.equal(classify('<div class="wrap"><aside class="side">'), 'old');
  assert.equal(classify('<nav class="nav"><a>'), 'old');
  assert.equal(classify('<div class="q-shell"></div><aside class="side">'), 'both');
  assert.equal(classify('<h1>not found</h1>', 404), 'error');
  assert.equal(classify('<h1>sign in</h1>', 200), 'neither');
});
