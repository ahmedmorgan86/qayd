// Every route that reads an id out of the request and hands it to a query. A value that is not an
// id is a bad request, and the answer has to say so. On Postgres it was a 500 instead: the driver
// rejects NaN with 22P02, the request dies, and SQLite binds NaN as NULL so the suite stayed green.
// One probe, one bad value per field, every route: nothing here may answer 500.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-badid-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_SEED = '1';

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const post = (p, fields, cookie) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
  redirect: 'manual',
});
const get = (p, cookie) => fetch(base + p, { headers: cookie ? { cookie } : {}, redirect: 'manual' });

const owner = await post('/signup', { name: 'أحمد', company: 'شركة الفحص', email: 'badid@nile.example', password: 'badid-password-1' });
assert.equal(owner.status, 302, `signup answered ${owner.status}`);
const ownerCookie = cookieOf(owner);
// The platform screens are behind a flag on the user row, and they read ids out of the body too.
await db.prepare("UPDATE users SET is_platform_owner = 1 WHERE email = 'badid@nile.example'").run();
const platformCookie = cookieOf(await post('/signin', { email: 'badid@nile.example', password: 'badid-password-1' }));
assert.ok(platformCookie, 'the platform owner could not sign in');

// Every field below reaches a query. "abc" is the value that was a 500; the probe is one value per
// field because the defect is the type, not the number.
const CASES = [
  ['/purchases', 'partner_id', 'owner'],
  ['/purchases/credit', 'partner_id', 'owner'],
  ['/purchases/credit', 'reference_document_id', 'owner'],
  ['/invoices/credit', 'partner_id', 'owner'],
  ['/invoices/credit', 'reference_document_id', 'owner'],
  ['/shift/close', 'id', 'owner'],
  ['/pos/sell', 'partner_id', 'owner'],
  ['/pos/sell', 'branch_id', 'owner'],
  ['/stocktake', 'branch_id', 'owner'],
  ['/stocktake', 'item_id', 'owner'],
  ['/banks/tick', 'bank_account_id', 'owner'],
  ['/banks/tick', 'entry_id', 'owner'],
  ['/banks/reconcile', 'bank_account_id', 'owner'],
  ['/manufacturing', 'item_id', 'owner'],
  ['/manufacturing', 'branch_id', 'owner'],
  ['/manufacturing/bom', 'item_id', 'owner'],
  ['/manufacturing/bom', 'component_id', 'owner'],
  ['/manufacturing/complete', 'order_id', 'owner'],
  ['/people/perm', 'user_id', 'owner'],
  ['/people/remove', 'user_id', 'owner'],
  ['/people/password', 'user_id', 'owner'],
  ['/settings/backup/restore', 'id', 'owner'],
  ['/notifications/read', 'id', 'owner'],
  ['/platform/company/delete', 'company_id', 'platform'],
  ['/platform/claim', 'claim_id', 'platform'],
  ['/platform/subscribe', 'company_id', 'platform'],
  ['/platform/enter', 'company_id', 'platform'],
];

test('a route that reads an id refuses a value that is not one, instead of answering 500', async () => {
  const answers = [];
  const crashed = [];
  for (const [route, field, who] of CASES) {
    const res = await post(route, { [field]: 'abc', ...(route === '/pos/sell' ? { cart_token: 'bad-id-cart' } : {}) }, who === 'owner' ? ownerCookie : platformCookie);
    const location = String(res.headers.get('location') || '');
    const line = `${route} ${field} -> ${res.status}${location ? ' ' + location.replace(/^https?:\/\/[^/]+/, '') : ''}`;
    answers.push(line);
    if (res.status === 500) crashed.push(line);
  }
  // The whole list is printed, both so a crash names its route and so a route that only "passed"
  // by ignoring the field is visible next to the ones that refuse it.
  // Written as well as printed: the sweep's reporter keeps stdout for failures, and this list is
  // the evidence of what each route answered.
  fs.writeFileSync(process.env.QAYD_BADID_OUT || '/tmp/badid-answers.txt', answers.join('\n') + '\n');
  assert.deepEqual(crashed, [], `${crashed.length} of ${CASES.length} routes answered 500 for a value that is not an id`);
});

test('a route that reads an id in a query string refuses a value that is not one', async () => {
  for (const route of ['/settings/backup/download?id=abc', '/invoices/abc', '/entries/abc', '/purchases/abc', '/partners/abc']) {
    const res = await get(route, ownerCookie);
    assert.notEqual(res.status, 500, `${route} answered 500`);
  }
});
