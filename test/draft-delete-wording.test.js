// The route deleted the row and the screen said "cancelled". A cancelled draft and a deleted draft
// are different states, and the product only produces one of them: the words follow the code now,
// in the toast, the button, the audit action and the label the audit trail prints.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-delwording-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const company = Number((await db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get()).id);
const visible = (html) => html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const id = Number(await withConnection(db, async () => {
  await setTenant(db, company);
  const partner = Number((await db.prepare('SELECT id FROM v_partners LIMIT 1').get()).id);
  const tax = await db.prepare('SELECT id FROM v_tax_codes ORDER BY id LIMIT 1').get();
  return L.createDocument(db, company, {
    doc_type: 'invoice', partner_id: partner, issue_datetime: '2026-12-15T10:00:00',
    lines: [{ description: 'مسودة للحذف', quantity_milli: 1000, unit_price_cents: 100, tax_code_id: Number(tax.id) }],
  }, 'owner');
}));

test('the screen says the draft is deleted, because it is', { timeout: 60000 }, async () => {
  const detail = await (await fetch(`${base()}/invoices/${id}`)).text();
  assert.match(visible(detail), /حذف المسودة/, 'the control says delete');
  assert.doesNotMatch(visible(detail), /إلغاء المسودة/, 'and no longer promises a cancellation');

  const res = await fetch(`${base()}/invoices/${id}/delete`, { method: 'POST', redirect: 'manual' });
  assert.equal(res.status, 302);
  const where = decodeURIComponent(String(res.headers.get('location') || ''));
  assert.match(where, /تم حذف المسودة/, `the toast says deleted: ${where}`);
  assert.doesNotMatch(where, /إلغاء/, 'and not cancelled');

  // The row is gone, and the audit trail records a delete under the name it now uses.
  const gone = await withConnection(db, async () => {
    await setTenant(db, company);
    return db.prepare('SELECT id FROM v_documents WHERE id = ?').get(id);
  });
  assert.equal(gone, undefined, 'the draft is deleted, not hidden');
  const audit = await withConnection(db, async () => {
    await setTenant(db, company);
    // entity_id is TEXT in the table: ids go in as strings, once, in audit().
    return db.prepare("SELECT action FROM audit_log WHERE entity = 'document' AND entity_id = ? ORDER BY id DESC LIMIT 1").get(String(id));
  });
  assert.equal(audit.action, 'delete_draft', 'the audit action matches the screen');
});
