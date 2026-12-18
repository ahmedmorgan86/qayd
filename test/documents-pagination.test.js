// The document list pages by cursor. This test is the proof that the cursor serves exactly
// the rows the page number served: same rows, same order, for every page and every filter.
// It seeds one company with enough documents to need many pages, including the ties that
// make a naive cursor drop or repeat rows (one date, one number, two drafts of the same day).
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setTenant } from '../src/db.js';
import { seedIfEmpty } from '../src/seed.js';
import * as L from '../src/ledger.js';

const PER_PAGE = 50;

async function fixture() {
  const db = await openDb(':memory:');
  await seedIfEmpty(db);
  await setTenant(db, 1);
  const partner = await db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' ORDER BY id LIMIT 1").get();
  const types = ['invoice', 'invoice', 'invoice', 'credit_note', 'purchase_invoice'];
  const statuses = ['issued', 'issued', 'issued', 'draft', 'cancelled'];
  // Only 37 distinct issue times, so pages are full of ties on the leading column.
  const stamps = Array.from({ length: 37 }, (_, i) => `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, '0')}T09:00:00.000Z`);
  for (let i = 1; i <= 1234; i += 1) {
    const docType = types[i % types.length];
    const status = statuses[i % statuses.length];
    // A draft carries no number at all, which is the tie the id has to break.
    const docNo = status === 'draft' ? null : `INV-2026-${10000 + i}`;
    await db.prepare(`INSERT INTO documents (company_id, doc_type, doc_no, year, seq, issue_datetime, partner_id,
        net_cents, tax_cents, total_cents, status, eta_state, internal_id, created_at, issued_at)
      VALUES (1, ?, ?, 2026, ?, ?, ?, 25000, 3500, 28500, ?, 'not_submitted', ?, ?, ?)`)
      .run(docType, docNo, 10000 + i, stamps[i % stamps.length], partner.id, status, `pg-${i}`, stamps[i % stamps.length], stamps[i % stamps.length]);
  }
  return db;
}

const db = await fixture();
const FILTERS = [
  ['no filter', {}],
  ['status=issued', { status: 'issued' }],
  ['docType=invoice', { docType: 'invoice' }],
  ['exclude purchase', { excludeType: 'purchase_invoice' }],
  ['date range', { from: '2026-02-01', to: '2026-06-30' }],
  ['number search', { number: 'INV-2026-11' }],
];

const ids = (rows) => rows.map((r) => r.id);

/** Every page by OFFSET: what the screen did before the cursor existed. */
async function byOffset(filter) {
  const pages = [];
  for (let page = 1; ; page += 1) {
    const rows = await L.listDocuments(db, 1, { ...filter, limit: PER_PAGE, offset: (page - 1) * PER_PAGE });
    pages.push(ids(rows));
    if (rows.length < PER_PAGE) break;
  }
  return pages;
}

/** Every page by cursor: the first page, then each page after the last row's key. */
async function byCursor(filter) {
  const pages = [];
  let after = null;
  for (;;) {
    const rows = await L.listDocuments(db, 1, { ...filter, limit: PER_PAGE, ...(after ? { after } : {}) });
    pages.push(ids(rows));
    if (rows.length < PER_PAGE) break;
    after = L.docCursor(rows[rows.length - 1]);
  }
  return pages;
}

for (const [label, filter] of FILTERS) {
  test(`cursor pages are the same rows in the same order as page numbers (${label})`, async () => {
    const offsetPages = await byOffset(filter);
    const cursorPages = await byCursor(filter);
    assert.ok(offsetPages.length > 1, 'the fixture must need more than one page');
    assert.deepEqual(cursorPages, offsetPages);
    assert.deepEqual(cursorPages.flat(), offsetPages.flat());
  });
}

test('walking back with before retraces the pages it came from', async () => {
  const rowsPerPage = [];
  let after = null;
  for (;;) {
    const rows = await L.listDocuments(db, 1, { limit: PER_PAGE, ...(after ? { after } : {}) });
    rowsPerPage.push(rows);
    if (rows.length < PER_PAGE) break;
    after = L.docCursor(rows[rows.length - 1]);
  }
  const forward = rowsPerPage.map(ids);
  // From the last page, walk up with `before` and collect each page's rows.
  let first = rowsPerPage[rowsPerPage.length - 1][0];
  const backwards = [ids(rowsPerPage[rowsPerPage.length - 1])];
  for (;;) {
    const rows = await L.listDocuments(db, 1, { limit: PER_PAGE, before: L.docCursor(first) });
    if (!rows.length) break;
    backwards.push(ids(rows));
    if (rows.length < PER_PAGE) break;
    first = rows[0];
  }
  const rebuilt = backwards.slice().reverse();
  assert.deepEqual(rebuilt, forward);
});

test('a page number and the same page by cursor agree, page for page', async () => {
  const filter = { status: 'issued' };
  let after = null;
  for (let page = 1; page <= 6; page += 1) {
    const byPage = await L.listDocuments(db, 1, { ...filter, limit: PER_PAGE, offset: (page - 1) * PER_PAGE });
    const byKey = await L.listDocuments(db, 1, { ...filter, limit: PER_PAGE, ...(after ? { after } : {}) });
    assert.deepEqual(ids(byKey), ids(byPage), `page ${page}`);
    after = byKey.length ? L.docCursor(byKey[byKey.length - 1]) : null;
    if (!after) break;
  }
});

test('the cursor is the row key, and a malformed one is refused instead of guessed', () => {
  const row = { issue_datetime: '2026-03-04T09:00:00.000Z', doc_no: null, id: 42 };
  const encoded = L.encodeDocCursor(row);
  assert.deepEqual(L.decodeDocCursor(encoded), { issue_datetime: row.issue_datetime, doc_no: '', id: 42 });
  for (const junk of ['', 'not-a-cursor', 'eyJ9', Buffer.from('{"issue_datetime":"x","doc_no":"","id":1}').toString('base64url'), Buffer.from('{"id":1}').toString('base64url'), null, 12]) {
    assert.equal(L.decodeDocCursor(junk), null, `refused: ${String(junk)}`);
  }
});

test('the list order has no ties left for a cursor to trip over', async () => {
  const rows = await L.listDocuments(db, 1, { limit: 1234 });
  const keys = rows.map((r) => `${r.issue_datetime}|${r.doc_no ?? ''}|${r.id}`);
  assert.equal(new Set(keys).size, keys.length);
  const sorted = [...rows].sort((a, b) => (a.issue_datetime === b.issue_datetime
    ? (a.doc_no ?? '') === (b.doc_no ?? '') ? b.id - a.id : ((b.doc_no ?? '') > (a.doc_no ?? '') ? 1 : -1)
    : (a.issue_datetime < b.issue_datetime ? 1 : -1)));
  assert.deepEqual(ids(sorted), ids(rows));
});
