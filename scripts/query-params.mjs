// Every placeholder in a statement needs its argument. SQLite binds a missing one as NULL and says
// nothing, so a query that forgets its parameter looks fine locally and throws on Postgres - which
// is exactly how a role count shipped that answered every rule with "nobody holds this role".
// This walks the source, pairs each prepared statement with the call that runs it, and reports the
// statements where the counts do not match. A template with ${} is skipped: its text is not known
// until it runs.
import fs from 'node:fs';
import path from 'node:path';

const files = [];
for (const dir of ['src', 'src/db']) {
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.js')) files.push(path.join(dir, name));
  }
}

const countTop = (text) => {
  let depth = 0, n = 0, seen = false;
  for (const ch of text) {
    if ('([{'.includes(ch)) { depth += 1; continue; }
    if (')]}'.includes(ch)) { depth -= 1; continue; }
    if (depth === 0 && ch === ',') { n += 1; continue; }
    if (!' \n\t'.includes(ch)) seen = true;
  }
  return seen ? n + 1 : 0;
};

const findings = [];
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const re = /\.prepare\(\s*(`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*\)/g;
  let m;
  while ((m = re.exec(src))) {
    const literal = m[1];
    const sql = literal.slice(1, -1);
    if (sql.includes('${')) continue;
    const placeholders = (sql.match(/\?/g) || []).length;
    if (!placeholders) continue;
    // The call that runs the statement: the first .get( / .all( / .run( after this prepare,
    // before the next prepare.
    const rest = src.slice(m.index + m[0].length);
    const nextPrepare = rest.indexOf('.prepare(');
    const window = nextPrepare === -1 ? rest : rest.slice(0, nextPrepare);
    const call = window.match(/\.(get|all|run)\(/);
    if (!call) continue;
    const open = call.index + call[0].length;
    let depth = 1, i = open;
    while (i < window.length && depth > 0) {
      if (window[i] === '(') depth += 1;
      else if (window[i] === ')') depth -= 1;
      i += 1;
    }
    const args = window.slice(open, i - 1);
    const given = countTop(args);
    if (given !== placeholders) {
      const line = src.slice(0, m.index).split('\n').length;
      findings.push({ file, line, placeholders, given, sql: sql.replace(/\s+/g, ' ').slice(0, 110) });
    }
  }
}

if (!findings.length) {
  console.log('ok: every prepared statement binds as many arguments as it has placeholders');
  process.exit(0);
}
console.log(`FAIL ${findings.length} statement(s) bind the wrong number of arguments:`);
for (const f of findings) {
  console.log(`  ${f.file}:${f.line}  placeholders=${f.placeholders} arguments=${f.given}  ${f.sql}`);
}
process.exit(1);
