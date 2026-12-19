// One import path for every list in the product: a template per entity, a preview that checks
// every row before anything is written, and an all-or-nothing write. Manual entry stays where it
// was; this sits beside it.
//
// A preview and a commit run the same code: the preview does it inside a transaction that is
// always rolled back, so what the preview says is exactly what the write would do.
import { tx, setTenant } from './db.js';
import { writeXlsx, readXlsx, sheetNames } from './xlsx.js';
import * as L from './ledger.js';
import { ACCOUNTS } from './accounts.js';
import { DomainError } from './ledger.js';

const T = (ar, en) => ({ ar, en });
const blank = (v) => String(v == null ? '' : v).trim();
const num = (v) => {
  const s = blank(v).replace(/,/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

class Rollback extends Error {}

const TYPE_BY_NAME = {
  'أصول': 'asset', 'asset': 'asset',
  'التزامات': 'liability', 'liability': 'liability',
  'حقوق ملكية': 'equity', 'equity': 'equity',
  'إيرادات': 'revenue', 'revenue': 'revenue',
  'مصروفات': 'expense', 'expense': 'expense',
};
const SIDE_BY_NAME = { 'مدين': 'debit', 'debit': 'debit', 'دائن': 'credit', 'credit': 'credit' };
const KIND_BY_NAME = { 'عميل': 'customer', 'customer': 'customer', 'مورد': 'supplier', 'supplier': 'supplier' };

// A customer's or supplier's own account: its code, under the control account the sheet names.
// The control account stays a control account; this only adds the row under it.
async function upsertPartnerAccount(db, companyId, rec) {
  const control = rec.account_code
    ? await db.prepare('SELECT code, type, normal_side FROM accounts WHERE company_id = ? AND code = ?').get(companyId, rec.account_code)
    : null;
  const parent = control ? control.code : null;
  const existing = await db.prepare('SELECT code FROM accounts WHERE company_id = ? AND code = ?').get(companyId, rec.code);
  if (existing) {
    await db.prepare('UPDATE accounts SET name_ar = ?, name_en = ? WHERE company_id = ? AND code = ?')
      .run(rec.name_ar, rec.name_en || rec.name_ar, companyId, rec.code);
    return;
  }
  const side = control ? control.normal_side : (rec.kind === 'supplier' ? 'credit' : 'debit');
  const type = control ? control.type : (rec.kind === 'supplier' ? 'liability' : 'asset');
  await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, postable, normal_side, parent_code)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)`)
    .run(companyId, rec.code, rec.name_ar, rec.name_en || rec.name_ar, type, side, parent);
}

export const ENTITIES = {
  accounts: {
    route: '/accounts',
    title: T('دليل الحسابات', 'Chart of accounts'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, name_ar, name_en, type, parent_code, normal_side
        FROM accounts WHERE company_id = ? ORDER BY code`).all(companyId)),
    columns: [
      { key: 'code', ar: 'الكود', en: 'Code', required: true },
      { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
      { key: 'type', ar: 'النوع (أصول/التزامات/حقوق ملكية/إيرادات/مصروفات)', en: 'Type (asset/liability/equity/revenue/expense)', required: true },
      { key: 'parent_code', ar: 'كود الحساب الأب', en: 'Parent code' },
      { key: 'normal_side', ar: 'طبيعة الرصيد (مدين/دائن)', en: 'Normal side (debit/credit)' },
    ],
    record: (r) => ({
      code: blank(r.code), name_ar: blank(r.name_ar), name_en: blank(r.name_en),
      type: TYPE_BY_NAME[blank(r.type).toLowerCase()] || TYPE_BY_NAME[blank(r.type)] || blank(r.type),
      parent_code: blank(r.parent_code), normal_side: SIDE_BY_NAME[blank(r.normal_side).toLowerCase()] || SIDE_BY_NAME[blank(r.normal_side)] || '',
    }),
    insert: (db, companyId, rec, actor) => L.createAccount(db, companyId, rec, actor),
    update: async (db, companyId, rec) => {
      await db.prepare('UPDATE accounts SET name_ar = ?, name_en = ? WHERE company_id = ? AND code = ?')
        .run(rec.name_ar, rec.name_en || rec.name_ar, companyId, rec.code);
    },
  },
  partners: {
    route: '/partners',
    title: T('العملاء والموردون', 'Customers and suppliers'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, kind, name_ar, name_en, account_code,
          opening_cents, rin, phone FROM partners WHERE company_id = ? ORDER BY kind, code, name_ar`).all(companyId)),
    // A partner can be brought in without a code (hand lists), so the fallback identity is the
    // name within its kind. With a code, the code wins and the import updates instead of adding.
    columns: [
      { key: 'code', ar: 'الكود', en: 'Code' },
      { key: 'kind', ar: 'النوع (عميل/مورد)', en: 'Kind (customer/supplier)' },
      { key: 'name_ar', ar: 'الاسم', en: 'Name', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
      { key: 'account_code', ar: 'الحساب الرقابي', en: 'Control account' },
      { key: 'opening', ar: 'رصيد أول المدة', en: 'Opening balance' },
      { key: 'rin', ar: 'الرقم الضريبي', en: 'Tax registration number' },
      { key: 'phone', ar: 'تليفون', en: 'Phone' },
    ],
    record: (r, opts = {}) => ({
      code: blank(r.code),
      kind: KIND_BY_NAME[blank(r.kind).toLowerCase()] || KIND_BY_NAME[blank(r.kind)] || opts.kind || 'customer',
      name_ar: blank(r.name_ar), name_en: blank(r.name_en),
      account_code: (blank(r.account_code).match(/^\d{1,10}/) || [''])[0],
      opening: num(r.opening), rin: blank(r.rin), phone: blank(r.phone),
    }),
    find: async (db, companyId, rec) => (rec.code
      ? db.prepare('SELECT id FROM partners WHERE company_id = ? AND code = ?').get(companyId, rec.code)
      : db.prepare('SELECT id FROM partners WHERE company_id = ? AND name_ar = ? AND kind = ?').get(companyId, rec.name_ar, rec.kind)),
    insert: async (db, companyId, rec, actor) => {
      const id = await L.createPartner(db, companyId, rec, actor);
      // The phone and the partner's own code/opening balance ride on the same row, in the same
      // transaction: the ledger's createPartner carries the party, this carries its sheet data.
      await db.prepare('UPDATE partners SET phone = ?, code = ?, account_code = ?, opening_cents = ? WHERE company_id = ? AND id = ?')
        .run(rec.phone, rec.code || null, rec.account_code || null, Math.round((rec.opening || 0) * 100), companyId, id);
      // A partner with a code has a sub-account under its control account, and the code is the
      // account's code. No journal entry is posted: the opening balance is stored on the party.
      if (rec.code) await upsertPartnerAccount(db, companyId, rec);
      return id;
    },
    update: async (db, companyId, rec) => {
      await db.prepare(`UPDATE partners SET name_en = ?, rin = ?, phone = ?, account_code = ?, opening_cents = ?
         WHERE company_id = ? AND (code = ? OR (code IS NULL AND name_ar = ? AND kind = ?))`)
        .run(rec.name_en || rec.name_ar, rec.rin, rec.phone, rec.account_code || null,
          Math.round((rec.opening || 0) * 100), companyId, rec.code || null, rec.name_ar, rec.kind);
      if (rec.code) await upsertPartnerAccount(db, companyId, rec);
    },
  },
  items: {
    route: '/items',
    title: T('الأصناف', 'Items'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, name_ar, name_en, unit, unit_price_cents, unit_cost_cents, tax_code
        FROM v_items ORDER BY code`).all()),
    columns: [
      { key: 'code', ar: 'الكود', en: 'Code', required: true },
      { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
      { key: 'unit', ar: 'الوحدة', en: 'Unit' },
      { key: 'price', ar: 'سعر البيع', en: 'Sale price' },
      { key: 'cost', ar: 'التكلفة', en: 'Cost' },
      { key: 'tax_code', ar: 'كود الضريبة', en: 'Tax code' },
    ],
    record: (r) => ({
      code: blank(r.code), name_ar: blank(r.name_ar), name_en: blank(r.name_en), unit: blank(r.unit) || 'EA',
      price: num(r.price), cost: num(r.cost), tax_code: blank(r.tax_code) || 'VAT14',
    }),
    insert: async (db, companyId, rec, actor) => {
      const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? AND code = ?').get(companyId, rec.tax_code);
      if (!tax) throw new DomainError('bad_tax', `كود الضريبة غير موجود: ${rec.tax_code}`, `Unknown tax code: ${rec.tax_code}`);
      return L.createItem(db, companyId, {
        code: rec.code, name_ar: rec.name_ar, name_en: rec.name_en, unit: rec.unit,
        tax_code: rec.tax_code, unit_price_cents: Math.round((rec.price || 0) * 100),
        unit_cost_cents: Math.round((rec.cost || 0) * 100), account_code: ACCOUNTS.sales, track_stock: true,
      }, actor);
    },
    update: async (db, companyId, rec) => {
      await db.prepare('UPDATE items SET name_ar = ?, name_en = ?, unit = ?, unit_price_cents = ?, unit_cost_cents = ? WHERE company_id = ? AND code = ?')
        .run(rec.name_ar, rec.name_en || rec.name_ar, rec.unit, Math.round((rec.price || 0) * 100), Math.round((rec.cost || 0) * 100), companyId, rec.code);
    },
  },
  employees: {
    route: '/people',
    title: T('الموظفون', 'Employees'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, name_ar, name_en, gross_cents, hired_on
        FROM employees WHERE company_id = ? ORDER BY code`).all(companyId)),
    columns: [
      { key: 'code', ar: 'الكود', en: 'Code', required: true },
      { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
      { key: 'gross', ar: 'الراتب الإجمالي', en: 'Gross salary' },
      { key: 'hired_on', ar: 'تاريخ التعيين', en: 'Hired on' },
    ],
    record: (r) => ({ code: blank(r.code), name_ar: blank(r.name_ar), name_en: blank(r.name_en), gross: num(r.gross), hired_on: blank(r.hired_on) }),
    insert: async (db, companyId, rec) => {
      const now = new Date().toISOString();
      await db.prepare(`INSERT INTO employees (company_id, code, name_ar, name_en, hired_on, gross_cents, insured, active, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)`)
        .run(companyId, rec.code, rec.name_ar, rec.name_en || rec.name_ar, rec.hired_on || null, Math.round((rec.gross || 0) * 100), now);
    },
    update: async (db, companyId, rec) => {
      await db.prepare('UPDATE employees SET name_ar = ?, name_en = ?, gross_cents = ?, hired_on = ? WHERE company_id = ? AND code = ?')
        .run(rec.name_ar, rec.name_en || rec.name_ar, Math.round((rec.gross || 0) * 100), rec.hired_on || null, companyId, rec.code);
    },
  },
  'cost-centers': {
    route: '/cost-centers',
    title: T('مراكز التكلفة', 'Cost centres'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, name_ar, name_en FROM cost_centers WHERE company_id = ? ORDER BY code`).all(companyId)),
    columns: [
      { key: 'code', ar: 'الكود', en: 'Code', required: true },
      { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
    ],
    record: (r) => ({ code: blank(r.code), name_ar: blank(r.name_ar), name_en: blank(r.name_en) }),
    insert: async (db, companyId, rec) => {
      await db.prepare('INSERT INTO cost_centers (company_id, code, name_ar, name_en, active, created_at) VALUES (?, ?, ?, ?, TRUE, ?)')
        .run(companyId, rec.code, rec.name_ar, rec.name_en || rec.name_ar, new Date().toISOString());
    },
    update: async (db, companyId, rec) => {
      await db.prepare('UPDATE cost_centers SET name_ar = ?, name_en = ? WHERE company_id = ? AND code = ?')
        .run(rec.name_ar, rec.name_en || rec.name_ar, companyId, rec.code);
    },
  },
};

// The template: the header row in both languages, and one example row so the shape is obvious.
export function template(entity, lang = 'ar') {
  const e = ENTITIES[entity];
  const header = e.columns.map((c) => `${c.ar} / ${c.en}`);
  const example = e.columns.map((c) => (c.key === 'type' ? 'أصول' : c.key === 'kind' ? 'عميل' : c.key === 'unit' ? 'EA' : ''));
  return writeXlsx([header, example], { sheet: lang === 'ar' ? 'بيانات' : 'Data' });
}

// The header row is not always the first row: a workbook written by hand often opens with a
// title and a blank line. The row that names the most of this entity's columns is the header.
function findHeader(rows, columns) {
  let best = { score: -1, index: 0 };
  for (let i = 0; i < Math.min(rows.length, 20); i += 1) {
    const cells = (rows[i] || []).map((h) => blank(h));
    let score = 0;
    for (const c of columns) {
      if (cells.some((h) => h.includes(c.ar) || h.toLowerCase().includes(String(c.en).toLowerCase()))) score += 1;
    }
    if (score > best.score) best = { score, index: i };
  }
  return best;
}

function indexFor(header, columns) {
  const index = {};
  for (const c of columns) {
    const i = header.findIndex((h) => h.includes(c.ar) || h.toLowerCase().includes(String(c.en).toLowerCase()));
    if (i >= 0) index[c.key] = i;
  }
  return index;
}

function rowsFromBuffer(entity, buffer, { sheet, hint } = {}) {
  const e = ENTITIES[entity];
  let sheetName = null;
  let rows;
  if (sheet != null) {
    rows = readXlsx(buffer, { sheet });
    sheetName = typeof sheet === 'string' ? sheet : null;
  } else {
    // Several sheets: the one that names the most of this page's columns is the one meant.
    const all = sheetNames(buffer);
    let best = null;
    for (const s of all) {
      let candidate;
      try { candidate = readXlsx(buffer, { sheet: s.name }); } catch { continue; }
      const h = findHeader(candidate, e.columns);
      // A workbook that holds both customers and suppliers names the sheets; a sheet whose name
      // carries the hint wins a tie, because both sheets have the same columns.
      const hinted = hint && s.name.includes(hint) ? 0.5 : 0;
      const score = h.score + hinted;
      if (!best || score > best.score) best = { rows: candidate, header: h, name: s.name, score };
    }
    if (!best) rows = readXlsx(buffer);
    else { rows = best.rows; sheetName = best.name; }
  }
  if (!rows.length) return { header: [], rows: [], sheetName };
  const chosen = findHeader(rows, e.columns);
  const header = (rows[chosen.index] || []).map((h) => blank(h));
  const index = indexFor(header, e.columns);
  const data = [];
  for (let r = chosen.index + 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((v) => blank(v) === '')) continue;
    const values = {};
    for (const c of e.columns) values[c.key] = index[c.key] == null ? '' : row[index[c.key]];
    data.push({ line: r + 1, values });
  }
  return { header, rows: data, sheetName, missing: e.columns.filter((c) => c.required && index[c.key] == null) };
}

async function run(db, companyId, entity, buffer, { mode = 'skip', actor = 'owner', dryRun = false, kind, sheet } = {}) {
  const e = ENTITIES[entity];
  await setTenant(db, companyId);
  const parsed = rowsFromBuffer(entity, buffer, { sheet, hint: kind === 'supplier' ? 'مورد' : kind === 'customer' ? 'عملاء' : null });
  const opts = { kind };
  const results = [];
  if (parsed.missing && parsed.missing.length) {
    return { rows: [], summary: { total: 0, ok: 0, errors: 1, duplicates: 0 }, sheet: parsed.sheetName, missingColumns: parsed.missing.map((c) => c.ar) };
  }
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  try {
    await tx(db, async () => {
      for (const row of parsed.rows) {
        const rec = e.record(row.values, opts);
        // A sheet written by hand closes with an "الإجمالي" line. It is the sheet's own total,
        // not a record, so it is named in the preview and never written.
        if (/^ال(إجمالي|اجمالي)$/.test(blank(row.values.name_ar || row.values.name))) {
          results.push({ line: row.line, values: row.values, action: 'total', errors: [] });
          continue;
        }
        const errors = [];
        for (const c of e.columns) {
          if (c.required && blank(row.values[c.key]) === '') errors.push({ column: c.ar, message: 'مطلوب' });
        }
        const exists = !errors.length
          ? (e.find
            ? await e.find(db, companyId, rec)
            : await db.prepare(`SELECT id FROM ${entity === 'cost-centers' ? 'cost_centers' : entity} WHERE company_id = ? AND ${e.unique} = ?`).get(companyId, rec[e.unique]))
          : null;
        if (!errors.length && entity === 'partners' && rec.code && rec.account_code) {
          const control = await db.prepare('SELECT code FROM accounts WHERE company_id = ? AND code = ?').get(companyId, rec.account_code);
          if (!control) errors.push({ column: 'الحساب الرقابي', message: `الحساب الرقابي مش موجود في الشجرة: ${rec.account_code}` });
        }
        let action = 'insert';
        if (exists) action = mode === 'update' ? 'update' : 'skip';
        if (!errors.length) {
          try {
            if (action === 'insert') { await e.insert(db, companyId, rec, actor); inserted += 1; }
            else if (action === 'update') { await e.update(db, companyId, rec); updated += 1; }
            else skipped += 1;
          } catch (err) {
            if (!(err instanceof DomainError)) throw err;
            errors.push({ column: '', message: err.ar || err.message });
          }
        }
        results.push({ line: row.line, values: row.values, action: errors.length ? 'error' : action, errors });
      }
      if (!dryRun && !results.some((r) => r.errors.length) && results.length) {
        // The audit row lands in the same transaction as the rows it describes, so the log can
        // never claim an import that was rolled back.
        await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
            VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(companyId, 'import', entity, 'import', actor || 'system', new Date().toISOString(),
            JSON.stringify({ inserted, updated, skipped, rows: results.length }));
      }
      // A preview never keeps what it wrote, and a run with any error keeps nothing either.
      if (dryRun || results.some((r) => r.errors.length)) throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
    // The transaction is gone, so the counters it incremented describe rows that no longer
    // exist. A rolled-back run reports what is in the books: nothing.
    inserted = 0; updated = 0; skipped = 0;
  }
  return {
    rows: results,
    sheet: parsed.sheetName,
    columns: e.columns.map((c) => ({ key: c.key, label: c.ar })),
    summary: {
      total: results.length,
      ok: results.filter((r) => !r.errors.length).length,
      errors: results.filter((r) => r.errors.length).length,
      duplicates: results.filter((r) => r.action === 'skip' || r.action === 'update').length,
      totals: results.filter((r) => r.action === 'total').length,
      inserted: dryRun ? 0 : inserted,
      updated: dryRun ? 0 : updated,
      skipped: dryRun ? 0 : skipped,
    },
  };
}

// What a page holds now, as the same rows its template accepts, so a download can be edited and
// uploaded again without hand-formatting.
export async function exportRows(db, companyId, entity) {
  const e = ENTITIES[entity];
  await setTenant(db, companyId);
  const rows = await e.export(db, companyId);
  const header = e.columns.map((c) => `${c.ar} / ${c.en}`);
  const body = rows.map((r) => e.columns.map((c) => {
    if (c.key === 'opening') return r.opening_cents ? (r.opening_cents / 100) : '';
    if (c.key === 'price') return r.unit_price_cents ? (r.unit_price_cents / 100) : '';
    if (c.key === 'cost') return r.unit_cost_cents ? (r.unit_cost_cents / 100) : '';
    if (c.key === 'gross') return r.gross_cents ? (r.gross_cents / 100) : '';
    const v = r[c.key];
    return v == null ? '' : v;
  }));
  return [header, ...body];
}

export const previewImport = (db, companyId, entity, buffer, opts = {}) => run(db, companyId, entity, buffer, { ...opts, dryRun: true });
export const commitImport = (db, companyId, entity, buffer, opts = {}) => run(db, companyId, entity, buffer, { ...opts, dryRun: false });
