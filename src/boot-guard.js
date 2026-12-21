// What to say when the boot cannot go on because the database is not ready. Kept apart from the
// process so a test can hold the sentence to account: the whole point is that a person reading the
// log learns which table is missing and what to do, instead of a stack trace from whichever
// function queried first.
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
