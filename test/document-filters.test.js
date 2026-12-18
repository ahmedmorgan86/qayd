import test from 'node:test';
import { ACCOUNTS } from '../src/accounts.js';
import assert from 'node:assert/strict';
import { openDb, withConnection } from '../src/db.js';
import { seedIfEmpty } from '../src/seed.js';
import { countDocuments, createDocument, listDocuments, listTaxCodes } from '../src/ledger.js';

test('document filters compose before pagination and treat number searches as literal text', {
  skip: process.env.DATABASE_URL ? 'Uses a private in-memory SQLite database' : false,
}, async () => {
  const db = await openDb(':memory:');
  try {
    await withConnection(db, async () => {
      await seedIfEmpty(db);
      const { id: company } = await db.prepare("SELECT id FROM companies WHERE rin = '100200300'").get();
      const issued = (await listDocuments(db, company, { docType: 'invoice', status: 'issued' }))[0];
      const tax = (await listTaxCodes(db, company)).find((code) => code.code === 'VAT14');
      await createDocument(db, company, {
        doc_type: 'invoice',
        partner_id: issued.partner_id,
        issue_datetime: issued.issue_datetime,
        lines: [{ description: 'Manual line', quantity_milli: 1000, unit_price_cents: 100, tax_code_id: tax.id, account_code: ACCOUNTS.sales }],
      }, 'test');
      const day = issued.issue_datetime.slice(0, 10);
      const match = {
        excludeType: 'purchase_invoice', partnerId: issued.partner_id, number: issued.doc_no.toLowerCase(),
        status: 'issued', etaState: 'not_submitted', from: day, to: day,
      };
      assert.equal(await countDocuments(db, company, match), 1);
      assert.deepEqual((await listDocuments(db, company, { ...match, limit: 1 })).map((doc) => doc.id), [issued.id]);
      assert.deepEqual(await listDocuments(db, company, { ...match, limit: 1, offset: 1 }), []);
      assert.equal(await countDocuments(db, company, { number: '%_' }), 0);
      assert.equal(await countDocuments(db, company, { status: 'draft', etaState: 'not_submitted' }), 0);
      assert.equal(await countDocuments(db, company, { ...match, from: '2099-01-01' }), 0);
    });
  } finally {
    await db.close();
  }
});
