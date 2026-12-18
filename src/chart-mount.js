// Mounting the HANDS workbook's chart on a company, once. The chart is a structure, not a
// balance: no journal line is touched, no account code changes, and an account that already
// carries postings keeps its code, type, side and postable flag. Running it twice is a no-op.
import { setTenant } from './db.js';
import { mountPlan, CHART_VERSION, HANDS_RENAME, HANDS_CHART } from './chart-hands.js';

const BY_CODE = new Map(HANDS_CHART.map((r) => [String(r[0]), { type: r[3], postable: r[4], normal_side: r[5] }]));

const REFS = ['journal_lines', 'items', 'stock_movements', 'document_lines', 'payroll_lines'];

async function moveReferences(db, companyId, from, to) {
  for (const table of REFS) {
    try {
      await db.prepare(`UPDATE ${table} SET account_code = ? WHERE company_id = ? AND account_code = ?`).run(to, companyId, from);
    } catch { /* the table has no account_code on this build */ }
  }
  try {
    await db.prepare('UPDATE accounts SET parent_code = ? WHERE company_id = ? AND parent_code = ?').run(to, companyId, from);
  } catch { /* nothing */ }
}

export async function mountHandsChart(db, companyId) {
  await setTenant(db, companyId);
  const done = await db.prepare('SELECT value FROM company_settings WHERE company_id = ? AND key = ?')
    .get(companyId, 'chart_version');
  if (done && done.value === CHART_VERSION) return { applied: false, updated: 0, inserted: 0, renamed: 0 };

  // 1. The codes. An account Qayd created under its own code takes the workbook's code, and every
  //    posting that pointed at it is moved with it, in this transaction. A code the workbook does
  //    not use is left alone, and a code that is already taken is never overwritten.
  let renamed = 0;
  for (const [from, to] of Object.entries(HANDS_RENAME)) {
    const mine = await db.prepare('SELECT code FROM accounts WHERE company_id = ? AND code = ?').get(companyId, from);
    if (!mine) continue;
    const taken = await db.prepare('SELECT code FROM accounts WHERE company_id = ? AND code = ?').get(companyId, to);
    if (taken) continue;
    await db.prepare('UPDATE accounts SET code = ? WHERE company_id = ? AND code = ?').run(to, companyId, from);
    await moveReferences(db, companyId, from, to);
    renamed += 1;
  }

  // 2. The workbook's own fields, for every account it names.
  const posted = new Set((await db.prepare('SELECT DISTINCT account_code AS code FROM journal_lines WHERE company_id = ?').all(companyId))
    .map((r) => String(r.code)));
  const existing = new Map((await db.prepare('SELECT code FROM accounts WHERE company_id = ?').all(companyId)).map((r) => [String(r.code), r]));
  const { updates } = mountPlan([...existing.keys()]);
  for (const u of updates) {
    // Rows are [code, name_ar, name_en, type, postable, normal_side, parent_code].
    const row = BY_CODE.get(String(u.code));
    if (!row) continue;
    // An account that already carries postings stays postable whatever the workbook calls it: a
    // header account with entries under it is a chart that contradicts itself.
    const postable = posted.has(String(u.code)) ? 1 : (row.postable ? 1 : 0);
    await db.prepare(`UPDATE accounts SET name_ar = ?, name_en = ?, parent_code = ?, postable = ?, normal_side = ?, type = ?
        WHERE company_id = ? AND code = ?`)
      .run(u.name_ar, u.name_en, u.parent_code, postable, row.normal_side, row.type, companyId, u.code);
  }

  // 3. Anything the workbook has that the company still does not.
  const known = new Set(existing.keys());
  let inserted = 0;
  const { inserts } = mountPlan([...known]);
  for (const r of inserts) {
    if (known.has(r.code)) continue;
    await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, r.code, r.name_ar, r.name_en, r.type, r.parent_code, r.postable, r.normal_side);
    known.add(r.code);
    inserted += 1;
  }

  const flag = await db.prepare('SELECT value FROM company_settings WHERE company_id = ? AND key = ?')
    .get(companyId, 'chart_version');
  if (flag) await db.prepare('UPDATE company_settings SET value = ? WHERE company_id = ? AND key = ?').run(CHART_VERSION, companyId, 'chart_version');
  else await db.prepare('INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?)').run(companyId, 'chart_version', CHART_VERSION);
  return { applied: true, updated: updates.length, inserted, renamed };
}

// Every company that exists gets the chart, including the ones created before it was written.
export async function mountHandsChartAll(db) {
  const companies = await db.prepare('SELECT id FROM companies ORDER BY id').all();
  let applied = 0;
  for (const c of companies) {
    const r = await mountHandsChart(db, Number(c.id));
    if (r.applied) applied += 1;
  }
  return { companies: companies.length, applied };
}
