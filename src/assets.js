// Fixed assets and their depreciation, with the rates taken from the law itself rather than from
// habit. Income Tax Law 91 of 2005, Article 25:
//   5%  of the cost of buildings, structures, fixtures, ships and aircraft, each tax period;
//   10% of the cost of intangible assets, including goodwill, each tax period;
//   50% of the depreciation base for computers, information systems, programs and storage;
//   25% of the depreciation base for all other activity assets;
//   and no depreciation at all on land, works of art, antiques and jewellery.
// The first two are charged on cost; the second two are charged on the declining base, which is
// Article 26's book value. Nothing here is a rate someone remembered: the article, the link and the
// day it was read are beside the numbers, and a test checks they are there.
import { setTenant, tx } from './db.js';
import { DomainError, audit, ensurePeriodOpen, nowIso, periodOf, postEntry } from './ledger.js';

const fail = (code, ar, en) => new DomainError(code, ar, en);

export const ASSET_SOURCE = {
  law_ar: 'قانون الضريبة على الدخل 91 لسنة 2005، المادة 25 (الجدول: 5% للمباني والمنشآت والتجهيزات، 10% للأصول المعنوية، 50% للحاسبات ونظم المعلومات على أساس الإهلاك، 25% لجميع أصول النشاط الأخرى)، والمادة 26 (أساس الإهلاك = القيمة الدفترية)',
  law_en: "Income Tax Law 91 of 2005, Article 25 (5% buildings, structures, fixtures; 10% intangible assets; 50% of the depreciation base for computers and information systems; 25% of the base for all other activity assets) and Article 26 (the depreciation base is the book value)",
  url: 'https://www.investinegypt.gov.eg/Fact%20Sheets/%D9%82%D8%A7%D9%86%D9%88%D9%86%20%D8%B1%D9%82%D9%85%2091%20%D9%84%D8%B3%D9%86%D8%A9%202005%20%D8%A8%D8%A5%D8%B5%D8%AF%D8%A7%D8%B1%20%D9%82%D8%A7%D9%86%D9%88%D9%86%20%D8%A7%D9%84%D8%B6%D8%B1%D9%8A%D8%A8%D8%A9%20%D8%B9%D9%84%D9%89%20%D8%A7%D9%84%D8%AF%D8%AE%D9%84.pdf',
  consulted_at: '2026-12-19',
};

// rate_bp is basis points of the base per year; `declining` says which base.
export const ASSET_GROUPS = {
  buildings: { rate_bp: 500, declining: false, ar: 'مباني ومنشآت وتجهيزات', en: 'Buildings, structures, fixtures' },
  intangible: { rate_bp: 1000, declining: false, ar: 'أصول معنوية', en: 'Intangible assets' },
  computers: { rate_bp: 5000, declining: true, ar: 'حاسبات ونظم معلومات', en: 'Computers and information systems' },
  other: { rate_bp: 2500, declining: true, ar: 'أصول نشاط أخرى', en: 'Other activity assets' },
};

export async function listAssets(db, companyId, { activeOnly = true } = {}) {
  await setTenant(db, companyId);
  const rows = await db.prepare(`SELECT * FROM v_fixed_assets ${activeOnly ? 'WHERE disposed_on IS NULL' : ''} ORDER BY code`).all();
  return rows;
}

// What has already been charged against an asset: the accumulated depreciation account's balance
// for that asset's own account is not enough, because several assets can share an account, so the
// charge is computed from the asset's own history. Until that history exists, the base is the cost.
export async function accumulatedFor(db, companyId, asset) {
  await setTenant(db, companyId);
  // The line is recognised by the whole marker this file writes — "— CODE" — and not by the code
  // alone. Matching the tail of the description made PC-1 collect APC-1's charge as well: two
  // assets whose codes end alike shared one accumulated figure, so the declining base was too
  // small and the asset was under-charged for the rest of its life, with nothing on any screen to
  // show it. The marker has a character no code contains, so the tails cannot collide.
  // By id first. A new asset that reuses a retired asset's code used to inherit its history, because
  // the only link between a line and an asset was the code at the end of the description: the new
  // asset's declining base started below its cost and it was under-charged for the rest of its life.
  const byId = await db.prepare(`SELECT count(*) AS n, COALESCE(SUM(l.credit_cents), 0) - COALESCE(SUM(l.debit_cents), 0) AS acc
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE l.account_code = ? AND e.source = 'depreciation' AND e.status = 'posted'
      AND l.fixed_asset_id = ?`)
    .get(asset.accumulated_code, asset.id);
  // A line an accountant answered "this belongs to that asset" is that asset's, whatever its
  // description says. The answer is a row of its own because a posted line cannot be edited: the
  // ledger trigger refuses an UPDATE that would set fixed_asset_id on one.
  // A charge is two lines - the expense and the accumulated - and the answer names one of them, so the
  // match is on the entry: every line of an entry an accountant linked to this asset is this asset's.
  // Only lines that name no asset are read through the answer. A line can hold both - the answer came
  // first, and the backfill then filled the id in without knowing about this table (017 was written
  // before 020 created it) - and adding the two sums counted the same charge twice: 100,000 where the
  // books hold 50,000. The id wins, so the answer is read for what it was for: the lines the id missed.
  const linked = await db.prepare(`SELECT count(*) AS n, COALESCE(SUM(l.credit_cents), 0) - COALESCE(SUM(l.debit_cents), 0) AS acc
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE l.account_code = ? AND e.source = 'depreciation' AND e.status = 'posted'
      AND l.fixed_asset_id IS NULL
      AND EXISTS (SELECT 1 FROM depreciation_line_answers x JOIN journal_lines l2 ON l2.id = x.line_id
                   WHERE l2.entry_id = e.id AND x.company_id = ? AND x.kind = 'link' AND x.asset_id = ?)`)
    .get(asset.accumulated_code, companyId, asset.id);
  if (Number(byId.n) > 0 || Number(linked.n) > 0) return Number(byId.acc) + Number(linked.acc);
  // Nothing carries this asset's id, so it is either new or its history was written before the column
  // existed. Only the second case may read the marker, and only lines with no id may match it: a line
  // that names an asset is that asset's, whatever its description ends with.
  const marker = `— ${asset.code}`;
  const row = await db.prepare(`SELECT COALESCE(SUM(l.credit_cents), 0) - COALESCE(SUM(l.debit_cents), 0) AS acc
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE l.account_code = ? AND e.source = 'depreciation' AND e.status = 'posted'
      AND l.fixed_asset_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM depreciation_line_answers x JOIN journal_lines l2 ON l2.id = x.line_id
                       WHERE l2.entry_id = e.id AND x.company_id = ?)
      AND substr(l.description, length(l.description) - ? + 1) = ?
      -- The charge has to be from the asset's own life. Without this, a line written for an asset that
      -- was deleted (and is still NULL after the backfill) is read as the new asset's: measured on 21
      -- Dec, a new asset of 2,400,000 inherited 50,000 and its month came out 97,917 instead of 100,000.
      AND e.entry_date >= ?`)
    .get(asset.accumulated_code, companyId, marker.length, marker, String(asset.acquired_on || '0000-01-01').slice(0, 10));
  return Number(row.acc);
}

// One month of one asset. The yearly rate over twelve months; a declining asset is charged on what
// is left, a straight-line asset on what it cost.
export function monthlyDepreciation(asset, accumulatedCents) {
  const group = ASSET_GROUPS[asset.grp];
  if (!group) return 0;
  const cost = Number(asset.cost_cents);
  const base = group.declining ? Math.max(0, cost - Number(accumulatedCents || 0)) : cost;
  const yearly = Math.round((base * group.rate_bp) / 10000);
  return Math.round(yearly / 12);
}

export async function addAsset(db, companyId, input) {
  await setTenant(db, companyId);
  const code = String(input.code || '').trim();
  const nameAr = String(input.name_ar || '').trim();
  const grp = String(input.grp || '');
  if (!code) throw fail('asset_code_required', 'كود الأصل مطلوب', 'An asset code is required');
  if (!nameAr) throw fail('asset_name_required', 'اسم الأصل مطلوب', 'An asset name is required');
  if (!ASSET_GROUPS[grp]) throw fail('asset_group_invalid', 'مجموعة الأصل غير معروفة', 'That asset group is not one of the law groups');
  const cost = Math.round(Number(input.cost_cents));
  if (!Number.isFinite(cost) || cost <= 0) throw fail('asset_cost_required', 'تكلفة الأصل مطلوبة', 'The asset cost is required');
  const acquired = String(input.acquired_on || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(acquired)) throw fail('asset_date_required', 'تاريخ التشغيل مطلوب', 'The date it entered service is required');
  // A date that is not on the calendar is not a date: 2026-13-45 has the right shape and would put
  // the asset in a month that never happened, where nothing would ever depreciate it.
  const asDate = new Date(`${acquired}T00:00:00Z`);
  if (Number.isNaN(asDate.getTime()) || asDate.toISOString().slice(0, 10) !== acquired) {
    throw fail('asset_date_invalid', 'تاريخ التشغيل مش تاريخ حقيقي', 'That is not a real calendar date');
  }
  for (const [field, label] of [['account_code', 'الأصل'], ['accumulated_code', 'مجمع الإهلاك'], ['expense_code', 'مصروف الإهلاك']]) {
    const acc = await db.prepare('SELECT code, postable FROM v_accounts WHERE code = ?').get(String(input[field] || ''));
    if (!acc) throw fail('asset_account_missing', `حساب ${label} مش موجود في الدليل`, `The ${label} account is not in the chart`);
  }
  const dup = await db.prepare('SELECT 1 AS x FROM v_fixed_assets WHERE code = ?').get(code);
  if (dup) throw fail('asset_code_taken', 'الكود مستخدم لأصل تاني', 'That code is already used');
  const info = await db.prepare(`INSERT INTO fixed_assets (company_id, code, name_ar, name_en, grp, cost_cents, acquired_on,
      account_code, accumulated_code, expense_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, code, nameAr, String(input.name_en || nameAr), grp, cost, acquired,
      String(input.account_code), String(input.accumulated_code), String(input.expense_code), await nowIso());
  return { id: Number(info.lastInsertRowid), code };
}

export async function listRuns(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_depreciation_runs ORDER BY period DESC').all();
}

// One entry for the month: each asset's charge goes to its own expense and accumulated accounts,
// and the description carries the asset code so the next month can find what has been charged.
export async function postDepreciation(db, companyId, period, actor = 'owner') {
  await setTenant(db, companyId);
  const p = String(period || '');
  if (!/^\d{4}-\d{2}$/.test(p)) throw fail('bad_period', 'الشهر غير صحيح', 'Invalid month');
  await ensurePeriodOpen(db, companyId, p);
  const already = await db.prepare('SELECT 1 AS x FROM v_depreciation_runs WHERE period = ?').get(p);
  if (already) throw fail('depreciation_already_posted', 'إهلاك الشهر ده مرحّل بالفعل', 'This month is already posted');
  const [y, m] = p.split('-').map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const assets = (await listAssets(db, companyId)).filter((a) => String(a.acquired_on) <= monthEnd);
  const lines = [];
  let total = 0;
  for (const a of assets) {
    const acc = await accumulatedFor(db, companyId, a);
    const charge = monthlyDepreciation(a, acc);
    if (charge <= 0) continue;
    if (Number(a.cost_cents) - acc - charge < 0) continue; // never charge below the cost
    total += charge;
    // The line names the asset twice on purpose: `fixed_asset_id` is what the reader matches on, and
    // the description carries the code for the person reading the entry.
    lines.push({ account_code: a.expense_code, debit_cents: charge, description: `إهلاك ${p} — ${a.code}`, fixed_asset_id: a.id });
    lines.push({ account_code: a.accumulated_code, credit_cents: charge, description: `إهلاك ${p} — ${a.code}`, fixed_asset_id: a.id });
  }
  if (!lines.length) throw fail('depreciation_nothing', 'مفيش أصول مستحقة الإهلاك الشهر ده', 'No asset is due depreciation this month');
  const entry = await postEntry(db, companyId, {
    date: monthEnd, memo: `إهلاك ${p}`, source: 'depreciation', lines,
  }, actor);
  const ts = await nowIso();
  await db.prepare(`INSERT INTO depreciation_runs (company_id, period, amount_cents, journal_entry_id, posted_by, posted_at)
                    VALUES (?, ?, ?, ?, ?, ?)`).run(companyId, p, total, entry.id, actor, ts);
  return { period: p, entry_no: entry.entry_no, entry_id: entry.id, amount_cents: total, assets: lines.length / 2 };
}

export async function assetPeriodOf(date) {
  return periodOf(date);
}

// ---------- orphan depreciation lines ----------
// A posted depreciation line with no asset on it. The backfill (migrations/017) fills only what it can
// prove, so a line whose description ends in a code that matches no asset, or matches two, stays NULL
// for good. Every report that reads depreciation then walks past it in silence: the accumulated figure
// is short by a charge somebody made, and nothing on any screen says so.
//
// The reader below is plain SQL on both engines, and the candidate matching is done here rather than in
// the query: Postgres has the report function for this, SQLite does not, and two implementations of
// "which asset does this description name" would drift apart the first time one of them changed.
export async function orphanDepreciationLines(db, companyId) {
  await setTenant(db, companyId);
  const rows = await db.prepare(`SELECT l.id AS line_id, l.entry_id, l.account_code, l.debit_cents, l.credit_cents,
      l.description, e.entry_date, e.entry_no, e.period, e.memo
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE l.fixed_asset_id IS NULL
      AND e.source = 'depreciation'
      AND e.status = 'posted'
      AND l.description LIKE '%— %'
      -- One row per charge, not two: a charge is the debit line, and the credit line beside it is the
      -- same charge seen from the accumulated account.
      AND l.debit_cents > 0
      AND NOT EXISTS (SELECT 1 FROM depreciation_line_answers x JOIN journal_lines l2 ON l2.id = x.line_id
                       WHERE l2.entry_id = e.id AND x.company_id = ?)
    ORDER BY e.entry_date, l.id`).all(companyId);
  if (!rows.length) return [];
  const assets = await db.prepare('SELECT id, code, name_ar, name_en, acquired_on FROM fixed_assets ORDER BY code').all();
  const out = [];
  for (const row of rows) {
    const description = String(row.description || '');
    // The marker is the code at the end of the description, the same rule the backfill uses and the
    // same rule the reader falls back to. A charge can only belong to an asset that already existed.
    const candidates = assets.filter((a) => description.endsWith(`— ${a.code}`)
      && String(a.acquired_on || '0000-01-01').slice(0, 10) <= String(row.entry_date || ''));
    const code = description.includes('— ') ? description.slice(description.lastIndexOf('— ') + 2).trim() : '';
    out.push({
      line_id: Number(row.line_id),
      entry_id: Number(row.entry_id),
      entry_no: row.entry_no,
      entry_date: String(row.entry_date || '').slice(0, 10),
      period: row.period,
      code,
      amount_cents: Number(row.debit_cents) || Number(row.credit_cents) || 0,
      description,
      candidates: candidates.map((a) => ({ id: Number(a.id), code: a.code, name_ar: a.name_ar, name_en: a.name_en })),
    });
  }
  return out;
}

// Linking is the answer the accountant gives: this charge belongs to this asset. It writes the same
// column the backfill writes, so the reader stops guessing from the description, and it says so in the
// audit log - a posted line's amount does not change, but what it is attached to does.
export async function linkDepreciationLine(db, companyId, lineId, assetId, actor = 'owner') {
  await setTenant(db, companyId);
  const line = await db.prepare(`SELECT l.id, l.fixed_asset_id, l.account_code FROM v_journal_lines l
    WHERE l.id = ?`).get(Number(lineId));
  if (!line) throw fail('line_missing', 'السطر غير موجود', 'Line not found');
  const asset = await db.prepare('SELECT id, code FROM fixed_assets WHERE id = ?').get(Number(assetId));
  if (!asset) throw fail('asset_missing', 'الأصل غير موجود', 'Asset not found');
  if (line.fixed_asset_id != null) {
    throw fail('line_already_linked', 'السطر مربوط بأصل بالفعل', 'That line already names an asset');
  }
  const answered = await db.prepare('SELECT kind FROM depreciation_line_answers WHERE company_id = ? AND line_id = ?')
    .get(companyId, Number(lineId));
  if (answered) throw fail('already_answered', 'السطر ده اتجاوب عليه قبل كده', 'That line already has an answer');
  // A posted journal line cannot be edited - the ledger trigger refuses it - so the answer is a row of
  // its own, and the accumulated figure reads it.
  await db.prepare(`INSERT INTO depreciation_line_answers (company_id, line_id, kind, asset_id, reason, answered_by, answered_at)
                    VALUES (?, ?, 'link', ?, NULL, ?, ?)`)
    .run(companyId, Number(lineId), Number(assetId), actor, await nowIso());
  await audit(db, companyId, 'journal_line', lineId, 'link_asset', actor,
    { asset_id: Number(assetId), asset_code: asset.code });
  return { line_id: Number(lineId), asset_id: Number(assetId) };
}

// Excluding says the line belongs to no asset in the register - the asset was deleted, or the line came
// from somewhere the register never knew. The reason is required: "excluded" with no reason is the same
// silence in a different place, and the row is what stops the line coming back every month.
export async function excludeDepreciationLine(db, companyId, lineId, reason, actor = 'owner') {
  await setTenant(db, companyId);
  const why = String(reason || '').trim();
  if (why.length < 3) {
    throw fail('reason_required', 'اكتب سبب الاستبعاد', 'Say why the line is being excluded');
  }
  const line = await db.prepare('SELECT id, fixed_asset_id FROM v_journal_lines WHERE id = ?').get(Number(lineId));
  if (!line) throw fail('line_missing', 'السطر غير موجود', 'Line not found');
  if (line.fixed_asset_id != null) {
    throw fail('line_already_linked', 'السطر مربوط بأصل، فمش محتاج استبعاد', 'That line already names an asset');
  }
  const ts = await nowIso();
  const exists = await db.prepare('SELECT kind FROM depreciation_line_answers WHERE company_id = ? AND line_id = ?')
    .get(companyId, Number(lineId));
  if (exists) throw fail('already_answered', 'السطر ده اتجاوب عليه قبل كده', 'That line already has an answer');
  await db.prepare(`INSERT INTO depreciation_line_answers (company_id, line_id, kind, asset_id, reason, answered_by, answered_at)
                    VALUES (?, ?, 'exclude', NULL, ?, ?, ?)`)
    .run(companyId, Number(lineId), why.slice(0, 500), actor, ts);
  await audit(db, companyId, 'journal_line', lineId, 'exclude', actor, { reason: why.slice(0, 500) });
  return { line_id: Number(lineId), excluded: true };
}
