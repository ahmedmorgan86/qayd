// Two flows on one Postgres connection is two savepoint stacks on one connection, and the outer
// RELEASE takes the inner savepoint with it: the inner one then dies with 3B001 "savepoint does not
// exist". Measured 2 Jan 2027: a GET of the WhatsApp screen answered 500 with
// `savepoint "qayd_nested_1" does not exist` because a POST had started a code wait that was still
// polling behind it - the background job had inherited the request's connection.
//
// This is the test that would have caught it, and it is the shape the owner asked for: ten requests
// on the same screen at once, twenty times over, with a background wait writing underneath. Zero
// failures, not "passes on a rerun".
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

// The Postgres sweep hands this file a database of its own through DATABASE_URL; only a run
// without one falls back to a file.
if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-concurrency-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
// The background wait has to still be running while the requests land, and it must not cost the
// test the clock: many short polls, all inside the first second.
process.env.QAYD_WA_QR_WAIT_MS = '1';
process.env.QAYD_WA_QR_POLLS = '600';

const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
console.log(`savepoint concurrency test on ${db.driver}`);

const form = (o = {}) => ({ method: 'POST', body: new URLSearchParams(o), redirect: 'manual' });
const cookieOf = (res) => String((res.headers.getSetCookie ? res.headers.getSetCookie() : res.headers.getSetCookie?.()) || [])[0] || '';

test('ten requests on one screen at once, twenty times, with a background wait writing', { timeout: 180000 }, async () => {
  // The provider is stubbed: this test is about what the server does with its own database under
  // load, not about a WhatsApp server being reachable.
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.startsWith('http://127.0.0.1')) return before(url, init);
    const method = init.method || 'GET';
    if (target.endsWith('/api/sessions') && method === 'POST') return { ok: true, status: 201, text: async () => '{"name":"qayd-c1","status":"STARTING"}' };
    if (/\/api\/sessions\/[^/]+$/.test(target) && method === 'GET') return { ok: true, status: 200, text: async () => '{"status":"STARTING"}' };
    return { ok: true, status: 200, text: async () => '{}' };
  };
  try {
    const email = 'concurrency@qayd.example';
    const signup = await fetch(`${base()}/signup`, form({ name: 'كونكرنسي', company: 'شركة التزامن', email, password: 'concurrency-pass-1' }));
    assert.equal(signup.status, 302, 'the company is created');
    const cookie = String(signup.headers.getSetCookie()[0]).split(';')[0];
    assert.match(cookie, /qayd_session/, 'and signed in');

    // The press that starts the background wait. It answers at once; the wait keeps polling behind it.
    const started = await fetch(`${base()}/settings/whatsapp/start`, { ...form({}), headers: { Cookie: cookie } });
    assert.equal(started.status, 302);

    const failures = [];
    for (let round = 0; round < 20; round += 1) {
      const reads = Array.from({ length: 16 }, () =>
        fetch(`${base()}/settings/whatsapp`, { headers: { Cookie: cookie } }).then(async (r) => ({ status: r.status, body: await r.text() })));
      const writes = [
        fetch(`${base()}/settings/whatsapp/refresh`, { ...form({}), headers: { Cookie: cookie } }),
        fetch(`${base()}/payroll`, { headers: { Cookie: cookie } }),
      ];
      const [pages, other] = await Promise.all([Promise.all(reads), Promise.all(writes)]);
      for (const p of pages) {
        if (p.status >= 500) failures.push(`round ${round}: HTTP ${p.status}`);
        // A page that answered 200 with the error card is the same failure wearing a 200.
        if (/err-[0-9a-f]{8}/.test(p.body)) failures.push(`round ${round}: an error card in the page`);
        if (/savepoint .* does not exist/i.test(p.body)) failures.push(`round ${round}: the savepoint error reached the screen`);
      }
      for (const r of other) if (r.status >= 500) failures.push(`round ${round}: HTTP ${r.status} on a write`);
    }
    assert.deepEqual(failures, [], `200 requests with a background wait underneath, and none may fail:\n${failures.join('\n')}`);
  } finally {
    globalThis.fetch = before;
  }
});
