// Which design generation does each page render?
//
// The app carries two shells: the newer one prints a container classed q-shell..., the older one
// prints an <aside class="side"> or a <nav class="nav">. This walks every page route against a
// running server and reports which shell each one used, so the number of pages left to migrate is
// measured rather than remembered.
//
//   QAYD_DB=/tmp/navgap.db PORT=3112 node src/server.js &
//   node scripts/design-audit.mjs http://127.0.0.1:3112
import { PAGE_ROUTES } from '../src/page-routes.js';

const base = process.argv[2] || 'http://127.0.0.1:3100';

export function classify(html, status) {
  const newer = /class="q-shell/.test(html);
  const older = /<(aside|div)[^>]+class="side"/.test(html) || /<nav[^>]+class="nav"/.test(html);
  if (newer && older) return 'both';
  if (newer) return 'new';
  if (older) return 'old';
  return status && status >= 400 ? 'error' : 'neither';
}

const rows = [];
for (const route of PAGE_ROUTES) {
  let status = 0;
  let html = '';
  try {
    const res = await fetch(base + route, { redirect: 'manual' });
    status = res.status;
    html = await res.text();
  } catch (error) {
    rows.push({ route, status: 0, shell: 'unreachable', why: String(error.message).slice(0, 60) });
    continue;
  }
  rows.push({ route, status, shell: classify(html, status) });
}

const of = (kind) => rows.filter((r) => r.shell === kind);
for (const kind of ['new', 'both', 'old', 'neither', 'error', 'unreachable']) {
  const list = of(kind);
  console.log(`${kind.padEnd(11)} ${String(list.length).padStart(2)}  ${list.map((r) => r.route).join(' ')}`);
}
console.log(`\n${rows.length} routes: ${of('new').length} on the new shell, ${of('old').length} on the old one`);
process.exit(of('old').length ? 1 : 0);
