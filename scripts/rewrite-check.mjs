// Walk the real path table through the real rewrite, not around it.
//
// What this does: reads vercel.json, starts the app the way the function entry does
// (api/index.js default export, no port bound by the app itself), and puts a proxy in
// front that applies the rewrite rule exactly as written (source -> destination, with $1
// substituted). Every request goes proxy -> rewrite -> the single function handler.
//
// What it does not do: it is not Vercel's edge, so it proves routing and the app, not the
// platform's TLS, auth or cold starts.
import fs from 'node:fs';
import http from 'node:http';

const cfg = JSON.parse(fs.readFileSync('/workspace/qayd/vercel.json', 'utf8'));
const rule = cfg.rewrites[0];
const pattern = new RegExp('^' + rule.source.replace(/\(\.\*\)/, '(.*)').replace(/^\//, '/') + '$');

process.env.QAYD_DB = '/tmp/rewrite-check.db';
process.env.QAYD_SEED = '1';
for (const f of ['/tmp/rewrite-check.db', '/tmp/rewrite-check.db-wal', '/tmp/rewrite-check.db-shm']) {
  try { fs.unlinkSync(f); } catch { /* absent */ }
}

const handler = (await import('/workspace/qayd/api/index.js')).default;

// The rewrite: /accounts -> /api/index?__path=/accounts
function rewrite(url) {
  const m = url.pathname.match(pattern);
  if (!m) return url.pathname + url.search;
  const filled = rule.destination.replace('$1', m[1] || '');
  const [path, query] = filled.split('?');
  const params = new URLSearchParams(query || '');
  const extra = url.search ? url.search.slice(1) : '';
  const merged = [params.toString(), extra].filter(Boolean).join('&');
  return path + (merged ? '?' + merged : '');
}

const proxy = http.createServer((req, res) => {
  const target = rewrite(new URL(req.url, 'http://127.0.0.1'));
  req.url = target;
  handler(req, res);
});

await new Promise((r) => proxy.listen(4993, '127.0.0.1', r));

const base = 'http://127.0.0.1:4993';
const exists = ['/', '/accounts', '/entries', '/entries/new', '/invoices', '/invoices/new', '/purchases',
  '/reports/vat', '/reports/trial-balance', '/reports/income', '/reports/balance-sheet', '/settings',
  '/signin', '/signup'];
const missing = ['/companies', '/journal', '/reports'];
let failures = 0;

console.log(`rewrite in use: ${rule.source} -> ${rule.destination}`);
for (const p of exists) {
  const r = await fetch(base + p, { redirect: 'manual' });
  const title = ((await r.text()).match(/<title>([^<]*)/) || [, ''])[1].trim();
  const ok = r.status === 200;
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${p.padEnd(24)} ${r.status}  ${title}`);
}
for (const p of missing) {
  const r = await fetch(base + p, { redirect: 'manual' });
  // The three names a person types now redirect to the page that does the job.
  const ok = r.status === 302 || r.status === 404;
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${p.padEnd(24)} ${r.status}  ${r.headers.get('location') || 'app 404'}`);
}
const out = await fetch(base + '/signout', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: '',
  redirect: 'manual',
});
const outOk = [302, 405].includes(out.status);
if (!outOk) failures += 1;
console.log(`${outOk ? 'PASS' : 'FAIL'}  ${'/signout (POST)'.padEnd(24)} ${out.status}  ${out.headers.get('location') || ''}`);

proxy.close();
console.log(failures === 0 ? 'all paths answered through the rewrite' : `${failures} path(s) failed through the rewrite`);
process.exit(failures === 0 ? 0 : 1);
