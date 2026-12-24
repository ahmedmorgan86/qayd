// A wrong document is corrected, never deleted: in the books the number and the trail have to
// survive. A draft that posted nothing is marked cancelled and stays in the list; an issued invoice
// is cancelled by a credit note against it, so the money and the tax come back through the one
// mechanism the reports already understand.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-cancel-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
const { setTenant, withConnection } = await import('../src/db.js');
const L = await import('../src/ledger.js');
import { allCompanyIds } from './support/tenant.js';
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* closed */ } });
const base = () => `http://127.0.0.1:${mod.server.address().port}`;
const company = Number((await allCompanyIds(db))[0]);
const visible = (html) => html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const makeInvoice = () => withConnection(db, async () => {
  await setTenant(db, company);
  const partner = Number((await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get()).id);
  const tax = await db.prepare('SELECT id FROM v_tax_codes ORDER BY id LIMIT 1').get();
  return L.createDocument(db, company, {
    doc_type: 'invoice', partner_id: partner, issue_datetime: '2026-12-15T10:00:00',
    lines: [{ description: 'بند', quantity_milli: 1000, unit_price_cents: 10000, tax_code_id: Number(tax.id) }],
  }, 'owner');
});
const rowOf = (id) => withConnection(db, async () => {
  await setTenant(db, company);
  return db.prepare('SELECT * FROM v_documents WHERE id = ?').get(id);
});
const lastAudit = (id) => withConnection(db, async () => {
  await setTenant(db, company);
  return db.prepare("SELECT action, details FROM audit_log WHERE entity = 'document' AND entity_id = ? ORDER BY id DESC LIMIT 1").get(String(id));
});

test('a draft is marked cancelled, not deleted, and the row stays in the list', { timeout: 60000 }, async () => {
  const id = await makeInvoice();
  const detail = await (await fetch(`${base()}/invoices/${id}`)).text();
  assert.match(visible(detail), /إلغاء المستند/, 'the control offers cancellation');
  assert.doesNotMatch(visible(detail), /حذف المسودة/, 'and never offers deletion');

  const res = await fetch(`${base()}/invoices/${id}/cancel`, { method: 'POST', redirect: 'manual' });
  assert.equal(res.status, 302);
  const where = decodeURIComponent(String(res.headers.get('location') || ''));
  assert.match(where, /اتلغت المسودة/, `the toast says cancelled: ${where}`);

  const row = await rowOf(id);
  assert.ok(row, 'the document still exists');
  assert.equal(row.status, 'cancelled');

  const list = await (await fetch(`${base()}/invoices`)).text();
  assert.match(visible(list), /ملغاة/, 'the list marks it cancelled');

  const audit = await lastAudit(id);
  assert.equal(audit.action, 'cancel', 'the trail records a cancellation');
});

test('an issued invoice is cancelled by a credit note, and keeps its number', { timeout: 60000 }, async () => {
  const id = await makeInvoice();
  await withConnection(db, () => L.issueDocument(db, company, id, 'owner'));
  const before = await rowOf(id);
  assert.equal(before.status, 'issued');
  assert.ok(before.doc_no, 'it has a number before the cancellation');

  const res = await fetch(`${base()}/invoices/${id}/cancel`, { method: 'POST', redirect: 'manual' });
  assert.equal(res.status, 302);
  const where = decodeURIComponent(String(res.headers.get('location') || ''));
  assert.match(where, /إشعار دائن/, `the toast names the credit note: ${where}`);

  const after = await rowOf(id);
  assert.equal(after.status, 'issued', 'the invoice is not un-issued and not marked cancelled');
  assert.equal(after.doc_no, before.doc_no, 'and it keeps its number');

  const credit = await withConnection(db, async () => {
    await setTenant(db, company);
    return db.prepare("SELECT * FROM v_documents WHERE reference_document_id = ? AND doc_type = 'credit_note' ORDER BY id DESC LIMIT 1").get(id);
  });
  assert.ok(credit, 'a credit note exists against it');
  assert.equal(credit.status, 'issued', 'and it is issued, so it reverses in the books');
  assert.equal(Number(credit.total_cents), Number(before.total_cents), 'for the full value');

  const audit = await lastAudit(id);
  assert.equal(audit.action, 'cancel_by_credit_note');

  // The pair nets to nothing in the return: the invoice's output tax and the credit note's reversal
  // are both live documents, which is how every report already reads a correction.
  const both = await withConnection(db, async () => {
    await setTenant(db, company);
    return db.prepare(`SELECT d.doc_type, d.status, d.total_cents FROM v_documents d
                        WHERE d.id = ? OR d.reference_document_id = ? ORDER BY d.id`).all(id, id);
  });
  assert.equal(both.length, 2, 'the invoice and its credit note, both in the books');
  assert.ok(both.every((r) => r.status === 'issued'), 'both are live, so the reports see both sides');
  assert.equal(Number(both[0].total_cents) + -Number(both[1].total_cents), 0, 'and they cancel out');
});

test('a credit note is not cancelled, and a cancelled document is not cancelled twice', { timeout: 60000 }, async () => {
  const id = await makeInvoice();
  await withConnection(db, () => L.issueDocument(db, company, id, 'owner'));
  const first = await fetch(`${base()}/invoices/${id}/cancel`, { method: 'POST', redirect: 'manual' });
  assert.equal(first.status, 302);
  const second = await fetch(`${base()}/invoices/${id}/cancel`, { method: 'POST', redirect: 'manual' });
  const where = decodeURIComponent(String(second.headers.get('location') || ''));
  assert.match(where, /err=/, 'a second cancellation is refused, not silently repeated');

  const credit = await withConnection(db, async () => {
    await setTenant(db, company);
    return db.prepare("SELECT id FROM v_documents WHERE reference_document_id = ? AND doc_type = 'credit_note' ORDER BY id DESC LIMIT 1").get(id);
  });
  await assert.rejects(() => withConnection(db, () => L.cancelDocument(db, company, Number(credit.id), 'owner')),
    (err) => { assert.equal(err.code, 'not_cancellable'); return true; });
});
