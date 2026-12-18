// The mail path, checked without a network: what counts as a configured sender, what is named as
// missing when there is none, and that the invite screen tells the truth in both states.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-mail-${Date.now()}.db`);
process.env.PORT = '0';
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_BACKUP_SCHEDULE = 'off';
delete process.env.DATABASE_URL;
for (const k of ['QAYD_SMTP_HOST', 'QAYD_SMTP_USER', 'QAYD_SMTP_PASS', 'QAYD_MAIL_FROM']) delete process.env[k];

const mod = await import('../src/server.js');
const { db } = mod;
const mail = await import('../src/mail.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const form = (fields) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), redirect: 'manual' };
};

test('a sender is a host, a from address, and a user with a password', () => {
  assert.equal(mail.mailReady(mail.mailConfig({})), false);
  const full = { QAYD_SMTP_HOST: 'smtp.gmail.com', QAYD_SMTP_USER: 'a@b.c', QAYD_SMTP_PASS: 'x', QAYD_MAIL_FROM: 'a@b.c' };
  assert.equal(mail.mailReady(mail.mailConfig(full)), true);
  // Half an account is not an account.
  assert.equal(mail.mailReady(mail.mailConfig({ ...full, QAYD_SMTP_PASS: '' })), false);
  assert.deepEqual(mail.mailMissing(mail.mailConfig({ ...full, QAYD_SMTP_PASS: '' })), ['QAYD_SMTP_PASS']);
  // 465 means TLS from the first byte; 587 upgrades. The port decides unless told otherwise.
  assert.equal(mail.mailConfig({ QAYD_SMTP_HOST: 'h', QAYD_SMTP_PORT: '465' }).secure, true);
  assert.equal(mail.mailConfig({ QAYD_SMTP_HOST: 'h', QAYD_SMTP_PORT: '587' }).secure, false);
});

test('with no sender the invitation says it will not arrive, and still gives the link', async () => {
  const signed = await fetch(base + '/signup', form({ name: 'هدى', company: 'شركة البريد', email: 'owner@mail.example', password: 'a-long-password', plan: 'growth' }));
  const cookie = cookieOf(signed);
  const invite = await fetch(base + '/people/invite', { ...form({ email: 'new@mail.example', role: 'viewer' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(invite.status, 302);
  const where = decodeURIComponent(invite.headers.get('location') || '');
  assert.match(where, /warn=/, 'the screen is told this was not sent');
  assert.match(where, /QAYD_SMTP_HOST/, 'and which variable is missing');
  const page = await fetch(base + where, { headers: { cookie } });
  const html = await page.text();
  assert.match(html, /مفيش مُرسل بريد/, 'the page says it plainly');
  assert.match(html, /\/invite\//, 'and still shows the link to copy');
});

test('a send with no sender returns a code instead of throwing', async () => {
  const out = await mail.sendMail({ to: 'x@y.z', subject: 's', text: 't' }, mail.mailConfig({}));
  assert.equal(out.ok, false);
  assert.equal(out.code, 'mail_not_configured');
});

test.after(async () => {
  await new Promise((r) => mod.server.close(r));
  await db.close();
  for (const f of [process.env.QAYD_DB, `${process.env.QAYD_DB}-wal`, `${process.env.QAYD_DB}-shm`]) { try { fs.unlinkSync(f); } catch { /* gone */ } }
});
