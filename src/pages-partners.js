// One customer or supplier, as a record: what they were billed, what they paid, what is still open,
// their tax identity, and the door to their portal.
//
// The page existed in the route list with nothing behind it, so the customer link on an invoice
// answered 404 and the parties list had no link at all. Everything here is read from the same views
// the portal and the assistant read, so the number on this page and the number a customer sees on
// their own statement cannot drift apart.
import { L, fmtDate, fmtDateTime } from './i18n.js';
import { esc } from './ui.js';
import { fmtMoney } from './money.js';
import * as C from './components.js';

export function partnerBody({ lang, partner, statement, portal = false }) {
  const isSupplier = partner.kind === 'supplier';
  const totals = statement.totals;
  const name = lang === 'en' ? partner.name_en || partner.name_ar : partner.name_ar;
  const invoiceRows = statement.invoices.map((d) => [
    `<a class="mono" href="/invoices/${esc(String(d.id))}">${esc(d.doc_no || L(lang, 'مسودة', 'Draft'))}</a>`,
    `<span class="q-muted">${esc(fmtDate(d.issue_datetime, lang))}</span>`,
    `<span class="q-num">${esc(fmtMoney(d.total_cents))}</span>`,
    `<span class="q-num">${esc(fmtMoney(d.paid_cents))}</span>`,
    d.open_cents > 0
      ? `<span class="q-num">${esc(fmtMoney(d.open_cents))}</span>`
      : C.badge({ label: L(lang, 'مسددة', 'Settled'), tone: 'ok' }),
  ]);
  const credits = statement.credits || [];
  // The page's own header already carries the name and the kind, so this is only the two doors out
  // of the record: the list of their documents, and their portal.
  return `<div class="q-page-actions" style="margin-bottom:var(--s2)">
      <span class="chip">${esc(isSupplier ? L(lang, 'مورد', 'Supplier') : L(lang, 'عميل', 'Customer'))}</span>
      ${partner.code ? `<span class="chip">${esc(partner.code)}</span>` : ''}
      <span class="chip">${esc(L(lang, 'الرقم الضريبي', 'Tax number'))} · <span class="mono">${esc(partner.rin || L(lang, 'غير مسجل', 'not registered'))}</span></span>
      <span style="flex:1"></span>
      ${C.button({ label: isSupplier ? L(lang, 'فواتير الشراء', 'Purchase invoices') : L(lang, 'فواتيره', 'Their invoices'), href: `/invoices?partner=${esc(String(partner.id))}`, kind: 'ghost', size: 'sm' })}
      ${portal && !isSupplier ? C.button({ label: L(lang, 'بوابة العميل', 'Customer portal'), href: `/partners/${esc(String(partner.id))}/portal`, kind: 'ghost', size: 'sm' }) : ''}
    </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    ${C.kpi({ label: isSupplier ? L(lang, 'إجمالي المشتريات', 'Total bought') : L(lang, 'إجمالي المفوتر', 'Total billed'), value: fmtMoney(totals.billed) })}
    ${C.kpi({ label: L(lang, 'مدفوع', 'Paid'), value: fmtMoney(totals.paid) })}
    ${C.kpi({ label: L(lang, 'المتبقي', 'Still open'), value: fmtMoney(totals.open), note: totals.credited ? L(lang, `بعد إشعارات دائن ${fmtMoney(totals.credited)}`, `after ${fmtMoney(totals.credited)} in credit notes`) : '' })}
  </div>
  ${C.card({
    title: isSupplier ? L(lang, 'فواتير الشراء الصادرة', 'Issued purchase invoices') : L(lang, 'الفواتير', 'Invoices'),
    body: statement.invoices.length ? C.table({
      caption: null,
      columns: [
        { label: L(lang, 'المستند', 'Document') },
        { label: L(lang, 'التاريخ', 'Date') },
        { label: L(lang, 'الإجمالي', 'Total'), num: true },
        { label: L(lang, 'مدفوع', 'Paid'), num: true },
        { label: L(lang, 'المتبقي', 'Open'), num: true },
      ],
      rows: invoiceRows,
    }) : C.emptyState({
      title: L(lang, 'لا توجد فواتير بعد', 'No invoices yet'),
      body: isSupplier
        ? L(lang, 'سجّل فاتورة شراء من هذا المورد ليظهر حسابه هنا.', 'Record a purchase invoice from this supplier and it appears here.')
        : L(lang, 'أصدر أول فاتورة لهذا العميل ليبدأ حسابه هنا.', 'Issue their first invoice and their account starts here.'),
      action: C.button({ label: isSupplier ? L(lang, 'فاتورة شراء', 'Purchase invoice') : L(lang, 'فاتورة بيع', 'Sales invoice'), href: isSupplier ? '/purchases/new' : '/invoices/new', size: 'sm' }),
    }),
  })}
  ${credits.length ? C.card({
    title: L(lang, 'إشعارات دائن', 'Credit notes'),
    body: C.table({
      caption: null,
      columns: [
        { label: L(lang, 'المستند', 'Document') },
        { label: L(lang, 'التاريخ', 'Date') },
        { label: L(lang, 'القيمة', 'Value'), num: true },
      ],
      rows: credits.map((d) => [
        `<a class="mono" href="/invoices/${esc(String(d.id))}">${esc(d.doc_no || '')}</a>`,
        `<span class="q-muted">${esc(fmtDate(d.issue_datetime, lang))}</span>`,
        `<span class="q-num">${esc(fmtMoney(d.total_cents))}</span>`,
      ]),
    }),
  }) : ''}
  ${C.card({
    title: L(lang, 'البيانات الضريبية', 'Tax identity'),
    body: `<p class="q-muted q-small">${esc(L(lang,
      'هذه هي البيانات التي تُرسل مع الفاتورة إلى المصلحة. رقم التسجيل التسعة أرقام هو ما يجعل الفاتورة مقبولة باسم هذا العميل.',
      'These are the details sent with the invoice to the tax authority. The nine-digit registration number is what makes the invoice acceptable in this customer\'s name.'))}</p>
    <form method="post" action="/partners/${esc(String(partner.id))}/fix">
      <div class="q-grid-2">
        ${C.field({ id: 'p-rin', name: 'rin', label: L(lang, 'رقم التسجيل الضريبي (9 أرقام)', 'Tax registration (9 digits)'), value: partner.rin || '', inputmode: 'numeric' })}
        ${C.field({ id: 'p-governate', name: 'governate', label: L(lang, 'المحافظة', 'Governorate'), value: partner.governate || '' })}
        ${C.field({ id: 'p-city', name: 'region_city', label: L(lang, 'المدينة', 'City'), value: partner.region_city || '' })}
        ${C.field({ id: 'p-street', name: 'street', label: L(lang, 'الشارع', 'Street'), value: partner.street || '' })}
        ${C.field({ id: 'p-building', name: 'building_number', label: L(lang, 'رقم المبنى', 'Building number'), value: partner.building_number || '' })}
      </div>
      <div class="q-page-actions">${C.button({ type: 'submit', label: L(lang, 'احفظ بيانات الطرف', 'Save the party') })}</div>
    </form>`,
  })}`;
}
