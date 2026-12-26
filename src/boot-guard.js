// What to say when the boot cannot go on because the database is not ready. Kept apart from the
// process so a test can hold the sentence to account: the whole point is that a person reading the
// log learns which table is missing and what to do, instead of a stack trace from whichever
// function queried first.
// The last line before the process exits, and the one a person reading Render needs: which step,
// and how long the boot spent getting there. On 26 Dec two attempts stopped with status 1 and no
// log survived them, so nobody could say whether the boot died at 3s or at 90s; the number is the
// difference between "the database refused us" and "a step waited out its budget".
export function bootStopLine(what, elapsedMs) {
  const seconds = Math.max(0, Number(elapsedMs) || 0) / 1000;
  return `boot: stopping at "${what}" after ${seconds.toFixed(1)}s of boot. Nothing was served; `
    + 'the previous instance keeps serving until this one gets through.';
}

export function bootFailureLines(err, what) {
  const why = String((err && err.message) || err);
  const missing = /relation "([^"]+)" does not exist/.exec(why);
  const lines = [`boot: stopped while ${what}: ${why}`];
  if (missing) {
    lines.push(`boot: the table "${missing[1]}" does not exist, so this database has never had the `
      + 'schema applied. Apply src/db/schema.pg.sql as the role that owns the tables (npm run migrate), '
      + 'or give the app role the rights it needs, then start again.');
  }
  return lines;
}
