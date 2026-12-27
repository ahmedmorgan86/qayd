// `v_stock_movements` is a view, and a view reads its base table with the view owner's rights unless
// it is security_invoker. On a Postgres database two companies share the table, so a view that is not
// security_invoker hands every company's movements to whoever queries it. This test puts a movement
// in each of two companies and reads the view as the app role for one of them: the other company's
// row must not be there. sqlite has no row level security to test, so it skips there.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-stock-view-${Date.now()}.db`);
process.env.PORT = '0';
delete process.env.QAYD_SEED;
const url = process.env.DATABASE_URL || '';
const isPg = /^postgres(ql)?:\/\//.test(url);
const mod = await import('../src/server.js');
const db = mod.db;
const L = await import('../src/ledger.js');
const Inv = await import('../src/inventory.js');
const { withConnection, setTenant, setPlatformListing } = await import('../src/db.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
const base = `http://127.0.0.1:${mod.server.address().port}`;
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

async function company(label) {
  const res = await fetch(`${base}/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
    body: new URLSearchParams({
      name: 'أحمد', company: label,
      email: `${label}-${Date.now()}@qayd.example`, password: 'view-pass-1',
    }).toString(),
  });
  assert.equal(res.status, 302);
  return await withConnection(db, async () => {
    await setPlatformListing(db);
    const row = await db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 1').get();
    return Number(row.id);
  });
}

async function stock(companyId, code) {
  return await withConnection(db, async () => {
    await setTenant(db, companyId);
    const itemId = await L.createItem(db, companyId, { code, name_ar: 'صنف', name_en: 'Item', item_type: 'goods', track_stock: true }, 'owner');
    await Inv.recordMovement(db, companyId, { item_id: itemId, kind: 'in', quantity: 2, unit_cost_cents: 500, moved_on: '2026-12-10' }, 'owner');
    return itemId;
  });
}

test('the stock view shows one company its own movements and nobody else\'s', { timeout: 60000 }, async (t) => {
  if (!isPg) { t.skip('row level security is a Postgres question'); return; }
  const a = await company('شركة-أ');
  const b = await company('شركة-ب');
  await stock(a, 'ISO-A');
  await stock(b, 'ISO-B');

  const seen = await withConnection(db, async () => {
    await setTenant(db, a);
    return await db.prepare('SELECT company_id, count(*) AS n FROM v_stock_movements GROUP BY company_id').all();
  });
  assert.equal(seen.length, 1, `the view returned rows of ${seen.length} companies`);
  assert.equal(Number(seen[0].company_id), a, 'the only company the view showed is the one the session is on');
  assert.equal(Number(seen[0].n), 1, 'and its own movement is there');

  const other = await withConnection(db, async () => {
    await setTenant(db, b);
    return await db.prepare('SELECT count(*) AS n FROM v_stock_movements').get();
  });
  assert.equal(Number(other.n), 1, 'the second company sees its own row, not two');
});
