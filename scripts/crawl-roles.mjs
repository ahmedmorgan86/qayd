// Every page, as every role. The gate walks the pages as whoever the demo server signs in, and a
// page that answers 500 to an accountant while it answers 200 to the owner is exactly the kind of
// thing that ships: /approvals answered 500 in production and nothing caught it, because nothing
// asked the page as a second role.
//
//   node scripts/crawl-roles.mjs <base-url> <sqlite-db-path>
import { DatabaseSync } from 'node:sqlite';
import { PAGE_ROUTES } from '../src/page-routes.js';

const base = process.argv[2] || 'http://127.0.0.1:4173';
const dbPath = process.argv[3];
// Against production the database is not a file this script can open, so the four members are made
// outside it and named here: CRAWL_ROLES="owner:a@x,manager:b@x,..." CRAWL_PASSWORD=...
const EXTERNAL = dbPath === 'external';
const stamp = Date.now();
const password = process.env.CRAWL_PASSWORD || 'Crawl-Pass-1234';
const owner = `crawl-owner-${stamp}@qayd.local`;
const ROLES = ['owner', 'manager', 'accountant', 'cashier'];

const form = (data) => ({ method: 'POST', redirect: 'manual',
  headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data) });

if (!EXTERNAL) {
  const signup = await fetch(`${base}/signup`, form({ email: owner, password, name: 'Crawl Owner', company: `Crawl Co ${stamp}`, plan: 'starter' }));
  if (![302, 200].includes(signup.status)) { console.log(`FAIL signup answered ${signup.status}`); process.exit(1); }
}

// The other three roles are rows, not a second signup: one company, four memberships, one password.
const emails = {};
if (EXTERNAL) {
  for (const pair of String(process.env.CRAWL_ROLES || '').split(',').filter(Boolean)) {
    const [role, email] = pair.split(':');
    emails[role] = email;
  }
  for (const role of ROLES) if (!emails[role]) { console.log(`FAIL no account given for ${role}`); process.exit(1); }
} else {
const db = new DatabaseSync(dbPath);
const ownerRow = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(owner);
const company = db.prepare('SELECT company_id FROM memberships WHERE user_id = ?').get(ownerRow.id).company_id;
emails.owner = owner;
for (const role of ROLES.filter((r) => r !== 'owner')) {
  const email = `crawl-${role}-${stamp}@qayd.local`;
  const info = db.prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?,?,?,?)')
    .run(email, `Crawl ${role}`, ownerRow.password_hash, new Date().toISOString());
  db.prepare('INSERT INTO memberships (user_id, company_id, role, created_at) VALUES (?,?,?,?)')
    .run(Number(info.lastInsertRowid), company, role, new Date().toISOString());
  emails[role] = email;
}
}

const signIn = async (email) => {
  const r = await fetch(`${base}/signin`, form({ email, password }));
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('qayd_session'));
  return cookie || '';
};

let bad = 0;
let checked = 0;
for (const role of ROLES) {
  const cookie = await signIn(emails[role]);
  if (!cookie) { console.log(`FAIL ${role}: could not sign in`); bad += 1; continue; }
  console.log(`... ${role} signed in, walking ${PAGE_ROUTES.length - 3} pages`);
  for (const route of PAGE_ROUTES) {
    // The sign-in and sign-up pages are for people who are not signed in; asking them as a member
    // measures the redirect, not the page.
    if (route === '/signin' || route === '/signup' || route === '/landing') continue;
    // A page that never answers must not stall the crawl: it counts as a failure and the walk
    // carries on, which is what the person waiting on the page experiences anyway.
    const started = Date.now();
    let r;
    try {
      r = await fetch(base + route, { headers: { cookie }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    } catch (err) {
      console.log(`FAIL ${role} ${route} -> no answer in 20s (${String(err && err.name)})`);
      bad += 1; checked += 1; continue;
    }
    checked += 1;
    if (process.env.CRAWL_VERBOSE) console.log(`  ${role} ${route} ${r.status} ${Date.now() - started}ms`);
    if (r.status >= 500) { console.log(`FAIL ${role} ${route} -> ${r.status}`); bad += 1; }
  }
}
// A crawl that measured nothing is not a crawl that passed: every role must have walked the pages.
const expected = (PAGE_ROUTES.length - 3) * ROLES.length;
if (checked < expected) {
  console.log(`FAIL only ${checked} of ${expected} page loads happened; the crawl did not cover the walk`);
  process.exit(1);
}
console.log(`${bad ? 'FAIL' : 'ok'}   ${checked} page loads as ${ROLES.length} roles, ${bad} answered 5xx`);
process.exit(bad ? 1 : 0);
