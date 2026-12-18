// A backup on Postgres has to hold every company, and every tenant table is behind forced row
// level security. Read with no tenant set, the app role sees nothing: the production backup
// "succeeded" holding 9 rows while one company's chart alone is 220. This stub answers the way
// Postgres does under RLS - a row is visible only while its company is the current tenant - so a
// dump that forgets to walk the companies comes back empty and this test fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { dumpDatabase } = await import('../src/backup.js');
const { TENANT_TABLES } = await import('../src/db.js');

const companies = [{ id: 1, name_en: 'One' }, { id: 2, name_en: 'Two' }];
const accounts = [
  { id: 10, company_id: 1, code: '1101' }, { id: 11, company_id: 1, code: '1102' }, { id: 12, company_id: 1, code: '1103' },
  { id: 20, company_id: 2, code: '1101' }, { id: 21, company_id: 2, code: '1102' }, { id: 22, company_id: 2, code: '1103' },
];

function fakePostgres() {
  let tenant = null;
  const statements = [];
  return {
    statements,
    driver: 'postgres',
    exec: async (sql) => {
      statements.push(sql);
      const m = /SET LOCAL qayd\.company_id = '(\d+)'/.exec(sql);
      if (m) tenant = Number(m[1]);
    },
    prepare: (sql) => ({
      all: async () => {
        statements.push(sql);
        if (/information_schema\.tables/.test(sql)) return [{ name: 'companies' }, { name: 'accounts' }];
        if (/SELECT id FROM companies/.test(sql)) return companies.map((c) => ({ id: c.id }));
        if (/FROM "companies"/.test(sql)) return companies;
        const m = /FROM "accounts" WHERE company_id = (\d+)/.exec(sql);
        if (m) {
          const want = Number(m[1]);
          // RLS: the row is visible only if its company is the tenant this connection is on.
          return accounts.filter((a) => a.company_id === want && a.company_id === tenant);
        }
        if (/FROM "accounts"/.test(sql)) return accounts.filter((a) => a.company_id === tenant);
        return [];
      },
    }),
  };
}

test('a Postgres dump holds the rows of every company, not only the one in context', async () => {
  assert.ok(TENANT_TABLES.includes('accounts'), 'accounts is a tenant table');
  const db = fakePostgres();
  const dump = await dumpDatabase(db);
  assert.equal(dump.tables.companies.length, 2, 'both companies are in the dump');
  assert.equal(dump.tables.accounts.length, 6, 'all six accounts, three per company');
  assert.equal(dump.rows, 8, 'the row count matches what is in the file');
  assert.deepEqual([...new Set(dump.tables.accounts.map((a) => a.company_id))].sort(), [1, 2]);
  assert.ok(db.statements.some((s) => /SET LOCAL qayd\.company_id = '2'/.test(s)), 'the second company was set as tenant');
});

test('a Postgres dump with no company to read refuses instead of writing an empty copy', async () => {
  const db = fakePostgres();
  const empty = { ...db, prepare: (sql) => ({ all: async () => (/SELECT id FROM companies/.test(sql) ? [] : []) }) };
  await assert.rejects(() => dumpDatabase(empty), (e) => e.code === 'backup_no_companies');
});

test('a restore loads parents before children, and a cycle keeps the file order instead of hanging', async () => {
  const { orderTablesByForeignKeys } = await import('../src/backup.js');
  const tables = ['document_lines', 'documents', 'companies', 'journal_lines', 'journal_entries'];
  const fks = [
    { child: 'document_lines', parent: 'documents' },
    { child: 'documents', parent: 'companies' },
    { child: 'journal_lines', parent: 'journal_entries' },
  ];
  const order = orderTablesByForeignKeys(tables, fks);
  assert.equal(order.length, tables.length, 'every table appears once');
  assert.ok(order.indexOf('companies') < order.indexOf('documents'), 'companies before documents');
  assert.ok(order.indexOf('documents') < order.indexOf('document_lines'), 'documents before its lines');
  assert.ok(order.indexOf('journal_entries') < order.indexOf('journal_lines'), 'entries before their lines');
  const cyclic = orderTablesByForeignKeys(['a', 'b'], [{ child: 'a', parent: 'b' }, { child: 'b', parent: 'a' }]);
  assert.deepEqual(cyclic.sort(), ['a', 'b'], 'a cycle still returns every table');
});
