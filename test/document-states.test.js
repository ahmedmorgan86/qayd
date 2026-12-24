// A document has seven states, and every report that means "a real document" has to count the same
// four of them. Before this, the schema allowed three and every reader wrote status = 'issued'; a
// document that was submitted or accepted would have vanished from the VAT report, the portal, the
// assistant, aging and the credit-note fence at once, with nothing failing.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { allCompanyIds } from './support/tenant.js';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-doc-states-${process.pid}-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });
const { DOCUMENT_STATES, LIVE_STATES, LIVE_SQL, isLiveDocument } = await import('../src/document-status.js');

const seeded = { id: (await allCompanyIds(db))[0] };
const company = Number(seeded.id);
await db.setTenant(company);
const partner = await db.prepare("INSERT INTO partners (company_id, kind, name_ar, name_en) VALUES (?, 'customer', 'عميل', 'Customer')").run(company);
const partnerId = Number(partner.lastInsertRowid);
// The seeded company may already hold documents, and (company, doc_type, year, seq) is unique.
const top = await db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM documents WHERE company_id = ? AND doc_type = 'invoice' AND year = 2026").get(company);
let seq = Number(top.n);

const makeDocument = async (status) => {
  seq += 1;
  const now = new Date().toISOString();
  const r = await db.prepare(`INSERT INTO documents (company_id, doc_type, doc_no, year, seq, issue_datetime, partner_id, status, created_at)
                              VALUES (?, 'invoice', ?, 2026, ?, ?, ?, ?, ?)`)
    .run(company, `INV-${seq}`, seq, now, partnerId, status, now);
  return Number(r.lastInsertRowid);
};

test('the schema takes all seven states and refuses anything else', async () => {
  for (const state of DOCUMENT_STATES) {
    const id = await makeDocument(state);
    const row = await db.prepare('SELECT status FROM documents WHERE id = ?').get(id);
    assert.equal(row.status, state, `${state} was not stored as itself`);
  }
  await assert.rejects(
    () => makeDocument('archived'),
    (error) => /CHECK|constraint/i.test(String(error && error.message)),
    'a state that is not in the list was accepted',
  );
});

test('every live state counts as a document, and only those', async () => {
  // One document per state, then the same question the reports ask, asked in SQL the way they ask it.
  const ids = {};
  for (const state of DOCUMENT_STATES) ids[state] = await makeDocument(state);
  const counted = await db.prepare(`SELECT status, count(*) AS n FROM documents
                                    WHERE company_id = ? AND status IN ${LIVE_SQL} GROUP BY status`).all(company);
  const countedStates = counted.map((r) => r.status).sort();
  assert.deepEqual(countedStates, [...LIVE_STATES].sort(), `the live list and the query disagree: ${countedStates}`);
  for (const state of DOCUMENT_STATES) {
    assert.equal(isLiveDocument(state), LIVE_STATES.includes(state), `isLiveDocument disagrees about ${state}`);
  }
  assert.equal(isLiveDocument('archived'), false, 'an unknown state counted as live');
  assert.equal(isLiveDocument(undefined), false, 'a missing state counted as live');
});

test('a cancelled document is not a reversal, and a returned one is not cancelled', async () => {
  // The engine reverses a posted entry by posting a second entry; it never edits or deletes one.
  // Cancelling must therefore post nothing at all, and returning must not move the document to
  // cancelled: the refund path (025) brings the money back and the document keeps its number.
  const entriesBefore = Number((await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(company)).n);
  const cancelled = await makeDocument('draft');
  await db.prepare("UPDATE documents SET status = 'cancelled' WHERE id = ?").run(cancelled);
  const entriesAfterCancel = Number((await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(company)).n);
  assert.equal(entriesAfterCancel, entriesBefore, 'cancelling a document posted a journal entry');

  const returned = await makeDocument('issued');
  await db.prepare("UPDATE documents SET status = 'returned' WHERE id = ?").run(returned);
  const afterReturn = await db.prepare('SELECT status FROM documents WHERE id = ?').get(returned);
  assert.equal(afterReturn.status, 'returned', 'returning a document changed its status to something else');
  assert.notEqual(afterReturn.status, 'cancelled', 'returning a document cancelled it');
  assert.equal(isLiveDocument(afterReturn.status), true, 'a returned document stopped counting');

  // And a document that is not a draft can never go back to being one: the immutability fence.
  await assert.rejects(
    () => db.prepare("UPDATE documents SET status = 'draft' WHERE id = ?").run(returned),
    (error) => /draft|immutable|fence/i.test(String(error && error.message)),
    'an issued document was moved back to draft',
  );
});
