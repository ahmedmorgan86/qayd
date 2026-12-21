// A route that fails on a value the database cannot hold answered 500 with the database's own
// sentence: "value \"100000000000000000000\" is out of range for type bigint". That names the column
// type to a stranger and tells a person nothing they can use. The page now carries a reference and
// the details go to the log.
//
// The case only exists on Postgres: SQLite takes the number, finds no row and answers 404.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-leak-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

test('a failure inside the database is not quoted to the client', { timeout: 40000 }, async (t) => {
  if (db.driver !== 'postgres') { t.skip('the out-of-range error is Postgres answering'); return; }
  const res = await fetch(`${base()}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({ name: 'أحمد', company: 'شركة الخطأ', email: 'leak@qayd.example', password: 'leak-pass-1' }).toString(),
  });
  assert.equal(res.status, 302);
  const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')])
    .filter(Boolean).map((c) => String(c).split(';')[0]).join('; ');

  for (const p of ['/entries/99999999999999999999', '/invoices/99999999999999999999']) {
    const r = await fetch(`${base()}${p}`, { redirect: 'manual', headers: { Cookie: cookie } });
    const body = await r.text();
    assert.equal(r.status, 500, `${p} answered ${r.status}`);
    for (const leak of ['out of range', 'bigint', 'journal_entries', 'documents.', 'SQL']) {
      assert.ok(!body.includes(leak), `${p} printed "${leak}" to the client: ${body.slice(0, 200)}`);
    }
    assert.match(body, /err-[0-9a-f]{8}/, `${p} did not give a reference to quote: ${body.slice(0, 200)}`);
  }

  // The control: a refusal the product made itself still says what it means, so this is the internal
  // sentence that was removed and not every sentence.
  const refused = await fetch(`${base()}/documents/1/pay`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, Accept: 'application/json' },
    redirect: 'manual', body: 'amount=1&method=cash',
  });
  const text = await refused.text();
  assert.equal(refused.status, 400);
  assert.match(text, /token_required/, `the product's own refusal lost its reason: ${text.slice(0, 160)}`);
});
