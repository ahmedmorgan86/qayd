// Two defects on the issuing path, both of which leave a company unable to post.
//   1. The entry number was taken inside the transaction that posts the entry, so a failed issue
//      rolled the counter back with it: next_value stuck at 9 against max(entry_no) 9, and every
//      later issue died on the unique entry number.
//   2. A document that carries an entry could still be cancelled as a draft, which deleted the
//      document and left its entry in the journal with nothing behind it.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-num-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const L = await import('../src/ledger.js');
const { setTenant } = await import('../src/db.js');
import { allCompanyIds } from './support/tenant.js';

const [A] = await allCompanyIds(db);
await setTenant(db, A);
let customer = await db.prepare("SELECT id FROM v_partners WHERE kind = 'customer' LIMIT 1").get();
if (!customer) {
  const made = await L.createPartner(db, A, { kind: 'customer', name_ar: 'عميل الترقيم' }, 'owner');
  customer = { id: Number(made && made.id ? made.id : made) };
}
const tax = await db.prepare('SELECT id FROM v_tax_codes WHERE company_id = ? ORDER BY id LIMIT 1').get(A);
const PERIOD = '2027-09';

const invoice = (day) => L.createDocument(db, A, {
  doc_type: 'invoice', partner_id: customer.id, issue_datetime: `${PERIOD}-${day}T10:00:00`,
  lines: [{ description: 'خدمة', quantity_milli: 1000, unit_price_cents: 100000, tax_code_id: tax.id }],
}, 'owner');

test('a document that carries an entry is not a draft and cannot be cancelled', async () => {
  // The residue of the losing draft: still a draft, but already pointing at a posted entry. The
  // issued-status trigger refuses to turn an issued document back into a draft, so the residue is
  // made the way it actually happens - a draft whose entry was written before the failure.
  const posted = await L.issueDocument(db, A, await invoice('06'), 'owner');
  const id = await invoice('07');
  await db.prepare('UPDATE documents SET journal_entry_id = ? WHERE id = ?').run(posted.journal_entry_id, id);
  await assert.rejects(() => L.cancelDocument(db, A, id, 'owner'), (err) => {
    assert.equal(err.code, 'has_entry', `refused for the wrong reason: ${err.code}`);
    return true;
  });
  const entry = await db.prepare('SELECT id FROM journal_entries WHERE id = ?').get(posted.journal_entry_id);
  assert.ok(entry, 'the entry disappeared with the refusal');
  const doc = await db.prepare('SELECT id FROM documents WHERE id = ?').get(id);
  assert.ok(doc, 'the document was deleted anyway');
});

test('a sequence left behind the journal is repaired, so the next issue still posts', async () => {
  const first = await L.issueDocument(db, A, await invoice('04'), 'owner');
  assert.ok(first.journal_entry_id, 'the first invoice did not post');
  const year = PERIOD.slice(0, 4);
  const top = Number((await db.prepare('SELECT MAX(entry_no) AS n FROM journal_entries WHERE company_id = ? AND year = ?').get(A, year)).n);
  // Exactly the state one failed concurrent issue left behind: the counter points at a number the
  // journal already uses.
  await db.prepare("UPDATE number_sequences SET next_value = ? WHERE company_id = ? AND doc_type = 'JE' AND year = ?").run(top, A, year);
  const second = await L.issueDocument(db, A, await invoice('05'), 'owner');
  assert.ok(second.journal_entry_id, 'the second invoice did not post');
  const entryNo = Number((await db.prepare('SELECT entry_no FROM journal_entries WHERE id = ?').get(second.journal_entry_id)).entry_no);
  assert.equal(entryNo, top + 1, `the repaired sequence took ${entryNo} instead of ${top + 1}`);
});

test('the driver unique clash becomes a sentence, and a domain error passes through', () => {
  const clash = L.issueError(new Error('UNIQUE constraint failed: journal_entries.company_id, journal_entries.year, journal_entries.entry_no'));
  assert.equal(clash.code, 'number_conflict', 'the unique clash was not mapped');
  assert.match(clash.en, /issue it again/i, 'the mapped error has no sentence');
  const other = new Error('connection reset');
  assert.equal(L.issueError(other), other, 'an unrelated error was rewritten');
});
