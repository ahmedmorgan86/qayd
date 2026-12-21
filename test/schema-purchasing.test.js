// The two columns a purchase credit note and withholding tax need, in the schema file and in a
// database built from it, on both engines. A document type the database refuses is a screen that
// cannot save; a missing amount is a 41 report that cannot be filed.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-purchasing-schema-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';

process.env.PORT = '0'; // its own port, so two test files can run at once
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

test('the documents table holds a purchase credit note and a withheld amount', async () => {
  const company = (await db.prepare('SELECT id FROM companies ORDER BY id').all())[0].id;
  let partner = await db.prepare("SELECT id FROM v_partners WHERE kind = 'supplier' LIMIT 1").get();
  if (!partner) {
    const L = await import('../src/ledger.js');
    const { setTenant } = await import('../src/db.js');
    await setTenant(db, company);
    const made = await L.createPartner(db, company, { kind: 'supplier', name_ar: 'مورد اختبار' }, 'owner');
    partner = { id: Number(made && made.id ? made.id : made) };
  }
  assert.ok(partner && partner.id, 'there is a supplier to file the document against');
  const now = new Date().toISOString();
  // A row of the new type is accepted by the CHECK constraint...
  await db.prepare(`INSERT INTO documents (company_id, doc_type, issue_datetime, partner_id, currency, fx_rate,
      subtotal_cents, discount_cents, net_cents, tax_cents, total_cents, status, eta_state, withheld_cents, created_at)
      VALUES (?, 'purchase_credit_note', ?, ?, 'EGP', 1, 10000, 0, 10000, 1400, 11400, 'draft', 'not_submitted', 300, ?)`)
    .run(company, `${now.slice(0, 10)}T10:00:00`, partner.id, now);
  const row = await db.prepare("SELECT doc_type, withheld_cents FROM documents WHERE doc_type = 'purchase_credit_note'").get();
  assert.equal(row.doc_type, 'purchase_credit_note');
  assert.equal(Number(row.withheld_cents), 300, 'the withheld amount is stored on the document');
  // ...and one that is not a document type is still refused.
  await assert.rejects(() => db.prepare(`INSERT INTO documents (company_id, doc_type, issue_datetime, partner_id, currency, fx_rate,
      subtotal_cents, discount_cents, net_cents, tax_cents, total_cents, status, eta_state, created_at)
      VALUES (?, 'nonsense', ?, ?, 'EGP', 1, 0, 0, 0, 0, 0, 'draft', 'not_submitted', ?)`)
    .run(company, `${now.slice(0, 10)}T10:00:00`, partner.id, now), 'a type the constraint does not name is refused');
});

test('an existing document keeps a withheld amount of zero, not null', async () => {
  const company = (await db.prepare('SELECT id FROM companies ORDER BY id').all())[0].id;
  const row = await db.prepare(`SELECT count(*) AS n, COALESCE(SUM(withheld_cents), 0) AS w FROM documents
      WHERE company_id = ? AND doc_type IN ('invoice','credit_note','purchase_invoice')`).get(company);
  assert.ok(Number(row.n) > 0, 'the seed has documents of the three original types');
  assert.equal(Number(row.w), 0, 'every one of them carries zero, so nothing changed meaning');
});

test('the migration is additive: it only adds a value and a column with a default', () => {
  const sql = fs.readFileSync(new URL('../migrations/003_purchase_credit_note_and_withholding.sql', import.meta.url), 'utf8');
  assert.match(sql, /DROP CONSTRAINT IF EXISTS documents_doc_type_check/);
  assert.match(sql, /ADD CONSTRAINT documents_doc_type_check[\s\S]*purchase_credit_note/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS withheld_cents INTEGER NOT NULL DEFAULT 0/);
  assert.ok(!/DROP TABLE|DROP COLUMN|DELETE FROM|UPDATE /i.test(sql), 'the migration drops or rewrites nothing');
});
