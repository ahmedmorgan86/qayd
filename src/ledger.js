// The accounting core: numbering, posting, documents, VAT, reports.
// Every function takes companyId explicitly; the tenant is set on the connection
// before each call, and the database enforces the rest.

import { todayIsoCairo } from './i18n.js';
import { randomUUID } from 'node:crypto';
import { setTenant, tx, flag, boolFlag, isTrue, withSeparateConnection } from './db.js';
import { mulDiv, roundHalfUp } from './money.js';

// One wording for the unbalanced refusal, in three pieces so the form can build the same sentence
// in the browser before the server ever sees it. The server and the screen must not disagree about
// what is wrong, and the only way to guarantee that is to write it once.
export const unbalancedParts = (lang) => (lang === 'en'
  ? { pre: 'Entry is not balanced: debit ', mid: ' vs credit ', post: '' }
  : { pre: 'القيد غير متوازن: مدين ', mid: ' ودائن ', post: '' });

export const unbalancedText = (lang, debitCents, creditCents) => {
  const p = unbalancedParts(lang);
  const f = (cents) => (Number(cents) / 100).toFixed(2);
  return p.pre + f(debitCents) + p.mid + f(creditCents) + p.post;
};

export class DomainError extends Error {
  constructor(code, ar, en, status = 400) {
    super(code);
    this.code = code;
    this.ar = ar;
    this.en = en;
    this.status = status;
  }
  messageFor(lang) {
    return lang === 'en' ? this.en : this.ar;
  }
}

import { ACCOUNTS } from './accounts.js';
import { balanceUnitCost, syncItemCost } from './stock-cost.js';
import { LIVE_SQL, isLiveDocument } from './document-status.js';

export async function nowIso() {
  return new Date().toISOString();
}

export async function periodOf(dateStr) {
  return String(dateStr).slice(0, 7);
}

export async function audit(db, companyId, entity, entityId, action, actor, details) {
  await db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
              VALUES (?, ?, ?, ?, ?, ?, ?)`)
    // Ids go in as strings, here, once. node:sqlite binds a JS number as a double, so a TEXT column
    // kept "3.0" while Postgres kept "3", and the audit screen printed the demo as "#3.0".
    .run(companyId, entity, String(entityId), action, String(actor == null || actor === '' ? 'system' : actor), await nowIso(),
         details ? JSON.stringify(details) : null);
}

// ---------- companies ----------

export async function listCompanies(db) {
  return await db.prepare('SELECT * FROM companies ORDER BY id').all();
}

export async function getCompany(db, companyId) {
  return await db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
}

export async function updateCompany(db, companyId, patch) {
  const c = await getCompany(db, companyId);
  if (!c) throw new DomainError('company_missing', 'الشركة غير موجودة', 'Company not found', 404);
  // The company's own details go on every document it prints, and the registration number is what
  // the authority matches it by: a blank name or a malformed number is refused here rather than
  // discovered on a tax invoice.
  const nameAr = String(patch.name_ar ?? c.name_ar ?? '').trim();
  if (!nameAr) throw new DomainError('bad_name', 'اسم الشركة بالعربية مطلوب', 'The company name in Arabic is required');
  const rin = String(patch.rin ?? c.rin ?? '').trim();
  if (rin && !/^\d{9}$/.test(rin)) {
    throw new DomainError('bad_rin', 'رقم التسجيل الضريبي لازم يكون 9 أرقام', 'The tax registration number is nine digits');
  }
  // What the authority's invoice structure requires of the issuer, and what therefore cannot be
  // blank on a document that is printed or submitted: the activity code, the branch, and the
  // address (governorate, city, street, building). The postal code is optional there, so it stays
  // optional here. Source: docs/eta/invoice-v1.0-structure.md, issuer fields.
  const digits = (v) => /^\d+$/.test(v);
  const need = (v, code, ar, en) => { if (!v) throw new DomainError(code, ar, en); };
  const activity = String(patch.activity_code ?? c.activity_code ?? '').trim();
  need(activity, 'activity_code_missing', 'كود النشاط مطلوب', 'The activity code is required');
  if (!digits(activity)) throw new DomainError('bad_activity_code', 'كود النشاط أرقام فقط', 'The activity code is digits only');
  const branch = String(patch.branch_id ?? c.branch_id ?? '').trim();
  need(branch, 'branch_missing', 'كود الفرع مطلوب', 'The branch id is required');
  if (!digits(branch)) throw new DomainError('bad_branch_id', 'كود الفرع أرقام فقط', 'The branch id is digits only');
  const address = {
    governate: ['address_governate', 'المحافظة مطلوبة', 'The governorate is required'],
    region_city: ['address_city', 'المدينة مطلوبة', 'The city is required'],
    street: ['address_street', 'الشارع مطلوب', 'The street is required'],
    building_number: ['address_building', 'رقم المبنى مطلوب', 'The building number is required'],
  };
  for (const [key, [code, ar, en]] of Object.entries(address)) {
    need(String(patch[key] ?? c[key] ?? '').trim(), code, ar, en);
  }
  const postal = String(patch.postal_code ?? c.postal_code ?? '').trim();
  if (postal && !digits(postal)) throw new DomainError('bad_postal', 'الرمز البريدي أرقام فقط', 'The postal code is digits only');
  const phone = String(patch.phone ?? c.phone ?? '').trim();
  if (phone && !/^[+\d][\d\s-]{4,}$/.test(phone)) throw new DomainError('bad_phone', 'رقم الهاتف غير صحيح', 'That phone number is not valid');
  await db.prepare(`UPDATE companies SET name_ar=?, name_en=?, rin=?, activity_code=?, branch_id=?,
              governate=?, region_city=?, street=?, building_number=?, postal_code=?, phone=? WHERE id=?`)
    .run(patch.name_ar ?? c.name_ar, patch.name_en ?? c.name_en, patch.rin ?? c.rin,
         patch.activity_code ?? c.activity_code, patch.branch_id ?? c.branch_id,
         patch.governate ?? c.governate, patch.region_city ?? c.region_city,
         patch.street ?? c.street, patch.building_number ?? c.building_number,
         patch.postal_code ?? c.postal_code, patch.phone ?? c.phone, companyId);
  return await getCompany(db, companyId);
}

export async function getSetting(db, companyId, key, fallback = '') {
  await setTenant(db, companyId);
  // The company is in the predicate, not only in the setting. v_company_settings is a
  // security_invoker view, so under the application's role the tenant policy already filters it -
  // but a connection that bypasses the policy (the owner's, which a script or a hand-run job uses)
  // sees every company's rows, and `WHERE key = ?` then answered with whichever company happened to
  // come back first. Measured on production: getSetting(db, 11, 'plan') answered `starter` while
  // company 11 had no plan row at all - the rows belonged to companies 22 and 32.
  const row = await db.prepare('SELECT value FROM v_company_settings WHERE company_id = ? AND key = ?').get(companyId, key);
  return row ? row.value : fallback;
}

export async function setSetting(db, companyId, key, value) {
  await setTenant(db, companyId);
  await db.prepare(`INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?)
              ON CONFLICT (company_id, key) DO UPDATE SET value = excluded.value`)
    .run(companyId, key, value == null ? '' : String(value));
}

// ---------- masters ----------

export async function listAccounts(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_accounts ORDER BY code').all();
}

export async function listTaxCodes(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_tax_codes ORDER BY rate_bp DESC, code').all();
}

export async function listPartners(db, companyId, kind) {
  await setTenant(db, companyId);
  const rows = await db.prepare('SELECT * FROM v_partners ORDER BY name_ar').all();
  return kind ? rows.filter((p) => p.kind === kind) : rows;
}

export async function listItems(db, companyId) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_items ORDER BY code').all();
}

export async function createAccount(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const code = String(input.code || '').trim();
  const nameAr = String(input.name_ar || '').trim();
  const nameEn = String(input.name_en || '').trim() || nameAr;
  const type = String(input.type || '');
  // A control account is digits; a sub-account of a customer or supplier is that code plus a
  // dash and its own number (110301-001), which is how the workbook writes them.
  if (!/^\d{1,10}(-\d{1,4})?$/.test(code)) throw new DomainError('bad_code', 'كود الحساب أرقام من خانة إلى 10 خانات، والحساب الفرعي بشرطة بعده', 'Account code is 1 to 10 digits, and a sub-account adds a dash and its number');
  if (!nameAr) throw new DomainError('bad_name', 'اسم الحساب مطلوب', 'Account name is required');
  if (!['asset', 'liability', 'equity', 'revenue', 'expense'].includes(type)) {
    throw new DomainError('bad_type', 'نوع الحساب غير صحيح', 'Invalid account type');
  }
  if (await db.prepare('SELECT 1 FROM v_accounts WHERE code = ?').get(code)) {
    throw new DomainError('dup_code', 'كود الحساب مستخدم بالفعل', 'Account code already exists', 409);
  }
  const parentCode = String(input.parent_code || '').trim();
  if (parentCode) {
    const parent = await db.prepare('SELECT postable FROM v_accounts WHERE code = ?').get(parentCode);
    // A partner's sub-account (110301-001) hangs under the control account it belongs to, and a
    // control account can itself be posted to. Any other new account still needs a header parent.
    const isSubAccount = code.includes('-');
    if (!parent || (isTrue(parent.postable) && !isSubAccount)) {
      throw new DomainError('bad_parent', 'اختر حسابًا أب تجميعيًا موجودًا', 'Choose an existing header account as the parent');
    }
  }
  const postable = input.postable !== '0' && input.postable !== false;
  const normalSide = input.normal_side || (['asset', 'expense'].includes(type) ? 'debit' : 'credit');
  if (!['debit', 'credit'].includes(normalSide)) throw new DomainError('bad_side', 'طبيعة الرصيد غير صحيحة', 'Invalid normal balance side');
  const info = await db.prepare(`INSERT INTO accounts (company_id, code, name_ar, name_en, type, parent_code, postable, normal_side)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, code, nameAr, nameEn, type, parentCode || null, flag(db, postable), normalSide);
  await audit(db, companyId, 'account', code, 'create', actor, { code, nameAr, type });
  return Number(info.lastInsertRowid);
}

// Fixing a customer's tax identity after the fact. An invoice cannot be submitted while
// the buyer's registration number is empty, and the person standing on that invoice is the
// one who knows the number, so the correction happens there rather than on another screen.
export async function fixPartnerIdentity(db, companyId, partnerId, patch) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT * FROM partners WHERE id = ? AND company_id = ?').get(partnerId, companyId);
  if (!row) throw new DomainError('partner_missing', 'العميل غير موجود', 'Customer not found', 404);
  const rin = String(patch.rin == null ? row.rin || '' : patch.rin).trim();
  if (rin && !/^\d{9}$/.test(rin)) {
    throw new DomainError('bad_rin', 'الرقم الضريبي لازم يكون 9 أرقام', 'Tax registration number must be 9 digits');
  }
  const keep = (v, old) => (v == null || String(v).trim() === '' ? old : String(v).trim());
  await db.prepare(`UPDATE partners SET rin = ?, governate = ?, region_city = ?, street = ?, building_number = ?
                     WHERE id = ? AND company_id = ?`)
    .run(rin, keep(patch.governate, row.governate), keep(patch.region_city, row.region_city),
         keep(patch.street, row.street), keep(patch.building_number, row.building_number), partnerId, companyId);
  return rin;
}

export async function createPartner(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const kind = input.kind === 'supplier' ? 'supplier' : 'customer';
  const nameAr = withinLimit(String(input.name_ar || '').trim(), LIMITS.name, 'اسم الطرف', 'The partner name');
  withinLimit(String(input.name_en || '').trim(), LIMITS.name, 'اسم الطرف بالإنجليزي', 'The partner name in English');
  withinLimit(String(input.street || '').trim(), LIMITS.address, 'العنوان', 'The address');
  if (!nameAr) throw new DomainError('bad_name', 'اسم الطرف مطلوب', 'Partner name is required');
  const rin = String(input.rin || '').trim();
  if (rin && !/^\d{9}$/.test(rin)) throw new DomainError('bad_rin', 'رقم التسجيل الضريبي لازم يكون 9 أرقام', 'Tax registration number must be 9 digits');
  const info = await db.prepare(`INSERT INTO partners (company_id, kind, name_ar, name_en, rin, activity_code, governate, region_city, street, building_number)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, kind, nameAr, String(input.name_en || '').trim() || nameAr, rin || null,
         String(input.activity_code || '').trim() || null, input.governate || null, input.region_city || null,
         input.street || null, input.building_number || null);
  await audit(db, companyId, 'partner', nameAr, 'create', actor, { kind });
  return Number(info.lastInsertRowid);
}

// Every field a person types has a ceiling. A 5,000-character item name was accepted and the page
// answered 200: the row renders wrong, the export breaks, and nobody can read it. The ceilings are
// per field, because a company name and a note are not the same kind of thing, and the refusal names
// the limit so the person can cut it to fit rather than guess.
const LIMITS = { name: 120, code: 40, line: 200, memo: 300, notes: 1000, address: 200 };

function withinLimit(value, max, ar, en) {
  const text = String(value == null ? '' : value);
  if (text.length > max) {
    throw new DomainError('too_long',
      `${ar} أطول من الحد: ${max} حرف`, `${en} is longer than the limit: ${max} characters`, 422);
  }
  return text;
}

export async function createItem(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const code = withinLimit(String(input.code || '').trim(), LIMITS.code, 'كود الصنف', 'The item code');
  const nameAr = withinLimit(String(input.name_ar || '').trim(), LIMITS.name, 'اسم الصنف', 'The item name');
  withinLimit(String(input.name_en || '').trim(), LIMITS.name, 'اسم الصنف بالإنجليزي', 'The item name in English');
  if (!code) throw new DomainError('bad_code', 'كود الصنف مطلوب', 'Item code is required');
  if (!nameAr) throw new DomainError('bad_name', 'اسم الصنف مطلوب', 'Item name is required');
  const tax = await db.prepare('SELECT * FROM v_tax_codes WHERE code = ?').get(input.tax_code || 'VAT14');
  if (!tax) throw new DomainError('bad_tax', 'فئة الضريبة غير موجودة', 'Tax code not found');
  const info = await db.prepare(`INSERT INTO items (company_id, code, egs_code, item_type, name_ar, name_en, unit, tax_code_id, account_code, unit_price_cents, unit_cost_cents, track_stock)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(companyId, code, String(input.egs_code || code).trim(), input.item_type === 'GS1' ? 'GS1' : 'EGS',
         nameAr, String(input.name_en || '').trim() || nameAr, String(input.unit || 'EA').trim(),
         tax.id, input.account_code || ACCOUNTS.sales, Number(input.unit_price_cents) || 0,
         Math.max(0, Number(input.unit_cost_cents) || 0), boolFlag(db, !(input.track_stock === false || input.track_stock === '0')));
  await audit(db, companyId, 'item', code, 'create', actor, { code });
  return Number(info.lastInsertRowid);
}

// ---------- numbering ----------

export async function nextNumber(db, companyId, docType, year) {
  await db.prepare('INSERT OR IGNORE INTO number_sequences (company_id, doc_type, year, next_value) VALUES (?, ?, ?, 1)')
    .run(companyId, docType, year);
  const row = await db.prepare(`UPDATE number_sequences SET next_value = next_value + 1
                          WHERE company_id = ? AND doc_type = ? AND year = ?
                          RETURNING next_value - 1 AS value`).get(companyId, docType, year);
  return row.value;
}

// The entry number is taken inside the transaction that posts the entry, so a rollback can leave the
// counter behind the journal. After one failed concurrent issue every later issue then died on the
// unique entry number and the company could not post at all - two brand-new invoices refused, with
// next_value stuck at 9 against max(entry_no) 9. The sequence is repaired from the journal itself
// before a number is taken, so a failed issue can cost a gap but can never stop the company posting.
async function nextEntryNumber(db, companyId, year) {
  const top = await db.prepare('SELECT COALESCE(MAX(entry_no), 0) AS n FROM journal_entries WHERE company_id = ? AND year = ?')
    .get(companyId, year);
  const want = Number(top.n) + 1;
  const row = await db.prepare("SELECT next_value FROM number_sequences WHERE company_id = ? AND doc_type = 'JE' AND year = ?")
    .get(companyId, year);
  if (!row || Number(row.next_value) < want) {
    await db.prepare(`INSERT INTO number_sequences (company_id, doc_type, year, next_value) VALUES (?, 'JE', ?, ?)
      ON CONFLICT (company_id, doc_type, year) DO UPDATE SET next_value = ?`).run(companyId, year, want, want);
  }
  return nextNumber(db, companyId, 'JE', year);
}

// The driver's own words are not a sentence for a person. This maps the one clash this path can
// produce under concurrency into something a user can act on; everything else is passed through.
export function issueError(err) {
  const text = String((err && (err.message || err.code)) || '');
  if (/unique|duplicate key/i.test(text)) {
    return new DomainError('number_conflict',
      'رقم القيد اتاخد في نفس اللحظة من مستخدم تاني - اضغط إصدار تاني',
      'Another entry took that number at the same moment; issue it again', 409);
  }
  return err;
}

export async function docNoFor(docType, year, seq) {
  const prefix = docType === 'invoice' ? 'INV'
    : docType === 'credit_note' ? 'CN'
      : docType === 'purchase_credit_note' ? 'PCN' : 'PI';
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

// ---------- ETA callbacks ----------

// One token per company, created the first time it is asked for. ETA cannot send a session
// cookie, so this is what identifies the company on a callback, and it is the only thing
// that does: a wrong token is a 404, not a different company's data.
export async function etaCallbackToken(db, companyId) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT token FROM eta_callbacks WHERE company_id = ?').get(companyId);
  if (row) return row.token;
  const token = randomUUID().replace(/-/g, '');
  await db.prepare('INSERT INTO eta_callbacks (token, company_id, created_at) VALUES (?, ?, ?)')
    .run(token, companyId, await nowIso());
  return token;
}

export async function companyByCallbackToken(db, token) {
  if (!token || !/^[a-f0-9]{32}$/.test(String(token))) return null;
  // The row is tenant-scoped, and a callback arrives with no tenant. On Postgres the lookup goes
  // through the one SECURITY DEFINER function that maps a token to a company id; on SQLite, where
  // the tenant lives in a table the process owns, the read is direct.
  const row = db.driver === 'postgres'
    ? await db.prepare('SELECT qayd_company_by_callback_token(?) AS company_id').get(String(token))
    : await db.prepare('SELECT company_id FROM eta_callbacks WHERE token = ?').get(String(token));
  return row && row.company_id != null ? Number(row.company_id) : null;
}

// Idempotent by construction: the unique key is the notification's own correlation id, so a
// repeated delivery from ETA writes nothing the second time and still answers 200.
export async function recordEtaNotification(db, companyId, { kind, correlationId, documentUuid, payload }) {
  await setTenant(db, companyId);
  const existing = await db.prepare('SELECT id FROM v_eta_notifications WHERE kind = ? AND correlation_id = ?')
    .get(kind, correlationId);
  if (existing) return { stored: false, id: Number(existing.id) };
  const info = await db.prepare(`INSERT INTO eta_notifications (company_id, kind, correlation_id, document_uuid, payload, received_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
    .run(companyId, kind, correlationId, documentUuid || null, JSON.stringify(payload || null), await nowIso());
  // A notification about a document we know updates that document's state; anything else is
  // kept as it arrived, because losing it would be worse than an unexplained row.
  if (documentUuid) {
    const doc = await db.prepare('SELECT id FROM v_documents WHERE eta_uuid = ?').get(documentUuid);
    if (doc) {
      const state = kind === 'accepted' || kind === 'valid' ? 'valid' : kind === 'rejected' ? 'invalid' : kind === 'cancelled' ? 'cancelled' : null;
      if (state) await markEtaState(db, companyId, doc.id, state, {});
    }
  }
  await audit(db, companyId, 'eta_notification', correlationId, kind, 'eta', { documentUuid: documentUuid || null });
  return { stored: true, id: Number(info.lastInsertRowid) };
}

export async function listEtaNotifications(db, companyId, limit = 20) {
  await setTenant(db, companyId);
  return await db.prepare('SELECT * FROM v_eta_notifications ORDER BY id DESC LIMIT ?').all(limit);
}

// ---------- cost centres ----------

export async function listCostCenters(db, companyId, { activeOnly = false } = {}) {
  await setTenant(db, companyId);
  const sql = `SELECT * FROM v_cost_centers ${activeOnly ? 'WHERE active' : ''} ORDER BY code`;
  return await db.prepare(sql).all();
}

export async function addCostCenter(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const code = String(input.code || '').trim().toUpperCase();
  const nameAr = String(input.name_ar || '').trim();
  const nameEn = String(input.name_en || '').trim() || nameAr;
  if (!/^[A-Z0-9][A-Z0-9-]{0,15}$/.test(code)) {
    throw new DomainError('bad_code', 'كود مركز التكلفة بحروف إنجليزية وأرقام فقط، حتى 16 حرفًا',
      'A cost-centre code is letters and digits only, up to 16 characters', 422);
  }
  if (!nameAr) throw new DomainError('no_name', 'الاسم بالعربية مطلوب', 'The Arabic name is required', 422);
  withinLimit(nameAr, LIMITS.name, 'اسم مركز التكلفة', 'The cost-centre name');
  withinLimit(nameEn, LIMITS.name, 'اسم مركز التكلفة بالإنجليزي', 'The cost-centre name in English');
  const exists = await db.prepare('SELECT id FROM v_cost_centers WHERE code = ?').get(code);
  if (exists) throw new DomainError('duplicate_code', `مركز التكلفة ${code} موجود بالفعل`, `Cost centre ${code} already exists`, 409);
  const info = await db.prepare(`INSERT INTO cost_centers (company_id, code, name_ar, name_en, active, created_at)
      VALUES (?, ?, ?, ?, TRUE, ?)`).run(companyId, code, nameAr, nameEn, await nowIso());
  await audit(db, companyId, 'cost_center', code, 'create', actor, { code });
  return Number(info.lastInsertRowid);
}

// Deactivating keeps the history: a closed period's lines still name the code, and a
// report by cost centre still reads. Only new postings stop offering it.
export async function setCostCenterActive(db, companyId, code, active, actor) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT * FROM v_cost_centers WHERE code = ?').get(code);
  if (!row) throw new DomainError('missing', `مركز التكلفة ${code} غير موجود`, `Cost centre ${code} not found`, 404);
  // A literal, not a bound parameter: SQLite wants 1/0 for this column and Postgres wants
  // TRUE/FALSE, and a bound JavaScript boolean is neither on both drivers.
  await db.prepare(`UPDATE cost_centers SET active = ${active ? 'TRUE' : 'FALSE'} WHERE code = ?`).run(code);
  await audit(db, companyId, 'cost_center', code, active ? 'activate' : 'deactivate', actor, { code });
}

// ---------- periods ----------

export async function listPeriods(db, companyId) {
  await setTenant(db, companyId);
  // One row per period, always.
  //
  // This was a LEFT JOIN onto the closing entries, and a period that was closed, reopened and closed
  // again has more than one of those: the join then answered the same period twice or three times.
  // Measured on the live installation on 23 Dec: the period picker on the VAT screen listed
  // "ديسمبر 2026" three times and the owner saw it. A list of periods is a list of periods; which
  // closing entry closed it last is a fact to attach, not a row to multiply by.
  const periods = await db.prepare('SELECT * FROM v_periods ORDER BY period DESC').all();
  const closings = await db.prepare(`SELECT id, entry_no, entry_date, period FROM v_journal_entries
                                     WHERE source = 'closing' ORDER BY id DESC`).all();
  const reopens = await db.prepare(`SELECT id, entry_no, reversal_of FROM v_journal_entries
                                    WHERE source = 'reopen' ORDER BY id DESC`).all();
  const newestClosing = new Map();
  for (const c of closings) if (!newestClosing.has(c.period)) newestClosing.set(c.period, c);
  const newestReopen = new Map();
  for (const r of reopens) if (r.reversal_of && !newestReopen.has(Number(r.reversal_of))) newestReopen.set(Number(r.reversal_of), r);
  return periods.map((p) => {
    const c = newestClosing.get(p.period) || null;
    const r = c ? (newestReopen.get(Number(c.id)) || null) : null;
    return {
      ...p,
      closing_entry_id: c ? c.id : null,
      closing_entry_no: c ? c.entry_no : null,
      closing_entry_date: c ? c.entry_date : null,
      reopen_entry_id: r ? r.id : null,
      reopen_entry_no: r ? r.entry_no : null,
    };
  });
}

export async function ensurePeriodOpen(db, companyId, period) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT * FROM v_periods WHERE period = ?').get(period);
  if (row && row.status === 'closed') {
    throw new DomainError('period_closed',
      `الفترة ${period} مقفلة، لا يمكن الترحيل فيها`,
      `Period ${period} is closed; nothing can be posted into it`, 409);
  }
}

export async function closePeriod(db, companyId, period, actor, todayIso = null) {
  await setTenant(db, companyId);
  // A month that has not finished has no profit to move yet: closing it would put whatever is in
  // the books on the 27th into retained earnings, and every posting after that would be refused as
  // "the period is closed" until somebody reopened it. On 27 Dec the books carried a closing entry
  // for January 2027, made while the entries that closing summarised were still being written.
  // The rule is the calendar's: a period closes on or after its last day, never before.
  const ended = periodRange(period).to;
  // QAYD_TODAY exists so a test can stand on a date the calendar has not reached yet, the same
  // way QAYD_DEV_HARNESS lets a test hold the harness. Production never sets it.
  const today = todayIso || process.env.QAYD_TODAY || new Date().toISOString().slice(0, 10);
  if (today < ended) {
    throw new DomainError('period_not_ended',
      `مش ممكن تقفل فترة ${period} قبل ${ended} — الفترة لسه ما خلصتش، والأرقام هتتغير بعد كده. `
        + 'استنى لآخر يوم في الشهر وبعدها اقفل.',
      `Period ${period} cannot be closed before ${ended}: it has not finished, so the numbers `
        + 'being closed would change the day after. Close it on or after the last day of the period.', 409);
  }
  // Two closes of the same period at once both read "not closed yet" and both post a closing entry:
  // the period's profit moves to retained earnings twice, and the P&L accounts end the year empty
  // and wrong. The claim below is what decides it - the periods row moves to 'closed' exactly once,
  // and only the request whose statement moved it goes on to post. The read above stays as the
  // sentence a person sees; it decides nothing.
  return await tx(db, async () => {
  // The claim: the periods row moves to 'closed' exactly once, and only the request whose statement
  // moved it goes on to post. The read above stays as the sentence a person sees; it decides nothing.
  const claimPeriod = async () => {
    const info = await db.prepare(`INSERT INTO periods (company_id, period, status, closed_at, closed_by) VALUES (?, ?, 'closed', ?, ?)
                ON CONFLICT (company_id, period) DO UPDATE SET status='closed', closed_at=excluded.closed_at, closed_by=excluded.closed_by
                WHERE periods.status <> 'closed'`).run(companyId, period, await nowIso(), actor || 'system');
    if (!info.changes) {
      throw new DomainError('already_closed',
        `الفترة ${period} مقفلة`,
        `Period ${period} is already closed`, 409);
    }
  };
  const drafts = (await db.prepare(`SELECT COUNT(*) AS n FROM v_documents WHERE status = 'draft' AND substr(issue_datetime, 1, 7) = ?`).get(period)).n;
  if (drafts > 0) {
    throw new DomainError('drafts_open',
      `فيه ${drafts} مستند مسودة في الفترة، لازم تُصدر أو تُلغى قبل الإقفال`,
      `${drafts} draft document(s) in the period; issue or cancel them first`, 409);
  }
  const unsubmitted = (await db.prepare(`SELECT COUNT(*) AS n FROM v_documents
                                  WHERE status IN ${LIVE_SQL} AND doc_type IN ('invoice','credit_note')
                                    AND eta_state = 'not_submitted' AND substr(issue_datetime, 1, 7) = ?`).get(period)).n;

  // A closing entry that has already been reversed does not close anything any more, so a
  // period can be closed again after a reopen; only a close that still stands blocks it.
  const already = await db.prepare(`SELECT e.id, e.entry_no FROM journal_entries e
     WHERE e.company_id = ? AND e.period = ? AND e.source = 'closing'
       AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversal_of = e.id AND r.source = 'reopen')`)
    .get(companyId, period);
  if (already) {
    throw new DomainError('already_closed',
      `الفترة ${period} مقفلة بقيد إقفال رقم ${already.entry_no}`,
      `Period ${period} is already closed by entry ${already.entry_no}`, 409);
  }

  const closing = await closingEntryFor(db, companyId, period);
  if (!closing) {
    // Nothing earned or spent in the period: there is no entry to post, and the period can
    // still be closed so nothing lands in it later.
    await claimPeriod();
    await audit(db, companyId, 'period', period, 'close', actor, { unsubmitted, closing_entry: null });
    return { unsubmitted, entry: null };
  }

  // The claim comes before the entry: a request that did not move the period must not post at all.
  await claimPeriod();
  const posted = await postEntry(db, companyId, closing, actor, { closing: true });
  await audit(db, companyId, 'period', period, 'close', actor, { unsubmitted, closing_entry: posted.id, entry_no: posted.entry_no });
  return { unsubmitted, entry: posted };
  });
}

// The closing entry: every revenue and expense account in the period is emptied into
// retained earnings (3200). The period's last day is the date, so the entry belongs to the
// period it closes. It is an ordinary posted entry: the ledger's rules apply to it, and it
// cannot be edited afterwards.
export async function closingEntryFor(db, companyId, period) {
  await setTenant(db, companyId);
  // Grouped by cost centre as well as by account: a period close has to empty each centre's
  // revenue and expense too, or the report by cost centre stops tying to the ledger after
  // the first close. Retained earnings is a company-level account and carries no centre.
  //
  // Every posted entry in the period counts, including an earlier closing entry. A period that was
  // closed, reopened and closed again still has its first closing entry sitting in it (reopening
  // reverses it into a later period, because an entry cannot be posted into a closed one), so its
  // revenue and expense accounts are already empty. Leaving that entry out of the sum is what would
  // empty them a second time and move the same profit to retained earnings twice.
  const rows = await db.prepare(`SELECT l.account_code, a.type, l.cost_center,
      COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
    FROM v_journal_lines l
    JOIN v_journal_entries e ON e.id = l.entry_id
    JOIN v_accounts a ON a.code = l.account_code
    WHERE e.period = ? AND a.type IN ('revenue','expense')
    GROUP BY l.account_code, a.type, l.cost_center
    HAVING COALESCE(SUM(l.debit_cents - l.credit_cents), 0) <> 0
    ORDER BY l.account_code, l.cost_center`).all(period);

  const lines = [];
  let debit = 0;
  let credit = 0;
  for (const r of rows) {
    const net = Number(r.net);
    if (net > 0) {
      // a debit balance (an expense): credit it away
      lines.push({ account_code: r.account_code, credit_cents: net, description: 'إقفال الفترة', cost_center: r.cost_center || null });
      credit += net;
    } else {
      // a credit balance (revenue): debit it away
      lines.push({ account_code: r.account_code, debit_cents: -net, description: 'إقفال الفترة', cost_center: r.cost_center || null });
      debit += -net;
    }
  }
  if (!lines.length) return null;

  const RETAINED = ACCOUNTS.retained;
  if (debit > credit) {
    lines.push({ account_code: RETAINED, credit_cents: debit - credit, description: 'الأرباح المحتجزة — إقفال الفترة' });
  } else if (credit > debit) {
    lines.push({ account_code: RETAINED, debit_cents: credit - debit, description: 'الأرباح المحتجزة — إقفال الفترة' });
  }
  const [y, m] = String(period).split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    date: `${period}-${String(lastDay).padStart(2, '0')}`,
    memo: `إقفال الفترة ${period} / Closing entry for ${period}`,
    source: 'closing',
    lines,
  };
}

// Reopening is an accounting act, not a flag: a posted entry cannot be removed, so the
// close is undone by a reversing entry that mirrors it, referencing the entry it reverses.
// Both entries stay in the journal, which is the only version an auditor accepts.
export async function reopenPeriod(db, companyId, period, actor) {
  await setTenant(db, companyId);
  // A period that was closed, reopened and closed again carries more than one closing entry.
  // The one that still stands is the newest without a reversal: picking any other would refuse
  // to reopen a period that is closed right now (close, reopen, close, reopen is a real sequence).
  const closing = await db.prepare(`SELECT e.id, e.entry_no, e.entry_date FROM journal_entries e
     WHERE e.company_id = ? AND e.period = ? AND e.source = 'closing'
       AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversal_of = e.id AND r.source = 'reopen')
     ORDER BY e.id DESC`).get(companyId, period);

  let reversal = null;
  if (closing) {
    const lines = await db.prepare('SELECT account_code, debit_cents, credit_cents, description, cost_center FROM v_journal_lines WHERE entry_id = ? ORDER BY line_no')
      .all(closing.id);
    // The reversal is dated the reopening day. If that day is still inside the closed
    // period, it cannot be posted there, so it takes the first day of the next period:
    // an entry can only live in an open period.
    const [y, m] = String(period).split('-').map(Number);
    const lastDay = `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
    const today = todayIsoCairo();
    const firstOfNext = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    const date = today > lastDay ? today : firstOfNext;
    reversal = await postEntry(db, companyId, {
      date,
      memo: `عكس قيد إقفال الفترة ${period} / Reversal of the closing entry for ${period}`,
      source: 'reopen',
      source_id: closing.id,
      reversal_of: closing.id,
      lines: lines.map((l) => ({
        account_code: l.account_code,
        debit_cents: Number(l.credit_cents) || 0,
        credit_cents: Number(l.debit_cents) || 0,
        description: `عكس ${l.description || ''}`.trim(),
        cost_center: l.cost_center || null,
      })),
    }, actor);
  } else {
    // Nothing stands to reverse. A period closed by its row alone is still closed, and reopening it
    // is just the row going back to open: that is a period with nothing earned or spent, and also a
    // period that was closed again after a reopen when there was nothing new to empty. This is
    // checked before the entries, because such a period has an older closing entry that is already
    // reversed, and reading that one refused to reopen a period that is closed right now.
    const row = await db.prepare('SELECT status FROM periods WHERE company_id = ? AND period = ?').get(companyId, period);
    if (row && String(row.status) === 'closed') {
      await tx(db, async () => {
        await db.prepare(`UPDATE periods SET status='open', closed_at=NULL, closed_by=NULL WHERE company_id=? AND period=?`)
          .run(companyId, period);
        await audit(db, companyId, 'period', period, 'reopen', actor, { reversal_entry: null });
      });
      return { reversal: null };
    }
    // Nothing to reverse and the row is open: either the close was already undone, or the period
    // was never closed. Say which.
    const lastClose = await db.prepare("SELECT id, entry_no FROM journal_entries WHERE company_id = ? AND period = ? AND source = 'closing' ORDER BY id DESC")
      .get(companyId, period);
    if (lastClose) {
      const done = await db.prepare("SELECT id, entry_no FROM journal_entries WHERE company_id = ? AND source = 'reopen' AND reversal_of = ?")
        .get(companyId, lastClose.id);
      if (done) {
        throw new DomainError('already_reopened',
          `الفترة ${period} مُرتَّبة: قيد الإقفال رقم ${lastClose.entry_no} عُكس بالقيد رقم ${done.entry_no}`,
          `Period ${period} is already reopened: closing entry ${lastClose.entry_no} was reversed by entry ${done.entry_no}`, 409);
      }
    }
    throw new DomainError('not_closed',
      `الفترة ${period} مفتوحة بالفعل، مفيش إقفال يتعكس`,
      `Period ${period} is already open; there is no close to reverse`, 409);
  }

  await tx(db, async () => {
    await db.prepare(`UPDATE periods SET status='open', closed_at=NULL, closed_by=NULL WHERE company_id=? AND period=?`)
      .run(companyId, period);
    await audit(db, companyId, 'period', period, 'reopen', actor, { reversal_entry: reversal ? reversal.id : null });
  });
  return { reversal };
}

// ---------- journal ----------

// The line-level invariant, on its own so a test can hold a deliberately broken entry to it. It
// reads the rows that carry this entry's id and refuses when they are not the lines that were meant
// for it, or when they do not balance. Called inside the writing transaction, so a refusal rolls the
// whole entry back.
export async function assertEntryBalanced(db, companyId, entryId, expectedLines, expectedDebit) {
  const row = await db.prepare(`SELECT COUNT(*) AS n,
      COALESCE(SUM(debit_cents), 0) AS dr, COALESCE(SUM(credit_cents), 0) AS cr
    FROM journal_lines WHERE company_id = ? AND entry_id = ?`).get(companyId, entryId);
  const n = Number(row.n);
  const dr = Number(row.dr);
  const cr = Number(row.cr);
  const wantLines = expectedLines === undefined ? n : Number(expectedLines);
  const wantDebit = expectedDebit === undefined ? dr : Number(expectedDebit);
  if (n !== wantLines || dr !== cr || dr !== wantDebit) {
    throw new DomainError('entry_unbalanced',
      `القيد ${entryId} مش مظبوط: ${n} سطر (المتوقع ${wantLines})، مدين ${(dr / 100).toFixed(2)} ودائن ${(cr / 100).toFixed(2)}. اترفض واترجع كله`,
      `Entry ${entryId} does not hold: ${n} lines (expected ${wantLines}), debits ${(dr / 100).toFixed(2)} and credits ${(cr / 100).toFixed(2)}. Refused, and the whole entry rolled back`, 500);
  }
  return { lines: n, debit: dr };
}

export async function postEntry(db, companyId, input, actor, opts = {}) {
  await setTenant(db, companyId);
  // An archived company is read-only, and the fence belongs here rather than at the door: a job that
  // posts a rent accrual or a recurring entry calls this function directly and never passes a route.
  // The route still refuses every write on an archived company, so a person sees the same sentence
  // from the screen; this is the half that holds when nobody is looking at a screen.
  const archived = await db.prepare('SELECT archived_at FROM companies WHERE id = ?').get(companyId);
  if (archived && archived.archived_at) {
    throw new DomainError('archived',
      'الشركة مؤرشفة — الكتب للقراءة بس. ارجعها من الإعدادات قبل أي تعديل.',
      'This company is archived and read-only. Restore it from settings before changing anything.', 409);
  }
  const date = String(input.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new DomainError('bad_date', 'التاريخ غير صحيح', 'Invalid date');
  }
  const period = await periodOf(date);
  const lines = (input.lines || []).filter((l) => l && (l.account_code || l.debit || l.credit));
  if (lines.length < 2) {
    throw new DomainError('too_few_lines', 'القيد يحتاج سطرين على الأقل', 'An entry needs at least two lines');
  }
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    const d = Number(l.debit_cents) || 0;
    const c = Number(l.credit_cents) || 0;
    if (d < 0 || c < 0) throw new DomainError('negative', 'المبالغ لا تكون سالبة', 'Amounts cannot be negative');
    if ((d === 0) === (c === 0)) {
      throw new DomainError('one_side', 'كل سطر لازم يكون مدين أو دائن، لا الاثنين ولا صفر', 'Each line must be debit or credit, not both and not zero');
    }
    debit += d;
    credit += c;
  }
  if (debit !== credit) {
    throw new DomainError('unbalanced', unbalancedText('ar', debit, credit), unbalancedText('en', debit, credit), 422);
  }
  if (debit === 0) throw new DomainError('zero', 'القيد بقيمة صفر', 'Entry amount is zero');

  // The closing entry is the entry that closes the period, so the period being closed is not a
  // reason to refuse it. Everything else - a late invoice, a payment, a reversal - is refused.
  if (!opts.closing) await ensurePeriodOpen(db, companyId, period);
  // The memo and every line description are typed by a person, so they have ceilings like the rest.
  withinLimit(input.memo, LIMITS.memo, 'البيان', 'The memo');
  for (const l of lines) withinLimit(l.description, LIMITS.line, 'وصف السطر', 'The line description');
  {
    const { closedProjectsFor } = await import('./projects.js');
    const closed = await closedProjectsFor(db, companyId, lines.map((l) => l.cost_center));
    if (closed.length) {
      const one = closed[0];
      throw new DomainError('project_closed',
        `مركز التكلفة ${one.cost_center} بتاع المشروع ${one.project} وهو مقفول، فمش بياخد قيود جديدة`,
        `Cost centre ${one.cost_center} belongs to project ${one.project}, which is closed and takes no new postings`);
    }
  }
  for (const l of lines) {
    const acc = await db.prepare('SELECT * FROM v_accounts WHERE code = ?').get(l.account_code);
    if (!acc) throw new DomainError('no_account', `الحساب ${l.account_code} غير موجود`, `Account ${l.account_code} not found`);
    if (!acc.postable) throw new DomainError('not_postable', `الحساب ${acc.code} حساب تجميعي ولا يُقيَّد عليه`, `Account ${acc.code} is a header account and cannot be posted to`);
  }

  return await tx(db, async () => {
    // The token is the form that submitted this entry. A double click, a reload of the POST and a
    // phone retrying a slow request all carry the same one, and they must be one entry: two clicks
    // used to post two entries and two concurrent clicks four, which doubled the books with nothing
    // on screen saying so. The read below answers the ordinary repeat without spending an entry
    // number; the unique index on (company_id, client_token) decides the concurrent pair, where the
    // second insert loses and reads back what the first one wrote. In that race one entry number is
    // allocated and not used, which is the cheaper of the two failures: a gap in the numbering, not
    // a doubled book.
    const token = input.client_token ? String(input.client_token).slice(0, 64) : null;
    if (token) {
      const already = await db.prepare('SELECT id, entry_no, year FROM journal_entries WHERE company_id = ? AND client_token = ?')
        .get(companyId, token);
      if (already) return { id: Number(already.id), entry_no: already.entry_no, year: already.year, replayed: true };
    }
    const year = Number(date.slice(0, 4));
    const entryNo = await nextEntryNumber(db, companyId, year);
    const ts = await nowIso();
    const info = await db.prepare(`INSERT INTO journal_entries
      (company_id, entry_no, year, entry_date, period, memo, source, source_id, status, reversal_of, created_at, posted_at, created_by, client_token)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)
      ON CONFLICT (company_id, client_token) DO NOTHING`)
      .run(companyId, entryNo, year, date, period, input.memo || null, input.source || 'manual',
           input.source_id || null, input.reversal_of || null, ts, ts, actor || 'system', token);
    if (!info.changes) {
      const won = await db.prepare('SELECT id, entry_no, year FROM journal_entries WHERE company_id = ? AND client_token = ?')
        .get(companyId, token);
      if (!won) throw new DomainError('entry_race', 'القيد اترحّل في طلب تاني، افتح القيود وشوفه', 'The entry was posted by another request; open the entries list to see it');
      return { id: Number(won.id), entry_no: won.entry_no, year: won.year, replayed: true };
    }
    const entryId = Number(info.lastInsertRowid);
    for (let i = 0; i < lines.length; i += 1) {
      const l = lines[i];
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description, cost_center, partner_id, tax_code_id, fixed_asset_id)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(companyId, entryId, i + 1, l.account_code, Number(l.debit_cents) || 0, Number(l.credit_cents) || 0,
             l.description || null, l.cost_center || null, l.partner_id || null, l.tax_code_id || null,
             l.fixed_asset_id || null);
    }
    // The invariant, checked inside this transaction and before it commits. Every journal entry the
    // product writes goes through here, so a path neither of us has thought of still cannot leave an
    // unbalanced entry in the books: the lines that carry this entry's id are the lines that were
    // meant for it, all of them, and they balance. It was a concurrent write on one connection that
    // produced "UNBALANCED: entry 12 has debits 250000 and credits 0", and a refusal here would have
    // stopped that entry from ever reaching the ledger.
    await assertEntryBalanced(db, companyId, entryId, lines.length, debit);
    // The flip is what closes the entry. Until it happens the entry is a draft and its lines are
    // still being written; after it, the storage trigger refuses any new line for this entry, so a
    // posted entry cannot grow. On SQLite the same statement is where the balance is checked,
    // because SQLite has no deferred constraint.
    await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ? AND status = 'draft'").run(entryId);
    await audit(db, companyId, 'journal_entry', entryId, 'post', actor, { entryNo, debit });
    return { id: entryId, entry_no: entryNo, year };
  });
}

export async function listEntries(db, companyId, limit = 100) {
  await setTenant(db, companyId);
  return await db.prepare(`SELECT e.*, (SELECT SUM(debit_cents) FROM v_journal_lines l WHERE l.entry_id = e.id) AS amount_cents,
                            (SELECT COUNT(*) FROM v_journal_lines l WHERE l.entry_id = e.id) AS line_count
                     FROM v_journal_entries e ORDER BY e.entry_date DESC, e.entry_no DESC LIMIT ?`).all(limit);
}

export async function getEntry(db, companyId, id) {
  await setTenant(db, companyId);
  const entry = await db.prepare('SELECT * FROM v_journal_entries WHERE id = ?').get(id);
  if (!entry) return null;
  const lines = await db.prepare(`SELECT l.*, a.name_ar, a.name_en FROM v_journal_lines l
                            LEFT JOIN v_accounts a ON a.code = l.account_code
                            WHERE l.entry_id = ? ORDER BY l.line_no`).all(id);
  return { entry, lines };
}

// ---------- documents ----------

// The account a line posts to depends on what the document is. A sales line earns revenue, a
// purchase line brings stock in: using the sales account for a purchase made the inventory
// account stand still and revenue fall by the amount bought.

// A line's account, in order of what is most specific: the account the line names, the account
// the item carries when it is not the plain sales default, then the document's own default.
async function lineAccount(db, raw, opts) {
  const named = String(raw.account_code || '').trim();
  if (named) {
    const acc = await db.prepare('SELECT code, postable FROM v_accounts WHERE code = ?').get(named);
    if (!acc) throw new DomainError('bad_account', `الحساب غير موجود: ${named}`, `Account not found: ${named}`);
    if (!isTrue(acc.postable)) {
      throw new DomainError('header_account', `الحساب ${named} تجميعي، اختر حسابًا تفصيليًا`, `Account ${named} is a header; choose a detail account`);
    }
    return named;
  }
  // A purchase return reverses a purchase, so its line belongs to the account the purchase used -
  // inventory, or the item's own account - and never to revenue. This covered only the invoice, so
  // every purchase credit note credited sales: revenue rose by the value of the return while the
  // inventory account stood still, and the stock report and the books drifted apart by exactly that
  // amount on every return.
  const isPurchase = opts.docType === 'purchase_invoice' || opts.docType === 'purchase_credit_note';
  if (raw.item_id) {
    const item = await db.prepare('SELECT account_code, track_stock FROM v_items WHERE id = ?').get(raw.item_id);
    const own = item && item.account_code ? String(item.account_code) : '';
    if (own && own !== ACCOUNTS.sales) {
      // The item's own account is only obeyed when it can carry a line at all. Items created before
      // the chart named a detail account carry the workbook code 4101, which is a header over the
      // revenue accounts, and a purchase invoice for one of them debited revenue: the cost of the
      // stock was booked as negative sales and the inventory account stood still. A header, or a
      // revenue account on a purchase, falls through to the accounts below instead.
      const acc = await db.prepare('SELECT postable, type FROM v_accounts WHERE code = ?').get(own);
      const fits = acc && isTrue(acc.postable) && !(isPurchase && String(acc.type) === 'revenue');
      if (fits) return own;
    }
    if (item && isTrue(item.track_stock) && isPurchase) return ACCOUNTS.inventory;
  }
  if (isPurchase) return ACCOUNTS.inventory;
  return ACCOUNTS.sales;
}

export async function computeLines(db, companyId, rawLines, opts = {}) {
  await setTenant(db, companyId);
  const out = [];
  for (const raw of rawLines) {
    const qty = Number(raw.quantity_milli);
    const price = Number(raw.unit_price_cents);
    const disc = Number(raw.discount_cents ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new DomainError('bad_qty', 'الكمية لازم تكون أكبر من صفر', 'Quantity must be greater than zero');
    }
    if (!Number.isFinite(price) || price < 0) {
      throw new DomainError('bad_price', 'السعر غير صحيح', 'Invalid unit price');
    }
    const tax = await db.prepare('SELECT * FROM v_tax_codes WHERE id = ?').get(raw.tax_code_id);
    if (!tax) throw new DomainError('bad_tax', 'فئة الضريبة غير موجودة', 'Tax code not found');
    // A line is the unit the entry is built from, so the limit is per line: quantity x price has to
    // be exact in the books, and past Number.MAX_SAFE_INTEGER it is not. A line that cannot be
    // multiplied exactly is refused at the door, rather than posting an entry whose two sides no
    // longer agree - which is the one promise the product makes.
    if (!Number.isSafeInteger(qty * price)) {
      throw new DomainError('line_too_large',
        'قيمة السطر كبيرة زيادة عن اللي الدفاتر تقدر تحمله بالظبط - قلّل الكمية أو السعر',
        'This line is too large to hold exactly: reduce the quantity or the price');
    }
    const gross = mulDiv(qty, price, 1000);
    if (!Number.isSafeInteger(disc) || disc < 0) {
      throw new DomainError('bad_discount', 'أدخل خصمًا صحيحًا غير سالب', 'Enter a valid non-negative discount');
    }
    if (disc > gross) throw new DomainError('bad_discount', 'الخصم أكبر من قيمة السطر', 'Discount exceeds the line amount');
    const net = gross - disc;
    // The rate multiplication is the other number that can leave the exact range.
    if (!Number.isSafeInteger(net * tax.rate_bp)) {
      throw new DomainError('line_too_large',
        'قيمة السطر كبيرة زيادة عن اللي الدفاتر تقدر تحمله بالظبط - قلّل الكمية أو السعر',
        'This line is too large to hold exactly: reduce the quantity or the price');
    }
    // Tax is rounded half up, to the piastre the ledger holds, and that is a decision rather than a
    // default. The ETA's own rule sheet sets the precision, not the direction: "itemData[*].taxableItems[*].amount
    // is a decimal number up to 5 decimal precisions", and the same for quantity, unit price, netSale,
    // totalAmount and every other amount it validates
    // (https://sdk.invoicing.eta.gov.eg/main-calculations/, read 21 December 2026). The page does not
    // name a rounding mode. Half up is what the ETA SDK does, it is what a person checking a printed
    // invoice does, and it is the only direction that cannot leave a line a piastre under the tax the
    // customer was told: rounding half to even would move 0.005 down on one line and up on the next,
    // so two invoices with the same figures could show two different tax totals.
    // If the ETA ever publishes a direction that disagrees, this is the one line to change, and the
    // 5-decimal figures it validates against are unchanged either way.
    const taxCents = roundHalfUp(net * tax.rate_bp, 10000);
    out.push({
      item_id: raw.item_id || null,
      description: String(raw.description || '').trim() || tax.name_ar,
      item_type: raw.item_type === 'GS1' ? 'GS1' : 'EGS',
      item_code: raw.item_code || null,
      unit: raw.unit || 'EA',
      quantity_milli: qty,
      unit_price_cents: price,
      discount_cents: disc,
      net_cents: net,
      tax_code_id: tax.id,
      tax_rate_bp: tax.rate_bp,
      tax_cents: taxCents,
      total_cents: net + taxCents,
      account_code: await lineAccount(db, raw, opts),
    });
  }
  if (out.length === 0) throw new DomainError('no_lines', 'الفاتورة تحتاج بندًا واحدًا على الأقل', 'A document needs at least one line');
  // And the document as a whole: each line can be exact while the sum of a thousand of them is not,
  // and the sum is what the entry posts.
  const docTotal = out.reduce((s, l) => s + l.total_cents, 0);
  if (!Number.isSafeInteger(docTotal)) {
    throw new DomainError('document_too_large',
      'إجمالي المستند كبير زيادة - قسّمه على مستندين',
      'This document is too large to hold exactly: split it into two');
  }
  return out;
}

// What these two return, in one place, because the difference is not obvious from the names:
//   createDocument(...) -> the new document's id, as a number. Nothing else.
//   issueDocument(id)   -> { id, doc_no, journal_entry_id }, the number it took from the sequence
//                          and the entry it posted.
// A caller that needs the number of a document it just created has to issue it, or read it back;
// it cannot expect the number from the create.
// A credit note has to fit inside the invoice it reverses: the value, and per line the quantity,
// the price and the tax rate. This runs twice on purpose - when the draft is created, and again
// inside the transaction that issues it. A check that only ran at create time was walked around by
// creating two full drafts before issuing either, and both posted: the invoice was reversed twice
// and revenue, VAT and the receivable all went negative by its value.
async function assertCreditNoteFits(db, companyId, docType, reference, lines) {
  const already = (await db.prepare(`SELECT COALESCE(SUM(total_cents), 0) AS n FROM v_documents
                              WHERE reference_document_id = ? AND status IN ${LIVE_SQL} AND doc_type = ?`).get(reference.id, docType)).n;
  const total = lines.reduce((s, l) => s + Number(l.total_cents || 0), 0);
  if (Number(already) + total > Number(reference.total_cents)) {
    throw new DomainError('credit_exceeds',
      'قيمة الإشعار الدائن أكبر من المتبقي من الفاتورة الأصلية',
      'The credit note exceeds what remains of the original invoice', 422);
  }
  // The value is not the whole story: ten units returned against an invoice of one unit is a
  // smaller amount and a bigger error. Each returned line must come from a line of that invoice,
  // and the quantities credited so far plus this note may not exceed what was invoiced.
  const invoiced = await db.prepare(`SELECT item_id, description, quantity_milli, account_code, unit_price_cents, tax_rate_bp
      FROM v_document_lines WHERE document_id = ?`).all(reference.id);
  const credited = await db.prepare(`SELECT l.item_id, l.description, SUM(l.quantity_milli) AS q
      FROM v_document_lines l JOIN v_documents d ON d.id = l.document_id AND d.company_id = l.company_id
      WHERE d.reference_document_id = ? AND d.status IN ${LIVE_SQL} AND d.doc_type = ?
      GROUP BY l.item_id, l.description`).all(reference.id, docType);
  const same = (a, b) => (a.item_id && b.item_id ? Number(a.item_id) === Number(b.item_id) : String(a.description).trim() === String(b.description).trim());
  for (const line of lines) {
    const from = invoiced.find((i) => same(i, line));
    if (!from) {
      throw new DomainError('credit_line',
        `البند «${line.description}» مش من بنود الفاتورة الأصلية`,
        `The line "${line.description}" is not one of the original invoice's lines`, 422);
    }
    // The price and the rate are the invoice's, not the note's. A note at another rate leaves a
    // balance that can never be settled: a 5% note against a 14% line consumed the whole quantity
    // and left 900 open on the invoice with nothing left to return against.
    if (Number(line.unit_price_cents) !== Number(from.unit_price_cents)) {
      throw new DomainError('credit_price',
        `سعر «${line.description}» في الإشعار مختلف عن سعره في الفاتورة - الإشعار بأسعار الفاتورة`,
        `The price of "${line.description}" differs from the invoice's: a credit note uses the invoice's prices`, 422);
    }
    if (Number(line.tax_rate_bp) !== Number(from.tax_rate_bp)) {
      throw new DomainError('credit_rate',
        `نسبة الضريبة في الإشعار (${Number(line.tax_rate_bp) / 100}%) مختلفة عن نسبة الفاتورة (${Number(from.tax_rate_bp) / 100}%) - الإشعار بنسبة الفاتورة`,
        `The tax rate on the note (${Number(line.tax_rate_bp) / 100}%) differs from the invoice's (${Number(from.tax_rate_bp) / 100}%): a credit note takes the invoice's rate`, 422);
    }
    const done = credited.filter((c) => same(c, line)).reduce((n, c) => n + Number(c.q), 0);
    if (done + Number(line.quantity_milli) > Number(from.quantity_milli)) {
      throw new DomainError('credit_qty',
        `الكمية المرتجعة من «${line.description}» أكبر من الكمية المفوترة`,
        `More of "${line.description}" is being returned than was invoiced`, 422);
    }
    // The credit note reverses the same account the invoice posted to.
    if (!String(line.account_code || '').trim()) line.account_code = String(from.account_code);
  }
}

export async function createDocument(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const docType = input.doc_type;
  if (!['invoice', 'credit_note', 'purchase_invoice', 'purchase_credit_note'].includes(docType)) {
    throw new DomainError('bad_type', 'نوع المستند غير صحيح', 'Invalid document type');
  }
  const buying = docType === 'purchase_invoice' || docType === 'purchase_credit_note';
  const partner = await db.prepare('SELECT * FROM v_partners WHERE id = ?').get(input.partner_id);
  if (!partner) throw new DomainError('no_partner', 'اختر العميل أو المورد', 'Choose a customer or supplier');
  if (buying && partner.kind !== 'supplier') {
    throw new DomainError('wrong_partner', 'المستند الشرائي يحتاج موردًا', 'A purchase document needs a supplier');
  }
  if (!buying && partner.kind !== 'customer') {
    throw new DomainError('wrong_partner', 'فاتورة البيع تحتاج عميلًا', 'A sales document needs a customer');
  }
  const issueDatetime = input.issue_datetime ? String(input.issue_datetime) : await nowIso();
  const date = issueDatetime.slice(0, 10);
  await ensurePeriodOpen(db, companyId, await periodOf(date));

  const lines = await computeLines(db, companyId, input.lines || [], { docType });

  let reference = null;
  if (docType === 'credit_note' || docType === 'purchase_credit_note') {
    // A credit note is about a document that was already issued: a sale's credit note reverses a
    // sales invoice, and a supplier's credit note reverses a purchase invoice. The two are separate
    // types so each keeps its own numbering, its own side of the VAT report, and its own party.
    const reverses = docType === 'credit_note' ? 'invoice' : 'purchase_invoice';
    reference = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(input.reference_document_id);
    if (!reference || reference.doc_type !== reverses || !isLiveDocument(reference.status)) {
      throw new DomainError('no_reference',
        reverses === 'invoice'
          ? 'الإشعار الدائن لازم يشير إلى فاتورة بيع صادرة'
          : 'إشعار الخصم من المورد لازم يشير إلى فاتورة شراء صادرة',
        reverses === 'invoice'
          ? 'A credit note must reference an issued sales invoice'
          : 'A supplier credit note must reference an issued purchase invoice');
    }
    if (reference.partner_id !== partner.id) {
      throw new DomainError('ref_partner',
        reverses === 'invoice'
          ? 'الإشعار الدائن لازم يكون لنفس عميل الفاتورة'
          : 'إشعار الخصم لازم يكون لنفس المورد',
        reverses === 'invoice'
          ? 'The credit note must be for the same customer as the invoice'
          : 'The supplier credit note must be for the same supplier as the purchase invoice');
    }
    await assertCreditNoteFits(db, companyId, docType, reference, lines);
  }

  // Withholding tax (خصم وإضافة) is only on what we buy: a company withholds 1% or 3% of a service
  // supplier's invoice and pays it to the authority with the monthly 41. It is an amount on the
  // document, kept off the payable, so the report can read it and the supplier is paid the net.
  const withheldCents = docType === 'purchase_invoice' ? Math.round(Number(input.withheld_cents) || 0) : 0;

  const subtotal = lines.reduce((s, l) => s + mulDiv(l.quantity_milli, l.unit_price_cents, 1000), 0);
  const discount = lines.reduce((s, l) => s + l.discount_cents, 0);
  const net = lines.reduce((s, l) => s + l.net_cents, 0);
  const tax = lines.reduce((s, l) => s + l.tax_cents, 0);
  const total = net + tax;
  if (withheldCents < 0 || withheldCents > total) {
    throw new DomainError('bad_withheld',
      'ضريبة الخصم والإضافة لازم تكون بين صفر وإجمالي الفاتورة',
      'The withholding tax must be between zero and the invoice total', 422);
  }

  return await tx(db, async () => {
    const ts = await nowIso();
    withinLimit(input.notes, LIMITS.notes, 'الملاحظات', 'The notes');
    for (const l of lines) withinLimit(l.description, LIMITS.line, 'وصف السطر', 'The line description');
    const info = await db.prepare(`INSERT INTO documents
      (company_id, doc_type, issue_datetime, partner_id, currency, fx_rate, subtotal_cents, discount_cents, net_cents, tax_cents, total_cents,
       status, eta_state, internal_id, reference_document_id, notes, external_no, created_at, branch_id, withheld_cents, client_token)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 'not_submitted', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, docType, issueDatetime, partner.id, input.currency || 'EGP', Number(input.fx_rate) || 1,
           subtotal, discount, net, tax, total, randomUUID(), reference ? reference.id : null,
           input.notes || null, input.external_no ? String(input.external_no).trim().slice(0, 60) : null, ts,
           Number(input.branch_id) || (await branchForDocument(db, companyId, null)), withheldCents,
           input.client_token ? String(input.client_token).slice(0, 64) : null);
    const docId = Number(info.lastInsertRowid);
    for (let i = 0; i < lines.length; i += 1) {
      const l = lines[i];
      await db.prepare(`INSERT INTO document_lines
        (company_id, document_id, line_no, item_id, description, item_type, item_code, unit, quantity_milli,
         unit_price_cents, discount_cents, net_cents, tax_code_id, tax_rate_bp, tax_cents, total_cents, account_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(companyId, docId, i + 1, l.item_id, l.description, l.item_type, l.item_code, l.unit,
             l.quantity_milli, l.unit_price_cents, l.discount_cents, l.net_cents, l.tax_code_id,
             l.tax_rate_bp, l.tax_cents, l.total_cents, l.account_code);
    }
    await audit(db, companyId, 'document', docId, 'create', actor, { docType, total });
    return docId;
  });
}

export async function getDocument(db, companyId, id) {
  await setTenant(db, companyId);
  const doc = await db.prepare(`SELECT d.*, p.name_ar AS partner_name_ar, p.name_en AS partner_name_en, p.rin AS partner_rin,
                                 p.activity_code AS partner_activity, p.governate AS partner_governate,
                                 p.region_city AS partner_region_city, p.street AS partner_street,
                                 p.building_number AS partner_building
                          FROM v_documents d JOIN v_partners p ON p.id = d.partner_id WHERE d.id = ?`).get(id);
  if (!doc) return null;
  const lines = await db.prepare(`SELECT l.*, t.code AS tax_code, t.name_ar AS tax_name_ar, t.name_en AS tax_name_en
                            FROM v_document_lines l JOIN v_tax_codes t ON t.id = l.tax_code_id
                            WHERE l.document_id = ? ORDER BY l.line_no`).all(id);
  const submissions = await db.prepare('SELECT * FROM v_eta_submissions WHERE document_id = ? ORDER BY attempt DESC').all(id);
  const journal = doc.journal_entry_id
    ? await db.prepare('SELECT * FROM v_journal_entries WHERE id = ?').get(doc.journal_entry_id)
    : null;
  const credited = doc.doc_type === 'invoice'
    ? (await db.prepare(`SELECT COALESCE(SUM(total_cents),0) AS n FROM v_documents
                  WHERE reference_document_id = ? AND status IN ${LIVE_SQL} AND doc_type = 'credit_note'`).get(id)).n
    : 0;
  // What has been collected against this document, newest last: the detail page shows the money
  // that came in, and the figure it offers to collect is the total less both credits and payments.
  const payments = (doc.doc_type === 'invoice' || doc.doc_type === 'purchase_invoice')
    ? await db.prepare(`SELECT id, paid_on, method, account_code, amount_cents, journal_entry_id, note
                          FROM v_payments WHERE document_id = ? ORDER BY paid_on, id`).all(id)
    : [];
  const paidCents = payments.reduce((sum, p) => sum + Number(p.amount_cents), 0);
  // And what has been given back: a refund puts the money back on the invoice, so the credit the
  // customer holds is paid plus credit notes less refunds, above the document total.
  const refunds = (doc.doc_type === 'invoice')
    ? await db.prepare(`SELECT id, paid_on, method, account_code, amount_cents, journal_entry_id, note
                          FROM v_refunds WHERE document_id = ? ORDER BY paid_on, id`).all(id)
    : [];
  const refundedCents = refunds.reduce((sum, r) => sum + Number(r.amount_cents), 0);
  const creditCents = Math.max(0, paidCents + Number(credited) - refundedCents - Number(doc.total_cents));
  return { doc, lines, submissions, journal, credited, payments, paidCents, refunds, refundedCents, creditCents };
}

function docFilter(opts) {
  const where = [];
  const params = [];
  if (opts.docType) { where.push('d.doc_type = ?'); params.push(opts.docType); }
  if (opts.excludeType) { where.push('d.doc_type <> ?'); params.push(opts.excludeType); }
  if (opts.number) {
    // The number a person has in hand may be the product's own (INV-2026-0001) or the one the
    // document carried in the system it came from (a supplier's invoice number), so the search
    // reads both. Searching only doc_no meant an imported invoice could not be found by the number
    // written on the paper in front of you.
    where.push("(LOWER(d.doc_no) LIKE LOWER(?) ESCAPE '!' OR LOWER(d.external_no) LIKE LOWER(?) ESCAPE '!')");
    const needle = `%${opts.number.replace(/[!%_]/g, '!$&')}%`;
    params.push(needle, needle);
  }
  if (opts.status) { where.push('d.status = ?'); params.push(opts.status); }
  if (opts.etaState) { where.push(`d.status IN ${LIVE_SQL} AND d.eta_state = ?`); params.push(opts.etaState); }
  if (opts.partnerId) { where.push('d.partner_id = ?'); params.push(opts.partnerId); }
  if (opts.from) { where.push('substr(d.issue_datetime, 1, 10) >= ?'); params.push(opts.from); }
  if (opts.to) { where.push('substr(d.issue_datetime, 1, 10) <= ?'); params.push(opts.to); }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

// The whole list order, newest first: the document's own date, then its number, then the id.
// A draft has no number yet and takes its date's place; the id is unique, so no two rows
// ever tie and one row's key is enough to name every row after it.
// Set the first time a payment is recorded against a database whose payments table has no token
// column. It is read by /api/health, because a degraded replay guard is not something to discover
// from a customer's double charge.
export let PAYMENT_TOKEN_MISSING = false;
export const paymentTokenMissing = () => PAYMENT_TOKEN_MISSING;

export const DOC_ORDER = "d.issue_datetime DESC, COALESCE(d.doc_no, '') DESC, d.id DESC";

/** The ordering key of one document row. */
export function docCursor(doc) {
  return { issue_datetime: String(doc.issue_datetime), doc_no: doc.doc_no ?? '', id: Number(doc.id) };
}

/** A cursor travels in a URL, so it is base64url of that key and nothing else. */
export function encodeDocCursor(doc) {
  return Buffer.from(JSON.stringify(docCursor(doc)), 'utf8').toString('base64url');
}

/** A cursor that does not decode to exactly one document key is refused, never guessed at. */
export function decodeDocCursor(value) {
  if (typeof value !== 'string' || !value || value.length > 400) return null;
  let raw;
  try { raw = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); } catch { return null; }
  if (!raw || typeof raw !== 'object') return null;
  const at = raw.issue_datetime, no = raw.doc_no, id = raw.id;
  if (typeof at !== 'string' || at.length > 40 || !/^\d{4}-\d{2}-\d{2}T/.test(at)) return null;
  if (typeof no !== 'string' || no.length > 80) return null;
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return { issue_datetime: at, doc_no: no, id };
}

// A page renders a page of rows, so the database sends a page of rows. No caller
// reads the whole ledger to show fifty documents.
//
// A deep page is served by a keyset cursor, not by OFFSET. OFFSET makes the database walk
// every row above the page and throw it away: on 200,000 documents the last page took
// 215 ms with OFFSET and 0.2 ms with the cursor, and the gap grows with the page number.
// `after` asks for the rows below the cursor (older, the next page); `before` asks for the
// rows above it (newer, the previous page), read in reverse and handed back in list order.
// `offset` stays for links that still carry a page number and for callers that pass neither.
export async function listDocuments(db, companyId, opts = {}) {
  await setTenant(db, companyId);
  const f = docFilter(opts);
  const params = [...f.params];
  const cursor = opts.before ?? opts.after;
  let keyset = '';
  if (cursor) {
    keyset = `${f.sql ? 'AND' : 'WHERE'} (d.issue_datetime, COALESCE(d.doc_no, ''), d.id) ${opts.before ? '>' : '<'} (?, ?, ?)`;
    params.push(cursor.issue_datetime, cursor.doc_no, cursor.id);
  }
  const offset = cursor ? null : (opts.offset || null);
  if (opts.limit) params.push(opts.limit);
  if (offset) params.push(offset);
  // A fully credited invoice reads as cancelled in the list, because that is what it is: the number
  // is still there, the entry is reversed by the credit note, and a reader who sees it in the totals
  // needs to know at a glance that it nets to nothing. The figure is one subquery per row on an
  // indexed column, and it is what lets the list say it without a second screen.
  const rows = await db.prepare(`SELECT d.*, p.name_ar AS partner_name_ar, p.name_en AS partner_name_en,
        (SELECT COALESCE(SUM(c.total_cents), 0) FROM v_documents c
          WHERE c.reference_document_id = d.id AND c.company_id = d.company_id
            AND c.doc_type IN ('credit_note','purchase_credit_note')
            AND c.status IN ${LIVE_SQL}) AS credited_cents
      FROM v_documents d JOIN v_partners p ON p.id = d.partner_id
      ${f.sql} ${keyset}
      -- Newest first by the document's own date, then by its number, so two documents issued on
      -- the same day read in the order the reader expects. A draft has no number yet and takes
      -- its date's place; the id keeps two drafts of the same day stable.
      ORDER BY ${opts.before ? "d.issue_datetime ASC, COALESCE(d.doc_no, '') ASC, d.id ASC" : DOC_ORDER}
      ${opts.limit ? 'LIMIT ?' : ''} ${offset ? 'OFFSET ?' : ''}`)
    .all(...params);
  return opts.before ? rows.reverse() : rows;
}

export async function countDocuments(db, companyId, opts = {}) {
  await setTenant(db, companyId);
  const f = docFilter(opts);
  return (await db.prepare(`SELECT COUNT(*) AS n FROM v_documents d ${f.sql}`).get(...f.params)).n;
}

// Returns { id, doc_no, journal_entry_id }. See the note above createDocument.
export async function issueDocument(db, companyId, id, actor) {
  await setTenant(db, companyId);
  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(id);
  if (!doc) throw new DomainError('missing', 'المستند غير موجود', 'Document not found', 404);
  if (doc.status !== 'draft') throw new DomainError('already_issued', 'المستند صادر بالفعل', 'Document is already issued', 409);
  // A bill that came from a purchase order waits for the goods. Without this, the order, the receipt
  // and the bill are three independent papers and the chain the client asked for is decoration.
  if (doc.doc_type === 'purchase_invoice') {
    const { billReceiptState } = await import('./purchasing.js');
    const state = await billReceiptState(db, companyId, id);
    if (state.awaiting_receipt) {
      throw new DomainError('awaiting_receipt',
        'الفاتورة مربوطة بأمر شراء مستلمه لسه ما اتسجلش: سجّل إذن الاستلام الأول',
        'This bill is linked to a purchase order with no receipt: post the receipt first', 409);
    }
  }
  const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ? ORDER BY line_no').all(id);
  if (!lines.length) {
    throw new DomainError('no_lines',
      'المستند ده من غير سطور، فما يتصدرش: ضيف سطر واحد على الأقل الأول',
      'This document has no lines, so it cannot be issued: add at least one line first', 422);
  }
  const date = String(doc.issue_datetime).slice(0, 10);
  const period = await periodOf(date);
  await ensurePeriodOpen(db, companyId, period);

  // The rate this document is converted at, read once, before anything is written: the approval
  // rule is checked against the EGP figure, and the entry below is built from the same rate.
  const docCurrency = String(doc.currency || 'EGP').toUpperCase();
  const { rateOn, convertMinor } = await import('./fx.js');
  const onRate = docCurrency === 'EGP' ? { rate: 1, decimals: 2 } : await rateOn(db, companyId, docCurrency, date);
  const fxRate = Number(onRate.rate);
  const fxDecimals = Number(onRate.decimals ?? 2);
  const controlMinor = doc.doc_type === 'purchase_invoice'
    ? Number(doc.total_cents) - Number(doc.withheld_cents || 0)
    : Number(doc.total_cents);
  const egpTotal = convertMinor(controlMinor, fxRate, fxDecimals);

  // An approval rule is a control, not a decoration. A document at or above the rule's amount is
  // issued only after somebody with the right role has decided it: issuing raises the request the
  // first time and refuses until it is approved. Before this, a company could set "invoices over
  // 1,000 need the manager" and every invoice went through, because nothing in the issue path ever
  // asked. The request is raised OUTSIDE the transaction below on purpose: a refusal that rolls
  // back would take the request it just raised with it, and the person would be told to ask for an
  // approval that does not exist.
  {
    const AP = await import('./approvals.js');
    // The discount is measured against the line total before any discount, which is the number the
    // rule is written about: "anything over 10% off" means 10% of what the lines came to.
    const gross = Number(doc.subtotal_cents || 0);
    const discountPercent = gross > 0 ? (Number(doc.discount_cents || 0) * 100) / gross : 0;
    const check = await AP.needsApproval(db, companyId, doc.doc_type, egpTotal, { discountPercent });
    if (check.needed) {
      const found = (await AP.history(db, companyId, doc.doc_type, id))[0];
      if (!found) {
        // On a connection of its own: the throw below rolls back the attempt that raised it.
        await withSeparateConnection(db, async () => {
          await setTenant(db, companyId);
          await AP.requestApproval(db, companyId, { doc_type: doc.doc_type, doc_id: id, amount_cents: egpTotal, discount_percent: discountPercent }, actor || 'owner');
        });
        // The sentence names what the rule actually caught. A document that crosses both limits says
        // both: the person reading it is deciding on the numbers, and "over the amount" alone hid the
        // discount that made the invoice cheap enough to cross it (measured on the live proof company).
        const amountPart = `المبلغ ${(Number(egpTotal) / 100).toFixed(2)} أكبر من حد ${(Number(check.rule.min_amount_cents) / 100).toFixed(2)}`;
        const discountPart = `الخصم ${discountPercent.toFixed(1)}% أكبر من الحد المسموح (${check.rule.min_discount_percent}%)`;
        const amountPartEn = `The amount ${(Number(egpTotal) / 100).toFixed(2)} is over the ${(Number(check.rule.min_amount_cents) / 100).toFixed(2)} limit`;
        const discountPartEn = `the discount is ${discountPercent.toFixed(1)}%, over the ${check.rule.min_discount_percent}% this company allows`;
        const why = check.reason === 'discount'
          ? `${discountPart}، فالمستند محتاج اعتماد ${check.rule.approver_role}`
          : check.reason === 'both'
            ? `${amountPart} و${discountPart}، فالمستند محتاج اعتماد ${check.rule.approver_role}`
            : `المستند ده محتاج اعتماد ${check.rule.approver_role} قبل الإصدار — الطلب اتعمل واستنى القرار`;
        const whyEn = check.reason === 'discount'
          ? `${discountPartEn}, so it needs ${check.rule.approver_role} to decide — the request was raised and is waiting`
          : check.reason === 'both'
            ? `${amountPartEn} and ${discountPartEn}, so it needs ${check.rule.approver_role} to decide — the request was raised and is waiting`
            : `This document needs approval before it is issued — the request was raised and is waiting`;
        throw new DomainError('approval_required', why, whyEn);
      }
      if (found.status === 'rejected') {
        throw new DomainError('approval_rejected', 'طلب الاعتماد مرفوض، فالمستند مش هيتصدر', 'The approval was refused, so this document is not issued');
      }
      if (found.status !== 'approved') {
        throw new DomainError('approval_pending', 'طلب الاعتماد لسه مستني قرار', 'The approval request is still waiting for a decision');
      }
      // The decision was taken on a figure. If the document has changed since, the decision is
      // about a different document and does not carry over.
      if (Number(found.amount_cents) !== Number(egpTotal)) {
        throw new DomainError('approval_amount_changed',
          `الاعتماد كان على ${(Number(found.amount_cents) / 100).toFixed(2)} والمستند بقى ${(egpTotal / 100).toFixed(2)} — اطلب اعتماد تاني`,
          `The approval was for ${(Number(found.amount_cents) / 100).toFixed(2)} and the document is now ${(egpTotal / 100).toFixed(2)} — raise a new one`);
      }
    }
  }

  const postIt = () => tx(db, async () => {
    // A credit note is re-checked here, inside the transaction that issues it and with the original
    // document locked, because the create-time check can be walked around: two full drafts made
    // before either was issued both passed it, and both posted.
    if ((doc.doc_type === 'credit_note' || doc.doc_type === 'purchase_credit_note') && doc.reference_document_id) {
      const lockSql = db.driver === 'postgres'
        ? 'SELECT * FROM v_documents WHERE id = ? FOR UPDATE'
        : 'SELECT * FROM v_documents WHERE id = ?';
      const ref = await db.prepare(lockSql).get(doc.reference_document_id);
      if (!ref || !isLiveDocument(ref.status)) {
        throw new DomainError('no_reference',
          'الفاتورة الأصلية مش صادرة، فمفيش إشعار عليها',
          'The original document is not issued, so there is nothing to credit', 422);
      }
      await assertCreditNoteFits(db, companyId, doc.doc_type, ref, lines);
    }
    const year = Number(date.slice(0, 4));
    const seq = await nextNumber(db, companyId, doc.doc_type, year);
    const docNo = await docNoFor(doc.doc_type, year, seq);
    const ts = await nowIso();

    // Build the double entry from the document lines.
    const jlines = [];
    // Which entry line each document line became, so a stock line can be set to the movement's own
    // value below.
    const jlineOfLine = new Map();
    if (doc.doc_type === 'invoice') {
      jlines.push({ account_code: ACCOUNTS.ar, debit_cents: doc.total_cents, credit_cents: 0, description: docNo, partner_id: doc.partner_id });
      for (const l of lines) {
        if (l.net_cents) jlines.push({ account_code: l.account_code, debit_cents: 0, credit_cents: l.net_cents, description: l.description, tax_code_id: l.tax_code_id });
      }
      if (doc.tax_cents) jlines.push({ account_code: ACCOUNTS.vatOutput, debit_cents: 0, credit_cents: doc.tax_cents, description: docNo });
    } else if (doc.doc_type === 'credit_note') {
      for (const l of lines) {
        if (l.net_cents) jlines.push({ account_code: l.account_code, debit_cents: l.net_cents, credit_cents: 0, description: l.description, tax_code_id: l.tax_code_id });
      }
      if (doc.tax_cents) jlines.push({ account_code: ACCOUNTS.vatOutput, debit_cents: doc.tax_cents, credit_cents: 0, description: docNo });
      jlines.push({ account_code: ACCOUNTS.ar, debit_cents: 0, credit_cents: doc.total_cents, description: docNo, partner_id: doc.partner_id });
    } else if (doc.doc_type === 'purchase_credit_note') {
      // A supplier's credit note is a purchase invoice with the sides swapped: the expense (or the
      // stock) comes back out, the input VAT it carried comes off the VAT report, and what we owe
      // the supplier goes down.
      for (const l of lines) {
        if (l.net_cents) {
          jlineOfLine.set(l, jlines.length);
          jlines.push({ account_code: l.account_code, debit_cents: 0, credit_cents: l.net_cents, description: l.description, tax_code_id: l.tax_code_id });
        }
      }
      if (doc.tax_cents) jlines.push({ account_code: ACCOUNTS.vatInput, debit_cents: 0, credit_cents: doc.tax_cents, description: docNo });
      jlines.push({ account_code: ACCOUNTS.payable, debit_cents: doc.total_cents, credit_cents: 0, description: docNo, partner_id: doc.partner_id });
    } else {
      for (const l of lines) {
        if (l.net_cents) jlines.push({ account_code: l.account_code, debit_cents: l.net_cents, credit_cents: 0, description: l.description, tax_code_id: l.tax_code_id });
      }
      if (doc.tax_cents) jlines.push({ account_code: ACCOUNTS.vatInput, debit_cents: doc.tax_cents, credit_cents: 0, description: docNo });
      // What we owe the supplier is the invoice less what the law told us to withhold, and the
      // withheld part sits in 110802 until the monthly 41 pays it to the authority.
      const withheld = Number(doc.withheld_cents || 0);
      jlines.push({ account_code: ACCOUNTS.payable, debit_cents: 0, credit_cents: doc.total_cents - withheld, description: docNo, partner_id: doc.partner_id });
      if (withheld > 0) {
        jlines.push({ account_code: ACCOUNTS.withholdingTax, debit_cents: 0, credit_cents: withheld, description: `خصم وإضافة ${docNo}` });
      }
    }

    // A document in a foreign currency is converted once, here, at the rate on its own date: the
    // ledger is kept in EGP, so every line it posts is the EGP value of what the document says. The
    // document keeps its own currency and rate, because that is what was agreed with the customer.
    //
    // Settlement is NOT handled here. A payment against a foreign invoice converts at the payment's
    // own date, so when the two rates differ the receivable keeps a residue: that residue is the
    // realised exchange difference, and it stays in the control account until a company actually
    // holds a foreign balance and the owner decides which accounts it should post to. Deliberately
    // not a silent row in every company's chart.
    if (docCurrency !== 'EGP') {
      // The row keeps the rate the books were actually converted at, so the document and its entry
      // can never disagree about what the sale was worth in EGP.
      await db.prepare('UPDATE documents SET fx_rate = ? WHERE id = ?').run(fxRate, id);
      for (const l of jlines) {
        l.debit_cents = convertMinor(l.debit_cents, fxRate, fxDecimals);
        l.credit_cents = convertMinor(l.credit_cents, fxRate, fxDecimals);
      }
      // Converting each line on its own can leave a piastre between the two sides. The control
      // account takes it: the revenue and the tax stay exactly what the document says they are.
      const dr = jlines.reduce((n, l) => n + Number(l.debit_cents || 0), 0);
      const cr = jlines.reduce((n, l) => n + Number(l.credit_cents || 0), 0);
      const diff = dr - cr;
      const control = jlines.find((l) => String(l.account_code) === ACCOUNTS.ar || String(l.account_code) === ACCOUNTS.payable);
      if (control && diff !== 0) {
        if (Number(control.credit_cents) > 0) control.credit_cents += diff;
        else control.debit_cents -= diff;
      }
    }

    // Stock follows the document. A sales invoice takes the goods out of the branch at their
    // cost and posts that cost to cost of goods sold; a credit note puts them back and
    // reverses it; a purchase invoice brings them in at what was paid, and its own entry
    // already debits inventory through the line account. The movements are written with the
    // document's entry, so the stock report and the ledger point at the same entry.
    const stockRows = [];
    // Which cost function this company uses is read once for the whole document, from the same
    // module the stock screen uses. The path below is the same for both methods; only the number
    // that comes back differs.
    const { costForMovement, layerForReceipt } = await import('./fifo.js');
    if (doc.doc_type === 'invoice' || doc.doc_type === 'credit_note' || doc.doc_type === 'purchase_invoice'
        || doc.doc_type === 'purchase_credit_note') {
      const branchId = await branchForDocument(db, companyId, doc.branch_id);
      let cogsCents = 0;
      // What the document relieved the supplier of, less what the stock actually carried: the
      // difference is a rate difference on the supplier's balance, not a stock cost.
      let payableResidue = 0;
      for (const l of lines) {
        if (!l.item_id) continue;
        const item = await db.prepare('SELECT * FROM v_items WHERE id = ?').get(l.item_id);
        if (!item) continue;
        if (!isTrue(item.track_stock)) continue; // a service is not stocked
        const isPurchase = doc.doc_type === 'purchase_invoice' || doc.doc_type === 'purchase_credit_note';
        // A return puts goods back at the cost they left with, not at today's average: the credit
        // note names the sale it reverses, and that sale's movement carries the layer cost it took.
        let returnedCost = null;
        if ((doc.doc_type === 'credit_note' || doc.doc_type === 'purchase_credit_note') && doc.reference_document_id) {
          // A sale's credit note puts goods back in at the cost they left with, so it reads the
          // outward movement of the invoice it reverses. A supplier's credit note sends goods out,
          // so it reads the inward movement that brought them in.
          const was = await db.prepare(`SELECT unit_cost_cents FROM stock_movements
                                         WHERE company_id = ? AND ref_id = ? AND item_id = ? AND kind = ?
                                         ORDER BY id DESC LIMIT 1`)
            .get(companyId, doc.reference_document_id, item.id, doc.doc_type === 'credit_note' ? 'out' : 'in');
          if (was && Number(was.unit_cost_cents) > 0) returnedCost = Number(was.unit_cost_cents);
        }
        // A purchase in a foreign currency brings stock in at what it cost in EGP, not at the
        // foreign figure: the inventory account was debited the converted value.
        const kind = doc.doc_type === 'credit_note' ? 'in'
          : doc.doc_type === 'purchase_credit_note' ? 'out' : (isPurchase ? 'in' : 'out');
        // The stock check comes before the arithmetic, and that order is the fix, not the tidiness:
        // a quantity larger than the shelf holds used to be multiplied by the unit cost first, and
        // on Postgres the product left an integer column behind ("value 24999975000 is out of range
        // for type integer") before the check could refuse. A sale that cannot happen is refused in
        // the product's own words, never with the database's.
        if (kind === 'out') {
          // Selling more than the branch holds means a purchase invoice is missing. Saying so
          // is better than posting a sale against stock that is not there.
          const onHand = (await db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS q
                                              FROM v_stock_movements WHERE item_id = ? AND branch_id = ?`).get(item.id, branchId)).q;
          if (l.quantity_milli > Number(onHand)) {
            throw new DomainError('no_stock',
              `لا يوجد رصيد كافٍ من ${item.name_ar} في هذا الفرع: المتاح ${Number(onHand) / 1000}`,
              `Not enough ${item.name_en} in this branch: ${Number(onHand) / 1000} on hand`, 409);
          }
        }
        // A credit note - a customer's or a supplier's - puts goods back at the cost they went out
        // or came in at, not at the price on the document: the document's price is what the return
        // is settled at, and the difference is a price difference, not a stock cost.
        const cost = returnedCost != null ? returnedCost
          : (isPurchase
            ? Math.round((((l.net_cents || 0) * fxRate) * 1000) / Math.max(1, l.quantity_milli))
            : ((await balanceUnitCost(db, item.id)) ?? (item.unit_cost_cents || 0)));
        const priced = await costForMovement(db, companyId, {
          kind, itemId: item.id, branchId, quantity_milli: l.quantity_milli, unitCostCents: cost,
        });
        const value = priced.value_cents;
        // A supplier's credit note comes back at the cost the goods went in at, and the note itself
        // is settled at its own rate. The inventory line takes the movement's value - the two may
        // never disagree - and the supplier's balance keeps the difference, the way a settlement
        // difference stays in the control account.
        if (doc.doc_type === 'purchase_credit_note') {
          const idx = jlineOfLine.get(l);
          const relieved = idx == null ? 0 : Number(jlines[idx].credit_cents || 0);
          if (idx != null && relieved !== value) {
            payableResidue += relieved - value;
            jlines[idx].credit_cents = value;
          }
        }
        if (!isPurchase && value) cogsCents += doc.doc_type === 'credit_note' ? -value : value;
        stockRows.push({ itemId: item.id, branchId, kind, qty: l.quantity_milli,
          cost: priced.unit_cost_cents, value, method: priced.method });
      }
      if (payableResidue !== 0) {
        const pay = jlines.find((x) => String(x.account_code) === ACCOUNTS.payable);
        if (pay) pay.debit_cents -= payableResidue;
      }
      if (cogsCents > 0) {
        jlines.push({ account_code: ACCOUNTS.cogs, debit_cents: cogsCents, credit_cents: 0, description: docNo });
        jlines.push({ account_code: ACCOUNTS.inventory, debit_cents: 0, credit_cents: cogsCents, description: docNo });
      } else if (cogsCents < 0) {
        jlines.push({ account_code: ACCOUNTS.inventory, debit_cents: -cogsCents, credit_cents: 0, description: docNo });
        jlines.push({ account_code: ACCOUNTS.cogs, debit_cents: 0, credit_cents: -cogsCents, description: docNo });
      }
    }

    // Number, then post. The document row is still a draft so the update is allowed.
    await db.prepare(`UPDATE documents SET doc_no = ?, year = ?, seq = ?, status = 'issued', issued_at = ? WHERE id = ?`)
      .run(docNo, year, seq, ts, id);

    const entryNo = await nextEntryNumber(db, companyId, year);
    const eInfo = await db.prepare(`INSERT INTO journal_entries
      (company_id, entry_no, year, entry_date, period, memo, source, source_id, status, created_at, posted_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`)
      .run(companyId, entryNo, year, date, period, docNo, doc.doc_type, id, ts, ts, actor || 'system');
    const entryId = Number(eInfo.lastInsertRowid);
    for (let i = 0; i < jlines.length; i += 1) {
      const l = jlines[i];
      await db.prepare(`INSERT INTO journal_lines (company_id, entry_id, line_no, account_code, debit_cents, credit_cents, description, partner_id, tax_code_id, fixed_asset_id)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(companyId, entryId, i + 1, l.account_code, l.debit_cents, l.credit_cents, l.description,
             l.partner_id || null, l.tax_code_id || null, l.fixed_asset_id || null);
    }
    await db.prepare('UPDATE documents SET journal_entry_id = ? WHERE id = ?').run(entryId, id);
    for (const r of stockRows) {
      const info = await db.prepare(`INSERT INTO stock_movements
        (company_id, item_id, branch_id, moved_on, kind, ref_type, ref_id, quantity_milli, unit_cost_cents, value_cents, journal_entry_id, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(companyId, r.itemId, r.branchId, date, r.kind, doc.doc_type, id, r.qty, r.cost, r.value, entryId, docNo, ts);
      // The layer points at the movement that created it, and only a fifo company keeps layers.
      await layerForReceipt(db, companyId, { method: r.method, kind: r.kind, itemId: r.itemId,
        branchId: r.branchId, movementId: Number(info.lastInsertRowid), date,
        quantity_milli: r.qty, unitCostCents: r.cost });
      // The item's stored cost is the balance's cost, refreshed on every movement rather than on
      // purchases alone.
      await syncItemCost(db, companyId, r.itemId);
    }
    // The writer checks its own work: the storage trigger closes a balanced posted entry to new
    // lines, and this proves the entry just written holds - in the same transaction, so a failure
    // takes the whole issue with it.
    await assertEntryBalanced(db, companyId, entryId, jlines.length,
      jlines.reduce((s, l) => s + Number(l.debit_cents || 0), 0));
    await db.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ? AND status = 'draft'").run(entryId);
    await audit(db, companyId, 'document', id, 'issue', actor, { docNo, entryNo, total: doc.total_cents });
    return { doc_no: docNo, journal_entry_id: entryId };
  });
  // The transaction has already rolled back by the time this catches; what is left is to say what
  // happened in words instead of handing the driver's error to the person.
  try {
    return await postIt();
  } catch (err) {
    throw issueError(err);
  }
}

// The branch a document belongs to: the one it names, else the company's default branch.
async function branchForDocument(db, companyId, branchId) {
  const wanted = Number(branchId) || 0;
  if (wanted) {
    const b = await db.prepare('SELECT * FROM v_branches WHERE id = ?').get(wanted);
    if (b) return b.id;
  }
  let b = await db.prepare('SELECT * FROM v_branches ORDER BY is_default DESC, id LIMIT 1').get();
  if (!b) {
    await db.prepare(`INSERT INTO branches (company_id, code, name_ar, name_en, is_default, created_at)
                      VALUES (?, 'MAIN', 'الفرع الرئيسي', 'Main branch', ?, ?)`).run(companyId, boolFlag(db, true), await nowIso());
    b = await db.prepare('SELECT * FROM v_branches ORDER BY is_default DESC, id LIMIT 1').get();
  }
  return b.id;
}

// A wrong document is never deleted: in the books the number and the trail have to survive.
//
// A draft that never posted is marked cancelled - the row stays, the list keeps it, and the audit
// log says who did it and when. An issued invoice cannot be un-posted, so it is cancelled the only
// way the books allow: a credit note against it for everything still outstanding. The invoice keeps
// its number, the credit note reverses the money and the tax, and the two stay linked, which is why
// nothing has to be marked "cancelled" that a report would then have to remember to ignore.
export async function cancelDocument(db, companyId, id, actor = 0, now = new Date()) {
  await setTenant(db, companyId);
  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(id);
  if (!doc) throw new DomainError('missing', 'المستند غير موجود', 'Document not found', 404);
  if (doc.status === 'cancelled') {
    throw new DomainError('already_cancelled', 'المستند ملغى بالفعل', 'This document is already cancelled', 409);
  }
  if (!isLiveDocument(doc.status)) {
    // A document that carries an entry is in the books, whatever its status says.
    if (doc.journal_entry_id) {
      throw new DomainError('has_entry',
        'المستند ده مرحّل بقيد، فمش مسودة - صحّحه بإشعار دائن بدل الإلغاء',
        'This document is posted to an entry, so it is not a draft: correct it with a credit note instead', 409);
    }
    await tx(db, async () => {
      await db.prepare("UPDATE documents SET status = 'cancelled' WHERE id = ?").run(id);
      await audit(db, companyId, 'document', id, 'cancel', actor, { was: doc.status, doc_no: doc.doc_no || null });
    });
    return { cancelled: true, creditNoteId: null, was: doc.status };
  }
  if (doc.doc_type !== 'invoice' && doc.doc_type !== 'purchase_invoice') {
    throw new DomainError('not_cancellable',
      'الإشعار الدائن نفسه مايتلغيش - لو غلط، أصدر إشعارًا جديدًا يصحّحه',
      'A credit note is not cancelled: if it is wrong, issue another one that corrects it', 409);
  }
  const creditType = doc.doc_type === 'invoice' ? 'credit_note' : 'purchase_credit_note';
  const credited = Number((await db.prepare(`SELECT COALESCE(SUM(total_cents),0) AS n FROM v_documents
        WHERE reference_document_id = ? AND status IN ${LIVE_SQL} AND doc_type = ?`).get(id, creditType)).n);
  if (credited > 0) {
    throw new DomainError('already_credited',
      'فيه إشعار دائن على المستند ده بالفعل - أصدر إشعارًا بالباقي من شاشة المستند',
      'This document already carries a credit note: issue a credit note for the rest from the document screen', 409);
  }
  const lines = await db.prepare('SELECT * FROM v_document_lines WHERE document_id = ? ORDER BY line_no').all(id);
  if (!lines.length) {
    throw new DomainError('no_lines', 'المستند مفيهوش سطور', 'This document has no lines', 409);
  }
  const made = await createDocument(db, companyId, {
    doc_type: creditType,
    partner_id: doc.partner_id,
    reference_document_id: id,
    issue_datetime: now.toISOString(),
    branch_id: doc.branch_id,
    notes: doc.doc_type === 'invoice' ? 'إلغاء الفاتورة' : 'إلغاء فاتورة الشراء',
    lines: lines.map((l) => ({
      item_id: l.item_id,
      description: l.description,
      item_type: l.item_type,
      item_code: l.item_code,
      unit: l.unit,
      quantity_milli: l.quantity_milli,
      unit_price_cents: l.unit_price_cents,
      discount_cents: l.discount_cents,
      tax_code_id: l.tax_code_id,
    })),
  }, actor);
  await issueDocument(db, companyId, made, actor);
  await audit(db, companyId, 'document', id, 'cancel_by_credit_note', actor, { credit_note_id: made, doc_no: doc.doc_no || null });
  return { cancelled: false, creditNoteId: made, was: doc.status };
}

export async function markEtaState(db, companyId, docId, state, patch = {}) {
  await setTenant(db, companyId);
  await db.prepare(`UPDATE documents SET eta_state = ?, eta_uuid = COALESCE(?, eta_uuid), eta_long_id = COALESCE(?, eta_long_id),
              eta_submitted_at = COALESCE(?, eta_submitted_at) WHERE id = ?`)
    .run(state, patch.eta_uuid || null, patch.eta_long_id || null, patch.eta_submitted_at || null, docId);
}

// ---------- reports ----------

export async function trialBalance(db, companyId, asOf) {
  await setTenant(db, companyId);
  const rows = await db.prepare(`SELECT a.code, a.name_ar, a.name_en, a.type,
      COALESCE(SUM(l.debit_cents), 0) AS debit, COALESCE(SUM(l.credit_cents), 0) AS credit
    FROM v_accounts a LEFT JOIN v_journal_lines l ON l.account_code = a.code
      AND l.entry_id IN (SELECT id FROM v_journal_entries WHERE entry_date <= ?)
    GROUP BY a.code, a.name_ar, a.name_en, a.type
    HAVING COALESCE(SUM(l.debit_cents), 0) <> 0 OR COALESCE(SUM(l.credit_cents), 0) <> 0
    ORDER BY a.code`).all(asOf);
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  return { rows, totalDebit, totalCredit, balanced: totalDebit === totalCredit };
}

// The report by cost centre: revenue, expense and the difference for each centre in a
// period, from the same lines the income statement reads. The close and its reversal are
// left out, exactly as they are there, so a closed period still reports what it traded.
export async function costCenterReport(db, companyId, period) {
  await setTenant(db, companyId);
  const { from, to } = periodRange(period);
  const rows = await db.prepare(`SELECT l.cost_center AS code,
      COALESCE(SUM(CASE WHEN a.type = 'revenue' THEN l.credit_cents - l.debit_cents ELSE 0 END), 0) AS revenue,
      COALESCE(SUM(CASE WHEN a.type = 'expense' THEN l.debit_cents - l.credit_cents ELSE 0 END), 0) AS expense
    FROM v_journal_lines l
    JOIN v_journal_entries e ON e.id = l.entry_id
    JOIN v_accounts a ON a.code = l.account_code
    WHERE e.entry_date >= ? AND e.entry_date <= ? AND a.type IN ('revenue','expense')
      AND e.source NOT IN ('closing','reopen')
    GROUP BY l.cost_center
    ORDER BY l.cost_center`).all(from, to);
  const named = await db.prepare('SELECT * FROM v_cost_centers').all();
  const byCode = new Map(named.map((c) => [c.code, c]));
  const lines = rows.map((r) => ({
    code: r.code || null,
    name_ar: r.code ? (byCode.get(r.code) || {}).name_ar || r.code : 'بدون مركز',
    name_en: r.code ? (byCode.get(r.code) || {}).name_en || r.code : 'No cost centre',
    revenue: Number(r.revenue),
    expense: Number(r.expense),
    net: Number(r.revenue) - Number(r.expense),
  }));
  // A centre with no movement is still listed, so the screen shows the whole list.
  for (const c of named) {
    if (!lines.some((l) => l.code === c.code)) {
      lines.push({ code: c.code, name_ar: c.name_ar, name_en: c.name_en, revenue: 0, expense: 0, net: 0 });
    }
  }
  lines.sort((a, b) => String(a.code || 'zzz').localeCompare(String(b.code || 'zzz')));
  return {
    period, from, to, lines,
    totalRevenue: lines.reduce((s, l) => s + l.revenue, 0),
    totalExpense: lines.reduce((s, l) => s + l.expense, 0),
    totalNet: lines.reduce((s, l) => s + l.net, 0),
  };
}

// One centre, one period: every line that carried it, with the entry that caused it.
export async function costCenterMovements(db, companyId, code, period) {
  await setTenant(db, companyId);
  const { from, to } = periodRange(period);
  const center = code === '-' ? null : (await db.prepare('SELECT * FROM v_cost_centers WHERE code = ?').get(code));
  if (code !== '-' && !center) throw new DomainError('no_center', `مركز التكلفة ${code} غير موجود`, `Cost centre ${code} not found`, 404);
  const rows = await db.prepare(`SELECT e.id AS entry_id, e.entry_no, e.year, e.entry_date, e.source,
        l.account_code, a.name_ar, a.name_en, a.type, l.description, l.debit_cents, l.credit_cents
      FROM v_journal_lines l
      JOIN v_journal_entries e ON e.id = l.entry_id
      JOIN v_accounts a ON a.code = l.account_code
      WHERE e.entry_date >= ? AND e.entry_date <= ? AND e.source NOT IN ('closing','reopen')
        AND ${code === '-' ? 'l.cost_center IS NULL' : 'l.cost_center = ?'}
      ORDER BY e.entry_date, e.id, l.line_no`).all(...(code === '-' ? [from, to] : [from, to, code]));
  let revenue = 0;
  let expense = 0;
  for (const r of rows) {
    if (r.type === 'revenue') revenue += Number(r.credit_cents) - Number(r.debit_cents);
    else if (r.type === 'expense') expense += Number(r.debit_cents) - Number(r.credit_cents);
  }
  return { center, code, period, from, to, rows, revenue, expense, net: revenue - expense };
}

// Drill-down: one account, one period. Opening balance from everything before it, then
// every movement with the entry that caused it, then the closing balance. The running
// balance follows the account's normal side, so an asset reads up and a liability reads up
// as it grows, the way the statement above it reads.
export async function accountMovements(db, companyId, code, period) {
  await setTenant(db, companyId);
  const account = await db.prepare('SELECT * FROM v_accounts WHERE code = ?').get(code);
  if (!account) throw new DomainError('no_account', `الحساب ${code} غير موجود`, `Account ${code} not found`, 404);
  const { from, to } = periodRange(period);
  const sign = account.normal_side === 'debit' ? 1 : -1;
  const before = await db.prepare(`SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
     WHERE l.account_code = ? AND e.entry_date < ?`).get(code, from);
  const rows = await db.prepare(`SELECT e.id AS entry_id, e.entry_no, e.year, e.entry_date, e.source, e.memo,
        l.description, l.debit_cents, l.credit_cents
      FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
     WHERE l.account_code = ? AND e.entry_date >= ? AND e.entry_date <= ?
     ORDER BY e.entry_date, e.id, l.line_no`).all(code, from, to);
  let running = sign * Number(before.net);
  const opening = running;
  let debit = 0;
  let credit = 0;
  const lines = rows.map((r) => {
    debit += Number(r.debit_cents);
    credit += Number(r.credit_cents);
    running += sign * (Number(r.debit_cents) - Number(r.credit_cents));
    return { ...r, debit_cents: Number(r.debit_cents), credit_cents: Number(r.credit_cents), balance: running };
  });
  return { account, period, from, to, opening, lines, debit, credit, closing: running };
}

// The period immediately before this one, as a month string. Used as the default
// comparison period, so a statement always has something to be read against.
export function previousPeriod(period) {
  const [y, m] = String(period).split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export async function latestEntryPeriod(db, companyId) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT MAX(entry_date) AS d FROM v_journal_entries').get();
  return row && row.d ? String(row.d).slice(0, 7) : null;
}

// The month it is right now, in Cairo. A screen that opens on "this month" has to use the month the
// person in front of it is living in, not UTC's idea of it.
export function currentPeriod(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit' })
    .format(now);
}

// One rule for which period a screen opens on, and it is the current month.
//
// Before this the default was the month of the latest posted entry, which sounds right and is not:
// one entry dated in the future moved every screen into a month with nothing in it, so a report
// opened on January and read zero while the books were in December. A person opening their books
// expects this month. If nothing has happened in it, the screen says so; that is information, not a
// reason to jump somewhere else without being asked.
//
// The rule, in order:
//   1. the month named in the URL, which the caller reads before ever getting here;
//   2. this month, whether or not anything is in it, and whether it is open or closed - a closed
//      month is shown as closed rather than skipped;
//   3. this month is not in any open year at all (the whole year is closed): the last month with
//      posted entries, never a month in the future;
//   4. this month.
export async function defaultPeriod(db, companyId, now = new Date()) {
  await setTenant(db, companyId);
  const current = currentPeriod(now);
  const rows = await db.prepare('SELECT period, status FROM v_periods').all();
  const mine = rows.find((r) => String(r.period) === current);
  if (mine) return current;
  const year = current.slice(0, 4);
  const inYear = rows.filter((r) => String(r.period).slice(0, 4) === year);
  if (!inYear.length || inYear.some((r) => String(r.status) !== 'closed')) return current;
  const latest = await db.prepare('SELECT MAX(entry_date) AS d FROM v_journal_entries WHERE substr(entry_date, 1, 7) <= ?')
    .get(current);
  return latest && latest.d ? String(latest.d).slice(0, 7) : current;
}

export async function vatReport(db, companyId, period) {
  await setTenant(db, companyId);
  const docs = await db.prepare(`SELECT * FROM v_documents WHERE status IN ${LIVE_SQL} AND substr(issue_datetime, 1, 7) = ?`).all(period);
  const sales = docs.filter((d) => d.doc_type === 'invoice');
  const credits = docs.filter((d) => d.doc_type === 'credit_note');
  const purchases = docs.filter((d) => d.doc_type === 'purchase_invoice');
  const purchaseCredits = docs.filter((d) => d.doc_type === 'purchase_credit_note');

  const outRate = new Map();
  const inRate = new Map();
  const addLine = (bucket, l, sign) => {
    const key = `${l.tax_rate_bp}`;
    if (!bucket.has(key)) bucket.set(key, { rate_bp: l.tax_rate_bp, base: 0, tax: 0 });
    const b = bucket.get(key);
    b.base += sign * l.net_cents;
    b.tax += sign * l.tax_cents;
  };

  // One grouped query for every line in the period, instead of one query per document.
  // The per-document loop was 3,006 queries on a 3,000-invoice month.
  const byRate = await db.prepare(`SELECT d.doc_type, l.tax_rate_bp AS tax_rate_bp,
      SUM(l.net_cents) AS net_cents, SUM(l.tax_cents) AS tax_cents
    FROM v_documents d JOIN v_document_lines l ON l.document_id = d.id
    WHERE d.status IN ${LIVE_SQL} AND substr(d.issue_datetime, 1, 7) = ?
    GROUP BY d.doc_type, l.tax_rate_bp`).all(period);
  for (const row of byRate) {
    if (row.doc_type === 'invoice') addLine(outRate, row, 1);
    else if (row.doc_type === 'credit_note') addLine(outRate, row, -1);
    else if (row.doc_type === 'purchase_invoice') addLine(inRate, row, 1);
    else if (row.doc_type === 'purchase_credit_note') addLine(inRate, row, -1);
  }

  // A document with no lines still carries its tax in the header, and the card below reads the
  // header. The rate table read the lines only, so a line-less purchase invoice vanished from the
  // detail while the card counted it: 4,000.00 / 560.00 of detail beside a card of 910.00. The table
  // now carries every document the card counts; a document with no lines sits in a bucket derived
  // from its own header, so the two numbers cannot disagree.
  const withoutLines = await db.prepare(`SELECT d.doc_type, d.net_cents, d.tax_cents
      FROM v_documents d
      WHERE d.status IN ${LIVE_SQL} AND substr(d.issue_datetime, 1, 7) = ?
        AND NOT EXISTS (SELECT 1 FROM v_document_lines l WHERE l.document_id = d.id)`).all(period);
  for (const row of withoutLines) {
    const netCents = Number(row.net_cents) || 0;
    const taxCents = Number(row.tax_cents) || 0;
    const rateBp = netCents > 0 ? Math.round((taxCents * 10000) / netCents) : 0;
    const sign = row.doc_type === 'credit_note' || row.doc_type === 'purchase_credit_note' ? -1 : 1;
    addLine(row.doc_type === 'invoice' || row.doc_type === 'credit_note' ? outRate : inRate,
      { tax_rate_bp: rateBp, net_cents: netCents, tax_cents: taxCents }, sign);
  }

  const outputTax = sales.reduce((s, d) => s + d.tax_cents, 0) - credits.reduce((s, d) => s + d.tax_cents, 0);
  const inputTax = purchases.reduce((s, d) => s + d.tax_cents, 0)
    - purchaseCredits.reduce((s, d) => s + d.tax_cents, 0);
  const net = outputTax - inputTax;

  // The same numbers, straight from the ledger, to prove the report ties to the entries.
  const ledger = await db.prepare(`SELECT l.account_code AS code,
      COALESCE(SUM(l.credit_cents - l.debit_cents), 0) AS net
    FROM v_journal_lines l JOIN v_journal_entries e ON e.id = l.entry_id
    WHERE l.account_code IN (?, ?) AND e.period = ?
    GROUP BY l.account_code`).all(ACCOUNTS.vatOutput, ACCOUNTS.vatInput, period);
  const netOf = (code) => Number((ledger.find((r) => r.code === code) || { net: 0 }).net);
  const ledgerOutput = netOf(ACCOUNTS.vatOutput);
  const ledgerInput = -netOf(ACCOUNTS.vatInput);

  const unsubmitted = sales.concat(credits).filter((d) => d.eta_state === 'not_submitted' || d.eta_state === 'pending_credentials');

  // Withholding tax is a different tax with a different form (41), but it is read in the same
  // monthly sitting, so the report carries it: what was withheld in the period, and from which
  // supplier, with the tax registration number the form asks for.
  const withheld = purchases.reduce((s, d) => s + Number(d.withheld_cents || 0), 0);
  const withheldByPartner = await db.prepare(`SELECT p.name_ar, p.name_en, p.rin, SUM(d.withheld_cents) AS amount
      FROM v_documents d JOIN v_partners p ON p.id = d.partner_id
      WHERE d.company_id = ? AND d.doc_type = 'purchase_invoice' AND d.status IN ${LIVE_SQL}
        AND substr(d.issue_datetime, 1, 7) = ? AND d.withheld_cents > 0
      GROUP BY p.id, p.name_ar, p.name_en, p.rin ORDER BY amount DESC`).all(companyId, period);

  return {
    period,
    salesCount: sales.length,
    creditCount: credits.length,
    purchaseCount: purchases.length,
    salesBase: sales.reduce((s, d) => s + d.net_cents, 0) - credits.reduce((s, d) => s + d.net_cents, 0),
    outputTax,
    inputTax,
    net,
    ledgerOutput,
    ledgerInput,
    reconciles: outputTax === ledgerOutput && inputTax === ledgerInput,
    outRate: [...outRate.values()].sort((a, b) => b.rate_bp - a.rate_bp),
    inRate: [...inRate.values()].sort((a, b) => b.rate_bp - a.rate_bp),
    withheld,
    withheldByPartner: withheldByPartner.map((r) => ({
      name: r.name_ar, name_en: r.name_en, rin: r.rin, amount_cents: Number(r.amount),
    })),
    unsubmitted,
    sales,
    credits,
    purchases,
  };
}

// Revenue and output VAT by month, oldest first, for the dashboard trend.
//
// The window is twelve consecutive months ending at the period being looked at, and
// months with no entries come back as zero. A chart that only plots the months that
// happen to have data changes shape as the ledger fills, and its bars drift apart.
export async function revenueSeries(db, companyId, months = 12, endPeriod = null) {
  await setTenant(db, companyId);
  const lastRow = endPeriod ? null : await db.prepare('SELECT MAX(period) AS p FROM v_journal_entries').get();
  const end = endPeriod || (lastRow && lastRow.p) || new Date().toISOString().slice(0, 7);
  // Revenue is every account the chart calls revenue, not the two this product happens to ship.
  // A company that adds "other revenue" (4300, an export account, a scrap-sales account) saw its
  // money missing from the one chart on the dashboard, while every other report counted it: the
  // total was a list of codes, and a list is always one account out of date.
  const rows = await db.prepare(`SELECT e.period AS period,
      COALESCE(SUM(CASE WHEN a.type = 'revenue' THEN l.credit_cents - l.debit_cents ELSE 0 END), 0) AS revenue,
      COALESCE(SUM(CASE WHEN l.account_code = '${ACCOUNTS.vatOutput}' THEN l.credit_cents - l.debit_cents ELSE 0 END), 0) AS vat
    FROM v_journal_entries e
    JOIN v_journal_lines l ON l.entry_id = e.id
    JOIN v_accounts a ON a.code = l.account_code
    WHERE e.period <= ?
    GROUP BY e.period ORDER BY e.period DESC LIMIT ?`).all(end, months);
  const byPeriod = new Map(rows.map((r) => [r.period, r]));
  const [y, m] = String(end).split('-').map(Number);
  const out = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const period = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const hit = byPeriod.get(period);
    out.push({ period, revenue: hit ? hit.revenue : 0, vat: hit ? hit.vat : 0 });
  }
  return out;
}

// ---------- financial statements ----------
// Both read the same lines as the trial balance. There is no second set of numbers and
// no separate export: if the balance sheet does not balance, the screen says so instead
// of hiding it, because that means the books are wrong.

export function periodRange(period) {
  const [y, m] = String(period).split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, '0')}` };
}

async function accountBalances(db, from, to, { withoutClosing = false } = {}) {
  // A closing entry zeroes revenue and expense on purpose, and a reopened period carries a reversal
  // of that closing entry dated the first day of the next period. Neither is a business transaction:
  // the income statement has to report what the period earned, so it asks for the balances without
  // both. Leaving the reversal in counted a reopened month twice - once in its own month, with the
  // close excluded, and again in the next month through the reversal that credits the revenue back.
  // A business that earned 1,000.00 in November and nothing in December read 1,000.00 in both.
  // The other reports already exclude the pair; this one did not.
  const sourceFilter = withoutClosing ? " AND source NOT IN ('closing','reopen')" : '';
  const rows = await db.prepare(`SELECT a.code, a.name_ar, a.name_en, a.type,
      COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS net
    FROM v_accounts a LEFT JOIN v_journal_lines l ON l.account_code = a.code
      AND l.entry_id IN (SELECT id FROM v_journal_entries
                          WHERE entry_date >= ? AND entry_date <= ?${sourceFilter})
    GROUP BY a.code, a.name_ar, a.name_en, a.type
    ORDER BY a.code`).all(from, to);
  // An asset or an expense reads positive when debits exceed credits; a liability, an
  // equity account or a revenue account reads positive the other way round.
  return rows.map((r) => ({
    ...r,
    balance: (r.type === 'asset' || r.type === 'expense') ? r.net : -r.net,
  }));
}

export async function latestEntryDate(db, companyId) {
  await setTenant(db, companyId);
  const row = await db.prepare('SELECT MAX(entry_date) AS d FROM v_journal_entries').get();
  return row && row.d ? String(row.d) : null;
}

export async function incomeStatement(db, companyId, from, to) {
  await setTenant(db, companyId);
  const rows = await accountBalances(db, from, to, { withoutClosing: true });
  const revenue = rows.filter((r) => r.type === 'revenue' && r.balance !== 0);
  const expense = rows.filter((r) => r.type === 'expense' && r.balance !== 0);
  const totalRevenue = revenue.reduce((s, r) => s + r.balance, 0);
  const totalExpense = expense.reduce((s, r) => s + r.balance, 0);
  return { from, to, revenue, expense, totalRevenue, totalExpense, net: totalRevenue - totalExpense };
}

export async function balanceSheet(db, companyId, asOf) {
  await setTenant(db, companyId);
  const rows = await accountBalances(db, '0001-01-01', asOf);
  const pick = (type) => rows.filter((r) => r.type === type && r.balance !== 0);
  const assets = pick('asset');
  const liabilities = pick('liability');
  const equity = pick('equity');
  const totalAssets = assets.reduce((s, r) => s + r.balance, 0);
  const totalLiabilities = liabilities.reduce((s, r) => s + r.balance, 0);
  const totalEquity = equity.reduce((s, r) => s + r.balance, 0);
  // Profit since the books opened has not been closed to equity yet, so it belongs on
  // the equity side of the equation until someone posts a closing entry.
  const profit = rows.filter((r) => r.type === 'revenue').reduce((s, r) => s + r.balance, 0)
    - rows.filter((r) => r.type === 'expense').reduce((s, r) => s + r.balance, 0);
  const totalEquityAndProfit = totalEquity + profit;
  return {
    asOf, assets, liabilities, equity,
    totalAssets, totalLiabilities, totalEquity, profit, totalEquityAndProfit,
    balanced: totalAssets === totalLiabilities + totalEquityAndProfit,
  };
}

// What the bar's bell counts: issued documents the tax authority has not received yet.
export async function countUnsubmitted(db, companyId) {
  await setTenant(db, companyId);
  const row = await db.prepare("SELECT COUNT(*) AS n FROM v_documents WHERE status IN ${LIVE_SQL} AND eta_state = 'not_submitted'").get();
  return Number((row && row.n) || 0);
}

// One search across the three things a person types into the bar looking for: a document
// number, a party's name, or a memo on an entry. Each list is capped; a search is a way
// to reach a record, not a way to read the ledger.
export async function search(db, companyId, q) {
  await setTenant(db, companyId);
  const like = `%${q}%`;
  const docs = await db.prepare(`SELECT d.id, d.doc_type, d.doc_no, d.total_cents, d.issue_datetime, d.status, d.eta_state,
      p.name_ar AS partner_name_ar, p.name_en AS partner_name_en
    FROM v_documents d JOIN v_partners p ON p.id = d.partner_id
    WHERE d.doc_no LIKE ? OR p.name_ar LIKE ? OR p.name_en LIKE ?
    ORDER BY d.issue_datetime DESC, d.id DESC LIMIT 20`).all(like, like, like);
  const partners = await db.prepare(`SELECT id, kind, name_ar, name_en, rin FROM v_partners
    WHERE name_ar LIKE ? OR name_en LIKE ? OR COALESCE(rin, '') LIKE ? ORDER BY name_ar LIMIT 20`).all(like, like, like);
  const entries = await db.prepare(`SELECT id, year, entry_no, entry_date, memo FROM v_journal_entries
    WHERE COALESCE(memo, '') LIKE ? OR CAST(entry_no AS TEXT) LIKE ? ORDER BY entry_date DESC LIMIT 15`).all(like, like);
  return { docs, partners, entries };
}

// The few rows the list under the search field shows: an account, a contact, an invoice number.
// Same three sources the search page answers from, cut to what fits under a field and asked on
// every third letter typed (search-box pass, 25 Dec 2026).
export async function searchSuggest(db, companyId, q) {
  await setTenant(db, companyId);
  const like = `%${q}%`;
  const accounts = await db.prepare(`SELECT code, name_ar, name_en, postable FROM v_accounts
    WHERE code LIKE ? OR name_ar LIKE ? OR name_en LIKE ? ORDER BY code LIMIT 4`).all(like, like, like);
  const partners = await db.prepare(`SELECT id, kind, name_ar, name_en FROM v_partners
    WHERE name_ar LIKE ? OR name_en LIKE ? ORDER BY name_ar LIMIT 4`).all(like, like);
  const docs = await db.prepare(`SELECT d.id, d.doc_no, p.name_ar AS partner_name_ar, p.name_en AS partner_name_en
    FROM v_documents d JOIN v_partners p ON p.id = d.partner_id
    WHERE d.doc_no LIKE ? ORDER BY d.issue_datetime DESC, d.id DESC LIMIT 4`).all(like);
  return { accounts, partners, docs };
}

export async function dashboard(db, companyId, period) {
  await setTenant(db, companyId);
  const vat = await vatReport(db, companyId, period);
  const docs = await listDocuments(db, companyId, { limit: 6 });
  const entries = await listEntries(db, companyId, 5);
  const tb = await trialBalance(db, companyId, '9999-12-31');
  const series = await revenueSeries(db, companyId, 12, period);
  return { vat, docs, entries, tb, period, series };
}

// ---------- payments and the point of sale ----------

const PAY_METHODS = { cash: ACCOUNTS.cash, card: ACCOUNTS.banks, bank: ACCOUNTS.banks, wallet: ACCOUNTS.banks };

export async function recordPayment(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const docId = Number(input.document_id);
  const doc = docId ? await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(docId) : null;
  if (!doc) throw new DomainError('missing', 'المستند غير موجود', 'Document not found', 404);
  // One standard for "a real document", asked in one place: a submitted, accepted or returned
  // invoice is live in every report, so it is payable too (src/document-status.js).
  if (!isLiveDocument(doc.status)) throw new DomainError('not_issued', 'لا يُسدَّد إلا مستند صادر', 'Only a live document can be paid', 409);
  // Both sides of the book take money: a customer pays us against a sales invoice, we pay a supplier
  // against a purchase invoice. Refusing the second one left a purchase invoice that could be marked
  // received and never paid, so the payables and the cash flow were missing every supplier payment.
  if (doc.doc_type !== 'invoice' && doc.doc_type !== 'purchase_invoice') {
    throw new DomainError('not_invoice', 'السداد على الفواتير فقط', 'Payments apply to invoices');
  }
  const isPurchase = doc.doc_type === 'purchase_invoice';

  const method = PAY_METHODS[input.method] ? input.method : 'cash';
  const amount = Math.round(Number(input.amount_cents) || 0);
  if (amount <= 0) throw new DomainError('bad_amount', 'المبلغ لازم يكون أكبر من صفر', 'The amount must be more than zero');
  const date = String(input.paid_on || doc.issue_datetime).slice(0, 10);
  const account = input.account_code || PAY_METHODS[method];
  // A payment against a foreign invoice is in the document's currency and converts at its own date.
  // When that date's rate differs from the invoice's, the receivable is left with the difference:
  // that is the realised exchange gain or loss, waiting for the accounts it should post to (see the
  // note in issueDocument). The payment itself is never posted as if its foreign figure were EGP.
  const payCurrency = String(doc.currency || 'EGP').toUpperCase();
  let payAmount = amount;
  if (payCurrency !== 'EGP') {
    const { toEgp } = await import('./fx.js');
    payAmount = (await toEgp(db, companyId, amount, payCurrency, date)).egp_cents;
  }

  // The token is what makes a repeat recognisable. A form carries one; a double submit carries the
  // same one twice, and the unique index on (company_id, token) refuses the second insert. That is
  // the half that needs no locking at all, and it is the half a double click actually hits.
  const token = String(input.token == null ? '' : input.token).trim().slice(0, 64) || null;

  return await tx(db, async () => {
    // The document row is locked and the balance is read inside the transaction. Outside it, two
    // requests both read the same "remaining", both pass the check, and both insert: a 1,140.00
    // invoice paid 570.00 twice recorded 1,140.00 and looked settled when half the money arrived.
    // On Postgres the lock is what serialises them; SQLite's BEGIN IMMEDIATE already has the writer.
    await db.prepare(db.driver === 'postgres'
      ? 'SELECT id FROM documents WHERE id = ? AND company_id = ? FOR UPDATE'
      : 'SELECT id FROM documents WHERE id = ? AND company_id = ?').get(docId, companyId);
    const paid = Number((await db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM v_payments WHERE document_id = ?').get(docId)).n);
    // A credit note against the invoice reduces what is owed, so it also reduces what can be
    // collected: without this a returned sale could still be paid in full, and the customer would
    // be chased for money the books already gave back.
    const credited = Number((await db.prepare(`SELECT COALESCE(SUM(total_cents), 0) AS n FROM v_documents
        WHERE reference_document_id = ? AND doc_type = 'credit_note' AND status IN ${LIVE_SQL}`).get(docId)).n);
    // Money already given back is not money still owed: without this a refunded invoice could be
    // collected again, and the customer would pay for what they were refunded.
    const refunded = Number((await db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM v_refunds WHERE document_id = ?').get(docId)).n);
    const remaining = Number(doc.total_cents) - paid + refunded - credited;
    if (amount > remaining) {
      throw new DomainError('overpaid',
        `المبلغ أكبر من المتبقي على الفاتورة: المتبقي ${(Math.max(0, remaining) / 100).toFixed(2)}`,
        `That is more than is left on the invoice: ${(Math.max(0, remaining) / 100).toFixed(2)} remaining`, 422);
    }
    const ts = await nowIso();
    const branch = doc.branch_id == null ? null : Number(doc.branch_id);
    const note = String(input.note || '') || null;
    // The guard row goes in first, inside this transaction. A double submit carries the same token
    // and the primary key on (company_id, token) refuses the second one before a second payment
    // exists. It is a table and not a column on payments because this role does not own payments
    // and cannot ALTER it: the column never reached production, and every payment answered 500.
    let guardHeld = false;
    if (token) {
      // The guard insert gets its own nested tx(), which is a savepoint: tx() rolls back to it when
      // the insert fails, so the outer transaction stays usable. Without that, a guard that cannot
      // exist leaves the transaction aborted and the payment INSERT behind it answers 25P02 - which
      // is how every collection turned into a 500 on a database with no guard table.
      try {
        await tx(db, async () => {
          await db.prepare('INSERT INTO payment_tokens (company_id, token, payment_id, created_at) VALUES (?, ?, NULL, ?)')
            .run(companyId, token, ts);
        });
        guardHeld = true;
      } catch (err) {
        const why = String((err && err.message) || '');
        if (/unique|duplicate key/i.test(why)) {
          throw new DomainError('already_recorded',
            'التحصيل ده متسجل بالفعل - الصفحة اتبعتت مرتين، والمبلغ اتسجل مرة واحدة',
            'This payment is already recorded: the page was submitted twice, and the money was recorded once', 409);
        }
        if ((err && (err.code === '42P01' || err.code === '42501')) || /no such table|permission denied/i.test(why)) {
          // Fail closed. Without the guard a double submit can record the same money twice, and the
          // second record is a customer paying twice for one invoice. The weaker fallback below
          // (same document, amount, day and method) refuses two genuine identical collections on the
          // same day, so it is wrong in the other direction and is not the same guarantee. A
          // database that cannot hold the guard therefore does not take payments: it says what is
          // missing and who can fix it, and /api/health says it too. See
          // docs/decisions/payments-fail-closed.md.
          PAYMENT_TOKEN_MISSING = true;
          throw new DomainError('payment_guard_missing',
            'قاعدة البيانات ناقصة جدول حماية التحصيل (payment_tokens)، والتحصيل مرفوض حتى لا يتسجل المبلغ مرتين. اطلب من مسؤول قاعدة البيانات تشغيل الترحيلات.',
            'This database has no payment guard table (payment_tokens), so the collection is refused rather than risk recording the same money twice. Ask the database owner to run the migrations.', 503);
        }
        throw err;
      }
    }
    // No token on the request: the only duplicate check left that needs no new object is the
    // payment itself, read under the document lock taken above - same document, amount, day and
    // method. It is weaker than a token: two genuine identical collections on one day would be
    // refused. It says so here rather than pretending to be the same guarantee. A database with no
    // guard table never reaches this line: the payment was refused above.
    if (!guardHeld) {
      const dup = await db.prepare(`SELECT id FROM payments
          WHERE company_id = ? AND document_id = ? AND amount_cents = ? AND paid_on = ? AND method = ?`)
        .get(companyId, docId, amount, date, method);
      if (dup) {
        throw new DomainError('already_recorded',
          'التحصيل ده متسجل بالفعل - نفس المبلغ والطريقة والتاريخ على نفس الفاتورة',
          'This payment is already recorded: the same amount, method and day on the same invoice', 409);
      }
    }
    const info = await db.prepare(`INSERT INTO payments
      (company_id, document_id, branch_id, paid_on, method, account_code, amount_cents, journal_entry_id, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
      .run(companyId, docId, branch, date, method, account, amount, note, ts);
    const paymentId = Number(info.lastInsertRowid);
    if (guardHeld) {
      // The guard row learns which payment it guarded, in the same transaction, so a row that
      // refused a replay can still be traced to the payment that landed. Only when the guard row
      // exists: on a database without the table this statement would fail the same way the insert
      // did and take the payment with it.
      await db.prepare('UPDATE payment_tokens SET payment_id = ? WHERE company_id = ? AND token = ?')
        .run(paymentId, companyId, token);
    }
    // A customer's payment puts money in and takes the receivable down. A supplier's payment takes the
    // payable down and puts money out: the same two lines, the opposite way round, because the money
    // went the other way.
    const lines = isPurchase
      ? [
        { account_code: ACCOUNTS.payable, debit_cents: payAmount, credit_cents: 0, description: doc.doc_no || '' },
        { account_code: account, debit_cents: 0, credit_cents: payAmount, description: doc.doc_no || '' },
      ]
      : [
        { account_code: account, debit_cents: payAmount, credit_cents: 0, description: doc.doc_no || '' },
        { account_code: ACCOUNTS.ar, debit_cents: 0, credit_cents: payAmount, description: doc.doc_no || '' },
      ];
    const entry = await postEntry(db, companyId, {
      date,
      memo: `${isPurchase ? 'سداد' : 'تحصيل'} ${doc.doc_no || ''}`.trim(),
      source: 'payment',
      source_id: paymentId,
      lines,
    }, actor || 'system');
    await db.prepare('UPDATE payments SET journal_entry_id = ? WHERE id = ?').run(entry.id, paymentId);
    // Money in or money out is the first thing an auditor reads the log for, and the payment path
    // wrote no row: the entry said a payment happened, the log did not say who took it.
    await audit(db, companyId, 'payment', paymentId, 'pay', actor || 'system',
      { document_id: docId, doc_no: doc.doc_no || null, amount_cents: amount, method, account_code: account,
        journal_entry_id: entry.id });
    return { id: paymentId, journal_entry_id: entry.id, amount_cents: amount, method, account_code: account };
  });
}

// A sale at the counter: one invoice, issued, and its money collected in the same action.
// The two entries are separate on purpose - the invoice says what was sold, the payment says
// what was collected - so a day's cash can be counted against the payments alone.

// Money back to the customer, against the invoice it came from.
//
// The credit balance is what the customer is owed: paid plus credit notes less refunds, above the
// document total. A refund may take all of it or part of it and never more - the same rule the
// collection side has, pointing the other way. The entry is the mirror of a collection: the
// receivable goes up (the money we held for them is gone) and the cash or bank goes down.
export async function refundPayment(db, companyId, input, actor) {
  await setTenant(db, companyId);
  const docId = Number(input.document_id);
  const doc = docId ? await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(docId) : null;
  if (!doc) throw new DomainError('missing', 'المستند غير موجود', 'Document not found', 404);
  if (!isLiveDocument(doc.status)) throw new DomainError('not_issued', 'الاسترداد على مستند صادر', 'Only a live document can be refunded', 409);
  // A supplier refund is a different flow with its own approval; this one is the customer's money.
  if (doc.doc_type !== 'invoice') {
    throw new DomainError('not_refundable', 'الاسترداد على فواتير البيع', 'Refunds apply to sales invoices');
  }
  const method = PAY_METHODS[input.method] ? input.method : 'cash';
  const amount = Math.round(Number(input.amount_cents) || 0);
  if (amount <= 0) throw new DomainError('bad_amount', 'المبلغ لازم يكون أكبر من صفر', 'The amount must be more than zero');
  const date = String(input.paid_on || doc.issue_datetime).slice(0, 10);
  const account = input.account_code || PAY_METHODS[method];

  return await tx(db, async () => {
    // The document row is locked for the same reason a collection locks it: two refunds read the
    // same credit balance and both pass, and the customer is paid twice.
    await db.prepare(db.driver === 'postgres'
      ? 'SELECT id FROM documents WHERE id = ? AND company_id = ? FOR UPDATE'
      : 'SELECT id FROM documents WHERE id = ? AND company_id = ?').get(docId, companyId);
    const paid = Number((await db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM v_payments WHERE document_id = ?').get(docId)).n);
    const refunded = Number((await db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM v_refunds WHERE document_id = ?').get(docId)).n);
    const credited = Number((await db.prepare(`SELECT COALESCE(SUM(total_cents), 0) AS n FROM v_documents
        WHERE reference_document_id = ? AND doc_type = 'credit_note' AND status IN ${LIVE_SQL}`).get(docId)).n);
    const credit = paid + credited - refunded - Number(doc.total_cents);
    if (credit <= 0) {
      throw new DomainError('nothing_to_refund',
        'مفيش رصيد دائن على الفاتورة دي — مفيش فلوس تترد',
        'There is no credit on this invoice, so there is nothing to pay back', 422);
    }
    if (amount > credit) {
      throw new DomainError('refund_exceeds',
        `المبلغ أكبر من الرصيد الدائن: الرصيد ${(credit / 100).toFixed(2)}`,
        `That is more than the credit: ${(credit / 100).toFixed(2)} is what is owed back`, 422);
    }
    const ts = await nowIso();
    const branch = doc.branch_id == null ? null : Number(doc.branch_id);
    const note = String(input.note || '') || null;
    const info = await db.prepare(`INSERT INTO refunds
      (company_id, document_id, branch_id, paid_on, method, account_code, amount_cents, journal_entry_id, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?) RETURNING id`)
      .run(companyId, docId, branch, date, method, account, amount, note, ts);
    // RETURNING id because that is the only way this driver hands the new row's id back: without it
    // the id is undefined, and the update that records the entry gets NaN.
    const refundId = Number(info.lastInsertRowid);
    // The mirror of a collection: what the customer was owed comes back to us as money owed, and the
    // cash or bank it left from goes down.
    const entry = await postEntry(db, companyId, {
      date,
      memo: `استرداد ${doc.doc_no || ''}`.trim(),
      source: 'refund',
      lines: [
        { account_code: ACCOUNTS.ar, debit_cents: amount, credit_cents: 0, description: doc.doc_no || '' },
        { account_code: account, debit_cents: 0, credit_cents: amount, description: doc.doc_no || '' },
      ],
    }, actor);
    await db.prepare('UPDATE refunds SET journal_entry_id = ? WHERE id = ?').run(entry.id, refundId);
    await audit(db, companyId, 'document', docId, 'refund', actor, { refund_id: refundId, amount_cents: amount, method });
    return { id: refundId, amount_cents: amount, journal_entry_id: entry.id, credit_left: credit - amount };
  });
}

export async function posSale(db, companyId, input, actor) {
  await setTenant(db, companyId);
  // One unit of work. The invoice, its issue and the payment either all happen or none do:
  // a counter sale that half-succeeded would leave an issued invoice with no money against
  // it and goods gone from the shelf.
  //
  // The cart carries a token, one per cart, made when the page opens. A cashier who taps pay
  // twice, or a phone that retries a slow request, sends the same token twice: that is one sale,
  // and the person is sent to the invoice that already exists. Before this, two taps were two
  // invoices and two payments - the verifier measured 2 sales for 2 clicks and 4 for two
  // concurrent ones.
  const token = input.client_token ? String(input.client_token).slice(0, 64) : null;
  if (token) {
    const done = await db.prepare('SELECT id FROM v_documents WHERE client_token = ?').get(token);
    if (done) return await saleSummary(db, Number(done.id), true);
  }
  try {
    return await tx(db, () => posSaleInner(db, companyId, input, actor));
  } catch (err) {
    // The concurrent pair: both requests pass the read above, one insert wins on the unique index,
    // and the loser reads back the sale the winner wrote instead of answering 500.
    // The lookup decides, not the error text: a constraint message differs between the two engines.
    if (token) {
      const done = await db.prepare('SELECT id FROM v_documents WHERE client_token = ?').get(token);
      if (done) return await saleSummary(db, Number(done.id), true);
    }
    throw err;
  }
}

// What a sale looks like to whoever asked for it, whether it was just written or already existed.
async function saleSummary(db, docId, replayed) {
  const doc = await db.prepare('SELECT id, doc_no, total_cents, journal_entry_id FROM v_documents WHERE id = ?').get(docId);
  const pay = await db.prepare('SELECT id, journal_entry_id FROM v_payments WHERE document_id = ? ORDER BY id LIMIT 1').get(docId);
  return {
    document_id: Number(doc.id), doc_no: doc.doc_no, total_cents: Number(doc.total_cents),
    invoice_entry_id: doc.journal_entry_id == null ? null : Number(doc.journal_entry_id),
    payment_id: pay ? Number(pay.id) : null,
    payment_entry_id: pay && pay.journal_entry_id != null ? Number(pay.journal_entry_id) : null,
    replayed,
  };
}

async function posSaleInner(db, companyId, input, actor) {
  // The price on a sale is the item's, not the cart's. A request that sends unit_price_cents: 1 for a
  // 50.00 item used to store a one-piastre invoice and a one-piastre payment, balanced and wrong: the
  // books said whatever the request said. The cart chooses the item and the quantity; the price and
  // the tax code come from the item record.
  const lines = [];
  for (const raw of (input.lines || [])) {
    const itemId = Number(raw && raw.item_id);
    if (!itemId) throw new DomainError('pos_item_required', 'الصنف مطلوب في كل سطر', 'Every line needs an item');
    const item = await db.prepare('SELECT * FROM v_items WHERE id = ?').get(itemId);
    if (!item) throw new DomainError('pos_item_missing', `الصنف ${itemId} مش موجود`, `Item ${itemId} is not here`);
    const quantity = Math.round(Number(raw.quantity_milli) || 0);
    if (quantity <= 0) throw new DomainError('pos_quantity', 'الكمية لازم تكون أكبر من صفر', 'The quantity must be more than zero');
    // The shelf answers before the arithmetic does. A quantity larger than the branch holds used to
    // reach the document insert, where the total left an integer column - "value 24999975000 is out
    // of range for type integer" - so the till answered with the database's sentence instead of
    // "not enough stock". Same refusal, in the product's words, before any money is computed.
    if (isTrue(item.track_stock)) {
      const branchId = Number(input.branch_id) || (await branchForDocument(db, companyId, null));
      const onHand = (await db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity_milli ELSE -quantity_milli END), 0) AS q
                                          FROM v_stock_movements WHERE item_id = ? AND branch_id = ?`).get(itemId, branchId)).q;
      if (quantity > Number(onHand)) {
        throw new DomainError('no_stock',
          `لا يوجد رصيد كافٍ من ${item.name_ar} في هذا الفرع: المتاح ${Number(onHand) / 1000}`,
          `Not enough ${item.name_en} in this branch: ${Number(onHand) / 1000} on hand`, 409);
      }
    }
    lines.push({
      item_id: itemId,
      description: raw.description || item.name_ar,
      quantity_milli: quantity,
      unit_price_cents: Number(item.unit_price_cents),
      tax_code_id: Number(item.tax_code_id),
      discount_milli: raw.discount_milli,
    });
  }
  const docId = await createDocument(db, companyId, {
    doc_type: 'invoice',
    partner_id: input.partner_id,
    issue_datetime: input.issue_datetime || await nowIso(),
    branch_id: input.branch_id,
    notes: input.notes || 'نقطة بيع',
    client_token: input.client_token,
    lines,
  }, actor);
  const issued = await issueDocument(db, companyId, docId, actor);
  const doc = await db.prepare('SELECT * FROM v_documents WHERE id = ?').get(docId);
  const payment = await recordPayment(db, companyId, {
    document_id: docId,
    amount_cents: doc.total_cents,
    method: input.method || 'cash',
    paid_on: String(doc.issue_datetime).slice(0, 10),
    // The same cart token guards the payment. The document's unique index already stops a second
    // sale from the same cart, and this is the second half: the payment the sale posts is in
    // payment_tokens too, so a till sale is one invoice, one payment and one guard row.
    token: input.client_token,
    note: 'نقطة بيع',
  }, actor);
  return { document_id: docId, doc_no: issued.doc_no, invoice_entry_id: issued.journal_entry_id, payment_id: payment.id, payment_entry_id: payment.journal_entry_id, total_cents: doc.total_cents };
}
