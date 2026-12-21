// Recurring entries: a template that falls due on a day of the month and posts itself as an
// ordinary journal entry. The two things that matter are that it never posts twice for the same
// month and that it can never post into a closed period: both are checked here, in one place,
// before anything reaches the ledger.
import { setTenant, tx, boolFlag } from './db.js';
import { postEntry, periodOf, ensurePeriodOpen, DomainError, nowIso } from './ledger.js';

const fail = (code, ar, en) => new DomainError(code, ar, en);

export async function listTemplates(db, companyId) {
  await setTenant(db, companyId);
  const rows = await db.prepare('SELECT * FROM v_recurring_entries ORDER BY code').all();
  return rows.map((r) => ({ ...r, active: Boolean(Number(r.active) || r.active === true) }));
}

export async function templateLines(db, companyId, templateId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_recurring_lines WHERE template_id = ? ORDER BY side DESC, id').all(templateId);
}

// A template that does not balance cannot post, and it is better to refuse it at the door than to
// discover it on the first of the month.
export async function addTemplate(db, companyId, input, actor = 'owner') {
  await setTenant(db, companyId);
  const code = String(input.code || '').trim();
  const nameAr = String(input.name_ar || '').trim();
  if (!code) throw fail('recurring_code_required', 'كود القالب مطلوب', 'A template code is required');
  if (!nameAr) throw fail('recurring_name_required', 'اسم القالب مطلوب', 'A template name is required');
  const day = Math.round(Number(input.day_of_month) || 1);
  if (day < 1 || day > 28) throw fail('recurring_bad_day', 'اليوم لازم يكون من 1 إلى 28', 'The day has to be between 1 and 28');
  const lines = (input.lines || []).map((l) => ({
    account_code: String(l.account_code || '').trim(),
    side: l.side === 'credit' ? 'credit' : 'debit',
    amount_cents: Math.round(Number(l.amount_cents) || 0),
    description: l.description ? String(l.description) : null,
  }));
  if (lines.length < 2) throw fail('recurring_lines_required', 'القيد محتاج سطرين على الأقل', 'An entry needs at least two lines');
  for (const l of lines) {
    if (!l.account_code) throw fail('recurring_account_required', 'كل سطر محتاج حساب', 'Every line needs an account');
    if (!(l.amount_cents > 0)) throw fail('recurring_amount_required', 'كل سطر محتاج مبلغ أكبر من صفر', 'Every line needs an amount above zero');
  }
  const dr = lines.filter((l) => l.side === 'debit').reduce((s, l) => s + l.amount_cents, 0);
  const cr = lines.filter((l) => l.side === 'credit').reduce((s, l) => s + l.amount_cents, 0);
  if (dr !== cr || dr === 0) {
    throw fail('recurring_unbalanced', 'القالب غير متوازن: المدين لا يساوي الدائن', 'The template does not balance: debits do not equal credits');
  }
  const dup = await db.prepare('SELECT 1 AS x FROM v_recurring_entries WHERE code = ?').get(code);
  if (dup) throw fail('recurring_code_taken', 'الكود مستخدم لقالب تاني', 'That code is already used by another template');

  const ts = await nowIso();
  const id = await tx(db, async () => {
    // `active` is a real BOOLEAN on Postgres and an integer on SQLite: a literal 1 is a type error
    // there, which is how this template failed the first time it ran on production.
    const info = await db.prepare(`INSERT INTO recurring_entries (company_id, code, name_ar, name_en, memo, day_of_month, active, created_at)
                                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, code, nameAr, String(input.name_en || nameAr), input.memo ? String(input.memo) : null, day, boolFlag(db, true), ts);
    const tid = Number(info.lastInsertRowid);
    for (const l of lines) {
      await db.prepare(`INSERT INTO recurring_lines (company_id, template_id, account_code, side, amount_cents, description)
                        VALUES (?, ?, ?, ?, ?, ?)`)
        .run(companyId, tid, l.account_code, l.side, l.amount_cents, l.description);
    }
    return tid;
  });
  return { id, code };
}

export async function setTemplateActive(db, companyId, templateId, active) {
  await setTenant(db, companyId);
  // TRUE/FALSE as literals, not bound numbers: on Postgres this column is a boolean and an
  // integer parameter is refused, while on SQLite both spellings store the same value.
  await db.prepare(`UPDATE recurring_entries SET active = ${active ? 'TRUE' : 'FALSE'} WHERE id = ?`).run(templateId);
}

// What is due on a date: active, its day has come, and it has not posted for this month yet.
export async function dueTemplates(db, companyId, onDate) {
  const date = String(onDate).slice(0, 10);
  const period = await periodOf(date);
  const day = Number(date.slice(8, 10));
  const all = await listTemplates(db, companyId);
  return all.filter((t) => t.active && Number(t.day_of_month) <= day && t.last_posted_period !== period);
}

// Posting is per template and per month. The month is claimed before the entry is written, and the
// claim and the entry are one unit of work: the guard used to be written after the entry and outside
// any transaction, so a run that failed between the two left the month unguarded and the next run
// posted it again — and two runs at the same time could both read the template as due. The claim is
// a conditional update, so only one of them can win it.
export async function postDue(db, companyId, onDate, actor = 'owner') {
  const date = String(onDate).slice(0, 10);
  const period = await periodOf(date);
  await ensurePeriodOpen(db, companyId, period);
  const due = await dueTemplates(db, companyId, date);
  const posted = [];
  for (const t of due) {
    const lines = await templateLines(db, companyId, t.id);
    const entry = await tx(db, async () => {
      await setTenant(db, companyId);
      const claim = await db.prepare(`UPDATE recurring_entries SET last_posted_period = ?
                                       WHERE id = ? AND (last_posted_period IS NULL OR last_posted_period <> ?)`)
        .run(period, t.id, period);
      if (!Number(claim.changes)) return null;   // another run took this month first
      return await postEntry(db, companyId, {
        date,
        memo: t.memo || `${t.name_ar} ${period}`,
        source: 'recurring',
        source_id: t.id,
        lines: lines.map((l) => ({
          account_code: l.account_code,
          debit_cents: l.side === 'debit' ? l.amount_cents : 0,
          credit_cents: l.side === 'credit' ? l.amount_cents : 0,
          description: l.description || t.name_ar,
        })),
      }, actor);
    });
    if (entry) posted.push({ code: t.code, entry_no: entry.entry_no, entry_id: entry.id, period });
  }
  return posted;
}
