// Mobile layout: a table on a phone is one card per row with the column name beside each
// value, and the screen's primary action is reachable at the top rather than below the fold.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-mobile-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
const port = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const url = (p) => `http://127.0.0.1:${port}${p}`;

test('the items table becomes labelled cards on a phone, not a squeezed table', async () => {
  const html = await (await fetch(url('/items'))).text();
  assert.match(html, /<table class="stack">/, 'the table carries the stack class');
  assert.match(html, /data-label="الرصيد"/, 'each cell carries its column name for the stacked view');
  assert.match(html, /data-label="سعر البيع"/, 'including the money columns');
});

// The dashboard's latest-documents list was the one table that never learned the card rule: at 390
// a date wrapped one character per line and the status pill sat on the amount. It is a stack now,
// with the column names carried on each cell.
test('the dashboard documents list becomes cards on a phone', async () => {
  const html = await (await fetch(url('/'))).text();
  const at = html.indexOf('آخر مستندات الشركة');
  assert.ok(at > -1, 'the card is on the dashboard');
  const table = html.slice(at, html.indexOf('</table>', at));
  // The library table carries the column name on every cell, which is what the phone rule
  // prints beside the value once the header row is out of sight.
  assert.match(table, /<table class="q-table">/, 'the list is a data table');
  for (const label of ['الطرف', 'الإجمالي', 'الحالة', 'التاريخ']) {
    assert.ok(table.includes(`data-label="${label}"`), `each cell carries the column name: ${label}`);
  }
  assert.match(table, /<thead>/, 'and the wide screen still gets a real header');
  // The card rule itself lives in the shell's stylesheet, next to the table it applies to.
  const shell = fs.readFileSync(new URL('../src/shell.js', import.meta.url), 'utf8');
  assert.match(shell, /@media \(max-width:717px\)\{[\s\S]*\.q-table td::before\{content:attr\(data-label\)/, 'the phone rule prints the column name on the cell');
  assert.match(shell, /\.q-table thead\{[^}]*position:absolute/, 'the header row is read by a screen reader, not shown on a phone');
});

test('the primary action sits above the list on a phone', async () => {
  const html = await (await fetch(url('/items'))).text();
  const action = html.indexOf('class="btn mobile-action"');
  const list = html.indexOf('<table class="stack">');
  assert.ok(action > -1, 'there is a mobile action button');
  assert.ok(action < list, 'and it comes before the list, so it is not below the fold');
});

test('the breakpoint rule exists at 717px, and the action is hidden on wider screens', () => {
  const css = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width:717px\)/, 'the mobile breakpoint is 717px');
  assert.match(css, /@media \(min-width:718px\)\{ a\.mobile-action\{display:none\} \}/, 'and the phone-only action is hidden from tablet up');
  assert.match(css, /\.stack td::before\{content:attr\(data-label\)/, 'the stacked cell prints its column name');
});

// Nothing on a screen may depend on an emoji font: the product ships its own Arabic and Latin
// faces and no CDN, so an emoji renders as an empty box for the reader. Guard every source file.
test('no source string carries an emoji glyph', () => {
  const pattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const offenders = walk(path.join(process.cwd(), 'src'))
    .filter((f) => pattern.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(process.cwd(), f));
  assert.deepEqual(offenders, [], 'emoji glyphs render as empty boxes; use an inline SVG instead');
});

// What a reader sees on a screen is words, numbers and dates: never a variable name, never a
// decimal specification like 5dp, never a raw ISO timestamp. Tags go first, so a date input's
// value or a class name cannot trip the check.
const visibleText = (html) => html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ');

// The document screen is the one that must never leak internals, so the real document is opened,
// not a made-up id.
const docScreens = async () => {
  const list = await (await fetch(url('/invoices'))).text();
  const id = (list.match(/href="\/invoices\/(\d+)"/) || [])[1];
  return id ? `/invoices/${id}` : '/invoices';
};

test('no screen prints an internal field name or a decimal spec', async () => {
  const bad = [];
  for (const s of ['/', '/inventory', '/items', '/invoices', await docScreens(), '/invoices/new', '/pos', '/entries', '/partners', '/reports/trial-balance', '/reports/vat', '/reports/balance-sheet', '/reports/income', '/reports/cost-centers', '/accounts', '/cost-centers', '/settings']) {
    const text = visibleText(await (await fetch(url(s))).text());
    for (const m of text.matchAll(/\b\d+dp\b|\btotalAmount\b|\bissueDatetime\b|\bdoc_no\b|\bpartner_id\b|\bbranch_id\b|\btaxTotals\b|\betaDecimal\b|\beta_state\b|\b_cents\b/g)) bad.push(`${s}: ${m[0]}`);
  }
  assert.deepEqual(bad, [], 'a screen shows an internal name or a decimal spec');
});

test('no screen prints a raw ISO date or timestamp', async () => {
  const bad = [];
  for (const s of ['/', '/inventory', '/invoices', await docScreens(), '/invoices/new', '/pos', '/entries', '/partners', '/reports/trial-balance', '/reports/vat', '/reports/balance-sheet', '/reports/income', '/reports/cost-centers', '/accounts', '/cost-centers', '/settings']) {
    const text = visibleText(await (await fetch(url(s))).text());
    for (const m of text.matchAll(/\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g)) bad.push(`${s}: ${m[0]}`);
  }
  assert.deepEqual(bad, [], 'a screen shows a raw ISO date instead of the Cairo-formatted one');
});

// A date field reads day first, like every date on the screen beside it: 17/12/2026, never
// 12/17/2026. The native date input follows the browser's locale, so it is not used anywhere.
test('no date field is a native date input, and each shows a day-first value', async () => {
  const bad = [];
  for (const s of ['/invoices/new', '/purchases/new', '/entries/new', '/pos', '/inventory', '/payroll']) {
    const html = await (await fetch(url(s))).text();
    if (/type="date"/.test(html)) bad.push(`${s}: native date input`);
    for (const m of html.matchAll(/name="(issue_date|date|moved_on|hired_on)"[^>]*value="([^"]*)"/g)) {
      if (m[2] && !/^\d{2}\/\d{2}\/\d{4}$/.test(m[2])) bad.push(`${s}: ${m[1]}="${m[2]}"`);
    }
  }
  assert.deepEqual(bad, [], 'a date field is month-first or a native picker');
});

test('a typed day-first date is read as day, month, year', async () => {
  const { parseDayFirst, fmtDayFirst } = await import('../src/i18n.js');
  assert.equal(parseDayFirst('17/12/2026'), '2026-12-17');
  assert.equal(parseDayFirst('1/2/2026'), '2026-02-01');
  assert.equal(parseDayFirst('2026-12-17'), '2026-12-17', 'the ISO form still works');
  assert.throws(() => parseDayFirst('12/17/2026'), 'month 17 is not a date');
  assert.equal(fmtDayFirst('2026-12-17'), '17/12/2026');
});

// In a stacked card the first column is the card's own title: the row reads "Revenue" with its
// figures labelled, never "Line: Revenue" with a column header used as a field name.
test('a stacked card takes its title from the first column, and labels only the rest', () => {
  const ui = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(ui, /tds\[0\]\.classList\.add\('stack-title'\)/, 'the first cell becomes the title');
  assert.match(ui, /for\(var c=1;c<tds\.length;c\+\+\)/, 'labelling starts at the second column');
  assert.match(ui, /\.stack td\.stack-title\{/, 'the title has its own rule');
  assert.match(ui, /\.stack td\.stack-title::before\{content:none\}/, 'and carries no label of its own');
});

// An error sits under the field that owns it, and the same sentence stays in the summary at the
// top of the form: on a long invoice the summary says at a glance that something is wrong, the
// field message says where.
test('a field error renders under its own field, and the summary keeps it too', async () => {
  const html = await (await fetch(url('/invoices/new?err=' + encodeURIComponent('تاريخ غير صحيح') + '&errf=issue_date'))).text();
  assert.match(html, /class="field-err"[^>]*>تاريخ غير صحيح</, 'the message is under the issue-date field');
  assert.match(html, /name="issue_date"[^>]*aria-invalid="true"/, 'and the field is marked invalid for a screen reader');
  const summary = html.indexOf('تاريخ غير صحيح');
  const field = html.indexOf('class="field-err"');
  assert.ok(summary > -1 && summary < field, 'and the top-of-form summary carries it as well');
  // a field the error does not belong to stays clean
  const other = await (await fetch(url('/invoices/new?err=' + encodeURIComponent('تاريخ غير صحيح') + '&errf=issue_date'))).text();
  assert.equal((other.match(/class="field-err"/g) || []).length, 1, 'exactly one field shows the message');
});

// The icon set: every tag the artwork's own integration note asks for, the manifest carrying the
// maskable entry and the 1024 master, and both colours read from the app's tokens.
test('the icon set is wired with the sizes the artwork needs', async () => {
  const head = await (await fetch(url('/signin'))).text();
  for (const tag of ['/static/favicon.svg', '/static/favicon.ico', '/static/favicon-16.png',
    '/static/favicon-32.png', '/static/favicon-48.png', '/static/icon-96.png', '/static/icon-128.png',
    '/static/icon-384.png', '/static/apple-touch-icon-180.png', '/manifest.webmanifest',
    'sizes="180x180"', 'sizes="16x16"', 'sizes="48x48"']) {
    assert.ok(head.includes(tag), `the head carries ${tag}`);
  }
  // The theme colour is the brand green, read from the same token the app uses, not a second copy.
  assert.match(head, /<meta name="theme-color" content="#19634d">/, 'theme colour comes from the token');
  // The lockup decision: the mark is the owner's, drawn from the traced vector and coloured by the
  // new palette. The raster lockup was retired with that decision, not weakened out of this test.
  assert.match(head, /qayd-mark\.svg/, 'the sign-in screen draws the real mark');
  assert.ok(!/qayd-lockup-ar-horizontal\.png/.test(head), 'and not the old raster lockup');

  const manifest = await (await fetch(url('/manifest.webmanifest'))).json();
  const purposes = manifest.icons.map((i) => `${i.sizes}:${i.purpose}`);
  assert.ok(purposes.includes('192x192:any') && purposes.includes('512x512:any'), 'the two any icons');
  assert.ok(purposes.includes('512x512:maskable'), 'the maskable icon');
  assert.ok(purposes.includes('1024x1024:any'), 'the 1024 master');
  assert.equal(manifest.theme_color, '#19634d');
  assert.equal(manifest.background_color, '#f6f5f2');
});

// On a phone the navigation sits at the bottom, within reach: the four places a person goes all
// day plus the menu for the rest. From tablet up it is gone and the side rail takes over.
test('a phone gets a bottom navigation bar with the four daily places and the menu', async () => {
  const html = await (await fetch(url('/invoices'))).text();
  assert.match(html, /class="q-bottom"/, 'the bar is in the page');
  const bar = html.slice(html.indexOf('class="q-bottom"'), html.indexOf('</nav>', html.indexOf('class="q-bottom"')));
  for (const href of ['href="/"', 'href="/invoices"', 'href="/pos"', 'href="/inventory"']) {
    assert.ok(bar.includes(href), `the bar is missing ${href}`);
  }
  assert.match(bar, /class="q-more"/, 'the menu is the fifth place');
  assert.match(bar, /aria-current="page"/, 'the current screen is marked');
  const css = fs.readFileSync(new URL('../src/shell.js', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width:900px\)\{[\s\S]*\.q-shell-side\{display:none\}/, 'the rail gives way to the bar on a phone');
  assert.match(css, /grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/, 'four places and the menu');
  assert.match(css, /min-height:48px/, 'each place is a thumb target');
  assert.match(css, /text-overflow:ellipsis/, 'a long label truncates rather than widening the page');
});

// Counts take the Arabic plural, and a draft row keeps an identifier of its own: the word مسودة
// belongs in the status pill only.
test('counts are Arabic plurals and a draft row is not labelled by its status', async () => {
  const { count, COUNT } = await import('../src/i18n.js');
  assert.equal(count('ar', 1, COUNT.document), '1 مستند');
  assert.equal(count('ar', 2, COUNT.document), 'مستندان');
  assert.equal(count('ar', 8, COUNT.document), '8 مستندات');
  assert.equal(count('ar', 15, COUNT.document), '15 مستندًا');
  assert.equal(count('en', 8, COUNT.document), '8 documents');
  // The list renderer itself, called with a draft and an issued document.
  const { docList } = await import('../src/ui.js');
  const html = docList({ lang: 'ar', docs: [
    { id: 1, doc_no: 'INV-2026-0001', doc_type: 'invoice', issue_datetime: '2026-12-17T09:00:00Z', partner_name_ar: 'شركة', total_cents: 57000, status: 'issued', eta_state: 'not_submitted' },
    { id: 2, doc_no: null, doc_type: 'invoice', issue_datetime: '2026-12-17T09:00:00Z', partner_name_ar: 'شركة', total_cents: 28500, status: 'draft', eta_state: 'not_submitted' },
  ] });
  assert.match(html, /بدون رقم/, 'a draft row says it has no number');
  assert.match(html, /INV-2026-0001/, 'an issued row keeps its number');
  const draftCell = html.slice(html.indexOf('/invoices/2'));
  assert.ok(!/c-doc">مسودة/.test(draftCell.slice(0, 200)), 'the word مسودة is not the identifier');
});

// The bottom bar must not trap the last row, and on a phone the amount is the loudest thing in
// the row: it is the number the person is scanning for.
test('the phone list keeps clear of the bottom bar and leads with the amount', () => {
  const css = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(css, /html\{scroll-padding-bottom:calc\(var\(--nav-clear\) \+ var\(--s2\)\)\}/, 'a scroll target clears the bar');
  assert.match(css, /body\{padding-bottom:var\(--nav-clear\)\}/, 'the page keeps room for the bar');
  assert.match(css, /\.docrow \.c-total\{font-size:var\(--fs-lg\);font-weight:var\(--w-bold\)/, 'the amount is the loudest thing in a row');
  assert.match(css, /@media \(max-width:717px\)\{[\s\S]*\.doclist\.scroll\{max-height:none;overflow:visible/, 'on a phone the page scrolls, not a box under the bar');
});

// The async-after-unmount shape: an answer that lands after the person left must not act. The one
// client fetch aborts on the way out and refuses to navigate from a form that is no longer on the
// page; a page that comes back is not left covered by its own loading shape.
test('a late answer cannot act on a page the person already left', () => {
  const ui = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(ui, /new AbortController\(\)/, 'the request can be aborted');
  assert.match(ui, /addEventListener\('pagehide', function \(\) \{ ctl\.abort\(\); \}/, 'and is aborted on the way out');
  assert.match(ui, /if \(ctl\.signal\.aborted \|\| !f\.isConnected\) return false;/, 'a stale answer writes nothing');
  assert.ok(!/window\.location\.href = '\/'/.test(ui), 'no bare redirect from an answer');
  assert.match(ui, /addEventListener\('pageshow', function\(\)\{ b\.removeAttribute\('data-loading'\); \}\)/, 'a returning page clears the loading shape');
});

// A record that is alone on screen needs a named way back to its list, and the record's cards must
// fill their column instead of shrink-to-fitting inside the split.
test('the record offers a named way back, and fills its column in the split', () => {
  const css = fs.readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(css, /\.backlink\{display:inline-flex/, 'the back link exists');
  assert.match(css, /@media \(min-width:834px\)\{\.backlink\{display:none\}\}/, 'and steps aside when the list is beside it');
  assert.match(css, /\.split-detail \.two\{grid-template-columns:minmax\(0,1fr\)\}/, 'the record is one column inside the split');
});
