// A database that has never had the schema applied must stop the boot with a sentence naming the
// table, not crash inside the first function that queries. On 21 Dec the process died inside the
// chart mount with 'relation "companies" does not exist' and a stack trace, which read as a random
// deploy failure rather than a database nobody had migrated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootFailureLines } from '../src/boot-guard.js';

test('the boot failure names the missing table and what to do', () => {
  const err = new Error('relation "companies" does not exist');
  err.code = '42P01';
  const lines = bootFailureLines(err, 'mounting the chart of accounts');
  assert.equal(lines.length, 2, lines.join(' | '));
  assert.match(lines[0], /mounting the chart of accounts/);
  assert.match(lines[1], /"companies"/);
  assert.match(lines[1], /schema\.pg\.sql/);
});

test('a failure that is not about a missing table still says where it stopped', () => {
  const lines = bootFailureLines(new Error('password authentication failed'), 'mounting the chart of accounts');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /password authentication failed/);
});
