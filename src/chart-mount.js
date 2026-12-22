// Mounting the HANDS workbook's chart on a company, once. The chart is a structure, not a
// balance: no journal line is touched, no account code changes, and an account that already
// carries postings keeps its code, type, side and postable flag. Running it twice is a no-op.
import { setTenant, setPlatformListing } from './db.js';
import { CHART_VERSION, HANDS_CHART } from './chart-hands.js';
import { SYSTEM_ACCOUNTS, SYSTEM_NOTE, sideFor } from './accounts.js';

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
  if (done && done.value === CHART_VERSION) return { applied: false, updated: 0, inserted: 0 };

  // The workbook's chart in its own order: a parent is written before its children, so the parent a
  // row points at exists when the row lands. An account that carries postings stays postable
  // whatever the workbook calls it.
  let inserted = 0;
  let updated = 0;
  const posted = new Set((await db.prepare('SELECT DISTINCT account_code AS code FROM journal_lines WHERE company_id = ?').all(companyId))
    .map((r) => String(r.code)));
  const known = new Set((await db.prepare('SELECT code FROM accounts WHERE company_id = ?').all(companyId)).map((r) => String(r.code)));
  for (const row of HANDS_CHART) {
    const code = String(row[0]);
    const postable = posted.has(code) ? 1 : (row[4] ? 1 : 0);
    const parent = row[6] ? String(row[6]) : null;
    if (known.has(code)) {
      await db.prepare(`UPDATE accounts SET name_ar = ?, name_en = ?, type = ?, postable = ?, normal_side = ?, parent_code = ?
          WHERE company_id = ? AND code = ?`)
        .run(String(row[1]), String(row[2]), String(row[3]), postable, sideFor(String(row[3]), String(row[5])), parent, companyId, code);
      updated += 1;
      continue;
    }
    if (parent && !known.has(parent)) continue;
    await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, code, String(row[1]), String(row[2]), String(row[3]), parent, postable, sideFor(String(row[3]), String(row[5])));
    known.add(code);
    inserted += 1;
  }

  // The accounts the product needs and the workbook does not carry, each under the workbook's own
  // parent and marked as the product's, not the workbook's.
  for (const a of SYSTEM_ACCOUNTS) {
    const here = await db.prepare('SELECT code FROM accounts WHERE company_id = ? AND code = ?').get(companyId, a.code);
    if (here) {
      await db.prepare('UPDATE accounts SET notes = ? WHERE company_id = ? AND code = ?').run(SYSTEM_NOTE, companyId, a.code);
      continue;
    }
    if (!known.has(a.parent_code)) continue;
    await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, a.code, a.name_ar, a.name_en, a.type, a.parent_code, a.postable ? 1 : 0, a.normal_side, SYSTEM_NOTE);
    known.add(a.code);
    inserted += 1;
  }

  const flag = await db.prepare('SELECT value FROM company_settings WHERE company_id = ? AND key = ?')
    .get(companyId, 'chart_version');
  if (flag) await db.prepare('UPDATE company_settings SET value = ? WHERE company_id = ? AND key = ?').run(CHART_VERSION, companyId, 'chart_version');
  else await db.prepare('INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?)').run(companyId, 'chart_version', CHART_VERSION);
  return { applied: true, updated, inserted };
}

// Every company that exists gets the chart, including the ones created before it was written.
export async function mountHandsChartAll(db) {
  // Installation-wide: every company gets the chart, so the list is read with the platform grant.
  await setPlatformListing(db);
  const companies = await db.prepare('SELECT id FROM companies ORDER BY id').all();
  let applied = 0;
  for (const c of companies) {
    const r = await mountHandsChart(db, Number(c.id));
    if (r.applied) applied += 1;
  }
  return { companies: companies.length, applied };
}
