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
      ${C.button({ label: L(lang, 'كشف حساب للطباعة', 'Printable statement'), href: `/partners/${esc(String(partner.id))}/print`, kind: 'ghost', size: 'sm' })}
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


// The statement a customer is sent: one A4 sheet, its own stylesheet, nothing from the app shell.
// The browser's own print-to-PDF turns this into the file, so the paper and the screen cannot
// disagree about a number. Same shape as the printed invoice, for the same reason.
export function printPartnerStatementPage({ lang, statement, company, asOf }) {
  const ar = lang === 'ar';
  const p = statement.partner;
  const totals = statement.totals;
  const name = ar ? p.name_ar : p.name_en || p.name_ar;
  const rows = [
    ...statement.invoices.map((d) => `<tr>
      <td class="mono">${esc(fmtDate(d.issue_datetime, lang))}</td>
      <td class="mono">${esc(d.doc_no || '')}</td>
      <td class="n mono">${esc(fmtMoney(d.total_cents))}</td>
      <td class="n mono">${esc(fmtMoney(d.paid_cents))}</td>
      <td class="n mono">${esc(fmtMoney(d.open_cents))}</td>
    </tr>`),
    ...(statement.credits || []).map((d) => `<tr>
      <td class="mono">${esc(fmtDate(d.issue_datetime, lang))}</td>
      <td class="mono">${esc(d.doc_no || '')}</td>
      <td class="n mono">−${esc(fmtMoney(d.total_cents))}</td>
      <td class="n mono">—</td>
      <td class="n mono">—</td>
    </tr>`),
  ].join('');
  return `<!doctype html>
<html lang="${lang}" dir="${ar ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<title>${esc(ar ? 'كشف حساب' : 'Statement')} — ${esc(name)}</title>
<style>
@font-face{font-family:'Cairo';font-weight:100 900;font-display:swap;src:url('/fonts/cairo-arabic.woff2') format('woff2');
  unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC}
@font-face{font-family:'Cairo';font-weight:100 900;font-display:swap;src:url('/fonts/cairo-latin.woff2') format('woff2');
  unicode-range:U+0000-00FF}
@page{size:A4;margin:64px}
*{box-sizing:border-box}
body{margin:0;font-family:'Cairo',sans-serif;color:#101828;font-size:12pt;line-height:1.5;background:#fff}
.sheet{max-width:680px;margin:0 auto}
.head{display:flex;align-items:flex-start;justify-content:space-between;gap:32px;border-bottom:2px solid #3730a3;padding-bottom:16px}
.who{display:flex;align-items:center;gap:8px}
.mark{width:48px;height:48px;background:#3730a3;
  -webkit-mask:url('/static/qayd-mark.svg') center/contain no-repeat;mask:url('/static/qayd-mark.svg') center/contain no-repeat}
.co b{display:block;font-size:15pt;font-weight:800}
.co span{display:block;font-size:9pt;color:#475467}
.doc{text-align:end}
.doc b{display:block;font-size:15pt;font-weight:800}
.doc span{display:block;font-size:9pt;color:#475467}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin:24px 0}
.meta h3{margin:0 0 8px;font-size:9pt;color:#667085;font-weight:500}
.meta p{margin:0;font-size:11pt}
.mono{font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate}
[dir="rtl"] :where(.mono){text-align:right}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:8px;border-bottom:1px solid #e7eaf0;text-align:start;font-size:10.5pt}
th{background:#f5f6f8;font-size:9pt;color:#475467;font-weight:500}
td.n,th.n{text-align:end;white-space:nowrap}
.totals{margin-top:16px;margin-inline-start:auto;width:300px}
.totals td{border:0;padding:8px}
.totals tr.total td{border-top:2px solid #101828;font-weight:800;font-size:12pt}
.foot{margin-top:32px;padding-top:16px;border-top:1px solid #e7eaf0;font-size:8.5pt;color:#667085;display:flex;justify-content:space-between;gap:16px}
.note{margin-top:16px;font-size:9pt;color:#475467}
@media screen{body{background:#eef0f5;padding:32px}.sheet{background:#fff;padding:48px;box-shadow:0 2px 12px rgba(16,24,40,.12)}}
</style>
</head>
<body><div class="sheet">
  <div class="head">
    <div class="who">
      <span class="mark" aria-hidden="true"></span>
      <div class="co"><b>${esc(ar ? company.name_ar : company.name_en)}</b>
        <span>RIN ${esc(company.rin)} · ${esc(company.activity_code || '')}</span></div>
    </div>
    <div class="doc"><b>${esc(ar ? 'كشف حساب' : 'Statement of account')}</b>
      <span class="mono">${esc(fmtDate(asOf, lang))}</span></div>
  </div>
  <div class="meta">
    <div><h3>${esc(ar ? 'الطرف' : 'Party')}</h3>
      <p>${esc(name)}</p>
      <p class="mono" style="font-size:9pt;color:#475467">${p.rin ? 'RIN ' + esc(p.rin) : esc(ar ? 'غير مسجل بالضريبة' : 'Not VAT-registered')}</p></div>
    <div><h3>${esc(ar ? 'حتى تاريخ' : 'As of')}</h3>
      <p class="mono">${esc(fmtDate(asOf, lang))}</p></div>
  </div>
  <table>
    <thead><tr>
      <th>${esc(ar ? 'التاريخ' : 'Date')}</th>
      <th>${esc(ar ? 'المستند' : 'Document')}</th>
      <th class="n">${esc(ar ? 'القيمة' : 'Value')}</th>
      <th class="n">${esc(ar ? 'مدفوع' : 'Paid')}</th>
      <th class="n">${esc(ar ? 'المتبقي' : 'Open')}</th>
    </tr></thead>
    <tbody>${rows || `<tr><td colspan="5">${esc(ar ? 'لا توجد مستندات حتى هذا التاريخ' : 'No documents up to this date')}</td></tr>`}</tbody>
  </table>
  <table class="totals">
    <tr><td>${esc(ar ? 'إجمالي المفوتر' : 'Total billed')}</td><td class="n mono">${esc(fmtMoney(totals.billed))}</td></tr>
    ${totals.credited ? `<tr><td>${esc(ar ? 'إشعارات دائن' : 'Credit notes')}</td><td class="n mono">−${esc(fmtMoney(totals.credited))}</td></tr>` : ''}
    <tr><td>${esc(ar ? 'المدفوع' : 'Paid')}</td><td class="n mono">${esc(fmtMoney(totals.paid))}</td></tr>
    <tr class="total"><td>${esc(ar ? 'المتبقي' : 'Open balance')}</td><td class="n mono">${esc(fmtMoney(totals.open))}</td></tr>
  </table>
  <p class="note">${esc(ar
    ? 'هذا الكشف مبني على المستندات الصادرة والمدفوعات المسجلة في دفاتر الشركة حتى التاريخ أعلاه. أي سداد بعد هذا التاريخ لا يظهر فيه.'
    : 'This statement is built from the documents issued and the payments recorded in the company books up to the date above. A payment made after that date is not shown.')}</p>
  <div class="foot">
    <span>${esc(ar ? 'قيد · محاسبة وفوترة إلكترونية' : 'Qayd · accounting and e-invoicing')}</span>
    <span>${esc(ar ? 'طُبعت في' : 'Printed')} <span class="mono">${esc(fmtDate(new Date().toISOString(), lang))}</span></span>
  </div>
</div></body></html>`;
}
