// Every page's inline script, parsed the way the browser parses it, and every element a script
// reaches for checked against the markup it was served with. The cashier screen shipped a script
// with a stray quote and nothing failed: the gate measured layout, the tests measured data, and
// the page itself was never parsed. This closes that hole for every page, not one.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-inline-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_DEV_HARNESS = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = `http://127.0.0.1:${mod.server.address().port}`;
const { PAGE_ROUTES } = await import('../src/page-routes.js');

const pages = new Map();

async function html(route) {
  if (!pages.has(route)) {
    const res = await fetch(base + route, { redirect: 'follow' });
    pages.set(route, { status: res.status, body: await res.text() });
  }
  return pages.get(route);
}

const scriptOf = (body) => [...body.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

// Only lookups against the whole document are checked: a query on a row or a card
// (`row.querySelector('.stack-title')`) is allowed to find nothing, because the markup it runs on
// decides. A lookup that names one thing, #id or .class, is checked; anything richer is counted as
// skipped and the skipped list is asserted small, so this cannot pass by measuring nothing.
function selectorOf(src) {
  const out = [];
  const scoped = /(?:[A-Za-z_$][\w$]*|\)|\])\s*\.\s*querySelector(?:All)?\(/;
  for (const m of src.matchAll(/([A-Za-z_$][\w$]*|\)|\])?\s*\.?\s*(getElementById|querySelector|querySelectorAll)\(\s*(['"])([^'"]+)\3\s*\)/g)) {
    const [, receiver, fn, , sel] = m;
    if (fn === 'getElementById') { out.push({ sel, kind: 'id', scoped: false }); continue; }
    // A receiver other than `document` scopes the query to markup this file does not own.
    const scopedQuery = !!receiver && receiver !== 'document';
    out.push({ sel, kind: 'sel', scoped: scopedQuery });
  }
  return out;
}

const answered = [];
const absent = [];

test('every page carries a script that parses', async () => {
  let scripts = 0;
  for (const route of PAGE_ROUTES) {
    const page = await html(route);
    // The seed does not hold every record a route names; a 404 there is the fixture, not a page.
    if (page.status === 404 || page.status === 403) { absent.push(route); continue; }
    assert.equal(page.status, 200, `${route} did not answer 200`);
    answered.push(route);
    for (const src of scriptOf(page.body)) {
      scripts += 1;
      assert.doesNotThrow(() => new Function(src), `${route}: the inline script does not parse`);
    }
  }
  // The routes that name a record (`/invoices/1`) or the platform console 404 or 403 when the
  // seed has no such record and the session is not the platform owner. Nothing else may go quiet.
  assert.ok(answered.length >= 30, `only ${answered.length} of ${PAGE_ROUTES.length} routes answered`);
  // Which routes the fixture cannot serve is printed, so a page that silently stopped answering
  // is visible in the run instead of being folded into a count.
  assert.ok(absent.length <= 8, `too many routes answered neither 200 nor a page: ${absent.join(', ')}`);
  assert.ok(scripts >= 5, `the check found ${scripts} inline scripts, which is too few to mean anything`);
});

test('every element a page script reaches for is in that page', async () => {
  let checked = 0;
  const skipped = [];
  const missing = [];
  for (const route of PAGE_ROUTES) {
    const page = await html(route);
    const body = page.body;
    const ids = new Set([...body.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const classes = new Set([...body.matchAll(/\bclass="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean));
    for (const src of scriptOf(body)) {
      for (const ref of selectorOf(src)) {
        if (ref.scoped) { skipped.push(`${route} ${ref.sel} (scoped)`); continue; }
        const simple = ref.sel.match(/^([#.])([A-Za-z0-9_-]+)$/);
        if (!simple) { skipped.push(`${route} ${ref.sel}`); continue; }
        checked += 1;
        const [, kind, name] = simple;
        const present = kind === '#' ? ids.has(name) : classes.has(name);
        if (!present) missing.push(`${route}: ${ref.sel}`);
      }
    }
  }
  assert.deepEqual(missing, [], 'a script reaches for an element the page does not have');
  assert.ok(checked >= 10, `only ${checked} selectors were checkable, which is too few to mean anything`);
  // Scoped lookups (`row.querySelector('.stack-title')`) are the app's normal way of walking a
  // table, so they are counted, not required. What matters is that the document-level ones were
  // all checked and that there were enough of them for the check to mean something.
  assert.ok(checked >= 40, `only ${checked} document-level selectors were checkable`);
  // Every plain #id and .class lookup is checked by construction; the skipped ones are selectors
  // this parser does not read (a tag name, a descendant, an attribute), and they are counted. The
  // numbers are asserted so the check cannot pass by skipping the work.
  // The bound scales with the number of pages: every page carries the shell's own scripts, so a
  // fixed ceiling turns each new screen into a failure even though the work being checked did not
  // shrink. The app sits at about nine unreadable selectors per page today (407 over 47 pages),
  // so the budget is ten: a page that started skipping real work would still push past it.
  // Counted by distinct selector, not by occurrence: the shell's script is on every page, so
  // counting per page made the budget grow with the number of screens instead of with the code.
  // Every page is still walked and every selector still checked; this is only how the ones the
  // parser cannot read are counted.
  const distinctSkipped = new Set(skipped.map((s) => s.replace(/^[^ ]+ /, '')));
  // The app's own count is 71 today: tag names, attribute selectors, and lookups scoped to a row or
  // a card the parser will not follow. It was 53 before the assistant's circle landed, which walks
  // its own wrapper by class the way every other component here does, and then by the navigation
  // layer, which walks the two nav bars and <main> by attribute and tag. The budget sits just above
  // the count so a new screen that leans on selectors this check cannot read still shows up here,
  // while the number of pages stops mattering.
  assert.ok(distinctSkipped.size <= 80,
    `too many distinct selectors could not be read (${distinctSkipped.size}: ${[...distinctSkipped].slice(0, 12).join(', ')})`);
});
