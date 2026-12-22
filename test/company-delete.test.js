// Deleting a company must not leave anything behind. The tenant policy hides a company's rows
// from a statement that runs without that company set, which is exactly how settings and
// members survived a company delete once. This holds the delete to "nothing left", counted per
// table, and to "the neighbours are untouched".
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-company-delete-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const { deleteCompany } = await import('../src/company.js');
const { TENANT_TABLES } = await import('../src/db.js');

const countFor = async (table, companyId) => {
  const row = await db.prepare(`SELECT count(*) AS n FROM ${table} WHERE company_id = ?`).get(companyId);
  return Number(row.n);
};

test('deleting a company leaves no row of it in any table, and touches no other company', async () => {
  // The seed gives us one company with settings, members and a chart of accounts.
  const seeded = await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get();
  const other = Number(seeded.id);
  const otherBefore = {};
  for (const t of TENANT_TABLES) otherBefore[t] = await countFor(t, other);

  await db.setTenant(other);
  const ins = await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES ('شركة للحذف','To delete','','6201',?)").run(new Date().toISOString());
  const doomed = Number(ins.lastInsertRowid);
  // Its own rows have to be written with its own tenant set, exactly as the app does.
  await db.setTenant(doomed);
  await db.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (?, 'plan', 'growth')").run(doomed);
  await db.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (?, 'trial_ends_at', '2027-01-15')").run(doomed);
  const user = await db.prepare("INSERT INTO users (email, name, password_hash, created_at) VALUES (?,?,?,?)").run(`doomed-${Date.now()}@example.com`, 'Doomed', 'x', new Date().toISOString());
  await db.prepare('INSERT INTO memberships (user_id, company_id, role, created_at) VALUES (?,?,?,?)').run(Number(user.lastInsertRowid), doomed, 'owner', new Date().toISOString());

  assert.equal(await countFor('company_settings', doomed), 2, 'the company to delete has settings');

  const removed = await deleteCompany(db, doomed);
  assert.ok(removed.companies >= 1, 'the company itself was removed');
  assert.equal(removed.company_settings, 2, 'both settings rows were removed by the delete, not left behind');

  for (const t of TENANT_TABLES) {
    assert.equal(await countFor(t, doomed), 0, `${t} still has rows for the deleted company`);
  }
  const members = await db.prepare('SELECT count(*) AS n FROM memberships WHERE company_id = ?').get(doomed);
  assert.equal(Number(members.n), 0, 'memberships still point at the deleted company');
  const company = await db.prepare('SELECT count(*) AS n FROM companies WHERE id = ?').get(doomed);
  assert.equal(Number(company.n), 0, 'the company row is still there');

  for (const t of TENANT_TABLES) {
    assert.equal(await countFor(t, other), otherBefore[t], `${t} lost rows of the other company`);
  }
});

test('a company that has journal entries is refused by name, and nothing of it is removed', async () => {
  // The fence on journal_lines refuses every line, draft or posted, so a company that holds an
  // entry cannot be taken apart row by row. Before this, the delete ran into the trigger, the
  // route caught the driver's sentence and the operator read "the company could not be deleted" -
  // a message that says nothing about what stopped it or what to do instead.
  const { tx } = await import('../src/db.js');
  const seeded = await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get();
  await db.setTenant(Number(seeded.id));
  const ins = await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES ('شركة بقيد','Entry holder','','6201',?)").run(new Date().toISOString());
  const doomed = Number(ins.lastInsertRowid);
  // A chart of accounts of its own, copied from the seeded company: a journal line points at an
  // account by code inside the same company, so the company needs the accounts it posts to. Read
  // under the seeded company's tenant and written under the new one's - an INSERT ... SELECT across
  // two tenants reads nothing on Postgres, where the policy hides the other company's rows.
  await db.setTenant(Number(seeded.id));
  const chart = await db.prepare('SELECT code, name_ar, name_en, type, parent_code, postable, normal_side, active FROM accounts WHERE company_id = ?').all(Number(seeded.id));
  assert.ok(chart.length >= 2, 'the seeded company has a chart of accounts');
  await db.setTenant(doomed);
  const now = new Date().toISOString();
  for (const a of chart) {
    await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side, active)
                      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(doomed, a.code, a.name_ar, a.name_en, a.type, a.parent_code, a.postable, a.normal_side, a.active);
  }
  const codes = (await db.prepare('SELECT code FROM accounts WHERE company_id = ? AND postable = 1 ORDER BY code LIMIT 2').all(doomed)).map((r) => r.code);
  assert.equal(codes.length, 2, 'the copied chart has two postable accounts to post to');
  // A draft entry with its two lines, written in one transaction the way the product writes one.
  await tx(db, async () => {
    const entry = await db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, status, created_at, posted_at)
                                    VALUES (?, 1, 2026, '2026-12-20', '2026-12', 'draft probe', 'manual', 'draft', ?, ?)`)
      .run(doomed, now, now);
    const id = Number(entry.lastInsertRowid);
    for (const [n, code, dr, cr] of [[1, codes[0], 5000, 0], [2, codes[1], 0, 5000]]) {
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
                        VALUES (?,?,?,?,?,?, 'draft probe')`).run(doomed, id, n, code, dr, cr);
    }
  });
  assert.equal(await countFor('journal_entries', doomed), 1, 'the company to delete holds a draft entry');
  assert.equal(await countFor('journal_lines', doomed), 2, 'and its two lines');

  await assert.rejects(
    () => deleteCompany(db, doomed, { force: true }),
    (error) => {
      assert.equal(error.message, 'company_has_journal_lines', 'the refusal names what stopped it');
      assert.equal(Number(error.entries), 1, 'and says how many entries the company holds');
      return true;
    },
  );
  const stillThere = await db.prepare('SELECT count(*) AS n FROM companies WHERE id = ?').get(doomed);
  assert.equal(Number(stillThere.n), 1, 'the company is still there');
  assert.equal(await countFor('journal_entries', doomed), 1, 'its entry is still there');
  assert.equal(await countFor('journal_lines', doomed), 2, 'its lines are still there');
});

// The rows of a company point at each other: an item at its tax code, a draft document at its
// partner. The delete ran them in the order of the export list, which put tax_codes before items
// and partners before documents, so on Postgres - where the balance trigger is the only deferrable
// constraint - the first of those foreign keys stopped the delete with 23503 while SQLite deferred
// every key and stayed green. These are the three shapes the verifier found, each one a company a
// person could really have created by mistake.
const freshCompany = async (label) => {
  const seeded = await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get();
  await db.setTenant(Number(seeded.id));
  const ins = await db.prepare("INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at) VALUES (?,?,?, '6201', ?)")
    .run(label, label, '', new Date().toISOString());
  return Number(ins.lastInsertRowid);
};

async function deleteAndCount(label, fill) {
  const seeded = await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get();
  const other = Number(seeded.id);
  const otherBefore = {};
  for (const t of TENANT_TABLES) otherBefore[t] = await countFor(t, other);
  const doomed = await freshCompany(label);
  await db.setTenant(doomed);
  await fill(doomed);
  // The operator confirms with the company name, which is what the route sends as force.
  const removed = await deleteCompany(db, doomed, { force: true });
  assert.ok(removed.companies >= 1, `${label}: the company row was not removed`);
  for (const t of TENANT_TABLES) assert.equal(await countFor(t, doomed), 0, `${label}: ${t} still holds rows`);
  const company = await db.prepare('SELECT count(*) AS n FROM companies WHERE id = ?').get(doomed);
  assert.equal(Number(company.n), 0, `${label}: the company row is still there`);
  for (const t of TENANT_TABLES) assert.equal(await countFor(t, other), otherBefore[t], `${label}: ${t} lost rows of the other company`);
  return removed;
}

test('a company holding an item and its tax code is deleted whole', async () => {
  const removed = await deleteAndCount('شركة صنف', async (id) => {
    const tc = await db.prepare("INSERT INTO tax_codes (company_id, code, eta_type, name_ar, name_en, rate_bp) VALUES (?, 'T1', 'T1', 'ضريبة', 'VAT', 1400)").run(id);
    await db.prepare("INSERT INTO items (company_id, code, name_ar, name_en, tax_code_id) VALUES (?, 'IT1', 'صنف', 'Item', ?)")
      .run(id, Number(tc.lastInsertRowid));
  });
  assert.equal(removed.items, 1, 'the item was not removed');
  assert.equal(removed.tax_codes, 1, 'the tax code was not removed');
});

test('a company holding a partner and a draft invoice is deleted whole', async () => {
  const removed = await deleteAndCount('شركة فاتورة', async (id) => {
    const partner = await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer')").run(id);
    await db.prepare("INSERT INTO documents (company_id, doc_type, issue_datetime, partner_id, created_at) VALUES (?, 'invoice', ?, ?, ?)")
      .run(id, new Date().toISOString(), Number(partner.lastInsertRowid), new Date().toISOString());
  });
  assert.equal(removed.documents, 1, 'the draft document was not removed');
  assert.equal(removed.partners, 1, 'the partner was not removed');
});

test('a company holding only a partner is deleted whole', async () => {
  const removed = await deleteAndCount('شركة شريك', async (id) => {
    await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'supplier', 'مورد', 'Supplier')").run(id);
  });
  assert.equal(removed.partners, 1, 'the partner was not removed');
});

// What the operator reads when the delete fails. The driver says a constraint and a table in
// Postgres, and nothing at all in SQLite; neither is a sentence for a person, and "the company could
// not be deleted" without a reason is the same defect as a delete that fails: the operator presses
// the button and cannot tell what is in the way.
test('a refused delete names what is in the way, in words and without the driver', async () => {
  const { describeDeleteFailure } = await import('../src/company.js');
  const pg = describeDeleteFailure({
    code: '23503',
    table: 'items',
    message: 'update or delete on table "tax_codes" violates foreign key constraint "items_company_id_tax_code_id_fkey" on table "items"',
  });
  assert.ok(pg, 'a foreign key failure is described');
  assert.match(pg.ar, /أصناف/, 'the Arabic sentence names the table in words');
  assert.match(pg.en, /items/, 'the English sentence names the table in words');
  for (const text of [pg.ar, pg.en]) {
    assert.ok(!/23503|constraint|foreign key|violates/i.test(text), `no driver text in: ${text}`);
    assert.ok(!/مقدرتش|could not be deleted/.test(text), `not the old dead end in: ${text}`);
  }

  // SQLite says only that a key failed. The sentence still names the state, and guesses no table.
  const lite = describeDeleteFailure({ message: 'FOREIGN KEY constraint failed' });
  assert.ok(lite, 'the SQLite shape is described too');
  assert.match(lite.ar, /بيانات مرتبطة/);
  assert.ok(!/FOREIGN KEY|constraint/i.test(lite.ar + lite.en), 'no driver text in the SQLite sentence');

  assert.equal(describeDeleteFailure(new Error('boom')), null, 'anything else keeps the route fallback');
});
