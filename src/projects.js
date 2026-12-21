// Projects. A project is a budget and a cost centre; what it has actually cost is read from the posted
// journal lines that carry that cost centre, never typed in. Closing a project is a status change, and
// a closed project refuses new work through assertOpen.
import { setTenant } from './db.js';
import { DomainError, nowIso, audit } from './ledger.js';

const fail = (code, ar, en) => new DomainError(code, ar, en);

export async function addProject(db, companyId, input, actor = 'owner') {
  await setTenant(db, companyId);
  const code = String(input.code || '').trim();
  const nameAr = String(input.name_ar || '').trim();
  const cc = String(input.cost_center || '').trim();
  if (!code) throw fail('project_code_required', 'كود المشروع مطلوب', 'A project code is required');
  if (!nameAr) throw fail('project_name_required', 'اسم المشروع مطلوب', 'A project name is required');
  const centre = await db.prepare('SELECT code FROM v_cost_centers WHERE code = ?').get(cc);
  if (!centre) throw fail('project_cost_center_missing', 'مركز التكلفة مش موجود', 'That cost centre is not in the chart');
  const budget = Math.round(Number(input.budget_cents));
  if (!Number.isFinite(budget) || budget < 0) throw fail('project_budget_invalid', 'الميزانية غير صحيحة', 'The budget is invalid');
  const dup = await db.prepare('SELECT id FROM v_projects WHERE code = ?').get(code);
  if (dup) throw fail('project_exists', 'كود المشروع مستخدم', 'That project code is already used');
  const ts = await nowIso();
  const info = await db.prepare(`INSERT INTO projects
    (company_id, code, name_ar, name_en, cost_center, budget_cents, starts_on, ends_on, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`)
    .run(companyId, code, nameAr, String(input.name_en || nameAr), cc, budget,
      input.starts_on ? String(input.starts_on).slice(0, 10) : null,
      input.ends_on ? String(input.ends_on).slice(0, 10) : null, ts);
  return { id: Number(info.lastInsertRowid), code };
}

export async function listProjects(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_projects ORDER BY code').all();
}

export async function getProject(db, companyId, code) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT * FROM v_projects WHERE code = ?').get(String(code));
  if (!row) throw fail('project_not_found', 'المشروع مش موجود', 'That project does not exist');
  return row;
}

// What the project has actually cost: the expense lines posted against its cost centre. A credit on an
// expense account reduces the cost, which is why the two sides are netted rather than added.
export async function actualCost(db, companyId, code) {
  const project = await getProject(db, companyId, code);
  const row = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents), 0) - COALESCE(SUM(l.credit_cents), 0) AS spent
    FROM v_journal_lines l
    JOIN v_journal_entries e ON e.id = l.entry_id
    JOIN v_accounts a ON a.code = l.account_code
    WHERE l.cost_center = ? AND e.status = 'posted' AND a.type = 'expense'`).get(project.cost_center);
  return Number(row.spent);
}

export async function budgetVsActual(db, companyId) {
  const projects = await listProjects(db, companyId);
  const out = [];
  for (const p of projects) {
    const spent = await actualCost(db, companyId, p.code);
    out.push({
      code: p.code, name_ar: p.name_ar, name_en: p.name_en || p.name_ar, status: p.status,
      budget_cents: Number(p.budget_cents), spent_cents: spent,
      remaining_cents: Number(p.budget_cents) - spent,
      over_budget: spent > Number(p.budget_cents),
    });
  }
  return out;
}

// A closed project takes no new work, and this is where that is decided rather than described: the
// ledger asks closedProjectsFor() before it posts a line to a cost centre. Before this, assertOpen
// existed and nothing called it, so a closed project kept collecting costs through every screen that
// can pick a cost centre.
export async function closedProjectsFor(db, companyId, costCenters) {
  await setTenant(db, companyId);
  const wanted = [...new Set((costCenters || []).filter(Boolean).map(String))];
  if (!wanted.length) return [];
  const rows = await db.prepare("SELECT code, cost_center FROM v_projects WHERE status <> 'active'").all();
  const closed = new Map(rows.map((r) => [String(r.cost_center), String(r.code)]));
  return wanted.filter((cc) => closed.has(cc)).map((cc) => ({ cost_center: cc, project: closed.get(cc) }));
}

export async function assertOpen(db, companyId, code) {
  const project = await getProject(db, companyId, code);
  if (project.status !== 'active') throw fail('project_closed', 'المشروع مقفول ومش بياخد شغل جديد', 'That project is closed and takes no new work');
  return project;
}

// What a project has earned as well as what it has cost. Closing a project that has spent money and
// billed nothing is allowed, but not silently: the reason is written down and kept with the figures,
// because "closed" with an unbilled balance is the number someone asks about a year later.
export async function projectFigures(db, companyId, code) {
  const project = await getProject(db, companyId, code);
  const row = await db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN a.type = 'expense' THEN l.debit_cents - l.credit_cents ELSE 0 END), 0) AS spent,
      COALESCE(SUM(CASE WHEN a.type = 'revenue' THEN l.credit_cents - l.debit_cents ELSE 0 END), 0) AS billed
    FROM v_journal_lines l
    JOIN v_journal_entries e ON e.id = l.entry_id
    JOIN v_accounts a ON a.code = l.account_code
    WHERE l.cost_center = ? AND e.status = 'posted'`).get(project.cost_center);
  return { project, spent_cents: Number(row.spent), billed_cents: Number(row.billed) };
}

export async function closeProject(db, companyId, code, actor = 'owner', { note } = {}) {
  const project = await getProject(db, companyId, code);
  if (project.status === 'closed') throw fail('project_already_closed', 'المشروع مقفول بالفعل', 'That project is already closed');
  const figures = await projectFigures(db, companyId, code);
  const unbilled = figures.spent_cents !== 0 && figures.billed_cents === 0;
  const why = note ? String(note).trim() : '';
  if (unbilled && !why) {
    throw fail('project_unbilled_cost',
      `المشروع صرف ${(figures.spent_cents / 100).toFixed(2)} ومفيش إيراد مسجل عليه. اكتب سبب الإقفال قبل ما تقفله`,
      `The project has spent ${(figures.spent_cents / 100).toFixed(2)} and has no revenue against it. Write why before closing it`);
  }
  await db.prepare("UPDATE projects SET status = 'closed' WHERE id = ?").run(project.id);
  await audit(db, companyId, 'project', project.id, 'close', actor, {
    code: project.code, cost_center: project.cost_center,
    spent_cents: figures.spent_cents, billed_cents: figures.billed_cents, note: why || null,
  });
  return { code: project.code, status: 'closed', spent_cents: figures.spent_cents, billed_cents: figures.billed_cents, note: why || null };
}
