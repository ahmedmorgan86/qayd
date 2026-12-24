// The ETA switch: the product works whole with it off, the printed document always says
// which state it is in, and nothing anywhere waits on the connection.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-eta-switch-${Date.now()}.db`);
process.env.QAYD_SEED = '1';

const { setTenant } = await import('../src/db.js');
process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
const port = await new Promise((r) => (mod.server.listening ? r(mod.server.address().port) : mod.server.once('listening', () => r(mod.server.address().port))));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const Eta = await import('../src/eta.js');
const Auth = await import('../src/auth.js');
const Perm = await import('../src/permissions.js');
import { allCompanyIds } from './support/tenant.js';

const companyId = Number((await allCompanyIds(db))[0]);
// On Postgres the tenant is part of the connection's state, so a test that reads the tables
// directly has to say whose rows it means, exactly as a request does before it reads anything.
await setTenant(db, Number(companyId));
const partner = await db.prepare('SELECT * FROM partners ORDER BY id LIMIT 1').get();
const item = await db.prepare('SELECT * FROM items ORDER BY id LIMIT 1').get();
const tax = await db.prepare('SELECT * FROM tax_codes ORDER BY id LIMIT 1').get();
const url = (p) => `http://127.0.0.1:${port}${p}`;

// Through the app's own routes, as a signed-in owner: the same path a person uses, so the
// test cannot pass on a shortcut the product does not take.
const owner = await Auth.createUser(db, { email: 'owner-eta@qayd.test', password: 'owner-pass-2026', name: 'مالك' });
await Auth.addMember(db, { userId: owner.id, companyId, role: 'owner' });
const signin = await fetch(url('/signin'), {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ email: 'owner-eta@qayd.test', password: 'owner-pass-2026' }), redirect: 'manual',
});
const cookie = (signin.headers.getSetCookie ? signin.headers.getSetCookie() : [signin.headers.get('set-cookie')])
  .filter(Boolean).map((c) => c.split(';')[0]).join('; ');

async function issueOne() {
  const made = await fetch(url('/invoices'), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      partner_id: String(partner.id), issue_date: '2026-12-17',
      item_id: String(item.id), description: 'بند', qty: '1', price: '1000', tax_code_id: String(tax.id),
    }), redirect: 'manual',
  });
  assert.equal(made.status, 302, 'the invoice was created');
  const id = Number((made.headers.get('location') || '').match(/\/invoices\/(\d+)/)?.[1]);
  assert.ok(id, 'the new invoice has an id');
  const issued = await fetch(url(`/documents/${id}/issue`), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({}), redirect: 'manual',
  });
  assert.ok([302, 303].includes(issued.status), 'the invoice was issued');
  return await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(id);
}

test('the switch is off by default, and a sale still goes through and posts', async () => {
  assert.equal(await Eta.etaEnabled(db, companyId), false, 'off unless someone turns it on');
  const issued = await issueOne();
  assert.ok(issued.id, 'the invoice was issued');
  assert.equal(issued.status, 'issued');
  assert.ok(issued.journal_entry_id, 'and it posted its entry');
  assert.equal(issued.eta_state, 'not_submitted', 'the document is not claimed as submitted');
});

// The owner's rule: a customer document says nothing about our own configuration. An invoice that
// has not been submitted simply does not mention submission.
test('an unsubmitted document says nothing about submission at all', async () => {
  const issued = await issueOne();
  const res = await fetch(url(`/invoices/${issued.id}/print`));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(!/نسخة ورقية/.test(html), 'no paper-copy line');
  assert.ok(!/Paper copy/.test(html), 'in either language');
  assert.ok(!/غير مهيأ|Not configured/.test(html), 'and nothing about our configuration');
  assert.ok(!/مُرسلة إلكترونيًا/.test(html), 'nothing claims it was submitted');
  assert.doesNotMatch(html, /class="eta /, 'there is no notice block on the page');
});

test('with the switch on, an unsubmitted document still says nothing', async () => {
  await L.setSetting(db, companyId, 'eta_enabled', '1');
  assert.equal(await Eta.etaEnabled(db, companyId), true);
  const issued = await issueOne();
  const html = await (await fetch(url(`/invoices/${issued.id}/print`))).text();
  assert.ok(!/لم تُرسل بعد|Not yet submitted/.test(html), 'no waiting line either');
  assert.ok(!/نسخة ورقية/.test(html), 'and it does not call itself a paper copy');
  assert.doesNotMatch(html, /class="eta /, 'there is no notice block on the page');
});

test('a document with an authority identifier says so instead', async () => {
  await L.setSetting(db, companyId, 'eta_enabled', '1');
  const issued = await issueOne();
  await db.prepare("UPDATE documents SET eta_state = 'valid', eta_uuid = ? WHERE id = ?").run('UUID-TEST-0001', issued.id);
  const html = await (await fetch(url(`/invoices/${issued.id}/print`))).text();
  assert.match(html, /مُرسلة إلكترونيًا إلى مصلحة الضرائب/, 'the Arabic submitted line');
  assert.match(html, /UUID-TEST-0001/, 'with the identifier');
});

test('the receipt says nothing about submission either', async () => {
  await L.setSetting(db, companyId, 'eta_enabled', '0');
  const issued = await issueOne();
  const html = await (await fetch(url(`/invoices/${issued.id}/receipt`))).text();
  assert.ok(!/نسخة ورقية|Paper copy/.test(html), 'no paper-copy line on the receipt');
  assert.ok(!/غير مهيأ|Not configured/.test(html), 'and nothing about our configuration');
});

test('turning the switch needs the settings permission, not just a click', async () => {
  const user = await Auth.createUser(db, { email: 'viewer-eta@qayd.test', password: 'viewer-pass-2026', name: 'مشاهد' });
  await Auth.addMember(db, { userId: user.id, companyId, role: 'viewer' });
  const signin = await fetch(url('/signin'), {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: 'viewer-eta@qayd.test', password: 'viewer-pass-2026' }), redirect: 'manual',
  });
  const cookie = (signin.headers.getSetCookie ? signin.headers.getSetCookie() : [signin.headers.get('set-cookie')])
    .filter(Boolean).map((c) => c.split(';')[0]).join('; ');
  const before = await Eta.etaEnabled(db, companyId);
  const res = await fetch(url('/settings/eta-switch'), {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ eta_enabled: '1' }), redirect: 'manual',
  });
  assert.equal(res.status, 403, 'refused for a viewer');
  assert.equal(await Eta.etaEnabled(db, companyId), before, 'and the switch did not move');
  assert.ok(Perm.can(Perm.defaultPerms('viewer'), 'settings', 'view'), 'a viewer may read settings');
});
