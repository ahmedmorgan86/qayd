// The provider calls one route, and it is the only place in the product that a server - not a
// person - is allowed to write through. The module is already covered; the route is not, and the
// two failures it can have look nothing alike from outside: a secret check that is too loose lets
// anyone inject a message into a company's inbox, and one that is too tight refuses every real call
// and shows up as "no messages arrive" - which is the hardest kind of silence to debug. So the
// route is walked here, with the header the provider sends, without it, and with the wrong one.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-waroute-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SINGLE_CLIENT = '1';
delete process.env.QAYD_SEED;
process.env.QAYD_WA_HOOK_SECRET = 'route-secret-1';

const mod = await import('../src/server.js');
const db = mod.db;
const W = await import('../src/whatsapp.js');
const { withConnection, setTenant } = await import('../src/db.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;

const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

const hook = (payload, secret) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(secret === undefined ? {} : { 'X-Qayd-Hook-Secret': secret }) },
  body: JSON.stringify(payload),
  redirect: 'manual',
});

test('the webhook route refuses a caller that is not the provider, and accepts the one that is', { timeout: 120000 }, async () => {
  const signup = await fetch(`${base()}/signup`, form({ name: 'منى', company: 'شركة الرسايل', email: 'wa@qayd.example', password: 'whatsapp-route-pass-1' }));
  assert.equal(signup.status, 302);
  const cookie = String(signup.headers.getSetCookie()[0] || '').split(';')[0];

  const company = await withConnection(db, async () => {
    const c = await withConnection(db, () => companyIdOf(db, 'wa@qayd.example'));
    await setTenant(db, c);
    // The session row is what maps a provider call back to a company; without it the route answers
    // unknown_session, which is the correct answer for a session nobody owns.
    await W.setSessionState(db, c, 'waiting_scan', {});
    return c;
  });
  const session = W.sessionNameFor(company);
  const inbound = (from, body) => ({
    event: 'message',
    session,
    payload: { from: `${from}@c.us`, body, id: 'wamid-1', fromMe: false },
  });

  // No secret at all: the route refuses, and nothing is written.
  const bare = await fetch(`${base()}/api/whatsapp/webhook`, hook(inbound('20100000001', 'من غير سر')));
  assert.equal(bare.status, 403, 'a call with no secret is refused');
  // The wrong secret is refused too: a header that is merely present proves nothing.
  const wrong = await fetch(`${base()}/api/whatsapp/webhook`, hook(inbound('20100000001', 'سر غلط'), 'not-the-secret'));
  assert.equal(wrong.status, 403, 'a wrong secret is refused');
  // listMessages does not carry the body, so the row is read here the way the inbox screen reads it.
  const inbox = () => withConnection(db, async () => {
    await setTenant(db, company);
    return db.prepare('SELECT kind, phone, body, provider_ref, status FROM wa_messages WHERE company_id = ? ORDER BY id').all(company);
  });
  let messages = await inbox();
  assert.equal(messages.length, 0, 'a refused call writes nothing');

  // The provider's own call: accepted, and the text lands on the company it belongs to.
  const real = await fetch(`${base()}/api/whatsapp/webhook`, hook(inbound('20100000002', 'وصلت الرسالة'), 'route-secret-1'));
  assert.equal(real.status, 200, 'the provider\'s call is accepted');
  messages = await inbox();
  const landed = messages.find((m) => String(m.body || '').includes('وصلت الرسالة'));
  assert.ok(landed, 'the inbound message is a row for that company');
  assert.equal(landed.kind, 'inbound', 'and it is an inbound row, not a queued send');
  assert.equal(landed.status, 'received');
  assert.ok(String(landed.phone || '').includes('20100000002'), 'and it carries the sender');

  // A session that belongs to nobody is answered, not swallowed.
  const orphan = await fetch(`${base()}/api/whatsapp/webhook`, hook({ event: 'message', session: 'qayd-c99999', payload: { from: '20100000003@c.us', body: 'يتيم' } }, 'route-secret-1'));
  assert.equal(orphan.status, 202, 'an unknown session is not an error the provider should retry');
  const orphanBody = await orphan.json();
  assert.equal(orphanBody.code, 'unknown_session');

  // The screen itself is reachable and says the state rather than pretending.
  const screen = await fetch(`${base()}/settings/whatsapp`, { headers: { Cookie: cookie } });
  assert.equal(screen.status, 200);
  const html = await screen.text();
  assert.match(html, /واتساب/, 'the screen is the WhatsApp one');
});
