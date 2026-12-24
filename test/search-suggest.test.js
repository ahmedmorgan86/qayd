// The search box on the dashboard and the list under it: the field has to be on the first screen
// a person opens, and three letters have to offer the account, the contact or the invoice number
// they are looking for instead of a page that reloads on enter (search-box pass, 25 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-search-suggest-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;

const mod = await import('../src/server.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const cookieOf = (res) => String(res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};
const signup = await fetch(base + '/signup', form({
  name: 'أحمد', company: 'شركة البحث', email: 'owner@search.example', password: 'a-long-password', plan: 'growth',
}));
assert.equal(signup.status, 302);
const cookie = cookieOf(signup);
const get = (p) => fetch(base + p, { headers: { cookie } });
const suggest = async (q) => (await (await get('/api/search/suggest?q=' + encodeURIComponent(q))).json()).items;

test('the dashboard carries the search field', async () => {
  const home = await (await get('/')).text();
  assert.match(home, /بحث عن فاتورة، عميل، مورد/, 'the field is on the first screen, not behind a menu');
  assert.match(home, /action="\/search"/, 'and it is the same form the list screens carry');
});

test('a screen with nothing to search for still has none', async () => {
  const settings = await (await get('/settings')).text();
  assert.doesNotMatch(settings, /بحث عن فاتورة، عميل، مورد/, 'settings keeps its top bar clean');
});

test('two letters is not a search, three is', async () => {
  assert.deepEqual(await suggest('11'), [], 'below three letters nothing is asked');
  const rows = await suggest('1103');
  assert.ok(rows.length >= 1, 'an account code finds the account');
  assert.ok(rows.some((r) => String(r.label).startsWith('1103')), 'the row is the code and the name: ' + JSON.stringify(rows[0]));
});

test('a row says what kind of record it is and where it goes', async () => {
  const rows = await suggest('1103');
  const row = rows.find((r) => String(r.label).startsWith('1103'));
  assert.ok(['حساب'].includes(row.sub), 'the kind is named on the row: ' + row.sub);
  assert.match(row.href, /^\/reports\/ledger\?code=1103$|^\/accounts\?q=1103$/, 'a postable account opens its ledger, a header opens the chart');
  assert.ok(rows.length <= 8, 'the list never grows past the few rows that fit under a field');
});

test('the endpoint answers rows, not a page, and an unknown word is an empty list', async () => {
  const res = await get('/api/search/suggest?q=' + encodeURIComponent('لا يوجد شيء بهذا الاسم'));
  assert.equal(res.status, 200);
  assert.match(String(res.headers.get('content-type')), /json/);
  assert.deepEqual(await res.json(), { items: [] });
});
