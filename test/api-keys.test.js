// Scoped API keys: one company, the powers written on the key, and nothing else.
//
// The rules held here are the ones that cost money or trust when they break: a key cannot reach a
// second company, cannot move money or change the plan, cannot delete, and stops working the moment
// it is revoked.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-keys-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_AUTH = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const { withConnection, setTenant } = await import('../src/db.js');
const K = await import('../src/api-keys.js');

const signup = await fetch(base + '/signup', {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
  body: new URLSearchParams({ name: 'أحمد', company: 'شركة المفاتيح', email: `keys-${Date.now()}@qayd.example`, password: 'keys-pass-1' }).toString(),
});
assert.equal(signup.status, 302);
const cookie = String(signup.headers.get('set-cookie') || '').split(';')[0];
const companyId = Number((await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get()).id);

const other = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                                VALUES ('شركة تانية', 'Other Co', '777666555', 'general', ?) RETURNING id`)
  .get(new Date().toISOString());
const otherId = Number(other.id);

const call = (url, secret, init = {}) => fetch(base + url, {
  ...init,
  headers: { authorization: `Bearer ${secret}`, ...(init.headers || {}) },
  redirect: 'manual',
});

test('a key is shown once, and the list never carries the secret', async () => {
  const made = await withConnection(db, () => K.create(db, companyId, { name: 'التكامل', scopes: ['reports:view'] }));
  assert.match(made.secret, /^qk_[a-f0-9]{64}$/);
  assert.equal(made.prefix, made.secret.slice(0, 11));
  const rows = await withConnection(db, () => K.list(db, companyId));
  const row = rows.find((r) => r.id === made.id);
  assert.ok(row, 'the key is not in the list');
  assert.equal(row.secret, undefined);
  assert.equal(row.hash, undefined);
  assert.deepEqual(row.scopes, ['reports:view']);
  // api_keys is a tenant table with row level security, so the read needs the company's scope set or
  // it sees nothing on Postgres and calls a row that is there missing.
  const stored = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return db.prepare('SELECT hash FROM api_keys WHERE id = ?').get(made.id);
  });
  assert.equal(stored.hash, K.hashOf(made.secret));
  assert.notEqual(stored.hash, made.secret, 'the secret itself was stored');
});

test('the scope decides: the same key opens a report and is refused a screen it was not given', async () => {
  const made = await withConnection(db, () => K.create(db, companyId, { name: 'قراءة التقارير', scopes: ['reports:view'] }));
  const ok = await call('/reports/trial-balance', made.secret);
  assert.equal(ok.status, 200, 'a report was refused to a key that was given reports');
  const refused = await call('/partners', made.secret);
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).error, 'scope_denied');
});

test('a key cannot move money, change the plan, or reach the operator screens', async () => {
  const admin = await withConnection(db, () => K.create(db, companyId, { name: 'إدارة', scopes: ['admin'] }));
  // admin is the settings and the keys, so the settings screen opens...
  const settings = await call('/settings', admin.secret);
  assert.equal(settings.status, 200, 'admin could not open the company settings');
  // ...and the plan, the backup, payroll, the people and the point of sale do not, whatever it holds.
  for (const url of ['/billing', '/settings/backup', '/payroll', '/people', '/pos', '/banks']) {
    const r = await call(url, admin.secret);
    assert.equal(r.status, 403, `${url} answered ${r.status} to an admin key`);
  }
  const pay = await call('/documents/1/pay', admin.secret, { method: 'POST' });
  assert.equal(pay.status, 403, 'a key reached a payment route');
});

test('there is no delete, and no path to another company', async () => {
  const writer = await withConnection(db, () => K.create(db, companyId, { name: 'كاتب', scopes: ['invoices:view', 'invoices:create', 'invoices:edit'] }));
  const del = await call('/documents/1/delete', writer.secret, { method: 'POST' });
  assert.equal(del.status, 403, 'a key was allowed a delete');
  // The key names one company. Asking for another in the query string changes nothing.
  const page = await call(`/reports/trial-balance?company=${otherId}`, writer.secret === '' ? '' : (await withConnection(db, () => K.create(db, companyId, { name: 'قارئ', scopes: ['reports:view'] }))).secret);
  assert.equal(page.status, 200);
  const body = await page.text();
  assert.match(body, /شركة المفاتيح|Keys Co|شركة/, 'the page did not render a company');
  assert.doesNotMatch(body, /شركة تانية|Other Co/, 'a query string moved the key to another company');
});

test('a revoked key stops working, and a made-up one never did', async () => {
  const made = await withConnection(db, () => K.create(db, companyId, { name: 'مؤقت', scopes: ['reports:view'] }));
  assert.equal((await call('/reports/trial-balance', made.secret)).status, 200);
  assert.equal(await withConnection(db, () => K.revoke(db, companyId, made.id)), true);
  const after = await call('/reports/trial-balance', made.secret);
  assert.notEqual(after.status, 200, 'a revoked key still opened a report');
  const fake = await call('/reports/trial-balance', `qk_${'0'.repeat(64)}`);
  assert.notEqual(fake.status, 200, 'a key that was never issued opened a report');
});

test('a scope with a typo is refused instead of quietly dropped', async () => {
  // The thrown thing is a KeyError whose message is its code and whose sentence is in ar/en.
  await assert.rejects(() => withConnection(db, () => K.create(db, companyId, { name: 'غلط', scopes: ['reports:veiw'] })),
    (err) => err.code === 'bad_scope' && /veiw/.test(err.ar + err.en));
  await assert.rejects(() => withConnection(db, () => K.create(db, companyId, { name: 'فاضي', scopes: [] })),
    (err) => err.code === 'no_scope');
  await assert.rejects(() => withConnection(db, () => K.create(db, companyId, { name: 'حذف', scopes: ['invoices:delete'] })),
    (err) => err.code === 'bad_scope');
});

test('the screen makes a key, shows the secret once, and revokes it', async () => {
  const asPerson = (url, init = {}) => fetch(base + url, {
    ...init, headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie, ...(init.headers || {}) }, redirect: 'manual',
  });
  const page = await asPerson('/settings/api-keys');
  assert.equal(page.status, 200, 'the screen did not open for the owner');
  const html = await page.text();
  assert.match(html, /settings\/api-keys\/create/, 'the screen has no form to make a key');

  const made = await asPerson('/settings/api-keys/create', {
    method: 'POST',
    body: new URLSearchParams([['name', 'شاشة'], ['scopes', 'reports:view']]).toString(),
  });
  assert.equal(made.status, 200);
  const shown = await made.text();
  const secret = (shown.match(/qk_[a-f0-9]{64}/) || [])[0];
  assert.ok(secret, 'the screen did not show the secret once');
  // The secret is in the answer to the form, not in a URL the browser would keep.
  assert.doesNotMatch(String(made.headers.get('location') || ''), /qk_/);

  // The key the screen made works, and the list names it without the secret.
  assert.equal((await call('/reports/trial-balance', secret)).status, 200);
  const list = await asPerson('/settings/api-keys');
  const listHtml = await list.text();
  assert.match(listHtml, /شاشة/, 'the key is not in the list');
  assert.doesNotMatch(listHtml, new RegExp(secret), 'the list carries the secret');

  // Revoking from the screen stops it.
  const id = (await withConnection(db, () => K.list(db, companyId))).find((k) => k.name === 'شاشة').id;
  const rev = await asPerson('/settings/api-keys/revoke', { method: 'POST', body: new URLSearchParams([['id', String(id)]]).toString() });
  assert.equal(rev.status, 302);
  assert.notEqual((await call('/reports/trial-balance', secret)).status, 200, 'a key revoked from the screen still worked');
});

test('a key that is wrong or revoked answers 401 in words a client can read, not a sign-in page', async () => {
  const bad = await call('/reports/trial-balance', `qk_${'1'.repeat(64)}`);
  assert.equal(bad.status, 401, `a bad key answered ${bad.status}`);
  const body = await bad.json();
  assert.equal(body.error, 'invalid_key');
});

test('a key is decided by the key alone, even when the browser also sent the owner\'s session', async () => {
  const made = await withConnection(db, () => K.create(db, companyId, { name: 'مع الجلسة', scopes: ['reports:view'] }));
  const withCookie = (url) => fetch(base + url, {
    headers: { authorization: `Bearer ${made.secret}`, cookie }, redirect: 'manual',
  });
  // The report is in the key's scope, and the session beside it does not have to be consulted.
  assert.equal((await withCookie('/reports/trial-balance')).status, 200);
  // The partners screen is outside the key's scope. The owner's cookie does not open it: the key is
  // what asked, and a tab that happens to be signed in must not widen what a key can do.
  const refused = await withCookie('/partners');
  assert.equal(refused.status, 403, 'the session widened what the key could reach');
  assert.equal((await refused.json()).error, 'scope_denied');
});
