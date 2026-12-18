// WhatsApp sending: consent, quiet hours, the queue, retries, the missing provider, and the
// signed link. The sender is a function, so these tests never touch the network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dbFile = path.join(os.tmpdir(), `qayd-wa-${Date.now()}.db`);
delete process.env.DATABASE_URL;
process.env.QAYD_DB = dbFile;
const { openDb, setTenant } = await import('../src/db.js');
const W = await import('../src/whatsapp.js');

const db = await openDb(dbFile);
const COMPANY = 1;
await db.prepare(`INSERT INTO companies (id, name_ar, name_en, rin, activity_code, branch_id, created_at)
                  VALUES (1, 'شركة النيل', 'Nile Co', '123456789', '4669', '0', ?)`).run(new Date().toISOString());
await setTenant(db, 1);
const partner = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code)
                                  VALUES (1, 'customer', 'أحمد', 'Ahmed', '987654321', '4669')`).run();
const PARTNER = Number(partner.lastInsertRowid);

after(async () => {
  try { await db.close(); } catch { /* gone */ }
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
});

// A company sends from its own session, and only while that session is connected. These tests
// are about the queue, so the connection is set up once here and its own rules are tested in
// whatsapp-session.test.js.
await W.setSessionState(db, 1, 'connected', { phone: '201000000000' });

const config = { ...W.waConfig({}), quietFrom: '21:00', quietTo: '09:00', timezone: 'Africa/Cairo' };
// 12:00 in Cairo, well outside the quiet window.
const noon = new Date('2026-12-18T10:00:00Z');
const night = new Date('2026-12-18T20:00:00Z'); // 22:00 Cairo

test('a template fills its placeholders and names the ones it is missing', () => {
  const full = W.renderTemplate('invoice', 'ar', {
    name: 'أحمد', number: 'INV-1', date: '2026-12-18', total: '1,250.00', currency: 'EGP', link: 'https://x/i/1', company: 'النيل',
  });
  assert.deepEqual(full.missing, []);
  assert.match(full.body, /INV-1/);
  const short = W.renderTemplate('invoice', 'en', { name: 'Ahmed' });
  assert.ok(short.missing.includes('link'));
  assert.match(short.body, /\{link\}/, 'an unfilled placeholder is left visible, not blanked');
});

test('nothing is queued for a partner who has not agreed', async () => {
  assert.equal(await W.optInState(db, COMPANY, PARTNER), 'unknown');
  await assert.rejects(
    () => W.queueMessage(db, COMPANY, { kind: 'invoice', partnerId: PARTNER, phone: '01000000000', vars: {} }),
    (err) => err.code === 'wa_no_consent');
});

test('after consent, the message is a row in the queue', async () => {
  await W.setOptIn(db, COMPANY, PARTNER, 'in', 1, noon);
  assert.equal(await W.optInState(db, COMPANY, PARTNER), 'in');
  const made = await W.queueMessage(db, COMPANY, {
    kind: 'test', partnerId: PARTNER, phone: '01000000000', lang: 'ar', now: noon,
  });
  assert.equal(made.queued, true);
  const rows = await W.listMessages(db, COMPANY);
  assert.equal(rows[0].status, 'queued');
  assert.equal(rows[0].phone, '01000000000');
});

test('the same message is not queued twice in a day by accident', async () => {
  const first = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000000', docId: 9, now: noon });
  const second = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000000', docId: 9, now: noon });
  assert.equal(first.queued, true);
  assert.equal(second.queued, false);
  assert.equal(second.reason, 'duplicate');
});

test('a queued message is sent once and recorded as sent', async () => {
  const calls = [];
  const send = async (row) => { calls.push(row.id); return { ok: true, ref: 'wamid.1' }; };
  const out = await W.processQueue(db, COMPANY, { send, now: noon, config });
  assert.equal(out.sent, 2, 'the test message and the duplicate-check row both went');
  assert.equal(calls.length, 2);
  const sent = (await W.listMessages(db, COMPANY)).filter((r) => r.status === 'sent');
  assert.ok(sent.every((r) => r.sent_at));
});

test('at night the queue waits for the morning instead of sending', async () => {
  await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000001', docId: 11, now: night });
  const calls = [];
  const out = await W.processQueue(db, COMPANY, { send: async (r) => { calls.push(r); return { ok: true }; }, now: night, config });
  assert.equal(out.postponed, 1);
  assert.equal(calls.length, 0, 'nothing was sent at 22:00 Cairo');
  const row = (await W.listMessages(db, COMPANY)).find((r) => r.phone === '01000000001');
  assert.ok(Date.parse(row.next_at) > night.getTime(), 'the retry is set after the window');
  // Cairo is UTC+2, so 09:00 Cairo is 07:00 UTC the next morning.
  assert.equal(new Date(row.next_at).toISOString().slice(0, 13), '2026-12-19T07');
});

test('a failure keeps its reason and comes back later, then stops', async () => {
  const made = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000002', docId: 12, now: noon });
  const failing = async () => ({ ok: false, code: 'provider_500' });
  let now = noon;
  for (let i = 1; i <= W.MAX_ATTEMPTS; i += 1) {
    await W.processQueue(db, COMPANY, { send: failing, now, config });
    const row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
    assert.equal(row.attempts, i);
    if (i < W.MAX_ATTEMPTS) {
      assert.equal(row.status, 'queued');
      assert.equal(row.error, 'provider_500');
      now = new Date(Date.parse(row.next_at));
    } else {
      assert.equal(row.status, 'failed', 'it stops after the last attempt');
    }
  }
});

test('with no provider configured the row waits, and nothing pretends to be sent', async () => {
  const made = await W.queueMessage(db, COMPANY, { kind: 'test', partnerId: PARTNER, phone: '01000000003', docId: 13, now: noon });
  const out = await W.processQueue(db, COMPANY, { send: W.sendViaProvider, now: noon, config: { ...config, url: '', token: '' } });
  assert.equal(out.waiting, 1);
  const row = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(row.status, 'waiting_provider');
  const revived = await W.reviveWaiting(db);
  assert.equal(revived, 1);
  const after = (await W.listMessages(db, COMPANY)).find((r) => r.id === made.id);
  assert.equal(after.status, 'queued', 'once a connection exists it takes its place again');
});

test('the invoice link is signed, verifies, and expires', () => {
  const secret = 'link-secret';
  const now = Date.parse('2026-12-18T10:00:00Z');
  const token = W.signDocLink(COMPANY, 7, now + 86400000, secret);
  assert.equal(W.verifyDocLink(COMPANY, 7, token, secret, now), true);
  assert.equal(W.verifyDocLink(COMPANY, 8, token, secret, now), false, 'another document is refused');
  assert.equal(W.verifyDocLink(COMPANY, 7, token, 'other-secret', now), false, 'another secret is refused');
  assert.equal(W.verifyDocLink(COMPANY, 7, token, secret, now + 2 * 86400000), false, 'an expired link is refused');
  assert.throws(() => W.signDocLink(COMPANY, 7, now, ''), (err) => err.code === 'wa_link_secret_missing');
});

test('quiet hours read the clock in Cairo, including a window that crosses midnight', () => {
  assert.equal(W.inQuietHours(new Date('2026-12-18T20:00:00Z'), '21:00', '09:00', 'Africa/Cairo'), true);
  assert.equal(W.inQuietHours(new Date('2026-12-18T10:00:00Z'), '21:00', '09:00', 'Africa/Cairo'), false);
  assert.equal(W.inQuietHours(new Date('2026-12-18T05:00:00Z'), '21:00', '09:00', 'Africa/Cairo'), true, '06:00 Cairo is still quiet');
});
