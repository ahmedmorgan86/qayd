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
  if (done && done.value === CHART_VERSION) return { applied: false, updated: 0, inserted: 0, moved: 0 };

  // The workbook's chart in its own order: a parent is written before its children, so the parent a
  // row points at exists when the row lands. An account that carries postings stays postable
  // whatever the workbook calls it.
  let inserted = 0;
  let updated = 0;
  let moved = 0;
  const posted = new Set((await db.prepare('SELECT DISTINCT account_code AS code FROM journal_lines WHERE company_id = ?').all(companyId))
    .map((r) => String(r.code)));
  const existing = await db.prepare('SELECT code, name_ar FROM accounts WHERE company_id = ?').all(companyId);
  const known = new Set(existing.map((r) => String(r.code)));
  const names = new Map(existing.map((r) => [String(r.code), String(r.name_ar)]));
  const taken = new Set(known);
  const placed = new Map();

  // A code that already carries postings keeps its meaning as well as its number: the ledger says
  // what that account is, and renaming it moves the balance from one meaning to another without a
  // journal line. That is how a bank balance became "work executed, not invoiced" (1110) the first
  // time this chart was mounted. The workbook's account for that code takes the next free code
  // beside it, and its children follow it there.
  const freeCode = (code) => {
    const width = code.length;
    const n = Number(code);
    if (!Number.isFinite(n)) throw new Error(`no free code beside ${code}`);
    for (let i = 1; i <= 99; i += 1) {
      const next = String(n + i).padStart(width, '0');
      if (next.length === width && !taken.has(next)) return next;
    }
    throw new Error(`no free code beside ${code}`);
  };

  for (const row of HANDS_CHART) {
    const code = String(row[0]);
    const parentRow = row[6] ? String(row[6]) : null;
    const parent = parentRow ? (placed.get(parentRow) || parentRow) : null;
    const side = sideFor(String(row[3]), String(row[5]));
    let target = code;
    if (known.has(code)) {
      if (!posted.has(code)) {
        await db.prepare(`UPDATE accounts SET name_ar = ?, name_en = ?, type = ?, postable = ?, normal_side = ?, parent_code = ?
            WHERE company_id = ? AND code = ?`)
          .run(String(row[1]), String(row[2]), String(row[3]), row[4] ? 1 : 0, side, parent, companyId, code);
        updated += 1;
        continue;
      }
      // It carries postings: it is what its postings say it is. The same name means the same
      // account and there is nothing to do; a different name is a different account, and that one
      // takes the next free code instead of the balance.
      if (names.get(code) === String(row[1])) continue;
      target = freeCode(code);
    }
    if (parent && !taken.has(parent)) continue;
    await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, target, String(row[1]), String(row[2]), String(row[3]), parent, row[4] ? 1 : 0, side);
    placed.set(code, target);
    taken.add(target);
    known.add(target);
    inserted += 1;
    if (target !== code) moved += 1;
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
  return { applied: true, updated, inserted, moved };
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
