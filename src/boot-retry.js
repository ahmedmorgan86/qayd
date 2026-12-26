// A boot step that cannot reach the database yet is not a reason to stop the boot.
//
// On 26 Dec the service stopped twice at 12:32 and 12:33 and came back on its own at 12:34: the
// log for those two attempts does not exist, so nothing says which step gave up. The one thing
// that is known about that minute is that the first request after a quiet spell has to wake the
// instance and open a connection pool at the same time, and a pool that is not ready answers
// "connection refused" or times out - a condition that is gone a second later.
//
// A step that is refused a connection is retried here, a few times, with a growing pause, inside
// the same deadline the step already had. A step that fails for a reason that will not change -
// a migration whose file changed after it was applied, a missing table - is not retried: five
// copies of a sentence nobody can act on is worse than one.
//
// Nothing here prints and exits. It throws, and the caller that already knows how to stop the
// boot stops it with its own wording, so the log has one line naming the step and the time spent.
import { withDeadline, bootTimeoutMs, BootTimeout } from './boot-deadline.js';

export const DEFAULT_ATTEMPTS = 5;
// A pause that starts short: the pool is usually ready before the second attempt, and a boot that
// waits a minute to learn it is still refused has spent a minute of the deploy's port scan.
export const DEFAULT_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000];

// Errors that mean "not yet" rather than "no". Taken from the driver and the pool, not invented:
// pg surfaces ECONNREFUSED / ETIMEDOUT / ENOTFOUND, and a server that is shutting down answers
// 57P03 "the database system is starting up".
const RETRYABLE_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE',
  '57P03', '53300', // too many clients already
]);
const RETRYABLE_TEXT = new RegExp([
  'timeout exceeded when trying to connect',
  'Connection terminated',
  'connection terminated unexpectedly',
  'server closed the connection',
  'the database system is starting up',
  'too many clients',
  'Client has encountered a connection error',
  'connect ECONNREFUSED',
].join('|'), 'i');

export function isRetryableBootError(err) {
  if (!err) return false;
  // A step that ran out of its deadline is exactly the case the retry exists for: the budget is
  // what the caller gave it, and if there is time left, a second attempt is free information.
  if (err instanceof BootTimeout) return true;
  const code = err.code || (err.cause && err.cause.code);
  if (code && RETRYABLE_CODES.has(String(code))) return true;
  return RETRYABLE_TEXT.test(String(err.message || err));
}

export class BootRetriesExhausted extends Error {
  constructor(label, attempts, elapsedMs, lastErr) {
    const why = String((lastErr && lastErr.message) || lastErr);
    super(`boot: ${label} did not succeed after ${attempts} attempt(s) in ${(elapsedMs / 1000).toFixed(1)}s. `
      + `Last error: ${why}`);
    this.name = 'BootRetriesExhausted';
    this.label = label;
    this.attempts = attempts;
    this.elapsed_ms = elapsedMs;
    this.last_error = lastErr;
  }
}

// Runs fn under the boot deadline, and again if it is refused, until it succeeds or the attempts
// or the budget run out. opts exists so a test can watch the pauses without waiting for them.
export async function withRetry(label, fn, opts = {}) {
  const attempts = opts.attempts || DEFAULT_ATTEMPTS;
  const budgetMs = opts.budgetMs || bootTimeoutMs();
  const backoff = opts.backoffMs || DEFAULT_BACKOFF_MS;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = opts.now || (() => Date.now());
  const log = opts.log || ((line) => console.error(line));

  const startedAt = now();
  let lastErr;
  let made = 0;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const remaining = budgetMs - (now() - startedAt);
    if (remaining <= 0) {
      // Out of time without a new answer: the last error is the one worth reporting.
      log(`boot: ${label} has no time left in its ${(budgetMs / 1000).toFixed(0)}s budget after ${attempt - 1} attempt(s)`);
      break;
    }
    made = attempt;
    try {
      // Each attempt gets what is left of the step's budget, so the whole step still cannot
      // outlive the deadline it had before this file existed.
      return await withDeadline(remaining, label, fn);
    } catch (err) {
      lastErr = err;
      const spent = ((now() - startedAt) / 1000).toFixed(1);
      const why = String((err && err.message) || err).replace(/\s+/g, ' ').slice(0, 300);
      if (!isRetryableBootError(err)) {
        // A reason that will not change: say it once and let the caller stop the boot.
        log(`boot: ${label} failed after ${spent}s and is not retryable: ${why}`);
        throw err;
      }
      log(`boot: ${label} failed on attempt ${attempt} of ${attempts} after ${spent}s: ${why}`);
      if (attempt === attempts) break;
      const wait = backoff[Math.min(attempt - 1, backoff.length - 1)];
      if ((now() - startedAt) + wait >= budgetMs) {
        log(`boot: not retrying ${label}: a ${Math.round(wait / 1000)}s pause would pass its ${(budgetMs / 1000).toFixed(0)}s budget`);
        break;
      }
      log(`boot: retrying ${label} in ${Math.round(wait / 1000)}s (attempt ${attempt + 1} of ${attempts})`);
      await sleep(wait);
    }
  }

  throw new BootRetriesExhausted(label, made, now() - startedAt, lastErr);
}
