// Not every difference between the database and the schema file is a reason to say the product is
// broken, and treating them the same cost production two red windows on 2026-12-22.
//
// A table or column the database has and the file does not is a table the code never reads: nothing
// a person does fails because of it, and the answer is to finish the paperwork, not to stop. A
// column or object the file has and the database does not is the other way round: the next query
// that names it fails halfway through a write.
//
// So the drift is split. `hard` is what a monitor should act on tonight; `soft` is what to fix on
// the next deploy. `ok` still means "the two agree", which is the honest answer either way.
const HARD = [
  /^migrations\b/,
  /^columns: /,        // a column the file declares and the database lacks
  /^grants: /,         // a right the app role needs and does not have
  /^objects: /,
  /^functions?: /,
  /^other: /,
];
// A column the database has that the file does not arrives as `documents.legacy_col`; a whole table
// as `purchase_orders (table not in the schema file)`.
const SOFT = [
  /^id_tables: /,      // two lists in the code disagree, the database is fine
  /^views: /,          // a view is older than its table: reads can be stale, writes are not wrong
  /^[a-z0-9_]+\.[a-z0-9_]+$/,        // an extra column
  /\(table not in the schema file\)$/,
];

// What a person can actually do differently, as opposed to how much paperwork is left. `blocking`
// was read by everyone - including two reports to the owner - as "the product is stopped", while a
// write went through in the same minute the field said "work" (measured on production on 22 Dec).
// The field is named for what it measures now, and this says what it costs.
export function classifyDrift(lines = []) {
  const hard = [];
  const soft = [];
  for (const line of lines) {
    const text = String(line);
    if (SOFT.some((re) => re.test(text))) soft.push(text);
    else if (HARD.some((re) => re.test(text))) hard.push(text);
    else hard.push(text); // an unrecognised line is treated as serious: silence is how a hole ships
  }
  const level = hard.length > 0 ? 'work' : 'none';
  // `none` - nothing anyone does is affected. `reads_degraded` - a view is older than its table, so
  // a screen can show yesterday's columns. `writes_degraded` - a write that names the missing column
  // or object will fail; writes that do not name it still go through, which is why this is not
  // called "blocked".
  const impact = hard.length > 0 ? 'writes_degraded' : soft.length > 0 ? 'reads_degraded' : 'none';
  return { hard, soft, blocking: hard.length > 0, drift_level: level, impact };
}
