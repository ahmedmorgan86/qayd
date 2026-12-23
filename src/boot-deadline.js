// A boot that cannot get what it needs must say so, not sit silent.
//
// On 23 Dec the deploy of 2a9bfdc hung for more than ten minutes on the schema step. Render waited
// out its port scan and reported a message that named nothing, the deploy had to be cancelled by
// hand, and the same code then went through in a second. Nothing in the log said which step was
// waiting or what it was waiting for, so the only way to learn the cause was to guess.
//
// A step that is allowed to wait forever will eventually wait forever, and a deploy that fails in
// ten seconds with a sentence is worth more than one that might succeed after ten minutes of
// silence. So every step before the port is opened runs against a deadline, and running out of it
// is an error that names the step, the budget and what the database was being asked to do.
const DEFAULT_MS = 90_000;

export function bootTimeoutMs(env = process.env) {
  const raw = Number(env.QAYD_BOOT_TIMEOUT_MS);
  // A budget of zero or a typo would make every boot fail, which is a worse bug than the hang.
  return Number.isFinite(raw) && raw >= 1_000 ? raw : DEFAULT_MS;
}

// The error is thrown, not printed, so the caller that already knows how to stop the boot stops it
// with its own wording: server.js prints the reason and exits 1, and Render shows that line.
export class BootTimeout extends Error {
  constructor(label, ms) {
    super(`boot: ${label} did not finish within ${Math.round(ms / 1000)}s. `
      + 'The database is not answering this step: it is locked by another connection, unreachable, '
      + 'or slower than the budget. Nothing was served; the previous instance is still up.');
    this.name = 'BootTimeout';
    this.label = label;
    this.budget_ms = ms;
  }
}

export async function withDeadline(ms, label, fn) {
  let timer;
  const deadline = new Promise((_, reject) => {
    // Deliberately not unref'd: an unref'd timer does not fire when the step it is guarding is the
    // only thing left on the loop, which is exactly the hang this exists to catch. The timer is
    // cleared in the finally, so a step that finishes leaves nothing pending.
    timer = setTimeout(() => reject(new BootTimeout(label, ms)), ms);
  });
  try {
    return await Promise.race([Promise.resolve().then(fn), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
