// The health answer splits drift into what a monitor must act on and what waits for the next
// deploy. This is the split that decides whether production reads as blocked, so it is tested on
// the exact lines the checks produce.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDrift } from '../src/schema-drift-class.js';

test('a table the database has and the file has not learned yet does not block', () => {
  const { hard, soft, blocking } = classifyDrift([
    'purchase_orders (table not in the schema file)',
    'purchase_order_lines (table not in the schema file)',
    'documents.legacy_note',
    'id_tables: purchase_orders has an id column but is not in ID_TABLES',
    'views: v_documents is older than documents',
  ]);
  assert.equal(hard.length, 0, 'nothing here can fail a write');
  assert.equal(soft.length, 5);
  assert.equal(blocking, false);
});

test('a column or a grant the code needs and the database lacks does block', () => {
  for (const line of [
    'columns: documents.status',
    'grants: qayd_app lacks SELECT on purchase_orders',
    'migrations: 027_purchasing is not applied',
    'functions: qayd_tenant_guard body is stale',
    'objects: v_payments is missing',
    'something nobody classified',
  ]) {
    const { blocking, hard } = classifyDrift([line]);
    assert.equal(blocking, true, `${line} must block`);
    assert.deepEqual(hard, [line]);
  }
});

test('a quiet database is neither blocked nor warned', () => {
  const { hard, soft, blocking } = classifyDrift([]);
  assert.deepEqual([hard.length, soft.length, blocking], [0, 0, false]);
});
