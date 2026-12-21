// A view made with SELECT * freezes its column list when it is created. Migration 015 added
// journal_lines.fixed_asset_id, the table gained it, and v_journal_lines did not: production answered
// /api/health with `views_stale: ["v_journal_lines is missing journal_lines.fixed_asset_id"]` and
// closed writing for every company (blocking: work) while the books themselves were fine.
//
// This test is the fence in front of that: every v_<table> view must have exactly the columns its
// table has, in the same order. A migration that adds a column and forgets the view fails here,
// before a deploy, instead of on a live installation's health check.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

if (!process.env.DATABASE_URL) process.env.QAYD_DB = path.join(os.tmpdir(), `qayd-views-${Date.now()}.db`);
process.env.QAYD_SEED = '1';
process.env.QAYD_SINGLE_CLIENT = '1';
process.env.PORT = '0';
const mod = await import('../src/server.js');
const db = mod.db;
await new Promise((r) => (mod.server.listening ? r() : mod.server.once('listening', r)));
test.after(() => { try { mod.server.close(); } catch { /* already closed */ } });

const columnsOf = async (name) => {
  if (db.driver === 'postgres') {
    const rows = await db.prepare(`SELECT column_name FROM information_schema.columns
                                    WHERE table_schema = 'public' AND table_name = ?
                                    ORDER BY ordinal_position`).all(name);
    return rows.map((r) => String(r.column_name));
  }
  return (await db.prepare(`PRAGMA table_info(${name})`).all()).map((r) => String(r.name));
};

const viewNames = async () => {
  if (db.driver === 'postgres') {
    const rows = await db.prepare("SELECT table_name FROM information_schema.views WHERE table_schema = 'public'").all();
    return rows.map((r) => String(r.table_name)).filter((n) => n.startsWith('v_'));
  }
  const rows = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'view'").all();
  return rows.map((r) => String(r.name)).filter((n) => n.startsWith('v_'));
};

test('every view has exactly its table\'s columns, in the same order', { timeout: 30000 }, async () => {
  const views = await viewNames();
  assert.ok(views.length >= 40, `only ${views.length} views were found, so this test measured almost nothing`);
  const stale = [];
  for (const view of views) {
    const table = view.slice(2);
    const tableColumns = await columnsOf(table);
    if (!tableColumns.length) continue; // a view over something that is not a table of its own name
    const viewColumns = await columnsOf(view);
    if (tableColumns.join(',') !== viewColumns.join(',')) {
      const missing = tableColumns.filter((c) => !viewColumns.includes(c));
      stale.push(`${view} (${db.driver}) is missing ${missing.join(', ') || 'no column but differs in order'}`);
    }
  }
  assert.deepEqual(stale, [], `a column was added to a table and not to its view:\n${stale.join('\n')}`);
});
