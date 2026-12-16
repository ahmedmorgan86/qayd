// Performance evidence for Qayd: seeds a realistically sized company, counts the
// queries each page actually runs, and times the hot paths. Run before and after a
// change and diff the numbers.
//
//   QAYD_DB=/tmp/perf.db node scripts/perf.mjs seed 3000
//   QAYD_DB=/tmp/perf.db node scripts/perf.mjs measure
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mode = process.argv[2] || 'measure';
const count = Number(process.argv[3] || 3000);
const file = process.env.QAYD_DB || path.join(os.tmpdir(), 'qayd-perf.db');

if (mode === 'seed') {
  try { fs.unlinkSync(file); } catch { /* fresh */ }
}
process.env.QAYD_DB = file;

const { db } = await import('../src/server.js');
const L = await import('../src/ledger.js');
const S = await import('../src/seed.js');
S.seedIfEmpty(db);
const { setTenant } = await import('../src/db.js');
setTenant(db, 1);

if (mode === 'seed') {
  const partner = db.prepare("SELECT * FROM v_partners WHERE kind = 'customer' ORDER BY id LIMIT 1").get();
  const item = db.prepare("SELECT * FROM v_items ORDER BY id LIMIT 1").get();
  const t0 = Date.now();
  db.exec('BEGIN');
  const insDoc = db.prepare(`INSERT INTO documents (company_id, doc_type, doc_no, year, seq, issue_datetime, partner_id,
      net_cents, tax_cents, total_cents, status, eta_state, internal_id, created_at, issued_at)
    VALUES (1, 'invoice', ?, 2026, ?, ?, ?, ?, ?, ?, 'issued', 'not_submitted', ?, ?, ?)`);
  const insLine = db.prepare(`INSERT INTO document_lines (company_id, document_id, line_no, item_id, description, item_type,
      item_code, unit, quantity_milli, unit_price_cents, net_cents, tax_code_id, tax_rate_bp, tax_cents, total_cents)
    VALUES (1, ?, ?, ?, ?, 'EGS', ?, 'EA', 1000, 25000, 25000, 1, 1400, 3500, 28500)`);
  const insEntry = db.prepare(`INSERT INTO journal_entries (company_id, entry_no, year, entry_date, period, memo, source, source_id, created_at, posted_at)
    VALUES (1, ?, 2026, ?, '2026-12', 'perf', 'invoice', ?, ?, ?)`);
  const insJLine = db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description)
    VALUES (1, ?, ?, ?, ?, ?, 'perf')`);
  for (let i = 1; i <= count; i += 1) {
    const day = String(1 + (i % 28)).padStart(2, '0');
    const iso = `2026-12-${day}T09:00:00.000Z`;
    const d = insDoc.run(`INV-2026-${String(1000 + i)}`, 1000 + i, iso, partner.id, 25000, 3500, 28500,
      `uuid-${i}`, iso, iso);
    const id = Number(d.lastInsertRowid);
    insLine.run(id, 1, item.id, 'كرتونة ورق A4', item.egs_code);
    insLine.run(id, 2, item.id, 'كرتونة ورق A4', item.egs_code);
    const e = insEntry.run(1000 + i, `2026-12-${day}`, id, iso, iso);
    const eid = Number(e.lastInsertRowid);
    insJLine.run(eid, 1, '1200', 28500, 0);
    insJLine.run(eid, 2, '4100', 0, 25000);
    insJLine.run(eid, 3, '2200', 0, 3500);
  }
  db.exec('COMMIT');
  console.log(`seeded ${count} invoices, ${count * 2} lines, ${count} entries, ${count * 3} journal lines in ${Date.now() - t0}ms -> ${file}`);
  process.exit(0);
}

// ---------- measure ----------
const counters = { queries: 0, rows: 0 };
const rawPrepare = db.prepare.bind(db);
db.prepare = (sql) => {
  const stmt = rawPrepare(sql);
  return {
    get: (...a) => { counters.queries += 1; return stmt.get(...a); },
    all: (...a) => { counters.queries += 1; const r = stmt.all(...a); counters.rows += r.length; return r; },
    run: (...a) => { counters.queries += 1; return stmt.run(...a); },
  };
};

const time = (label, fn, n = 5) => {
  counters.queries = 0; counters.rows = 0;
  fn(); // warm
  counters.queries = 0; counters.rows = 0;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i += 1) fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / n;
  console.log(`${label.padEnd(26)} ${ms.toFixed(2).padStart(8)} ms/op   queries/op ${String(Math.round(counters.queries / n)).padStart(5)}   rows/op ${String(Math.round(counters.rows / n)).padStart(6)}`);
  return ms;
};

console.log(`db: ${file}  companies: ${db.prepare('SELECT COUNT(*) n FROM companies').get().n}  documents: ${db.prepare('SELECT COUNT(*) n FROM documents').get().n}  journal lines: ${db.prepare('SELECT COUNT(*) n FROM journal_lines').get().n}`);
time('vatReport(2026-12)', () => L.vatReport(db, 1, '2026-12'));
time('listDocuments', () => L.listDocuments(db, 1));
time('trialBalance', () => L.trialBalance(db, 1, '9999-12-31'));
time('dashboard', () => L.dashboard(db, 1, '2026-12'));
time('getDocument(2)', () => L.getDocument(db, 1, 2));

console.log('\n-- query plans --');
const plans = [
  ["vat documents in period", "SELECT * FROM documents WHERE company_id = 1 AND status = 'issued' AND substr(issue_datetime,1,7) = '2026-12'"],
  ['document lines by doc', 'SELECT * FROM document_lines WHERE company_id = 1 AND document_id = 5'],
  ['documents list join', 'SELECT d.id FROM documents d JOIN partners p ON p.id = d.partner_id WHERE d.company_id = 1 ORDER BY d.issue_datetime DESC, d.id DESC'],
  ['trial balance', `SELECT a.code, SUM(l.debit_cents), SUM(l.credit_cents) FROM accounts a LEFT JOIN journal_lines l ON l.account_code = a.code AND l.entry_id IN (SELECT id FROM journal_entries WHERE entry_date <= '9999-12-31') GROUP BY a.code`],
  ['ledger by account+period', `SELECT SUM(l.credit_cents - l.debit_cents) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '2200' AND e.period = '2026-12'`],
];
for (const [label, sql] of plans) {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all();
  console.log(`\n${label}:`);
  for (const r of rows) console.log('   ' + r.detail);
}
process.exit(0);
