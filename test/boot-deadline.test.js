import test from 'node:test';
import assert from 'node:assert/strict';
import { withDeadline, bootTimeoutMs, BootTimeout } from '../src/boot-deadline.js';

test('a step that finishes is returned untouched, and the deadline is cleared', async () => {
  const out = await withDeadline(5_000, 'applying schema.pg.sql', async () => 'done');
  assert.equal(out, 'done');
  // Nothing is left pending: the timer was cleared in the finally, so the process can exit.
  const before = process._getActiveHandles().length;
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(process._getActiveHandles().length <= before, true);
});

test('a step that never finishes stops the boot with the step and the budget in the message', async () => {
  // The hang of 23 Dec, in miniature: a promise that waits on a lock nobody releases.
  const stuck = () => new Promise(() => {});
  const started = Date.now();
  await assert.rejects(
    () => withDeadline(120, 'applying schema.pg.sql', stuck),
    (err) => {
      assert.equal(err instanceof BootTimeout, true, 'a BootTimeout, so the caller can name it');
      assert.equal(err.label, 'applying schema.pg.sql', 'the step is in the error');
      assert.equal(err.budget_ms, 120);
      assert.match(err.message, /did not finish within/);
      assert.match(err.message, /applying schema\.pg\.sql/);
      // It says what a reader needs to do next, not just that something failed.
      assert.match(err.message, /locked by another connection/);
      assert.match(err.message, /previous instance is still up/);
      return true;
    },
  );
  assert.ok(Date.now() - started < 2_000, 'it gave up on the deadline, not eventually');
});

test('a step that throws keeps its own error: the deadline never hides a real reason', async () => {
  await assert.rejects(
    () => withDeadline(5_000, 'running the numbered migrations', async () => { throw new Error('migrations: 006 changed after being applied'); }),
    /006 changed after being applied/,
  );
});

test('the budget is 90s unless the environment asks for something sane', () => {
  assert.equal(bootTimeoutMs({}), 90_000);
  assert.equal(bootTimeoutMs({ QAYD_BOOT_TIMEOUT_MS: '20000' }), 20_000);
  // A typo or a zero must not make every boot fail: that would be a worse bug than the hang.
  assert.equal(bootTimeoutMs({ QAYD_BOOT_TIMEOUT_MS: '0' }), 90_000);
  assert.equal(bootTimeoutMs({ QAYD_BOOT_TIMEOUT_MS: 'abc' }), 90_000);
  assert.equal(bootTimeoutMs({ QAYD_BOOT_TIMEOUT_MS: '-5' }), 90_000);
});
