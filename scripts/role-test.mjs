import './lib/tmp-root.mjs';
// The role test company, built the same way every time: one owner signs up, three people are
// invited with a role each, each of them accepts and sets a password, and then all four sign in
// from a clean browser. It prints one line per step and writes the result, with the password, to
// /workspace/qayd-role-test.json before it touches anything, so a crash halfway cannot leave a
// company nobody can sign into.
//
// Usage: node scripts/role-test.mjs https://qayd-w27m.onrender.com [--company "شركة اختبار الأدوار"]
// It needs a browser: CHROME=/usr/bin/google-chrome, and puppeteer-core on the path.
import puppeteer from 'puppeteer-core';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const base = process.argv[2] || 'https://qayd-w27m.onrender.com';
const companyArg = process.argv.indexOf('--company');
const COMPANY = companyArg > 0 ? process.argv[companyArg + 1] : 'شركة اختبار الأدوار';
const STATE = '/workspace/qayd-role-test.json';
const ROLES = ['accountant', 'cashier', 'storekeeper'];
const host = new URL(base).hostname;

// The password exists before the account does. Losing it once already cost a company that nobody
// could sign into, because there is no reset without a mail sender.
let state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : null;
if (!state || state.base !== base) {
  state = {
    base,
    company: COMPANY,
    password: 'RoleTest-' + randomBytes(6).toString('hex'),
    owner: 'test-owner@example.com',
    invites: {},
    signins: [],
  };
  writeFileSync(STATE, JSON.stringify(state, null, 2));
}
const PASS = state.password;
const say = (...a) => console.log('[role-test]', ...a);

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

async function page() {
  const context = await browser.createBrowserContext();
  const p = await context.newPage();
  await p.setViewport({ width: 1280, height: 900 });
  await p.setCookie({ name: 'qayd_lang', value: 'ar', domain: host, path: '/' });
  await p.setCookie({ name: 'qayd_theme', value: 'console', domain: host, path: '/' });
  return p;
}

async function signIn(p, email) {
  await p.goto(`${base}/signin`, { waitUntil: 'networkidle0', timeout: 90000 });
  await p.type('input[name="email"]', email);
  await p.type('#auth-password', PASS);
  const [resp] = await Promise.all([
    p.waitForNavigation({ waitUntil: 'networkidle0', timeout: 90000 }).catch(() => null),
    p.click('button[type="submit"]'),
  ]);
  return { status: resp ? resp.status() : null, path: new URL(p.url()).pathname };
}

// 1. the owner. If the account already exists from an earlier run, sign in instead of signing up.
const owner = await page();
let ownerReady = false;
const probe = await signIn(owner, state.owner);
if (probe.path === '/') {
  ownerReady = true;
  say('owner already exists, signed in');
} else {
  await owner.goto(`${base}/signup`, { waitUntil: 'networkidle0', timeout: 90000 });
  await owner.type('input[name="name"]', 'Test Owner');
  await owner.type('input[name="company"]', COMPANY);
  await owner.type('input[name="email"]', state.owner);
  await owner.type('#auth-password', PASS);
  await Promise.all([
    owner.waitForNavigation({ waitUntil: 'networkidle0', timeout: 90000 }),
    owner.click('button[type="submit"]'),
  ]);
  ownerReady = owner.url().endsWith('/');
  say('owner signed up:', ownerReady);
}
if (!ownerReady) {
  say('the owner account could not be signed in or created; stopping before anything else is made');
  await browser.close();
  process.exit(1);
}

// 2. three invitations. The invite form is the second one on the page: the first adds an existing
// account, and clicking its button is what failed the first time.
for (const role of ROLES) {
  if (state.invites[role]) { say('invite', role, 'already made'); continue; }
  const email = `test-${role}@example.com`;
  await owner.goto(`${base}/people`, { waitUntil: 'networkidle0', timeout: 90000 });
  const form = 'form[action="/people/invite"]';
  await owner.type(`${form} input[name="email"]`, email);
  await owner.select(`${form} select[name="role"]`, role);
  await Promise.all([
    owner.waitForNavigation({ waitUntil: 'networkidle0', timeout: 90000 }),
    owner.click(`${form} button[type="submit"]`),
  ]);
  const token = new URL(owner.url()).searchParams.get('invite');
  if (!token) { say('invite', role, 'FAILED, no token on', owner.url()); continue; }
  state.invites[role] = { email, token };
  writeFileSync(STATE, JSON.stringify(state, null, 2));
  say('invite', role, 'ready');
}

// 3. each person accepts, then signs in from a clean browser
for (const [role, { email, token }] of Object.entries(state.invites)) {
  const p = await page();
  await p.goto(`${base}/invite/${token}`, { waitUntil: 'networkidle0', timeout: 90000 });
  const nameField = await p.$('input[name="name"]');
  if (nameField) await nameField.type(`Test ${role}`);
  await p.type('#auth-password', PASS);
  await Promise.all([
    p.waitForNavigation({ waitUntil: 'networkidle0', timeout: 90000 }).catch(() => null),
    p.click('button[type="submit"]'),
  ]);
  say('accept', role, '->', new URL(p.url()).pathname);

  const fresh = await page();
  const out = await signIn(fresh, email);
  state.signins = state.signins.filter((s) => s.role !== role).concat([{ role, email, ...out }]);
  writeFileSync(STATE, JSON.stringify(state, null, 2));
  say('sign in', role, out.status, out.path);
}

const o = await signIn(await page(), state.owner);
state.signins = state.signins.filter((s) => s.role !== 'owner').concat([{ role: 'owner', email: state.owner, ...o }]);
writeFileSync(STATE, JSON.stringify(state, null, 2));
say('sign in owner', o.status, o.path);
console.log(JSON.stringify(state.signins));
await browser.close();
