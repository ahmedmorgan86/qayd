// One import path for every list in the product: a template per entity, a preview that checks
// every row before anything is written, and an all-or-nothing write. Manual entry stays where it
// was; this sits beside it.
//
// A preview and a commit run the same code: the preview does it inside a transaction that is
// always rolled back, so what the preview says is exactly what the write would do.
import { tx, setTenant, isTrue } from './db.js';
import { writeXlsx, readXlsx, sheetNames } from './xlsx.js';
import * as L from './ledger.js';
import * as A from './assets.js';
import * as BK from './banks.js';
import * as FX from './fx.js';
import * as PR from './projects.js';
import * as INV from './inventory.js';
import * as MF from './manufacturing.js';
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

// A date typed the way it is written here (01/12/2026) or the way a machine writes it
// (2026-12-01). Anything else is left as it came in, so the row's own check rejects it and says
// which row it was, instead of the import guessing a month and a day.
const isoDay = (v) => {
  const t = blank(v);
  const dmy = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return t;
};

// A date the calendar actually has, so a sheet's 31/02 is refused on its own row instead of being
// carried into the books.
const isRealDay = (d) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};

// The law's four groups, in the words the screen and the template use.
const GROUP_BY_NAME = {
  'مباني': 'buildings', 'مباني ومنشآت وتجهيزات': 'buildings', 'buildings': 'buildings',
  'أصول معنوية': 'intangible', 'intangible': 'intangible',
  'حاسبات': 'computers', 'حاسبات ونظم معلومات': 'computers', 'computers': 'computers',
  'أخرى': 'other', 'أصول نشاط أخرى': 'other', 'other': 'other',
};

// Money in the words an accountant reads, with Western digits, for the messages a rejected sheet
// comes back with.
const money = (cents) => (Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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


// A document is many rows: one sheet holds several invoices, and the rows that share a number are
// the lines of one of them. So the invoice entities carry a batch that groups by that number and
// creates one draft per group, with the ledger doing the arithmetic exactly as the form does.
const invoiceColumns = (isPurchase) => [
  { key: 'invoice_no', ar: 'رقم الفاتورة', en: 'Invoice number', required: true },
  { key: 'partner', ar: isPurchase ? 'كود المورد أو اسمه' : 'كود العميل أو اسمه', en: isPurchase ? 'Supplier code or name' : 'Customer code or name', required: true },
  { key: 'issue_date', ar: 'تاريخ الفاتورة', en: 'Invoice date', required: true, example: '15/03/2026' },
  { key: 'item_code', ar: 'كود الصنف', en: 'Item code' },
  { key: 'description', ar: 'البيان', en: 'Description', required: true },
  { key: 'qty', ar: 'الكمية', en: 'Quantity', example: '1' },
  { key: 'price', ar: 'سعر الوحدة', en: 'Unit price' },
  { key: 'discount', ar: 'الخصم', en: 'Discount' },
  { key: 'tax_code', ar: 'كود الضريبة', en: 'Tax code', example: 'VAT14' },
];

// The export query already divides the piastres and the milli-units, so the sheet reads back in the
// same numbers it went in with; the generic money mapping would look for columns the query does not
// name and write an empty price.
const invoiceValue = (c, r) => (r[c.key] == null ? '' : r[c.key]);

const invoiceRecord = (r) => ({
  invoice_no: blank(r.invoice_no),
  partner: blank(r.partner),
  issue_date: isoDay(r.issue_date),
  item_code: blank(r.item_code),
  description: blank(r.description),
  qty: num(r.qty),
  price: num(r.price),
  discount: num(r.discount),
  tax_code: blank(r.tax_code) || 'VAT14',
});

// One writer for both sheets: what a purchase invoice and a sales invoice differ in is the partner
// it may use and the document type it gets, and nothing else.
// The sheet is checked as a whole and the answer is per row: one invoice's date, party or item can
// be wrong while the rest of the sheet is ready to save. Nothing is thrown here, because a problem
// with one invoice is a problem with its rows, not with the file.
const invoiceValidate = (docType) => async (db, companyId, recs) => {
  const isPurchase = docType === 'purchase_invoice';
  const kind = isPurchase ? 'supplier' : 'customer';
  const problems = [];
  const mark = (index, column, message) => problems.push({ index, column, message });
  const groups = new Map();
  recs.forEach((r, i) => {
    if (!groups.has(r.invoice_no)) groups.set(r.invoice_no, []);
    groups.get(r.invoice_no).push(i);
  });
  for (const [no, idxs] of groups) {
    const dates = [...new Set(idxs.map((i) => recs[i].issue_date))];
    if (dates.length !== 1) {
      for (const i of idxs) mark(i, 'تاريخ الفاتورة', `الفاتورة ${no}: سطورها بتواريخ مختلفة (${dates.join('، ')}). الفاتورة تاريخ واحد`);
    } else {
      const date = dates[0];
      const asDate = new Date(`${date}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(asDate.getTime()) || asDate.toISOString().slice(0, 10) !== date) {
        for (const i of idxs) mark(i, 'تاريخ الفاتورة', `الفاتورة ${no}: التاريخ مش تاريخ حقيقي، واكتبه يوم/شهر/سنة زي 15/03/2026`);
      }
    }
    // One invoice is one party. Two names under one number is two invoices that lost a digit, and
    // merging them would put one customer's goods on another customer's account.
    const partners = [...new Set(idxs.map((i) => recs[i].partner))];
    if (partners.length !== 1) {
      for (const i of idxs) mark(i, 'الطرف', `الفاتورة ${no}: فيها أكتر من طرف (${partners.join('، ')}) — رقم الفاتورة الواحد لطرف واحد`);
      continue;
    }
    const wanted = partners[0];
    const found = await db.prepare(`SELECT id FROM v_partners
        WHERE kind = ? AND (code = ? OR name_ar = ? OR name_en = ?) ORDER BY id LIMIT 1`).get(kind, wanted, wanted, wanted);
    if (!found) {
      for (const i of idxs) mark(i, 'الطرف', `الفاتورة ${no}: مفيش ${isPurchase ? 'مورد' : 'عميل'} بالكود أو الاسم «${wanted}»`);
    }
    const duplicate = await db.prepare(`SELECT id FROM documents WHERE company_id = ? AND doc_type = ? AND external_no = ?`)
      .get(companyId, docType, no);
    if (duplicate) {
      for (const i of idxs) mark(i, 'رقم الفاتورة', `الفاتورة ${no} موجودة بالفعل من استيراد سابق (مستند ${duplicate.id})`);
    }
  }
  for (let i = 0; i < recs.length; i += 1) {
    const r = recs[i];
    if (!r.description) mark(i, 'البيان', 'سطر بدون بيان');
    const qty = Number(r.qty);
    if (!Number.isFinite(qty) || qty <= 0) mark(i, 'الكمية', 'الكمية لازم تكون أكبر من صفر');
    const price = Number(r.price);
    if (!Number.isFinite(price) || price < 0) mark(i, 'سعر الوحدة', 'السعر غير صحيح');
    const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? AND code = ?').get(companyId, r.tax_code);
    if (!tax) mark(i, 'كود الضريبة', `كود الضريبة «${r.tax_code}» مش موجود`);
    if (r.item_code) {
      const item = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, r.item_code);
      if (!item) mark(i, 'كود الصنف', `الصنف «${r.item_code}» مش موجود`);
    }
  }
  return problems;
};

// Writing, after the sheet has been checked: the rows that share a number become one draft, through
// the same ledger call the form uses, so the arithmetic is never done twice in two places.
const invoiceBatch = (docType) => async (db, companyId, recs, actor) => {
  const isPurchase = docType === 'purchase_invoice';
  const kind = isPurchase ? 'supplier' : 'customer';
  const groups = new Map();
  for (const r of recs) {
    if (!groups.has(r.invoice_no)) groups.set(r.invoice_no, []);
    groups.get(r.invoice_no).push(r);
  }
  const made = [];
  for (const [no, rows] of groups) {
    const date = rows[0].issue_date;
    const wanted = rows[0].partner;
    const found = await db.prepare(`SELECT id FROM v_partners
        WHERE kind = ? AND (code = ? OR name_ar = ? OR name_en = ?) ORDER BY id LIMIT 1`).get(kind, wanted, wanted, wanted);
    if (!found) {
      throw new DomainError('invoice_no_partner', `الفاتورة ${no}: مفيش ${isPurchase ? 'مورد' : 'عميل'} بالاسم «${wanted}»`,
        `Invoice ${no}: no ${kind} named "${wanted}"`);
    }
    const lines = [];
    for (const r of rows) {
      const tax = await db.prepare('SELECT id FROM tax_codes WHERE company_id = ? AND code = ?').get(companyId, r.tax_code);
      if (!tax) throw new DomainError('invoice_bad_tax', `الفاتورة ${no}: كود الضريبة «${r.tax_code}» مش موجود`, `Invoice ${no}: tax code "${r.tax_code}" is not in the list`);
      let itemId = null;
      if (r.item_code) {
        const item = await db.prepare('SELECT id FROM items WHERE company_id = ? AND code = ?').get(companyId, r.item_code);
        if (!item) throw new DomainError('invoice_bad_item', `الفاتورة ${no}: الصنف «${r.item_code}» مش موجود`, `Invoice ${no}: item "${r.item_code}" is not in the list`);
        itemId = item.id;
      }
      lines.push({
        item_id: itemId,
        description: r.description,
        quantity_milli: Math.round(Number(r.qty) * 1000),
        unit_price_cents: Math.round(Number(r.price) * 100),
        discount_cents: Math.round((Number(r.discount) || 0) * 100),
        tax_code_id: tax.id,
      });
    }
    // The number in the sheet is the other system's number, so it is kept beside the document and
    // never becomes the document's own number: that one is assigned when the document is issued.
    const id = await L.createDocument(db, companyId, {
      doc_type: docType,
      partner_id: found.id,
      issue_datetime: `${date}T09:00:00.000Z`,
      external_no: no,
      lines,
    }, actor);
    made.push(id);
  }
  return made;
};


// A currency and the rate it was entered at are one row in a person's sheet: the code, the name, and
// the rate with its date. One currency can appear on several rows, one per rate date.
const currencyColumns = [
  { key: 'code', ar: 'كود العملة', en: 'Currency code', required: true, example: 'USD' },
  { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
  { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
  { key: 'decimals', ar: 'عدد الكسور', en: 'Decimals', example: '2' },
  { key: 'is_base', ar: 'أساسية؟ (نعم/لا)', en: 'Base? (yes/no)' },
  { key: 'rate_date', ar: 'تاريخ السعر', en: 'Rate date', example: '01/01/2026' },
  { key: 'rate', ar: 'السعر بالجنيه', en: 'Rate in EGP' },
  { key: 'source', ar: 'المصدر', en: 'Source' },
];
const YES = new Set(['نعم', 'yes', 'y', 'true', '1', 'أساسية']);
const currencyRecord = (r) => ({
  code: blank(r.code).toUpperCase(),
  name_ar: blank(r.name_ar), name_en: blank(r.name_en),
  decimals: blank(r.decimals) === '' ? 2 : num(r.decimals),
  is_base: YES.has(blank(r.is_base).toLowerCase()) || YES.has(blank(r.is_base)),
  rate_date: isoDay(r.rate_date), rate: num(r.rate), source: blank(r.source),
});

const currencyValidate = async (db, companyId, recs) => {
  const problems = [];
  const mark = (index, column, message) => problems.push({ index, column, message });
  const bases = recs.filter((r) => r.is_base).map((r) => r.code);
  if (bases.length > 1) {
    const extra = new Set(bases.slice(1));
    recs.forEach((r, i) => { if (r.is_base && extra.has(r.code)) mark(i, 'أساسية؟', 'عملة أساسية واحدة بس: فيه أكتر من عملة متعلّمة كأساسية'); });
  }
  const existingBase = await db.prepare('SELECT code FROM v_currencies WHERE is_base = 1').get();
  const seen = new Map();
  for (let i = 0; i < recs.length; i += 1) {
    const r = recs[i];
    if (!/^[A-Z]{3}$/.test(r.code)) mark(i, 'كود العملة', 'كود العملة لازم يكون ثلاث حروف');
    if (!r.name_ar) mark(i, 'الاسم بالعربية', 'اسم العملة مطلوب');
    const hasRate = r.rate != null || r.rate_date !== '';
    if (r.is_base) {
      if (existingBase && existingBase.code !== r.code) {
        mark(i, 'أساسية؟', `العملة الأساسية موجودة بالفعل (${existingBase.code})`);
      }
      if (hasRate) mark(i, 'السعر بالجنيه', 'العملة الأساسية سعرها 1 ومش محتاجة سعر');
      continue;
    }
    if (hasRate) {
      const asDate = new Date(`${r.rate_date}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.rate_date) || Number.isNaN(asDate.getTime()) || asDate.toISOString().slice(0, 10) !== r.rate_date) {
        mark(i, 'تاريخ السعر', 'تاريخ السعر مش تاريخ حقيقي، واكتبه يوم/شهر/سنة زي 01/01/2026');
      }
      const rate = Number(r.rate);
      if (!Number.isFinite(rate) || rate <= 0) mark(i, 'السعر بالجنيه', 'السعر لازم يكون أكبر من صفر');
      const key = `${r.code}|${r.rate_date}`;
      if (seen.has(key)) mark(i, 'تاريخ السعر', `نفس العملة بنفس التاريخ مكرّرة في الشيت (السطر ${seen.get(key)})`);
      else seen.set(key, i + 1);
    }
  }
  return problems;
};

// One currency, then the rate it came with. The currency is added once however many rate rows it
// has; a second row for the same code only adds a rate.
const currencyBatch = async (db, companyId, recs, actor) => {
  const made = [];
  const added = new Set();
  for (const r of recs) {
    if (!added.has(r.code)) {
      const existing = await db.prepare('SELECT id FROM v_currencies WHERE code = ?').get(r.code);
      if (existing) {
        await db.prepare('UPDATE currencies SET name_ar = ?, name_en = ?, decimals = ? WHERE company_id = ? AND code = ?')
          .run(r.name_ar, r.name_en || r.name_ar, Number(r.decimals) || 2, companyId, r.code);
      } else {
        await FX.addCurrency(db, companyId, {
          code: r.code, name_ar: r.name_ar, name_en: r.name_en, decimals: Number(r.decimals) || 2, is_base: r.is_base,
        }, actor);
      }
      added.add(r.code);
      made.push(r.code);
    }
    if (!r.is_base && (r.rate != null || r.rate_date !== '')) {
      await FX.setRate(db, companyId, {
        currency_code: r.code, rate_date: r.rate_date, rate_to_egp: Number(r.rate), source: r.source,
      }, actor);
    }
  }
  return made;
};

// A project's sheet row, checked here so the row that is wrong says which of its dates is wrong
// instead of failing the whole sheet on the project's own check.
function projectInput(rec) {
  const bad = (which, v) => new DomainError('project_date_invalid',
    `${which} مش تاريخ حقيقي: ${v} — اكتبه يوم/شهر/سنة زي 01/01/2026`,
    `${which} is not a real date: ${v} — write it as day/month/year, like 01/01/2026`);
  for (const [which, v] of [['تاريخ البداية', rec.starts_on], ['تاريخ النهاية', rec.ends_on]]) {
    if (v && !isRealDay(v)) throw bad(which, v);
  }
  if (rec.starts_on && rec.ends_on && rec.ends_on < rec.starts_on) {
    throw new DomainError('project_dates_reversed', 'تاريخ النهاية قبل تاريخ البداية', 'The end date is before the start date');
  }
  return {
    code: rec.code, name_ar: rec.name_ar, name_en: rec.name_en, cost_center: rec.cost_center,
    budget_cents: Math.round(Number(rec.budget) * 100), starts_on: rec.starts_on || null, ends_on: rec.ends_on || null,
  };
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
  'fixed-assets': {
    route: '/assets',
    title: T('الأصول الثابتة', 'Fixed assets'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, name_ar, name_en, grp, cost_cents, acquired_on,
        account_code, accumulated_code, expense_code FROM fixed_assets WHERE company_id = ? ORDER BY code`).all(companyId)),
    columns: [
      { key: 'code', ar: 'الكود', en: 'Code', required: true },
      { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
      { key: 'grp', ar: 'المجموعة (مباني/أصول معنوية/حاسبات/أخرى)', en: 'Group (buildings/intangible/computers/other)', required: true, example: 'أخرى' },
      { key: 'cost', ar: 'التكلفة', en: 'Cost', required: true },
      { key: 'acquired_on', ar: 'تاريخ التشغيل', en: 'In service from', required: true, example: '01/01/2026' },
      { key: 'account_code', ar: 'حساب الأصل', en: 'Asset account', required: true },
      { key: 'accumulated_code', ar: 'حساب مجمع الإهلاك', en: 'Accumulated depreciation account', required: true },
      { key: 'expense_code', ar: 'حساب مصروف الإهلاك', en: 'Depreciation expense account', required: true },
    ],
    record: (r) => ({
      code: blank(r.code), name_ar: blank(r.name_ar), name_en: blank(r.name_en),
      grp: GROUP_BY_NAME[blank(r.grp)] || GROUP_BY_NAME[blank(r.grp).toLowerCase()] || blank(r.grp),
      cost: num(r.cost), acquired_on: isoDay(r.acquired_on),
      account_code: (blank(r.account_code).match(/^\d{1,10}/) || [''])[0],
      accumulated_code: (blank(r.accumulated_code).match(/^\d{1,10}/) || [''])[0],
      expense_code: (blank(r.expense_code).match(/^\d{1,10}/) || [''])[0],
    }),
    // What the page holds, in the same words the template teaches: money in pounds, the group by
    // its name rather than by its key.
    value: (c, r) => {
      if (c.key === 'cost') return r.cost_cents ? (r.cost_cents / 100) : '';
      if (c.key === 'grp') return (A.ASSET_GROUPS[r.grp] || {}).ar || r.grp;
      return r[c.key] == null ? '' : r[c.key];
    },
    find: (db, companyId, rec) => db.prepare('SELECT id FROM fixed_assets WHERE company_id = ? AND code = ?').get(companyId, rec.code),
    insert: (db, companyId, rec) => A.addAsset(db, companyId, {
      code: rec.code, name_ar: rec.name_ar, name_en: rec.name_en, grp: rec.grp,
      cost_cents: Math.round((rec.cost || 0) * 100), acquired_on: rec.acquired_on,
      account_code: rec.account_code, accumulated_code: rec.accumulated_code, expense_code: rec.expense_code,
    }),
    // The cost and the group are what the depreciation was charged on: changing either through a
    // spreadsheet would silently rewrite months that are already posted. The import updates the
    // names and leaves those to the asset's own screen.
    update: async (db, companyId, rec) => {
      await db.prepare('UPDATE fixed_assets SET name_ar = ?, name_en = ? WHERE company_id = ? AND code = ?')
        .run(rec.name_ar, rec.name_en || rec.name_ar, companyId, rec.code);
    },
  },
  banks: {
    route: '/banks',
    title: T('البنوك', 'Banks'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, name_ar, name_en, account_code, currency
        FROM bank_accounts WHERE company_id = ? ORDER BY code`).all(companyId)),
    columns: [
      { key: 'code', ar: 'الكود', en: 'Code', required: true },
      { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
      { key: 'account_code', ar: 'حساب البنك في الدليل', en: 'Account in the chart', required: true },
      { key: 'currency', ar: 'العملة', en: 'Currency', example: 'EGP' },
    ],
    record: (r) => ({
      code: blank(r.code), name_ar: blank(r.name_ar), name_en: blank(r.name_en),
      account_code: (blank(r.account_code).match(/^\d{1,10}/) || [''])[0],
      currency: (blank(r.currency) || 'EGP').toUpperCase().slice(0, 3),
    }),
    find: (db, companyId, rec) => db.prepare('SELECT id FROM bank_accounts WHERE company_id = ? AND code = ?').get(companyId, rec.code),
    insert: (db, companyId, rec, actor) => BK.addBankAccount(db, companyId, rec, actor),
    // Which account the bank posts to is what every reconciliation was signed against: the import
    // updates the name and the currency, and the account stays where it is.
    update: async (db, companyId, rec) => {
      await db.prepare('UPDATE bank_accounts SET name_ar = ?, name_en = ?, currency = ? WHERE company_id = ? AND code = ?')
        .run(rec.name_ar, rec.name_en || rec.name_ar, rec.currency, companyId, rec.code);
    },
  },
  // A bill of materials is a list per finished item, so this sheet is a batch: the rows that name the
  // same finished item are its components, and they replace that item's bill as a whole. A sheet is
  // therefore the item's full bill - upload it again after adding a component, not instead.
  bom: {
    route: '/manufacturing',
    title: T('مكونات قوائم المواد', 'Bills of materials'),
    export: async (db, companyId) => (await db.prepare(`SELECT f.code AS finished, c.code AS component,
        (b.quantity_milli / 1000.0) AS qty
      FROM bom_lines b JOIN items f ON f.id = b.item_id JOIN items c ON c.id = b.component_item_id
      WHERE b.company_id = ? ORDER BY f.code, c.code`).all(companyId)),
    columns: [
      { key: 'finished', ar: 'كود الصنف النهائي', en: 'Finished item code', required: true },
      { key: 'component', ar: 'كود المكوّن', en: 'Component item code', required: true },
      { key: 'qty', ar: 'الكمية لكل وحدة', en: 'Quantity per unit', required: true, example: '1' },
    ],
    value: (c, r) => (r[c.key] == null ? '' : r[c.key]),
    record: (r) => ({
      finished: blank(r.finished).toUpperCase(), component: blank(r.component).toUpperCase(), qty: num(r.qty),
    }),
    validate: async (db, companyId, recs) => {
      const problems = [];
      const mark = (index, column, message) => problems.push({ index, column, message });
      const seen = new Map();
      for (let i = 0; i < recs.length; i += 1) {
        const r = recs[i];
        if (r.finished === r.component) mark(i, 'كود المكوّن', 'الصنف ما يتكونش من نفسه');
        const qty = Number(r.qty);
        if (!Number.isFinite(qty) || qty <= 0) mark(i, 'الكمية لكل وحدة', 'الكمية لازم تكون أكبر من صفر');
        const key = `${r.finished}|${r.component}`;
        if (seen.has(key)) mark(i, 'كود المكوّن', `نفس المكوّن مكرر للصنف ${r.finished} (السطر ${seen.get(key)})`);
        else seen.set(key, i + 1);
        for (const [column, code] of [['كود الصنف النهائي', r.finished], ['كود المكوّن', r.component]]) {
          const item = await db.prepare('SELECT id, track_stock FROM v_items WHERE code = ?').get(code);
          if (!item) { mark(i, column, `الصنف مش موجود: ${code}`); continue; }
          if (!isTrue(item.track_stock)) mark(i, column, `الصنف مش مخزون: ${code}`);
        }
      }
      return problems;
    },
    batch: async (db, companyId, recs, actor) => {
      const groups = new Map();
      for (const r of recs) {
        const finished = await db.prepare('SELECT id FROM v_items WHERE code = ?').get(r.finished);
        const component = await db.prepare('SELECT id FROM v_items WHERE code = ?').get(r.component);
        if (!finished || !component) continue;
        if (!groups.has(r.finished)) groups.set(r.finished, { itemId: finished.id, lines: [] });
        groups.get(r.finished).lines.push({ component_item_id: component.id, quantity: Number(r.qty) });
      }
      const made = [];
      for (const [code, group] of groups) {
        try {
          await MF.setBom(db, companyId, group.itemId, group.lines, actor || 'owner');
          made.push(code);
        } catch (err) {
          if (err && err.code && err.ar) throw new DomainError(err.code, err.ar, err.en || err.ar);
          throw err;
        }
      }
      return made;
    },
  },
  // Opening stock is one posted entry per row: the quantity at its cost, against the inventory
  // account and opening equity. A row is filed under the item, the branch and the day, so the same
  // sheet uploaded twice does not double what the shelf holds.
  'opening-stock': {
    route: '/inventory',
    title: T('مخزون أول المدة', 'Opening stock'),
    columns: [
      { key: 'item_code', ar: 'كود الصنف', en: 'Item code', required: true },
      { key: 'branch', ar: 'كود الفرع', en: 'Branch code', example: 'MAIN' },
      { key: 'moved_on', ar: 'التاريخ', en: 'Date', required: true, example: '01/01/2026' },
      { key: 'qty', ar: 'الكمية', en: 'Quantity', required: true, example: '10' },
      { key: 'cost', ar: 'تكلفة الوحدة', en: 'Unit cost', required: true, example: '125.50' },
      { key: 'note', ar: 'البيان', en: 'Note' },
    ],
    export: async (db, companyId) => (await db.prepare(`SELECT i.code AS item_code, b.code AS branch,
        m.moved_on, (m.quantity_milli / 1000.0) AS qty, (m.unit_cost_cents / 100.0) AS cost, m.note
      FROM stock_movements m JOIN items i ON i.id = m.item_id JOIN branches b ON b.id = m.branch_id
      WHERE m.company_id = ? AND m.ref_type = 'opening'
      ORDER BY m.moved_on, i.code`).all(companyId)),
    // The export query already divides the milli-units and the piastres, so the sheet reads back in
    // the same numbers it went in with.
    value: (c, r) => (r[c.key] == null ? '' : r[c.key]),
    record: (r) => ({
      item_code: blank(r.item_code).toUpperCase(), branch: blank(r.branch).toUpperCase(),
      moved_on: isoDay(r.moved_on), qty: num(r.qty), cost: num(r.cost), note: blank(r.note),
    }),
    find: async (db, companyId, rec) => {
      // The duplicate check runs before the write, so a row whose own numbers are wrong would be
      // called a duplicate of the row above it and never say what is actually wrong with it. Such a
      // row is left to the write, which refuses it with its own reason.
      if (!isRealDay(rec.moved_on) || !(Number(rec.qty) > 0) || !(Number(rec.cost) >= 0)) return null;
      const item = await db.prepare('SELECT id FROM v_items WHERE code = ?').get(rec.item_code);
      const branch = rec.branch ? await db.prepare('SELECT id FROM v_branches WHERE code = ?').get(rec.branch) : null;
      if (!item) return null;
      return await db.prepare(`SELECT id FROM stock_movements
          WHERE company_id = ? AND item_id = ? AND ref_type = 'opening' AND moved_on = ?
            AND branch_id = COALESCE(?, branch_id)`)
        .get(companyId, item.id, rec.moved_on, branch ? branch.id : null);
    },
    insert: async (db, companyId, rec, actor) => {
      const item = await db.prepare('SELECT id, name_ar FROM v_items WHERE code = ?').get(rec.item_code);
      if (!item) throw new DomainError('no_item', `الصنف مش موجود: ${rec.item_code}`, `No such item: ${rec.item_code}`);
      const branch = rec.branch ? await db.prepare('SELECT id FROM v_branches WHERE code = ?').get(rec.branch) : null;
      if (rec.branch && !branch) throw new DomainError('no_branch', `الفرع مش موجود: ${rec.branch}`, `No such branch: ${rec.branch}`);
      if (!isRealDay(rec.moved_on)) {
        throw new DomainError('bad_date', `التاريخ مش تاريخ حقيقي: ${rec.moved_on}`, `Not a real date: ${rec.moved_on}`);
      }
      const qty = Number(rec.qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new DomainError('bad_qty', 'الكمية لازم تكون أكبر من صفر', 'The quantity must be more than zero');
      }
      const cost = Number(rec.cost);
      if (!Number.isFinite(cost) || cost < 0) {
        throw new DomainError('bad_cost', 'تكلفة الوحدة لازم تكون صفر أو أكتر', 'The unit cost must be zero or more');
      }
      try {
        return await INV.recordMovement(db, companyId, {
          item_id: item.id, branch_id: branch ? branch.id : undefined, kind: 'in', ref_type: 'opening',
          moved_on: rec.moved_on, quantity: qty, unit_cost_cents: Math.round(cost * 100), note: rec.note,
        }, actor || 'system');
      } catch (err) {
        if (err && err.code && err.ar) throw new DomainError(err.code, err.ar, err.en || err.ar);
        throw err;
      }
    },
    // A zero cost is legal and it is saved; what it does to the books is not visible on the row, so
    // the import says it once and the stock screen names the item afterwards.
    warn: (rec) => (Number(rec.cost) === 0 && Number(rec.qty) > 0
      ? 'الكمية اتسجلت بتكلفة صفر: تكلفة بيعها هتتحسب صفر، والربح هيطلع أكبر من الحقيقة'
      : null),
  },
  branches: {
    route: '/inventory',
    title: T('الفروع', 'Branches'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, name_ar, name_en FROM branches
        WHERE company_id = ? ORDER BY code`).all(companyId)),
    columns: [
      { key: 'code', ar: 'كود الفرع', en: 'Branch code', required: true, example: 'ALX' },
      { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
    ],
    record: (r) => ({ code: blank(r.code).toUpperCase(), name_ar: blank(r.name_ar), name_en: blank(r.name_en) }),
    find: (db, companyId, rec) => db.prepare('SELECT id FROM branches WHERE company_id = ? AND code = ?').get(companyId, rec.code),
    insert: async (db, companyId, rec) => {
      // The inventory layer's own check throws a stock error; the import reports one row at a time,
      // so it is carried over as a domain error and lands on that row.
      try {
        return await INV.addBranch(db, companyId, rec);
      } catch (err) {
        if (err && err.code && err.ar) throw new DomainError(err.code, err.ar, err.en || err.ar);
        throw err;
      }
    },
    // The code is what every movement and every stock line is filed under, so a sheet renames a
    // branch and never re-codes it.
    update: async (db, companyId, rec) => {
      await db.prepare('UPDATE branches SET name_ar = ?, name_en = ? WHERE company_id = ? AND code = ?')
        .run(rec.name_ar, rec.name_en || rec.name_ar, companyId, rec.code);
    },
  },
  projects: {
    route: '/projects',
    title: T('المشاريع', 'Projects'),
    unique: 'code',
    export: async (db, companyId) => (await db.prepare(`SELECT code, name_ar, name_en, cost_center,
        (budget_cents / 100.0) AS budget, starts_on, ends_on
      FROM projects WHERE company_id = ? ORDER BY code`).all(companyId)),
    columns: [
      { key: 'code', ar: 'كود المشروع', en: 'Project code', required: true },
      { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)', required: true },
      { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
      { key: 'cost_center', ar: 'مركز التكلفة', en: 'Cost centre', required: true, example: 'CC-01' },
      { key: 'budget', ar: 'الميزانية', en: 'Budget', required: true, example: '150000' },
      { key: 'starts_on', ar: 'تاريخ البداية', en: 'Starts on', example: '01/01/2026' },
      { key: 'ends_on', ar: 'تاريخ النهاية', en: 'Ends on', example: '31/12/2026' },
    ],
    record: (r) => ({
      code: blank(r.code), name_ar: blank(r.name_ar), name_en: blank(r.name_en),
      cost_center: blank(r.cost_center), budget: num(r.budget),
      starts_on: isoDay(r.starts_on), ends_on: isoDay(r.ends_on),
    }),
    find: (db, companyId, rec) => db.prepare('SELECT id FROM projects WHERE company_id = ? AND code = ?').get(companyId, rec.code),
    insert: (db, companyId, rec, actor) => PR.addProject(db, companyId, projectInput(rec), actor),
    // What a project's own sheet may change: its name, its budget and its dates. The cost centre is
    // what every posted pound of cost was recorded against, so a sheet does not move it, and a
    // closed project's numbers are history.
    update: async (db, companyId, rec) => {
      const row = await db.prepare('SELECT cost_center, status FROM projects WHERE company_id = ? AND code = ?').get(companyId, rec.code);
      if (row && row.cost_center !== rec.cost_center) {
        throw new DomainError('project_centre_locked',
          `مركز التكلفة مش بيتغيّر من الشيت (${row.cost_center}): كل المصروف المرحّل متسجل عليه`,
          `A sheet does not change the cost centre (${row.cost_center}): the posted cost is recorded against it`);
      }
      if (row && row.status === 'closed') {
        throw new DomainError('project_closed', 'المشروع مقفول، أرقامه بقت تاريخ', 'That project is closed; its numbers are history');
      }
      const input = projectInput(rec);
      await db.prepare(`UPDATE projects SET name_ar = ?, name_en = ?, budget_cents = ?, starts_on = ?, ends_on = ?
          WHERE company_id = ? AND code = ?`)
        .run(input.name_ar, input.name_en || input.name_ar, input.budget_cents, input.starts_on, input.ends_on, companyId, rec.code);
    },
  },
  currencies: {
    route: '/currencies',
    title: T('العملات وأسعارها', 'Currencies and rates'),
    export: async (db, companyId) => (await db.prepare(`SELECT c.code, c.name_ar, c.name_en, c.decimals, c.is_base,
        r.rate_date, r.rate_to_egp AS rate, r.source
      FROM currencies c LEFT JOIN fx_rates r ON r.currency_code = c.code AND r.company_id = c.company_id
      WHERE c.company_id = ? ORDER BY c.is_base DESC, c.code, r.rate_date`).all(companyId)),
    columns: currencyColumns,
    record: currencyRecord,
    value: (c, r) => {
      if (c.key === 'is_base') return r.is_base ? 'نعم' : 'لا';
      if (c.key === 'rate') return r.rate == null ? '' : r.rate;
      return r[c.key] == null ? '' : r[c.key];
    },
    validate: currencyValidate,
    batch: currencyBatch,
  },
  invoices: {
    route: '/invoices',
    title: T('فواتير البيع', 'Sales invoices'),
    export: async (db, companyId) => (await db.prepare(`SELECT d.external_no AS invoice_no, p.code AS partner,
        substr(d.issue_datetime, 1, 10) AS issue_date, l.item_code, l.description,
        (l.quantity_milli / 1000.0) AS qty, (l.unit_price_cents / 100.0) AS price,
        (l.discount_cents / 100.0) AS discount, t.code AS tax_code
      FROM documents d JOIN document_lines l ON l.document_id = d.id
        LEFT JOIN partners p ON p.id = d.partner_id LEFT JOIN tax_codes t ON t.id = l.tax_code_id
      WHERE d.company_id = ? AND d.doc_type = 'invoice' AND d.external_no IS NOT NULL
      ORDER BY d.external_no, l.line_no`).all(companyId)),
    columns: invoiceColumns(false),
    record: invoiceRecord,
    value: invoiceValue,
    validate: invoiceValidate('invoice'),
    batch: invoiceBatch('invoice'),
  },
  purchases: {
    route: '/purchases',
    title: T('فواتير الشراء', 'Purchase invoices'),
    export: async (db, companyId) => (await db.prepare(`SELECT d.external_no AS invoice_no, p.code AS partner,
        substr(d.issue_datetime, 1, 10) AS issue_date, l.item_code, l.description,
        (l.quantity_milli / 1000.0) AS qty, (l.unit_price_cents / 100.0) AS price,
        (l.discount_cents / 100.0) AS discount, t.code AS tax_code
      FROM documents d JOIN document_lines l ON l.document_id = d.id
        LEFT JOIN partners p ON p.id = d.partner_id LEFT JOIN tax_codes t ON t.id = l.tax_code_id
      WHERE d.company_id = ? AND d.doc_type = 'purchase_invoice' AND d.external_no IS NOT NULL
      ORDER BY d.external_no, l.line_no`).all(companyId)),
    columns: invoiceColumns(true),
    record: invoiceRecord,
    value: invoiceValue,
    validate: invoiceValidate('purchase_invoice'),
    batch: invoiceBatch('purchase_invoice'),
  },
  // Opening balances are one entry, not a list of rows: the sheet is a trial balance, and the whole
  // sheet is posted at once or not at all. So this entity carries `batch` instead of `insert`.
  'opening-entries': {
    route: '/entries',
    title: T('القيود الافتتاحية', 'Opening entries'),
    export: async (db, companyId) => (await db.prepare(`SELECT e.entry_date AS date, l.account_code, l.debit_cents,
        l.credit_cents, l.description
      FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE e.company_id = ? AND e.source = 'opening' AND e.status = 'posted'
      ORDER BY l.line_no`).all(companyId)),
    columns: [
      { key: 'date', ar: 'التاريخ', en: 'Date', required: true, example: '01/01/2026' },
      { key: 'account_code', ar: 'كود الحساب', en: 'Account code', required: true },
      { key: 'debit', ar: 'مدين', en: 'Debit' },
      { key: 'credit', ar: 'دائن', en: 'Credit' },
      { key: 'description', ar: 'البيان', en: 'Description' },
    ],
    record: (r) => ({
      date: isoDay(r.date),
      account_code: (blank(r.account_code).match(/^\d{1,10}/) || [''])[0],
      debit: num(r.debit), credit: num(r.credit), description: blank(r.description),
    }),
    value: (c, r) => {
      if (c.key === 'debit') return r.debit_cents ? (r.debit_cents / 100) : '';
      if (c.key === 'credit') return r.credit_cents ? (r.credit_cents / 100) : '';
      return r[c.key] == null ? '' : r[c.key];
    },
    batch: async (db, companyId, recs, actor) => {
      if (recs.length < 2) {
        throw new DomainError('opening_too_few', 'القيد الافتتاحي محتاج سطرين على الأقل', 'An opening entry needs at least two lines');
      }
      const dates = [...new Set(recs.map((r) => r.date))];
      if (dates.length !== 1) {
        throw new DomainError('opening_dates_differ',
          `كل سطور القيد الافتتاحي لازم تكون بنفس التاريخ، والملف فيه ${dates.length} تواريخ: ${dates.join('، ')}`,
          `Every opening line has to carry the same date; the file has ${dates.length}: ${dates.join(', ')}`);
      }
      const date = dates[0];
      const asDate = new Date(`${date}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(asDate.getTime()) || asDate.toISOString().slice(0, 10) !== date) {
        throw new DomainError('opening_date_invalid',
          'تاريخ القيد الافتتاحي مش تاريخ حقيقي، واكتبه يوم/شهر/سنة زي 01/01/2026',
          'The opening date is not a real calendar date; write it day/month/year, like 01/01/2026');
      }
      const existing = await db.prepare(`SELECT entry_no FROM journal_entries
          WHERE company_id = ? AND source = 'opening' AND status = 'posted' ORDER BY id LIMIT 1`).get(companyId);
      if (existing) {
        throw new DomainError('opening_exists',
          `فيه قيد افتتاحي مرحّل بالفعل (${existing.entry_no}). اعكس القيد الأول قبل ما تستورد واحد تاني، عشان الأرصدة ماتتضاعفش`,
          `An opening entry is already posted (${existing.entry_no}). Reverse it before importing another, so the balances are not counted twice`);
      }
      const lines = [];
      let dr = 0;
      let cr = 0;
      for (const r of recs) {
        const d = Math.round((r.debit || 0) * 100);
        const c = Math.round((r.credit || 0) * 100);
        if ((d > 0) === (c > 0)) {
          throw new DomainError('opening_one_side',
            `الحساب ${r.account_code}: السطر لازم يكون مدين أو دائن، لا الاثنين ولا صفر`,
            `Account ${r.account_code}: a line is debit or credit, not both and not zero`);
        }
        const acc = await db.prepare('SELECT code, postable FROM v_accounts WHERE code = ?').get(r.account_code);
        if (!acc) {
          throw new DomainError('opening_no_account', `الحساب ${r.account_code} مش موجود في دليل الحسابات`,
            `Account ${r.account_code} is not in the chart of accounts`);
        }
        if (!(Number(acc.postable) || acc.postable === true)) {
          throw new DomainError('opening_not_postable', `الحساب ${r.account_code} حساب رئيسي ومابيتقيّدش عليه`,
            `Account ${r.account_code} is a header account and cannot take postings`);
        }
        dr += d;
        cr += c;
        lines.push({ account_code: r.account_code, debit_cents: d, credit_cents: c, description: r.description || null });
      }
      if (dr !== cr) {
        throw new DomainError('opening_unbalanced',
          `القيد الافتتاحي مش متوازن: مدين ${money(dr)} ودائن ${money(cr)}، والفرق ${money(Math.abs(dr - cr))}`,
          `The opening entry does not balance: debit ${money(dr)}, credit ${money(cr)}, a difference of ${money(Math.abs(dr - cr))}`);
      }
      return L.postEntry(db, companyId, { date, memo: 'أرصدة افتتاحية', source: 'opening', lines }, actor);
    },
  },
};

// The template: the header row in both languages, and one example row so the shape is obvious.
export function template(entity, lang = 'ar') {
  const e = ENTITIES[entity];
  const header = e.columns.map((c) => `${c.ar} / ${c.en}`);
  const example = e.columns.map((c) => (c.example != null ? c.example
    : c.key === 'type' ? 'أصول' : c.key === 'kind' ? 'عميل' : c.key === 'unit' ? 'EA' : ''));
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
  let parsed;
  try {
    parsed = rowsFromBuffer(entity, buffer, { sheet, hint: kind === 'supplier' ? 'مورد' : kind === 'customer' ? 'عملاء' : null });
  } catch (err) {
    if (err instanceof DomainError) throw err;
    // A file that is not a workbook makes the reader answer with a library string ("not a zip
    // file"). It is true, it is useless to the person who uploaded a PDF renamed to .xlsx, and it
    // is a look at the inside of the process. The file is refused by name instead, and the library
    // text stays in the log with the rest of the unexpected errors.
    throw new DomainError('bad_file', 'الملف ده مش ملف إكسل صالح', 'That file is not a valid spreadsheet');
  }
  const opts = { kind };
  const results = [];
  if (parsed.missing && parsed.missing.length) {
    return { rows: [], summary: { total: 0, ok: 0, errors: 1, duplicates: 0 }, sheet: parsed.sheetName, missingColumns: parsed.missing.map((c) => c.ar) };
  }
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  // A row can be saved and still be worth saying something about. The import never refuses a row for
  // it: the sheet is written, and the reader is told what it will cost them later.
  const warnings = [];
  // A batch entity writes the whole sheet once, after every row has been read and checked, so the
  // lines that reach it are the lines that passed. Nothing is written while any row has a problem.
  const valid = [];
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
        const exists = !errors.length && !e.batch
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
            // The result row for this line is pushed after the write attempt, so the batch keeps
            // the line number and finds its row by it: a row's own number is unique in the sheet.
            if (e.batch) valid.push({ rec, line: row.line });
            else if (action === 'insert') { await e.insert(db, companyId, rec, actor); inserted += 1; }
            else if (action === 'update') { await e.update(db, companyId, rec); updated += 1; }
            else skipped += 1;
            if (!e.batch && action !== 'skip' && e.warn) {
              const said = e.warn(rec);
              if (said) warnings.push({ line: row.line, message: said });
            }
          } catch (err) {
            if (!(err instanceof DomainError)) throw err;
            errors.push({ column: '', message: err.ar || err.message });
          }
        }
        results.push({ line: row.line, values: row.values, action: errors.length ? 'error' : action, errors });
      }
      // A batch entity can check the whole sheet at once, because a document is many rows: one
      // invoice's date, party or item can be wrong while the rest of the sheet is fine. The
      // validator answers per row so the preview marks exactly the rows that are wrong, and the
      // write still only happens when nothing is marked.
      if (e.batch && valid.length && !results.some((r) => r.errors.length) && e.validate) {
        const problems = await e.validate(db, companyId, valid.map((v) => v.rec));
        for (const p of problems || []) {
          const target = valid[p.index];
          if (!target) continue;
          const rowResult = results.find((r) => r.line === target.line);
          if (!rowResult) continue;
          rowResult.errors.push({ column: p.column || '', message: p.message });
          rowResult.action = 'error';
        }
      }
      if (e.batch && valid.length && !results.some((r) => r.errors.length)) {
        await e.batch(db, companyId, valid.map((v) => v.rec), actor);
        inserted = valid.length;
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
    warnings,
    sheet: parsed.sheetName,
    columns: e.columns.map((c) => ({ key: c.key, label: c.ar })),
    summary: {
      total: results.length,
      ok: results.filter((r) => !r.errors.length).length,
      errors: results.filter((r) => r.errors.length).length,
      duplicates: results.filter((r) => r.action === 'skip' || r.action === 'update').length,
      warnings: warnings.length,
      totals: results.filter((r) => r.action === 'total').length,
      inserted: dryRun ? 0 : inserted,
      updated: dryRun ? 0 : updated,
      skipped: dryRun ? 0 : skipped,
    },
  };
}

// What a page holds now, as the same rows its template accepts, so a download can be edited and
// uploaded again without hand-formatting.
// What an import failure says to the person who uploaded the file, and what status it carries.
// Only a DomainError has a sentence meant for a reader. Anything else is the database or a bug: the
// raw text names constraints, columns and tables, so it goes to the log and the reader gets one of
// these. A unique violation is the concurrent-import case the verifier found - two uploads of the
// same file racing - and it is answered as a named refusal rather than as a database message.
export function importFailure(err, lang) {
  const ar = lang !== 'en';
  if (err instanceof DomainError) {
    return { status: err.status || 400, error: ar ? (err.ar || err.message) : (err.en || err.message) };
  }
  const code = String((err && err.code) || '');
  if (code === '23505') {
    return { status: 409, error: ar ? 'الملف ده اترفع قبل كده، أو في رفع تاني شغال عليه دلوقتي' : 'This file was already imported, or another import is running on it right now' };
  }
  if (code === '23514' || code === '23502') {
    return { status: 400, error: ar ? 'الملف فيه قيمة مرفوضة' : 'The file carries a value the database refuses' };
  }
  return { status: 500, error: ar ? 'حصل خطأ أثناء الرفع، والتفاصيل في سجل السيرفر' : 'Something went wrong during the import; the details are in the server log' };
}

export async function exportRows(db, companyId, entity) {
  const e = ENTITIES[entity];
  await setTenant(db, companyId);
  const rows = await e.export(db, companyId);
  const header = e.columns.map((c) => `${c.ar} / ${c.en}`);
  const body = rows.map((r) => e.columns.map((c) => {
    if (e.value) return e.value(c, r);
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
