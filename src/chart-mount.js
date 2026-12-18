// Mounting the HANDS workbook's chart on a company, once. The chart is a structure, not a
// balance: no journal line is touched, no account code changes, and an account that already
// carries postings keeps its code, type, side and postable flag. Running it twice is a no-op.
import { setTenant } from './db.js';
import { mountPlan, CHART_VERSION } from './chart-hands.js';

export async function mountHandsChart(db, companyId) {
  await setTenant(db, companyId);
  const done = await db.prepare('SELECT value FROM company_settings WHERE company_id = ? AND key = ?')
    .get(companyId, 'chart_version');
  if (done && done.value === CHART_VERSION) return { applied: false, updated: 0, inserted: 0 };
  const existing = (await db.prepare('SELECT code FROM accounts WHERE company_id = ?').all(companyId)).map((r) => r.code);
  const { updates, inserts } = mountPlan(existing);
  for (const u of updates) {
    await db.prepare('UPDATE accounts SET name_ar = ?, name_en = ?, parent_code = ? WHERE company_id = ? AND code = ?')
      .run(u.name_ar, u.name_en, u.parent_code, companyId, u.code);
  }
  const known = new Set(existing);
  let inserted = 0;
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
  return { applied: true, updated: updates.length, inserted };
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
