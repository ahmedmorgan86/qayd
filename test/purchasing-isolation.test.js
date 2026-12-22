// Five new tenant tables came in with migration 027. The isolation check counts fifty-two, and a
// table added without its fence would sit outside that count and outside the guarantee: the app
// role could read another company's purchase orders. This asks the catalog, and then asks the
// database itself by writing a row for a company the session is not on.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-purchasing-iso-${Date.now()}.db`);

const { openDb, withConnection, setTenant } = await import('../src/db.js');
const { seedIfEmpty } = await import('../src/seed.js');

const NEW_TABLES = ['purchase_orders', 'purchase_order_lines', 'goods_receipts', 'goods_receipt_lines', 'supplier_bill_links'];

test('every purchasing table carries the tenant fence the other fifty-two have', { timeout: 60000 }, async (t) => {
  const db = await openDb(process.env.DATABASE_URL || process.env.QAYD_DB);
  try {
    if (db.driver !== 'postgres') { t.skip('row level security is a Postgres fence; SQLite is one client by construction'); return; }
    await withConnection(db, async () => {
      const rows = await db.prepare(`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
          (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
          (SELECT count(*) FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'tenant_guard') AS guards
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY(?)`).all(NEW_TABLES);
      assert.equal(rows.length, NEW_TABLES.length, 'all five tables exist');
      for (const row of rows) {
        assert.equal(row.relrowsecurity, true, `${row.relname}: row level security is on`);
        assert.equal(row.relforcerowsecurity, true, `${row.relname}: and forced, so the owner is not exempt`);
        assert.ok(Number(row.policies) >= 1, `${row.relname}: has a policy`);
        assert.equal(Number(row.guards), 1, `${row.relname}: has the tenant_guard trigger`);
      }

      // The fence itself, not just its presence: a row for another company is refused.
      await seedIfEmpty(db);
      const companies = await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 2').all();
      assert.ok(companies.length >= 2, 'two companies to tell apart');
      const [mine, other] = companies.map((c) => Number(c.id));
      await setTenant(db, mine);
      await assert.rejects(
        () => db.prepare(`INSERT INTO purchase_orders (company_id, year, po_no, partner_id, order_date, created_at)
                          VALUES (?, 2026, 77, 1, '2026-12-22', ?)`).run(other, new Date().toISOString()),
        (err) => /tenant|policy|violat/i.test(String(err.message)),
        'a purchase order written for another company is refused',
      );
    });
  } finally {
    await db.close();
  }
});
