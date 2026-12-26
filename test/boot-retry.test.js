import test from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, isRetryableBootError, BootRetriesExhausted } from '../src/boot-retry.js';
import { BootTimeout } from '../src/boot-deadline.js';
import { bootStopLine } from '../src/boot-guard.js';

// A clock the test owns, so a retry that waits 8 seconds is checked without waiting 8 seconds.
function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => { t += ms; },
    advance: (ms) => { t += ms; },
    at: () => t,
  };
}

const refused = () => Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED' });

test('a step that answers is returned untouched and never retried', async () => {
  const clock = fakeClock();
  let calls = 0;
  const out = await withRetry('mounting the chart of accounts', async () => { calls += 1; return 'ok'; },
    { now: clock.now, sleep: clock.sleep, log: () => {} });
  assert.equal(out, 'ok');
  assert.equal(calls, 1);
  assert.equal(clock.at(), 0, 'no pause was needed');
});

test('a connection refused twice is retried with a growing pause and then succeeds', async () => {
  const clock = fakeClock();
  const lines = [];
  let calls = 0;
  const out = await withRetry('applying the schema and the numbered migrations', async () => {
    calls += 1;
    if (calls < 3) throw refused();
    return 'prepared';
  }, { now: clock.now, sleep: clock.sleep, log: (l) => lines.push(l) });

  assert.equal(out, 'prepared');
  assert.equal(calls, 3, 'two refusals, then the answer');
  assert.equal(clock.at(), 3_000, 'waited 1s then 2s, not 1s twice');
  assert.match(lines[0], /attempt 1 of 5/);
  assert.match(lines[0], /ECONNREFUSED/);
  assert.match(lines[1], /retrying .* in 1s \(attempt 2 of 5\)/);
  assert.match(lines[2], /attempt 2 of 5/);
});

test('a reason that will not change is not retried: the step stops with its own error', async () => {
  const clock = fakeClock();
  const lines = [];
  let calls = 0;
  await assert.rejects(
    () => withRetry('applying the schema and the numbered migrations', async () => {
      calls += 1;
      throw new Error('migrations: 006 changed after being applied');
    }, { now: clock.now, sleep: clock.sleep, log: (l) => lines.push(l) }),
    /006 changed after being applied/,
  );
  assert.equal(calls, 1, 'five copies of an unfixable sentence would be worse than one');
  assert.equal(clock.at(), 0);
  assert.match(lines[0], /not retryable/);
});

test('five refusals end the boot with the step, the count and the last reason', async () => {
  const clock = fakeClock();
  let calls = 0;
  await assert.rejects(
    () => withRetry('checking that tenant isolation is switched on', async () => { calls += 1; throw refused(); },
      { now: clock.now, sleep: clock.sleep, log: () => {} }),
    (err) => {
      assert.equal(err instanceof BootRetriesExhausted, true);
      assert.equal(err.label, 'checking that tenant isolation is switched on');
      assert.equal(err.attempts, 5);
      assert.equal(err.elapsed_ms, 15_000, '1 + 2 + 4 + 8 seconds of pause between five attempts');
      assert.match(err.message, /did not succeed after 5 attempt/);
      assert.match(err.message, /ECONNREFUSED/);
      return true;
    },
  );
  assert.equal(calls, 5);
});

test('the pause never pushes the step past the budget it already had', async () => {
  const clock = fakeClock();
  const lines = [];
  let calls = 0;
  await assert.rejects(
    () => withRetry('mounting the chart of accounts', async () => { calls += 1; throw refused(); },
      { now: clock.now, sleep: clock.sleep, log: (l) => lines.push(l), budgetMs: 3_000 }),
    (err) => {
      assert.equal(err instanceof BootRetriesExhausted, true);
      assert.equal(err.attempts, 2, 'it reports the attempts it made, not the ones it wanted');
      return true;
    },
  );
  assert.equal(calls, 2);
  assert.ok(lines.some((l) => /would pass its 3s budget/.test(l)), lines.join(' | '));
});

test('a step that ran out of its deadline is worth another attempt while time is left', async () => {
  const clock = fakeClock();
  let calls = 0;
  const out = await withRetry('mounting the chart of accounts', async () => {
    calls += 1;
    if (calls === 1) throw new BootTimeout('mounting the chart of accounts', 90_000);
    return 'mounted';
  }, { now: clock.now, sleep: clock.sleep, log: () => {}, budgetMs: 240_000 });
  assert.equal(out, 'mounted');
  assert.equal(calls, 2);
});

test('the driver errors that mean "not yet" are the retryable ones', () => {
  assert.equal(isRetryableBootError(refused()), true);
  assert.equal(isRetryableBootError(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), true);
  assert.equal(isRetryableBootError(new Error('timeout exceeded when trying to connect')), true);
  assert.equal(isRetryableBootError(Object.assign(new Error('starting up'), { code: '57P03' })), true);
  assert.equal(isRetryableBootError(new BootTimeout('step', 1_000)), true);
  assert.equal(isRetryableBootError(new Error('migrations: 006 changed after being applied')), false);
  assert.equal(isRetryableBootError(new Error('relation "companies" does not exist')), false);
  assert.equal(isRetryableBootError(null), false);
});

test('the stop line names the step and the seconds, so a log with no tail still says where it died', () => {
  const line = bootStopLine('mounting the chart of accounts', 89_400);
  assert.match(line, /stopping at "mounting the chart of accounts"/);
  assert.match(line, /after 89\.4s of boot/);
  assert.match(line, /previous instance keeps serving/);
  // A missing or nonsense number must not print NaN into the log.
  assert.match(bootStopLine('seeding', undefined), /after 0\.0s/);
});
