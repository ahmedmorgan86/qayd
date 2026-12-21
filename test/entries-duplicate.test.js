// A manual journal entry is posted by a form, and a form is submitted twice more often than anyone
// admits: a double click, a reload of the POST, a phone that retries a slow request. As the app on
// 21 Dec, two clicks posted two entries and two concurrent clicks posted four, with nothing on screen
// saying so. The books simply doubled.
//
// The fix is the token the form carries: the same token is the same entry, and a different token is a
// different entry. The third case below is the one that keeps the fix honest - a blanket refusal of
// any second posting would pass the first two and break the product.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-entrydup-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const base = () => `http://127.0.0.1:${mod.server.address().port}`;

test('a manual entry posted twice is one entry, and two different entries are two', { timeout: 40000 }, async () => {
  const res = await fetch(`${base()}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة السور', email: 'entry-dup@qayd.example', password: 'entry-dup-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')])
    .filter(Boolean).map((c) => String(c).split(';')[0]).join('; ');
  assert.match(cookie, /qayd_session=/, `signup answered with a session cookie: ${cookie}`);
  const companyId = Number((await withConnection(db, () => db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get())).id);
  const codes = await withConnection(db, async () => {
    await setTenant(db, companyId);
    return (await db.prepare('SELECT code FROM v_accounts WHERE postable = 1 ORDER BY code LIMIT 2').all()).map((r) => r.code);
  });
  assert.equal(codes.length, 2, 'the seeded chart has two postable accounts');

  const post = async (memo, token) => {
    // Arrays are appended one by one: URLSearchParams would turn ['a','b'] into the single value
    // 'a,b', and the ledger would refuse the entry for having one line.
    const body = new URLSearchParams({ date: '2027-12-15', memo, client_token: token });
    for (const code of [codes[0], codes[1]]) body.append('account_code', code);
    body.append('debit', '100.00'); body.append('debit', '');
    body.append('credit', ''); body.append('credit', '100.00');
    body.append('description', 'طرف أول'); body.append('description', 'طرف تاني');
    const r = await fetch(`${base()}/entries`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie }, redirect: 'manual',
      body: body.toString(),
    });
    assert.equal(r.status, 302, `posting answered ${r.status}`);
    return r.headers.get('location') || '';
  };
  const count = (memo) => withConnection(db, async () => {
    await setTenant(db, companyId);
    return Number((await db.prepare('SELECT count(*) AS n FROM v_journal_entries WHERE memo = ?').get(memo)).n);
  });

  const once = randomUUID();
  const first = await post('قيد مكرر', once);
  const second = await post('قيد مكرر', once);
  assert.equal(await count('قيد مكرر'), 1, 'two clicks with one form token posted two entries');
  assert.match(first, /^\/entries\/\d+/);
  assert.equal(second.split('?')[0], first.split('?')[0], 'the second click went to the entry that already existed');

  const race = randomUUID();
  await Promise.all([post('قيد متزامن', race), post('قيد متزامن', race)]);
  assert.equal(await count('قيد متزامن'), 1, 'two concurrent clicks with one form token posted more than one entry');

  // The control: a second form is a second entry. Without this, refusing every repeat would pass.
  await post('قيدين مختلفين', randomUUID());
  await post('قيدين مختلفين', randomUUID());
  assert.equal(await count('قيدين مختلفين'), 2, 'two separate forms must still post two entries');
});
