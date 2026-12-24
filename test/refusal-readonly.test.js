// A person refused a write on a screen they can read is not in the same position as one who cannot
// open the screen at all. Both got "ask the owner to open it for you", which is true for the second
// and useless for the first: the accountant reading /currencies was told the page was not theirs
// while looking at it. The refusal now says which of the two it is, and this measures all three
// facts: the screen opens, the write is refused, and the sentence names the read-only position.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-refusal-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const mod = await import('../src/server.js');
const db = mod.db;
const Auth = await import('../src/auth.js');
import { companyIdOf } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const form = (o) => { const b = new URLSearchParams(); for (const [k, v] of Object.entries(o)) b.append(k, v); return b.toString(); };
const post = (p, o, cookie) => fetch(`${base()}${p}`, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body: form(o),
});
const get = (p, cookie) => fetch(`${base()}${p}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });

test('a read-only refusal says read-only, not "ask for access"', { timeout: 40000 }, async () => {
  const up = await post('/signup', { name: 'مالك', company: 'شركة الصلاحيات', email: 'refusal-owner@qayd.example', password: 'Refusal-pass-1' });
  assert.equal(up.status, 302);
  const companyId = await companyIdOf(db, 'refusal-owner@qayd.example');
  const acc = await Auth.createUser(db, { email: 'refusal-acc@qayd.example', password: 'Refusal-pass-1', name: 'محاسب' });
  await Auth.addMember(db, { userId: acc.id, companyId, role: 'accountant' });
  const si = await post('/signin', { email: 'refusal-acc@qayd.example', password: 'Refusal-pass-1' });
  assert.equal(si.status, 302);
  const cookie = String(si.headers.getSetCookie()[0] || '').split(';')[0];

  // The screen opens: the refusal is about the change, not about the page.
  const read = await get('/currencies', cookie);
  assert.equal(read.status, 200, 'an accountant could not open the currencies screen');

  // The write is refused, on the app's own page.
  const write = await post('/currencies', { code: 'USD', name_ar: 'دولار', rate: '50' }, cookie);
  const body = await write.text();
  assert.equal(write.status, 403);
  assert.match(body, /<!doctype html>/i, 'the refusal was not the app page');
  assert.match(body, /الشاشة دي متاحة لك للعرض بس/, `the refusal did not say it was read-only: ${body.slice(0, 200)}`);
  assert.doesNotMatch(body, /اطلب منه فتحها لك/, 'the refusal told a reader to ask for access to a screen they can open');
  assert.match(body, /الإضافة في الإعدادات|adding in/, 'the refusal did not name the action and the area');

  // The other refusal still exists: a screen the person cannot open at all keeps the other sentence.
  const outsider = await Auth.createUser(db, { email: 'refusal-cash@qayd.example', password: 'Refusal-pass-1', name: 'كاشير' });
  await Auth.addMember(db, { userId: outsider.id, companyId, role: 'cashier' });
  const si2 = await post('/signin', { email: 'refusal-cash@qayd.example', password: 'Refusal-pass-1' });
  const cookie2 = String(si2.headers.getSetCookie()[0] || '').split(';')[0];
  const closed = await get('/currencies', cookie2);
  const closedBody = await closed.text();
  assert.equal(closed.status, 403);
  assert.match(closedBody, /اطلب منه فتحها لك/, 'a screen the person cannot open lost its "ask for access" sentence');
});
