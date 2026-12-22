// The in-app assistant. It answers from two places and always says which one:
//
//  · the product's own guide - what a screen does and how to do a common job, with the link
//    to the screen, so the answer ends in the place the work happens;
//  · the company's own numbers - a customer's balance, the VAT due, the invoices still open -
//    read from the same views the screens read.
//
// It never invents a number. When it does not understand, it says so and offers what it can
// answer, which is more useful than a confident sentence with nothing behind it.
import { setTenant } from './db.js';
import * as L from './ledger.js';
import { partnerStatement } from './portal.js';
import { LIVE_SQL } from './document-status.js';

export const GUIDE = [
  {
    id: 'new-invoice',
    keys: ['فاتورة', 'invoice', 'بيع', 'اصدر', 'إصدار'],
    q: ['إزاي أعمل فاتورة بيع؟', 'How do I issue a sales invoice?'],
    a: ['من «فواتير البيع» اضغط «فاتورة جديدة»، اختر العميل وأضف البنود، احفظ كمسودة، ثم اضغط «إصدار» ليأخذ رقمه ويترحّل قيده. المسودة لا ترحّل شيئًا ولا تظهر للعميل.',
        'Open Sales invoices, choose New invoice, pick the customer and the lines, save as a draft, then Issue it: it takes its number and posts its entry. A draft posts nothing and is not shown to the customer.'],
    href: '/invoices/new',
  },
  {
    id: 'credit-note',
    keys: ['إشعار دائن', 'مرتجع', 'credit note', 'return'],
    q: ['إزاي أعمل إشعار دائن؟', 'How do I issue a credit note?'],
    a: ['الإشعار الدائن لازم يشير إلى فاتورة صادرة لنفس العميل، ولا يتجاوز قيمتها. من شاشة الفاتورة اضغط «إشعار دائن»، واكتب السبب. التصحيح لا يكون بتعديل فاتورة صادرة.',
        'A credit note must reference an issued invoice for the same customer and cannot exceed it. Open the invoice and choose Credit note, and write the reason. An issued invoice is never edited.'],
    href: '/invoices',
  },
  {
    id: 'entry',
    keys: ['قيد', 'يومية', 'entry', 'journal'],
    q: ['إزاي أسجل قيد يومية؟', 'How do I post a journal entry?'],
    a: ['من «القيود اليومية» أضف القيد: كل سطر مدين أو دائن، لا الاثنان. القيد لا يُرحّل إلا إذا تساوى المدين والدائن، وبعد الترحيل لا يُعدّل ولا يُحذف، ويُصحَّح بقيد عكسي.',
        'In Journal entries add the lines: each one is a debit or a credit, never both. An entry posts only when the two sides agree, and a posted entry is corrected by a reversal, not an edit.'],
    href: '/entries/new',
  },
  {
    id: 'close-period',
    keys: ['إقفال', 'تقفيل', 'فترة', 'close', 'period'],
    q: ['إزاي أقفل الشهر؟', 'How do I close the month?'],
    a: ['الإقفال من الإعدادات: لا يُقفل شهر فيه مسودات، وبعد الإقفال لا يُرحّل فيه شيء حتى يُعاد فتحه. الإقفال يقيّد قيد الإقفال تلقائيًا.',
        'Closing is in Settings: a month with drafts cannot be closed, and once closed nothing posts in it until it is reopened. Closing posts the closing entry itself.'],
    href: '/settings',
  },
  {
    id: 'export',
    keys: ['تصدير', 'إكسل', 'اكسل', 'excel', 'csv', 'pdf', 'طباعة'],
    q: ['إزاي أصدّر تقرير؟', 'How do I export a report?'],
    a: ['كل تقرير فيه أزرار Excel و CSV و طباعة/PDF فوق الجدول، وبتحمل نفس الفترة اللي على الشاشة. الطباعة بتفتح صفحة A4 والمتصفح يحولها PDF.',
        'Every report carries Excel, CSV and Print/PDF above the table, and the file keeps the period on screen. Print opens an A4 page the browser turns into a PDF.'],
    href: '/reports/trial-balance',
  },
  {
    id: 'backup',
    keys: ['نسخة', 'احتياطي', 'backup', 'استعادة', 'restore'],
    q: ['فين النسخ الاحتياطي؟', 'Where are the backups?'],
    a: ['الإعدادات ← «النسخ الاحتياطي والاستعادة»: نسخة مشفّرة يوميًا، وسجل بآخر النسخ، واستعادة تطلب كلمة تأكيد وتكتب نسخة إنقاذ من البيانات الحالية قبلها.',
        'Settings, then Backup and restore: an encrypted copy every day, the recent runs, and a restore that asks for a confirmation word and writes a rescue copy of the current data first.'],
    href: '/settings/backup',
  },
  {
    id: 'portal',
    keys: ['بوابة', 'رابط', 'portal', 'link', 'كشف حساب للعميل'],
    q: ['إزاي أبعت كشف حساب لعميل؟', 'How do I send a customer their statement?'],
    a: ['من «العملاء والموردون» اضغط «بوابة العميل» جنب اسم العميل: الرابط الموقّع بيفتح كشف حسابه (فواتيره ومدفوعاته والمتبقي) من غير حساب ولا كلمة سر، وله صلاحية.',
        'In Customers and suppliers choose Customer portal beside the name: the signed link opens their statement - invoices, payments and what is open - with no account and no password, and it expires.'],
    href: '/partners',
  },
  {
    id: 'people',
    keys: ['صلاحية', 'صلاحيات', 'مستخدم', 'permission', 'role', 'people'],
    q: ['إزاي أضيف محاسب بصلاحيات محدودة؟', 'How do I add an accountant with limited access?'],
    a: ['من «الأشخاص» ابعت دعوة بالبريد واختار الدور (محاسب، كاشير، أمين مخزن، مطّلع). كل دور له مفاتيح لكل شاشة، والمفاتيح تُضبط بعد الدخول. المالك لا تُقلَّص صلاحياته.',
        'In People invite by email and choose the role (accountant, cashier, storekeeper, viewer). Each role has switches per screen, set after they join. The owner is never reduced.'],
    href: '/people',
  },
  {
    id: 'chart',
    keys: ['شجرة', 'دليل', 'حسابات', 'chart', 'accounts'],
    q: ['إزاي أضيف حساب جديد؟', 'How do I add an account?'],
    a: ['من «دليل الحسابات» أضف حسابًا بكود هرمي تحت حساب تجميعي. الحساب التجميعي لا يُرحَّل عليه، والحساب الذي له قيود لا يُحذف.',
        'In the chart of accounts add an account with a hierarchical code under a group account. A group account cannot be posted to, and an account with entries cannot be deleted.'],
    href: '/accounts',
  },
  {
    id: 'vat',
    keys: ['ضريبة', 'إقرار', 'vat', 'tax'],
    q: ['إزاي أعمل الإقرار الضريبي؟', 'How do I prepare the VAT return?'],
    a: ['«الإقرار الضريبي» يجمع المخرجات والمدخلات للشهر ويقارنها برصيد الحسابات 2200 و1400، والفرق يظهر على الشاشة. الفترة فيها مسودات لا تُقفل.',
        'The VAT summary adds output and input tax for the month and compares them with accounts 2200 and 1400; any difference shows on screen. A period with drafts cannot be closed.'],
    href: '/reports/vat',
  },
];

const norm = (text) => String(text || '').toLowerCase().replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

export function matchGuide(question, lang = 'ar') {
  const q = norm(question);
  if (!q) return null;
  let best = null;
  let bestScore = 0;
  for (const entry of GUIDE) {
    let score = 0;
    for (const key of entry.keys) if (q.includes(norm(key))) score += key.length > 3 ? 2 : 1;
    if (score > bestScore) { bestScore = score; best = entry; }
  }
  return bestScore ? { entry: best, answer: lang === 'en' ? best.a[1] : best.a[0], href: best.href, source: 'guide' } : null;
}

const fmt = (cents) => new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(cents || 0) / 100);

// The numbers it may answer. Each one is a question an accountant actually asks, answered
// from the ledger rather than from a summary table somewhere else.
export async function answerData(db, companyId, question, lang = 'ar') {
  const q = norm(question);
  await setTenant(db, companyId);
  const wantsMoney = /رصيد|مستحق|متبقي|حساب|balance|owed|due/.test(q);
  const wantsPartner = /عميل|مورد|customer|supplier|client/.test(q);

  if (wantsMoney && wantsPartner) {
    const partners = await L.listPartners(db, companyId);
    const hit = partners.find((p) => q.includes(norm(p.name_ar)) || q.includes(norm(p.name_en || '')));
    if (!hit) {
      return {
        source: 'data',
        answer: lang === 'en'
          ? 'Name the customer as it is written in the parties list and I will read their balance.'
          : 'اكتب اسم العميل زي ما هو في قائمة العملاء وأنا أقرأ رصيده.',
        href: '/partners',
      };
    }
    const statement = await partnerStatement(db, companyId, hit.id);
    const open = statement.totals.open;
    return {
      source: 'data',
      answer: lang === 'en'
        ? `${hit.name_en || hit.name_ar}: ${statement.invoices.length} issued invoices, ${fmt(statement.totals.paid)} paid, ${fmt(open)} still open.`
        : `${hit.name_ar || hit.name_en}: ${statement.invoices.length} فاتورة صادرة، مدفوع ${fmt(statement.totals.paid)}، والمتبقي ${fmt(open)}.`,
      href: '/partners',
    };
  }

  if (/ضريبه|اقرار|vat/.test(q)) {
    const period = await L.defaultPeriod(db, companyId);
    const vat = await L.vatReport(db, companyId, period);
    return {
      source: 'data',
      answer: lang === 'en'
        ? `For ${period}: output tax ${fmt(vat.outputTax)}, input tax ${fmt(vat.inputTax)}, net due ${fmt(vat.net)}. ${vat.reconciles ? 'It matches the ledger.' : 'It does not match the ledger - check the VAT accounts.'}`
        : `لشهر ${period}: ضريبة المخرجات ${fmt(vat.outputTax)}، المدخلات ${fmt(vat.inputTax)}، الصافي المستحق ${fmt(vat.net)}. ${vat.reconciles ? 'مطابق للدفاتر.' : 'غير مطابق للدفاتر - راجع حسابات الضريبة.'}`,
      href: '/reports/vat',
    };
  }

  if (/غير مسدد|متاخر|مفتوح|open|unpaid|overdue/.test(q)) {
    const rows = await db.prepare(`SELECT d.id, d.total_cents - COALESCE((SELECT SUM(p.amount_cents) FROM v_payments p WHERE p.document_id = d.id), 0) AS open_cents
        FROM v_documents d WHERE d.doc_type = 'invoice' AND d.status IN ${LIVE_SQL}`).all();
    const open = rows.filter((r) => Number(r.open_cents) > 0);
    const total = open.reduce((s, r) => s + Number(r.open_cents), 0);
    return {
      source: 'data',
      answer: lang === 'en'
        ? `${open.length} invoices are still open, for ${fmt(total)} in total.`
        : `${open.length} فاتورة لسه مفتوحة، بإجمالي ${fmt(total)}.`,
      href: '/invoices?status=issued',
    };
  }

  return null;
}

export async function ask(db, companyId, { question, lang = 'ar', role = 'viewer' } = {}) {
  if (!String(question || '').trim()) {
    return { source: 'empty', answer: lang === 'en' ? 'Ask me about a screen, or about a customer\'s balance.' : 'اسألني عن شاشة، أو عن رصيد عميل.', href: '' };
  }
  // The numbers are the company's books, so they are read for a role that may see the books.
  if (role === 'owner' || role === 'manager' || role === 'accountant') {
    const data = await answerData(db, companyId, question, lang);
    if (data) return data;
  }
  const guide = matchGuide(question, lang);
  if (guide) return guide;
  return {
    source: 'fallback',
    answer: lang === 'en'
      ? 'I do not know that one yet. I can answer about invoices, credit notes, entries, closing a period, exports, backups, the customer portal, people and permissions, and the chart of accounts - or a customer\'s balance and the VAT due.'
      : 'مش عارف ده لسه. أقدر أجاوب عن الفواتير، الإشعار الدائن، القيود، إقفال الفترة، التصدير، النسخ الاحتياطي، بوابة العميل، الأشخاص والصلاحيات، وشجرة الحسابات - أو رصيد عميل والضريبة المستحقة.',
    href: '',
  };
}

export const SUGGESTIONS = [
  ['إزاي أعمل فاتورة بيع؟', 'How do I issue a sales invoice?'],
  ['إزاي أصدّر تقرير Excel؟', 'How do I export a report?'],
  ['إزاي أقفل الشهر؟', 'How do I close the month?'],
  ['فين النسخ الاحتياطي؟', 'Where are the backups?'],
  ['إزاي أبعت كشف حساب لعميل؟', 'How do I send a customer their statement?'],
];
