// Migration 042 puts a policy on `companies`, the one tenant table that had none.
//
// A policy is invisible to a test that runs without it, so this file installs the same policy the
// migration writes and then walks the reads that run before any company is chosen. Four of them
// read `companies` with nothing set, and each one answered nothing under the policy:
//
//   · canAddCompany      the plan's company count, read before a company exists for the person
//   · /invite/<token>    the company name on the invitation page
//   · /p/<c>/<p>/<token> the partner portal, which answered 404 to a perfectly good link
//   · companiesForQueue  the WhatsApp queue's walk, which then sent nothing for anybody
//
// Every one of them now names its tenant, its person or the platform listing before it reads. The
// assertions below are the ones that failed before that: each returns nothing under the policy
// unless the read names what it is.
//
// SQLite has no policy to install, so this file skips there rather than passing on a measurement it
// never took.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

const dbFile = path.join(os.tmpdir(), `qayd-rls042-${Date.now()}.db`);
process.env.QAYD_DB = dbFile;
process.env.PORT = '0';
process.env.QAYD_DEV_HARNESS = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.QAYD_SEED = '1';
process.env.QAYD_LINK_SECRET = 'rls-042-test-secret';

const mod = await import('../src/server.js');
const { db } = mod;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;

const L = await import('../src/ledger.js');
const { withConnection, setPlatformListing, setActor } = await import('../src/db.js');
const { canAddCompany } = await import('../src/plan-limits.js');
const { companiesForQueue } = await import('../src/whatsapp.js');
const { createInvite } = await import('../src/invites.js');
const { signPartnerLink } = await import('../src/portal.js');

const pgOnly = db.driver === 'postgres';

// The same server and database, reached as the role that loaded the schema. Only the policy install
// uses it; every assertion runs as the application's own role.
function adminUrl() {
  const u = new URL(process.env.DATABASE_URL);
  u.username = 'postgres';
  u.password = '';
  return u.toString();
}
const skip = pgOnly ? false : 'the companies policy is a Postgres object; SQLite isolates with triggers';

// Everything the assertions need is built before the policy goes on: after it, a fixture read with
// nothing set is exactly the read this file is about.
let ownerUserId = null;
let companyId = null;
let companyName = '';
let inviteToken = '';
let partnerPath = '';

before(async () => {
  if (!pgOnly) return;
  // A company, a person and the membership that joins them, written the way the product writes
  // them: the signup window for the company, the tenant for the membership.
  // The seeded first company, a partner of it and an issued invoice: the portal only opens a
  // statement for a partner that has one.
  const seeded = await withConnection(db, async () => {
    await setPlatformListing(db);
    const row = await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get();
    const id = Number(row.id);
    const user = await db.prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?,?,?,?) RETURNING id')
      .get(`rls-042-${Date.now()}@example.invalid`, 'Policy Owner', 'x', new Date().toISOString());
    await db.setTenant(id);
    await db.prepare('INSERT INTO memberships (user_id, company_id, role, created_at) VALUES (?,?,?,?)')
      .run(Number(user.id), id, 'owner', new Date().toISOString());
    const partner = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code)
                                       VALUES (?, 'customer', ?, ?, '987654321', '4669')`).run(id, 'طرف اختبار 042', 'Policy Test Partner');
    const partnerId = Number(partner.lastInsertRowid);
    const tax = await db.prepare("SELECT id FROM tax_codes WHERE company_id = ? AND code = 'VAT14'").get(id);
    const draftId = await L.createDocument(db, id, {
      doc_type: 'invoice', partner_id: partnerId, issue_datetime: new Date().toISOString(),
      lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: tax.id }],
    }, 'owner');
    await L.issueDocument(db, id, draftId, 'owner');
    const company = await db.prepare('SELECT name_ar, name_en FROM companies WHERE id = ?').get(id);
    return { userId: Number(user.id), companyId: id, company, partnerId };
  });
  assert.ok(seeded && seeded.company, 'the fixture company was not created, so this file would assert nothing');
  ownerUserId = seeded.userId;
  companyId = seeded.companyId;
  companyName = String(seeded.company.name_ar || seeded.company.name_en);

  const invite = await withConnection(db, () => createInvite(db, companyId, { email: 'rls-042@example.invalid', role: 'viewer' }, ownerUserId));
  inviteToken = invite.token;

  partnerPath = `/p/${companyId}/${seeded.partnerId}/${signPartnerLink(companyId, seeded.partnerId, Date.now() + 86400000, process.env.QAYD_LINK_SECRET)}`;

  // The migration, statement for statement, as the schema's owner: a policy is DDL, and the role the
  // application connects with is deliberately not allowed to change the schema. The harness loads
  // the schema as `postgres` over a trusted local socket, so the same server and database reached as
  // that role can install it; anywhere else this connection is refused and the file says so instead
  // of passing on a policy it never installed.
  const admin = new pg.Client({ connectionString: adminUrl() });
  try {
    await admin.connect();
  } catch (err) {
    assert.fail(`this file needs a connection that may install a policy (it got ${String(err && err.message)}); it would otherwise assert nothing`);
  }
  const ddl = async (sql) => { await admin.query(sql); };
  {
    await ddl('ALTER TABLE companies ENABLE ROW LEVEL SECURITY');
    await ddl('ALTER TABLE companies FORCE ROW LEVEL SECURITY');
    await ddl('DROP POLICY IF EXISTS tenant_isolation ON companies');
    await ddl('DROP POLICY IF EXISTS tenant_read ON companies');
    await ddl('DROP POLICY IF EXISTS tenant_write ON companies');
    await ddl(`CREATE POLICY tenant_read ON companies FOR SELECT USING (
      id = nullif(current_setting('qayd.company_id', true), '')::bigint
      OR current_setting('qayd.platform', true) = 'on'
      OR current_setting('qayd.company_new', true) = 'on'
      OR id IN (SELECT m.company_id FROM memberships m
                 WHERE m.user_id = nullif(current_setting('qayd.user_id', true), '')::bigint))`);
    await ddl(`CREATE POLICY tenant_write ON companies FOR ALL USING (
      id = nullif(current_setting('qayd.company_id', true), '')::bigint
      OR current_setting('qayd.platform', true) = 'on') WITH CHECK (
      id = nullif(current_setting('qayd.company_id', true), '')::bigint
      OR current_setting('qayd.platform', true) = 'on'
      OR current_setting('qayd.company_new', true) = 'on')`);
  }
  await admin.end();
});

after(async () => {
  await new Promise((r) => mod.server.close(r));
});

test('the policy really hides a company from a read that names nothing', { skip }, async () => {
  const rows = await withConnection(db, () => db.prepare('SELECT id FROM companies').all());
  assert.deepEqual(rows, [], 'with the policy on and nothing set, no company row may be visible');
});

test('the plan counts the companies a person owns', { skip }, async () => {
  const verdict = await withConnection(db, () => canAddCompany(db, ownerUserId));
  assert.ok(verdict.count >= 1, `the plan counted ${verdict.count} companies for a person who owns one; the read named no person`);
});

test('the invitation page names the company it invites into', { skip }, async () => {
  const res = await fetch(`${base}/invite/${inviteToken}`, { redirect: 'manual' });
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.ok(body.includes(companyName), `the invitation page answered 200 without the company name "${companyName}" in it`);
});

test('the partner portal opens a link that is valid', { skip }, async () => {
  const res = await fetch(base + partnerPath, { redirect: 'manual' });
  assert.equal(res.status, 200, 'a valid partner link was refused; the company it names was read with nothing set');
  const body = await res.text();
  assert.ok(body.includes(companyName), 'the partner portal opened without the company name on it');
});

test('the WhatsApp queue walks every company', { skip }, async () => {
  const rows = await withConnection(db, () => companiesForQueue(db));
  assert.ok(rows.length >= 1, `the queue found ${rows.length} companies under the policy; a pass that finds none sends nothing`);
});

test('an archived company is still marked for the member who belongs to it', { skip }, async () => {
  // The switcher marks an archived company instead of dropping it. That read names the platform
  // owner for the operator, and the person for everybody else - with nothing set it answered
  // nothing, so a member's archived company was never marked.
  await withConnection(db, async () => {
    await db.setTenant(companyId);
    await db.prepare('UPDATE companies SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), companyId);
  });
  const seen = await withConnection(db, async () => {
    await setActor(db, ownerUserId);
    return db.prepare('SELECT id FROM companies WHERE archived_at IS NOT NULL').all();
  });
  assert.ok(seen.some((r) => Number(r.id) === companyId), 'the archived company is invisible to the member who belongs to it');
});
