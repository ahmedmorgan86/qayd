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

export function classifyDrift(lines = []) {
  const hard = [];
  const soft = [];
  for (const line of lines) {
    const text = String(line);
    if (SOFT.some((re) => re.test(text))) soft.push(text);
    else if (HARD.some((re) => re.test(text))) hard.push(text);
    else hard.push(text); // an unrecognised line is treated as serious: silence is how a hole ships
  }
  return { hard, soft, blocking: hard.length > 0 };
}
