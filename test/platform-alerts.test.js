// The alerts the service owes a person are only half a feature if nobody can see them: with no
// recipient configured, the record exists and the message does not. The platform screen is where
// the owner already looks, so it says both - what was tried, and whether anyone could receive it.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-platform-alerts-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
delete process.env.QAYD_ALERT_EMAIL;
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const { platformBody } = await import('../src/ui.js');

const card = (alerts, alertRecipient) => platformBody({ lang: 'en', companies: [], claims: [], alerts, alertRecipient });

test('an alert that could not be delivered is shown with the reason, not hidden', () => {
  const html = card([{ kind: 'health', reason: 'Qayd health is red (blocking: schema)', sent_at: '2026-12-23T20:00:00Z', delivered: 0, code: 'no_recipient' }], false);
  assert.match(html, /Service alerts/);
  assert.match(html, /Health/, 'the kind is named');
  assert.match(html, /Not sent/, 'the delivery column says it did not arrive');
  assert.match(html, /no_recipient/, 'and the code says why');
});

test('with no recipient configured the card says so in a sentence, not only in a code', () => {
  const html = card([], false);
  assert.match(html, /No recipient is configured \(QAYD_ALERT_EMAIL\)/, 'the owner is told nobody is receiving these');
  assert.match(html, /No alerts recorded/, 'and an empty record reads as empty, not as healthy');
  const configured = card([], true);
  assert.ok(!/No recipient is configured/.test(configured), 'with a recipient the warning is gone');
});

test('a delivered alert reads as sent', () => {
  const html = card([{ kind: 'backup', reason: 'Qayd backup has a problem (stale)', sent_at: '2026-12-23T20:00:00Z', delivered: 1, code: null }], true);
  assert.match(html, /Sent/);
  assert.match(html, /Backup/);
  assert.ok(!/Not sent/.test(html));
});

test('the platform screen reads the alerts and the recipient state from the process', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(src, /FROM alerts ORDER BY id DESC LIMIT 10/, 'the page reads the record');
  assert.match(src, /alertRecipient: Boolean\(process\.env\.QAYD_ALERT_EMAIL\)/, 'and whether anyone can receive it');
  // The table it reads is the one migration 041 created.
  const rows = await db.prepare('SELECT count(*) AS n FROM alerts').get();
  assert.equal(Number(rows.n), 0, 'the table exists and starts empty');
});
