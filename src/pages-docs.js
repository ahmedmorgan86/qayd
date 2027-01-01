// Pages: documents (sales, purchases), VAT summary, trial balance, settings.
import { L, asRun, fmtDate, fmtDayFirst, fmtDateTime, fmtPeriod, label, count, COUNT, DOC_TYPE_LABEL, STATUS_LABEL, ETA_STATE_LABEL, dateHint } from './i18n.js';
import { randomUUID } from 'node:crypto';
import * as C from './components.js';
import { esc, money, pill, docList, emptyState, THEMES, THEME_LABEL, THEME_CHOICES} from './ui.js';
import { COLOURS, MODES, parseTheme, tokensFor } from './palette.js';
import { fmtMoney, fmtQty, parseFixed, roundHalfUp } from './money.js';
import { documentQr } from './qr.js';
import { explainCheck, whyText } from './eta-schema.js';
import { isLiveDocument } from './document-status.js';

// The list of documents, on the component library: one header, one table, one pager. The data
// is the same rows the old list drew; only the frame changed, so nothing here is a claim the
// ledger does not already make.
export function documentsBody({ lang, docs, kind, page, pages, total, filters = {}, partners = [], prevHref = null, nextHref = null }) {
  const isPurchase = kind === 'purchase';
  const newHref = isPurchase ? '/purchases/new' : '/invoices/new';
  const base = isPurchase ? '/purchases' : '/invoices';
  const hasFilters = Object.values(filters).some(Boolean);
  const pageHref = (target) => {
    const query = new URLSearchParams({ page: target });
    for (const [key, value] of Object.entries(filters)) {
      if (value) query.set(key === 'partnerId' ? 'partner' : key, value);
    }
    return `${base}?${query}`;
  };
  const all = { value: '', label: L(lang, 'الكل', 'All') };
  const statuses = (map) => [all, ...Object.keys(map).map((value) => ({ value, label: label(map, value, lang) }))];
  const activeCount = Object.entries(filters).filter(([, value]) => value).length;
  // On a phone six filters stack into a full screen before the first row, so the whole form moves
  // behind one button that says how many filters are on. It is a details element: it opens without
  // JavaScript, it closes with the keyboard, and the same markup stays a plain row on a desktop.
  // A closed <details> hides its form in every browser, whatever the stylesheet says, so on a wide
  // screen the sheet would be a card with nothing in it. The sheet opens itself where there is room
  // and stays a button on a phone, which is where the button earns its place.
  const filterForm = `<details class="q-filters-sheet"${activeCount ? ' open' : ''}>
    <summary class="q-filters-open">${esc(L(lang, 'فلترة', 'Filter'))}${activeCount ? ` <span class="q-filters-count">${activeCount}</span>` : ''}</summary>
    <form method="get" action="${base}" class="q-stack q-filters" aria-label="${esc(L(lang, 'تصفية الفواتير', 'Filter invoices'))}">
    <div class="q-grid-3">
      ${C.field({ id: 'doc-number', name: 'number', label: L(lang, 'رقم المستند', 'Document number'), value: filters.number })}
      ${C.selectField({
        id: 'doc-partner', name: 'partner', value: filters.partnerId,
        label: isPurchase ? L(lang, 'المورد', 'Supplier') : L(lang, 'العميل', 'Customer'),
        options: [all, ...partners.map((p) => ({ value: p.id, label: lang === 'en' ? p.name_en : p.name_ar }))],
      })}
      ${C.selectField({ id: 'doc-status', name: 'status', value: filters.status, label: L(lang, 'حالة المستند', 'Document status'), options: statuses(STATUS_LABEL) })}
      ${C.selectField({ id: 'doc-eta', name: 'etaState', value: filters.etaState, label: L(lang, 'حالة الإرسال', 'Submission status'), options: statuses(ETA_STATE_LABEL) })}
      ${C.field({ id: 'doc-from', name: 'from', value: fmtDayFirst(filters.from), label: L(lang, 'من تاريخ', 'From date'), placeholder: dateHint(lang), inputmode: 'numeric', autocomplete: 'off' })}
      ${C.field({ id: 'doc-to', name: 'to', value: fmtDayFirst(filters.to), label: L(lang, 'إلى تاريخ', 'To date'), placeholder: dateHint(lang), inputmode: 'numeric', autocomplete: 'off' })}
    </div>
    <div class="q-page-actions">
      ${C.button({ type: 'submit', label: L(lang, 'تطبيق الفلاتر', 'Apply filters'), size: 'sm' })}
      ${hasFilters && docs.length ? C.button({ href: base, label: L(lang, 'مسح الفلاتر', 'Clear filters'), kind: 'ghost', size: 'sm' }) : ''}
    </div>
    </form>
  </details>`;
  const title = isPurchase ? L(lang, 'فواتير الشراء', 'Purchase invoices') : L(lang, 'فواتير البيع', 'Sales invoices');
  // A dense row earns its columns: the net and the VAT are what a person reconciles against the
  // return, and both sat one click away behind the total. They are figures, so they are right
  // aligned and tabular and the column lines up on the decimal point, while the total stays the
  // one bold number on the row.
  const rows = docs.map((d) => [
    `<a href="/invoices/${d.id}"><span class="q-num">${esc(d.doc_no || L(lang, 'مسودة', 'Draft'))}</span></a>`,
    `<span class="q-muted q-num">${esc(fmtDate(d.issue_datetime, lang))}</span>`,
    esc(lang === 'en' ? d.partner_name_en : d.partner_name_ar),
    `<span class="q-num q-muted">${esc(fmtMoney(d.net_cents))}</span>`,
    `<span class="q-num q-muted">${esc(fmtMoney(d.tax_cents))}</span>`,
    `<span class="q-num"><b>${esc(fmtMoney(d.total_cents))}</b></span>`,
    d.status === 'draft'
      ? C.badge({ label: label(STATUS_LABEL, 'draft', lang), tone: 'warn' })
      : C.badge({ label: label(ETA_STATE_LABEL, d.eta_state, lang), tone: d.eta_state === 'valid' ? 'ok' : d.eta_state === 'not_submitted' ? 'warn' : 'neutral' }),
  ]);
  return `${C.pageHeader({
    title,
    subtitle: `${count(lang, total == null ? docs.length : total, COUNT.document)}`,
    actions: C.button({ label: isPurchase ? L(lang, 'فاتورة شراء', 'Purchase invoice') : L(lang, 'فاتورة بيع', 'Sales invoice'), href: newHref }),
  })}
  <div class="q-filters-wrap">${C.card({ body: filterForm })}</div>
  <script>(function(){var d=document.querySelector('.q-filters-sheet');if(!d)return;var m=window.matchMedia('(min-width:901px)');var set=function(){if(m.matches&&!d.hasAttribute('open'))d.setAttribute('open','');};set();if(m.addEventListener)m.addEventListener('change',set);})();</script>
  ${C.card({
    body: docs.length ? `${C.table({
      // The page heading already names the list; a caption repeating it is a second title.
      caption: null,
      columns: [
        { label: L(lang, 'رقم المستند', 'Document') },
        { label: L(lang, 'التاريخ', 'Date') },
        { label: L(lang, 'الطرف', 'Party') },
        { label: L(lang, 'الصافي', 'Net'), num: true },
        { label: L(lang, 'الضريبة', 'VAT'), num: true },
        { label: L(lang, 'الإجمالي', 'Total'), num: true },
        { label: L(lang, 'الحالة', 'Status') },
      ],
      rows,
    })}${C.pagination({ page, pages, href: pageHref, prevHref, nextHref, lang })}` : C.emptyState({
      title: hasFilters ? L(lang, 'لا توجد نتائج مطابقة', 'No matching documents') : isPurchase ? L(lang, 'لا توجد فواتير شراء بعد', 'No purchase invoices yet') : L(lang, 'لا توجد فواتير بيع بعد', 'No sales invoices yet'),
      body: hasFilters ? L(lang, 'غيّر الفلاتر أو امسحها لعرض كل المستندات.', 'Change or clear the filters to see more documents.') : isPurchase
        ? L(lang, 'سجّل فاتورة شراء ليُحسب عليها ضريبة المدخلات.', 'Record a purchase invoice and input VAT is computed from it.')
        : L(lang, 'أصدر أول فاتورة ليبدأ الترقيم والقيد وحساب الضريبة.', 'Issue your first invoice to start the numbering, the entry and the VAT.'),
      action: hasFilters ? C.button({ href: base, label: L(lang, 'مسح الفلاتر', 'Clear filters'), size: 'sm' }) : C.button({ label: isPurchase ? L(lang, 'فاتورة شراء', 'Purchase invoice') : L(lang, 'فاتورة بيع', 'Sales invoice'), href: newHref, size: 'sm' }),
    }),
  })}`;
}

// The line editor below keeps four values on the row and folds three; see .lines7 in ui.js.
export function documentFormBody({ lang, kind, partners, items, taxCodes, today, reference, branches, err, errField, values = null }) {
  const isPurchase = kind === 'purchase' || kind === 'purchase-credit';
  const isCredit = kind === 'credit' || kind === 'purchase-credit';
  const action = kind === 'purchase-credit' ? '/purchases/credit' : isPurchase ? '/purchases' : isCredit ? '/invoices/credit' : '/invoices';
  const itemOpts = items.map((i) => `<option value="${i.id}"
      data-desc="${esc(lang === 'en' ? i.name_en : i.name_ar)}"
      data-price="${(i.unit_price_cents / 100).toFixed(2)}"
      data-tax="${i.tax_code_id}"
      data-code="${esc(i.egs_code || i.code)}"
      data-unit="${esc(i.unit)}">${esc(i.code)} — ${esc(lang === 'en' ? i.name_en : i.name_ar)}</option>`).join('');
  const taxOpts = taxCodes.map((t) => `<option value="${t.id}" data-rate="${t.rate_bp}">${esc(t.code)} · ${esc((t.rate_bp / 100).toString())}%</option>`).join('');
  // One label, two places: the rail on a desktop screen and the foot of the form on a phone,
  // where the rail is a pinned bar and cannot hold a full-width button.
  const saveLabel = kind === 'purchase-credit'
    ? L(lang, 'حفظ إشعار الخصم كمسودة', 'Save supplier credit note as draft')
    : isCredit ? L(lang, 'حفظ الإشعار كمسودة', 'Save credit note as draft') : L(lang, 'حفظ كمسودة', 'Save as draft');
  // A line carries what was typed when the form was refused, and nothing when it was not: the same
  // row builder draws the first line, every restored line, and the template a person adds from.
  const row = (l = {}) => `<div class="entryline ln">
    <div class="c-item"><span class="fl">${esc(L(lang, 'الصنف', 'Item'))}</span><select name="item_id" aria-label="${esc(L(lang, 'الصنف', 'Item'))}"><option value="">${esc(L(lang, 'اختر صنفًا أو اكتب وصفًا', 'Select an item or enter a description'))}</option>${l.item_id ? itemOpts.replace(`value="${esc(l.item_id)}"`, `value="${esc(l.item_id)}" selected`) : itemOpts}</select></div>
    <div class="c-desc2"><span class="fl">${esc(L(lang, 'الوصف', 'Description'))}</span><input name="description" aria-label="${esc(L(lang, 'الوصف', 'Description'))}" value="${esc(l.description || '')}"></div>
    <div class="c-qty"><span class="fl">${esc(L(lang, 'الكمية', 'Qty'))}</span><input name="qty" aria-label="${esc(L(lang, 'الكمية', 'Quantity'))}" inputmode="decimal" value="${esc(l.qty === undefined || l.qty === null || l.qty === '' ? '1' : l.qty)}"></div>
    <div class="c-price"><span class="fl">${esc(L(lang, 'سعر الوحدة', 'Unit price'))}</span><input name="price" aria-label="${esc(L(lang, 'سعر الوحدة', 'Unit price'))}" inputmode="decimal" placeholder="0.00" value="${esc(l.price || '')}"></div>
    <div class="c-disc"><span class="fl">${esc(L(lang, 'خصم', 'Discount'))}</span><input name="discount" aria-label="${esc(L(lang, 'خصم', 'Discount'))}" inputmode="decimal" value="${esc(l.discount === undefined || l.discount === null || l.discount === '' ? '0.00' : l.discount)}"></div>
    <div class="c-tax"><span class="fl">${esc(L(lang, 'الضريبة', 'VAT'))}</span><select name="tax_code_id" aria-label="${esc(L(lang, 'الضريبة', 'VAT'))}">${l.tax_code_id ? taxOpts.replace(`value="${esc(l.tax_code_id)}"`, `value="${esc(l.tax_code_id)}" selected`) : taxOpts}</select></div>
    <div class="c-total"><span class="fl">${esc(L(lang, 'الإجمالي', 'Total'))}</span><span class="line-total mono">0.00</span></div>
    <button type="button" class="line-more" aria-expanded="false"><span class="lm-dot" aria-hidden="true"></span>${esc(L(lang, 'تفاصيل', 'Details'))}</button>
  </div>`;
  return `<div class="card">
    <form method="post" action="${action}" class="doc-form">
      ${reference ? `<input type="hidden" name="reference_document_id" value="${reference.doc.id}">` : ''}
      <div class="row3 doc-fields">
        <div class="field"><label>${esc(isPurchase ? L(lang, 'المورد', 'Supplier') : L(lang, 'العميل', 'Customer'))}</label>
          <select name="partner_id" required><option value="" ${values && values.partner_id ? '' : 'selected'} disabled>${esc(L(lang, 'اختر الطرف', 'Select a party'))}</option>${partners.map((p) => `<option value="${p.id}"${values && String(values.partner_id) === String(p.id) ? ' selected' : ''}>${esc(lang === 'en' ? p.name_en : p.name_ar)}${p.rin ? ` — ${esc(p.rin)}` : ''}</option>`).join('')}</select></div>
        <div class="field"><label>${esc(L(lang, 'تاريخ الإصدار', 'Issue date'))}</label><input type="text" inputmode="numeric" name="issue_date" dir="ltr" autocomplete="off" placeholder="${esc(dateHint(lang))}" value="${esc(fmtDayFirst(values && values.issue_date ? values.issue_date : today))}" required></div>
        ${(branches && branches.length) ? `<div class="field"><label>${esc(L(lang, 'الفرع', 'Branch'))}</label><select name="branch_id">${branches.map((b) => `<option value="${b.id}"${values && values.branch_id ? (String(values.branch_id) === String(b.id) ? ' selected' : '') : (b.is_default ? ' selected' : '')}>${esc(lang === 'en' ? b.name_en : b.name_ar)}</option>`).join('')}</select></div>` : ''}
        ${kind === 'purchase' ? `<div class="field"><label>${esc(L(lang, 'ضريبة خصم وإضافة (تخصم من المستحق للمورد)', 'Withholding tax (kept back from what the supplier is paid)'))}</label>
          <input name="withheld" inputmode="decimal" placeholder="0.00" dir="ltr" value="${esc(values && values.withheld ? values.withheld : '')}"></div>` : ''}
        <div class="field"><label>${esc(L(lang, 'ملاحظات', 'Notes'))}</label><input name="notes" value="${esc(values && values.notes ? values.notes : '')}"></div>
      </div>
      ${isCredit && reference ? `<div class="msg info">${esc(kind === 'purchase-credit'
    ? L(lang, 'إشعار خصم من المورد على فاتورة الشراء', 'Supplier credit note against purchase invoice')
    : L(lang, 'إشعار دائن على الفاتورة', 'Credit note against invoice'))} <span class="mono">${esc(reference.doc.doc_no)}</span> — ${esc(L(lang, 'المتبقي', 'Remaining'))}: <span class="mono">${esc(fmtMoney(reference.doc.total_cents - reference.credited))}</span></div>` : ''}
      <div class="doc-grid">
      <div class="doc-lines">
      <div class="entrylines lines7" id="lines" data-field="lines">
        <div class="entryhead">
          <span class="h-item">${esc(L(lang, 'الصنف', 'Item'))}</span><span class="h-desc">${esc(L(lang, 'الوصف', 'Description'))}</span>
          <span class="h-qty">${esc(L(lang, 'الكمية', 'Qty'))}</span><span class="h-price">${esc(L(lang, 'سعر الوحدة', 'Unit price'))}</span>
          <span class="h-disc">${esc(L(lang, 'خصم', 'Discount'))}</span><span class="h-tax">${esc(L(lang, 'الضريبة', 'VAT'))}</span>
          <span class="h-total">${esc(L(lang, 'الإجمالي', 'Total'))}</span>
          <span class="h-more"></span>
        </div>
        ${(values && Array.isArray(values.lines) && values.lines.length ? values.lines : [{}]).map((l) => row(l)).join('')}
      </div>
      <template id="invoice-line">${row()}</template>
      <div class="actions" style="margin-top:var(--s1)">
        <button type="button" class="btn ghost sm" id="addLine">${esc(L(lang, 'بند آخر', 'Add line'))}</button>
      </div>
      </div>
      <aside class="doc-totals">
        <div class="tot-line"><span>${esc(L(lang, 'الصافي', 'Net'))}</span><span class="mono" id="tNet">0.00</span></div>
        <div class="tot-line"><span>${esc(L(lang, 'الضريبة', 'VAT'))}</span><span class="mono" id="tTax">0.00</span></div>
        <div class="tot-line tot-grand"><span>${esc(L(lang, 'الإجمالي', 'Total'))}</span><span class="mono" id="tTotal">0.00</span></div>
        <p class="small muted" style="margin:0">${esc(L(lang, 'الإجماليات النهائية تُحسب عند الحفظ.', 'The final totals are computed when you save.'))}</p>
        <button class="btn form-primary">${esc(saveLabel)}</button>
        <span class="small muted">${esc(L(lang, 'الترقيم والتوقيت يتمان على السيرفر عند الإصدار، لا في الشاشة.', 'Numbering and timestamps are assigned on the server at issue time, not in the browser.'))}</span>
      </aside>
      </div>
    </form>
  </div>
  <script>
  (function(){
    const box=document.getElementById('lines');
    const parseFixed=${parseFixed.toString()};
    const roundHalfUp=${roundHalfUp.toString()};
    const fmt=(c)=>(c/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
    function recalc(){
      let net=0,tax=0;
      box.querySelectorAll('.entryline').forEach(tr=>{
        const q=parseFixed(tr.querySelector('[name=qty]').value,3,false)||0;
        const p=parseFixed(tr.querySelector('[name=price]').value,2,true)||0;
        const d=parseFixed(tr.querySelector('[name=discount]').value,2,true)||0;
        const sel=tr.querySelector('[name=tax_code_id]');
        const rate=Number(sel.selectedOptions[0]?.dataset.rate || 0);
        const gross=roundHalfUp(q*p,1000);
        const netc=Math.max(0,gross-d);
        const taxc=roundHalfUp(netc*rate,10000);
        net+=netc; tax+=taxc;
        tr.querySelector('.line-total').textContent=fmt(netc+taxc);
      });
      document.getElementById('tNet').textContent=fmt(net);
      document.getElementById('tTax').textContent=fmt(tax);
      document.getElementById('tTotal').textContent=fmt(net+tax);
    }
    box.addEventListener('input',function(){recalc();markExtras();});
    box.addEventListener('change',function(e){
      const tr=e.target.closest('.entryline');
      if(e.target.name==='item_id'){
        const o=e.target.options[e.target.selectedIndex];
        if(o?.dataset.desc) tr.querySelector('[name=description]').value=o.dataset.desc;
        if(o?.dataset.price) tr.querySelector('[name=price]').value=o.dataset.price;
        if(o?.dataset.tax) tr.querySelector('[name=tax_code_id]').value=o.dataset.tax;
      }
      recalc();markExtras();
    });
    // A line opened for its description, discount and tax. The row keeps the four values that
    // are typed every time; the three that are rarely changed open per line, and a line whose
    // discount or tax is not the common one says so on the closed row.
    box.addEventListener('click',function(e){
      const more=e.target.closest('.line-more');
      if(!more) return;
      const tr=more.closest('.entryline');
      const open=tr.classList.toggle('open');
      more.setAttribute('aria-expanded',open?'true':'false');
    });
    function markExtras(){
      const rows=[...box.querySelectorAll('.entryline')];
      const rates=rows.map(tr=>Number(tr.querySelector('[name=tax_code_id]').selectedOptions[0]?.dataset.rate || 0));
      const counts={}; rates.forEach(r=>{counts[r]=(counts[r]||0)+1;});
      const common=Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0];
      rows.forEach((tr,i)=>{
        const d=parseFixed(tr.querySelector('[name=discount]').value,2,true)||0;
        const odd=String(rates[i])!==String(common);
        const more=tr.querySelector('.line-more');
        if(more) more.classList.toggle('has-extra', d>0||odd);
      });
    }
    document.getElementById('addLine').addEventListener('click',function(){
      const row=document.getElementById('invoice-line').content.firstElementChild.cloneNode(true);
      box.appendChild(row);
      row.querySelector('[name=item_id]').focus();
      markExtras();
    });
    recalc();
  })();
  </script>`;
}


// Where the list is not beside the record, there has to be a named way back to it: a person
// reading one invoice must be able to reach the next one. It names the list rather than showing
// a bare arrow, and it disappears from the width where the list is on screen beside the record.
export function backLink(lang, docType) {
  const purchase = docType === 'purchase_invoice';
  const label = purchase ? L(lang, 'رجوع إلى فواتير الشراء', 'Back to purchase invoices')
    : L(lang, 'رجوع إلى فواتير البيع', 'Back to sales invoices');
  const href = purchase ? '/purchases' : '/invoices';
  return `<a class="backlink" href="${href}"><span aria-hidden="true">→</span> ${esc(label)}</a>`;
}

export function documentViewBody({ lang, detail, company, etaCfg, payload, check, partner, etaOn = false, showPayload = false, today = null }) {
  const { doc, lines, submissions, journal, credited } = detail;
  // Only the documents this company issues are its to declare. A purchase invoice is the supplier's
  // document: the send button and the structure check used to appear on it too, so the screen offered
  // to submit somebody else's invoice in our name. The service already refuses it; the screen now
  // does not offer it.
  const etaApplies = doc.doc_type === 'invoice' || doc.doc_type === 'credit_note';
  // Cancelling is offered where it means something: a draft that never posted, or an issued invoice
  // with no credit note against it yet. A credit note is never cancelled - it is corrected by
  // another one - and a partly credited invoice is finished off from the credit note screen.
  const cancellable = doc.status !== 'cancelled'
    && (doc.status === 'draft' || doc.status === 'approved'
      || ((doc.doc_type === 'invoice' || doc.doc_type === 'purchase_invoice') && Number(credited || 0) === 0));
  const cancelLabel = doc.status === 'draft' || doc.status === 'approved'
    ? L(lang, 'أكّد إلغاء المسودة', 'Confirm cancelling the draft')
    : L(lang, 'أكّد الإلغاء بإشعار دائن', 'Confirm cancelling with a credit note');
  const cancelNote = doc.status === 'draft' || doc.status === 'approved'
    ? L(lang, 'المسودة مامرّحتش قيد، فبتتعلّم «ملغاة» وبتفضل في القايمة. مفيش حذف.',
      'The draft posted nothing, so it is marked cancelled and stays in the list. Nothing is deleted.')
    : L(lang, 'الفاتورة الصادرة مابتتحذفش ومابتتعدلش: بيتعمل عليها إشعار دائن بقيمتها يرجّع المبلغ والضريبة، والفاتورة تفضل برقمها. القايمة بتعرض الاتنين مربوطين.',
      'An issued invoice is never deleted or edited: a credit note for its full value reverses the money and the tax, and the invoice keeps its number. The list shows the two linked.');
  const isCredit = doc.doc_type === 'credit_note';
  const statePill = doc.status === 'cancelled'
    ? pill(L(lang, 'ملغاة', 'Cancelled'), 'bad')
    : doc.status === 'draft'
    ? pill(label(STATUS_LABEL, 'draft', lang), 'warn')
    : pill(label(ETA_STATE_LABEL, doc.eta_state, lang), doc.eta_state === 'valid' ? 'ok' : doc.eta_state === 'not_submitted' ? 'warn' : doc.eta_state === 'error' ? 'bad' : 'info');
  const taxTotals = new Map();
  for (const l of lines) {
    const k = l.tax_rate_bp;
    const cur = taxTotals.get(k) || 0;
    taxTotals.set(k, cur + l.tax_cents);
  }
  // The printed document carries the authority's UUID and a QR for the lookup, which ETA's
  // own FAQ for the receipt solution requires. Before acceptance there is no UUID, so the
  // page says that instead of printing a code that points at nothing.
  const qr = documentQr(doc, { size: 112 });
  // The money side of an issued invoice. Until this card existed a payment could only be taken at
  // the till, in full, at the moment of sale: an invoice issued on credit had no way to record that
  // the customer paid it, so every statement, portal and aging figure stayed at the full total.
  const paidCents = Number(detail.paidCents || 0);
  const creditedCents = Number(credited || 0);
  const refundedCents = Number(detail.refundedCents || 0);
  const creditCents = Number(detail.creditCents || 0);
  const remainingCents = Math.max(0, Number(doc.total_cents) - creditedCents - paidCents + refundedCents);
  const PAY_LABEL = { cash: L(lang, 'نقدي', 'Cash'), card: L(lang, 'بطاقة', 'Card'), bank: L(lang, 'تحويل بنكي', 'Bank transfer'), wallet: L(lang, 'محفظة', 'Wallet') };
  const isPurchaseDoc = doc.doc_type === 'purchase_invoice';
  // A document in a foreign currency says what it is worth in EGP beside it. Without that line a
  // person who types 1,000 USD has no way to know what will hit the books, and the two figures are
  // not the same number.
  const foreign = String(doc.currency || 'EGP').toUpperCase() !== 'EGP';
  const egpValue = foreign ? Math.round(Number(doc.total_cents) * Number(doc.fx_rate || 0)) : 0;
  const fxNote = foreign
    ? `<p class="small muted" style="margin:var(--s1) 0 0">${esc(L(lang,
      `المستند بعملة ${doc.currency}: ${fmtMoney(doc.total_cents)} ${doc.currency} = ${fmtMoney(egpValue)} جنيه عند سعر ${doc.fx_rate}، وهو المبلغ اللي بيتسجل في الدفاتر.`,
      `This document is in ${doc.currency}: ${fmtMoney(doc.total_cents)} ${doc.currency} = ${fmtMoney(egpValue)} EGP at ${doc.fx_rate}, and that is the figure the books record.`))}</p>`
    : '';
  const moneyBlock = (doc.doc_type === 'invoice' || isPurchaseDoc) && isLiveDocument(doc.status)
    ? `<div class="card">
      <h2>${esc(isPurchaseDoc ? L(lang, 'السداد للمورد', 'Paid to the supplier') : L(lang, 'التحصيل', 'Payment'))}</h2>
      <div class="grid">
        <div class="kpi"><div class="k">${esc(L(lang, 'الإجمالي', 'Total'))}${foreign ? ` (${esc(doc.currency)})` : ''}</div><div class="v">${esc(fmtMoney(doc.total_cents))}</div></div>
        <div class="kpi"><div class="k">${esc(L(lang, 'مدفوع', 'Paid'))}</div><div class="v">${esc(fmtMoney(paidCents))}</div></div>
        ${refundedCents > 0 ? `<div class="kpi"><div class="k">${esc(L(lang, 'مردود للعميل', 'Refunded'))}</div><div class="v">${esc(fmtMoney(refundedCents))}</div></div>` : ''}
        <div class="kpi"><div class="k">${esc(L(lang, 'المتبقي', 'Remaining'))}</div><div class="v">${esc(fmtMoney(remainingCents))}</div></div>
      </div>
      ${fxNote}
      ${creditedCents > 0 ? `<p class="small muted">${esc(L(lang, 'منها إشعارات دائن بقيمة', 'Credit notes against it:'))} <bdi class="mono">${esc(fmtMoney(creditedCents))}</bdi></p>` : ''}
      ${creditCents > 0 ? `<form method="post" action="/documents/${doc.id}/refund" style="margin-top:var(--s2)">
        <p class="small muted">${esc(L(lang,
          `العميل دائن بـ${fmtMoney(creditCents)} على الفاتورة دي — ده مبلغ نردهوله.`,
          `The customer holds a credit of ${fmtMoney(creditCents)} on this invoice, and it can be paid back.`))}</p>
        <div class="row2">
          <div class="field"><label for="refund-amount">${esc(L(lang, 'المبلغ المردود', 'Amount to refund'))}</label>
            <input id="refund-amount" name="amount" inputmode="decimal" dir="ltr" required value="${esc((creditCents / 100).toFixed(2))}"></div>
          <div class="field"><label for="refund-method">${esc(L(lang, 'طريقة الخروج', 'Paid back by'))}</label>
            <select id="refund-method" name="method">${['cash', 'card', 'bank', 'wallet'].map((m) => `<option value="${m}">${esc(PAY_LABEL[m])}</option>`).join('')}</select></div>
        </div>
        <div class="row2">
          <div class="field"><label for="refund-date">${esc(L(lang, 'تاريخ الرد', 'Date paid back'))}</label>
            <input id="refund-date" name="paid_on" inputmode="numeric" dir="ltr" autocomplete="off" placeholder="${esc(dateHint(lang))}" value="${esc(fmtDayFirst(today || String(doc.issue_datetime).slice(0, 10)))}"></div>
          <div class="field"><label for="refund-note">${esc(L(lang, 'ملاحظة', 'Note'))}</label>
            <input id="refund-note" name="note"></div>
        </div>
        <div class="actions"><button class="btn ghost">${esc(L(lang, 'اردد المبلغ للعميل', 'Pay the customer back'))}</button></div>
      </form>` : ''}
      ${remainingCents > 0 ? `<form method="post" action="/documents/${doc.id}/pay" style="margin-top:var(--s2)">
        <input type="hidden" name="token" value="${esc(randomUUID())}">
        <div class="row2">
          <div class="field"><label for="pay-amount">${esc(L(lang, 'المبلغ', 'Amount'))}</label>
            <input id="pay-amount" name="amount" inputmode="decimal" dir="ltr" required value="${esc((remainingCents / 100).toFixed(2))}"></div>
          <div class="field"><label for="pay-method">${esc(L(lang, 'طريقة الدفع', 'Paid by'))}</label>
            <select id="pay-method" name="method">${['cash', 'card', 'bank', 'wallet'].map((m) => `<option value="${m}">${esc(PAY_LABEL[m])}</option>`).join('')}</select></div>
        </div>
        <div class="row2">
          <div class="field"><label for="pay-date">${esc(L(lang, 'تاريخ التحصيل', 'Date collected'))}</label>
            <input id="pay-date" name="paid_on" inputmode="numeric" dir="ltr" autocomplete="off" placeholder="${esc(dateHint(lang))}" value="${esc(fmtDayFirst(today || String(doc.issue_datetime).slice(0, 10)))}"></div>
          <div class="field"><label for="pay-note">${esc(L(lang, 'ملاحظة', 'Note'))}</label>
            <input id="pay-note" name="note"></div>
        </div>
        <div class="actions"><button class="btn">${esc(isPurchaseDoc ? L(lang, 'سجّل السداد', 'Record the payment') : L(lang, 'سجّل التحصيل', 'Record the payment'))}</button></div>
      </form>` : `<p style="margin-top:var(--s2)">${pill(L(lang, 'مدفوع بالكامل', 'Paid in full'), 'ok')}</p>`}
      ${detail.payments && detail.payments.length ? `<div class="hr"></div>
      <div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'التاريخ', 'Date'))}</th><th>${esc(L(lang, 'الطريقة', 'Method'))}</th>
        <th class="num">${esc(L(lang, 'المبلغ', 'Amount'))}</th><th>${esc(L(lang, 'القيد', 'Entry'))}</th><th>${esc(L(lang, 'ملاحظة', 'Note'))}</th>
      </tr></thead><tbody>
      ${detail.payments.map((p) => `<tr>
        <td data-label="${esc(L(lang, 'التاريخ', 'Date'))}"><span class="mono">${esc(fmtDate(p.paid_on, lang))}</span></td>
        <td data-label="${esc(L(lang, 'الطريقة', 'Method'))}">${esc(PAY_LABEL[p.method] || p.method)}</td>
        <td class="num" data-label="${esc(L(lang, 'المبلغ', 'Amount'))}"><bdi class="mono">${esc(fmtMoney(p.amount_cents))}</bdi></td>
        <td data-label="${esc(L(lang, 'القيد', 'Entry'))}">${p.journal_entry_id ? `<a class="mono" href="/entries/${esc(p.journal_entry_id)}">#${esc(p.journal_entry_id)}</a>` : '—'}</td>
        <td data-label="${esc(L(lang, 'ملاحظة', 'Note'))}">${esc(p.note || '')}</td>
      </tr>`).join('')}
      </tbody></table></div>` : ''}
      ${detail.refunds && detail.refunds.length ? `<div class="hr"></div>
      <h3 style="margin:0 0 var(--s1)">${esc(L(lang, 'المبالغ المردودة', 'Refunded'))}</h3>
      <div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'التاريخ', 'Date'))}</th><th>${esc(L(lang, 'الطريقة', 'Method'))}</th>
        <th class="num">${esc(L(lang, 'المبلغ', 'Amount'))}</th><th>${esc(L(lang, 'القيد', 'Entry'))}</th><th>${esc(L(lang, 'ملاحظة', 'Note'))}</th>
      </tr></thead><tbody>
      ${detail.refunds.map((r) => `<tr>
        <td data-label="${esc(L(lang, 'التاريخ', 'Date'))}"><span class="mono">${esc(fmtDate(r.paid_on, lang))}</span></td>
        <td data-label="${esc(L(lang, 'الطريقة', 'Method'))}">${esc(PAY_LABEL[r.method] || r.method)}</td>
        <td class="num" data-label="${esc(L(lang, 'المبلغ', 'Amount'))}"><bdi class="mono">${esc(fmtMoney(r.amount_cents))}</bdi></td>
        <td data-label="${esc(L(lang, 'القيد', 'Entry'))}">${r.journal_entry_id ? `<a class="mono" href="/entries/${esc(r.journal_entry_id)}">#${esc(r.journal_entry_id)}</a>` : '—'}</td>
        <td data-label="${esc(L(lang, 'ملاحظة', 'Note'))}">${esc(r.note || '')}</td>
      </tr>`).join('')}
      </tbody></table></div>` : ''}
    </div>`
    : '';
  return `<div class="two">
  ${backLink(lang, doc.doc_type)}
  <div class="card">
    <div class="actions" style="justify-content:space-between">
      <div>
        <h2 style="margin:0" class="mono">${esc(doc.doc_no || L(lang, 'مسودة بدون رقم', 'Draft, not numbered'))}</h2>
        <div class="small muted">${esc(label(DOC_TYPE_LABEL, doc.doc_type, lang))} · ${esc(asRun(fmtDateTime(doc.issue_datetime, lang)))}</div>
        ${doc.external_no ? `<div class="small muted" style="margin-top:var(--s1)">${esc(L(lang, 'رقم المستند عند الطرف الآخر', 'The other party\'s number'))} <span class="mono">${esc(doc.external_no)}</span></div>` : ''}
        <div class="small muted" style="margin-top:var(--s1)">${qr
          ? `<span>${esc(L(lang, 'معرّف المصلحة', 'ETA identifier'))}</span> <span class="mono">${esc(qr.uuid)}</span>`
          : esc(L(lang, 'لا QR ولا معرّف قبل قبول المصلحة', 'No QR and no identifier until ETA accepts it'))}</div>
      </div>
      ${qr ? `<div class="qrbox">${qr.svg}</div>` : ''}
      <div class="actions"><span class="chip" title="${esc(L(lang, 'حالة الربط الإلكتروني لهذه الشركة', 'This company\'s electronic submission switch'))}">${esc(etaOn
        ? L(lang, 'الربط مفعّل', 'Submission on')
        : L(lang, 'الربط غير مفعّل: ورقي', 'Submission off: paper'))}</span>${statePill}
        <a class="btn ghost sm" href="/invoices/${doc.id}/print" target="_blank" rel="noopener">${esc(L(lang, 'طباعة أو PDF', 'Print or PDF'))}</a>
        ${doc.status === 'draft' ? `<form method="post" action="/documents/${doc.id}/issue"><button class="btn sm">${esc(L(lang, 'إصدار وترحيل', 'Issue and post'))}</button></form>` : ''}
        ${cancellable ? `<details><summary>${esc(L(lang, 'إلغاء المستند', 'Cancel this document'))}</summary>
          <p class="small muted" style="margin:var(--s1) 0">${esc(cancelNote)}</p>
          <form method="post" action="/invoices/${doc.id}/cancel"><button class="btn ghost sm" type="submit">${esc(cancelLabel)}</button></form>
        </details>` : ''}
      </div>
    </div>
    <div class="hr"></div>
    ${/* The invoice's own facts are one strip, not two lists side by side: a reader takes them in
         as a band - who issued, who owes, when, and against what - instead of reading down one
         column and then the other. */ ''}
    <dl class="doc-strip">
      <div><dt>${esc(L(lang, 'المُصدر', 'Issuer'))}</dt><dd>${esc(lang === 'en' ? company.name_en : company.name_ar)}<span class="mono small">RIN ${esc(company.rin)} · ${esc(company.activity_code)}</span></dd></div>
      <div><dt>${esc(L(lang, 'الطرف', 'Party'))}</dt><dd>${esc(lang === 'en' ? doc.partner_name_en : doc.partner_name_ar)}<span class="mono small">${doc.partner_rin ? 'RIN ' + esc(doc.partner_rin) : esc(L(lang, 'عميل غير مسجل بالضريبة (فرد)', 'Individual customer, not VAT-registered'))}</span></dd></div>
      <div><dt>${esc(L(lang, 'تاريخ الإصدار', 'Issued'))}</dt><dd class="mono">${esc(asRun(fmtDateTime(doc.issue_datetime, lang)))}</dd></div>
      ${doc.reference_document_id ? `<div><dt>${esc(L(lang, 'الفاتورة الأصلية', 'Original invoice'))}</dt><dd><a class="mono" href="/invoices/${doc.reference_document_id}">#${esc(doc.reference_document_id)}</a></dd></div>` : ''}
    </dl>
    <div class="hr"></div>
    <div class="invlines">
      <div class="invhead">
        <div>${esc(L(lang, 'الصنف', 'Item'))}</div><div class="num">${esc(L(lang, 'الكمية', 'Qty'))}</div>
        <div class="num">${esc(L(lang, 'السعر', 'Price'))}</div><div class="num">${esc(L(lang, 'الصافي', 'Net'))}</div>
        <div class="num">${esc(L(lang, 'الضريبة', 'VAT'))}</div><div class="num">${esc(L(lang, 'الإجمالي', 'Total'))}</div>
      </div>
      ${lines.map((l) => `<div class="invline">
        <div class="li-desc"><b>${esc(l.description)}</b><span class="li-code mono">${esc(l.item_type)} ${esc(l.item_code || '')} · ${esc(l.unit)}</span></div>
        <div class="li-qty num"><bdi class="li-q mono">${esc((l.quantity_milli / 1000).toString())}</bdi><span class="li-qx"><bdi class="mono">${esc((l.quantity_milli / 1000).toString())}</bdi> <span class="op">×</span> <bdi class="mono">${esc(fmtMoney(l.unit_price_cents))}</bdi></span></div>
        <div class="li-price num"><bdi class="mono">${esc(fmtMoney(l.unit_price_cents))}</bdi></div>
        <div class="li-net num"><span class="li-lbl">${esc(L(lang, 'صافي', 'Net'))}</span><bdi class="mono">${esc(fmtMoney(l.net_cents))}</bdi></div>
        <div class="li-vat num"><span class="li-lbl">${esc(L(lang, 'ضريبة', 'VAT'))}</span><bdi class="mono">${esc(fmtMoney(l.tax_cents))}</bdi> <bdi class="rate small muted mono">(${esc((l.tax_rate_bp / 100).toString())}%)</bdi></div>
        <div class="li-total num"><bdi class="mono">${esc(fmtMoney(l.total_cents))}</bdi></div>
      </div>`).join('')}
      <div class="invtot">
        <div class="li-desc">${esc(L(lang, 'الإجماليات', 'Totals'))}</div>
        <div class="li-qty"></div>
        <div class="li-price"></div>
        <div class="li-net num"><span class="li-lbl">${esc(L(lang, 'صافي', 'Net'))}</span><bdi class="mono">${esc(fmtMoney(doc.net_cents))}</bdi></div>
        <div class="li-vat num"><span class="li-lbl">${esc(L(lang, 'ضريبة', 'VAT'))}</span><bdi class="mono">${esc(fmtMoney(doc.tax_cents))}</bdi></div>
        <div class="li-total num"><span class="li-lbl">${esc(L(lang, 'إجمالي', 'Total'))}</span><bdi class="mono">${esc(fmtMoney(doc.total_cents))}</bdi></div>
      </div>
    </div>
    <div class="small muted" style="margin-top:var(--s1);display:flex;gap:var(--s1);flex-wrap:wrap">
      ${[...taxTotals.entries()].map(([rate, amt]) => `<span class="chip">${esc(L(lang, `ضريبة ${(rate / 100).toString()}%`, `VAT ${(rate / 100).toString()}%`))} · <span class="mono">${esc(fmtMoney(amt))}</span></span>`).join('')}
      <span class="chip">${esc(L(lang, 'الإجمالي', 'Total'))} · <span class="mono">${esc(fmtMoney(doc.total_cents))}</span></span>
    </div>
    ${journal ? `<div class="hr"></div><div class="small">${esc(L(lang, 'القيد المحاسبي', 'Journal entry'))}:
      <a class="mono ref-link" href="/entries/${journal.id}">JE-${esc(journal.year)}-${String(journal.entry_no).padStart(4, '0')}</a></div>` : ''}
    ${doc.doc_type === 'invoice' && isLiveDocument(doc.status) && credited < doc.total_cents
      ? `<div class="actions" style="margin-top:var(--s2)"><a class="btn ghost sm" href="/invoices/${doc.id}/credit">${esc(L(lang, 'إشعار دائن', 'Credit note'))}</a></div>` : ''}
    ${doc.doc_type === 'purchase_invoice' && isLiveDocument(doc.status) && credited < doc.total_cents
      ? `<div class="actions" style="margin-top:var(--s2)"><a class="btn ghost sm" href="/purchases/${doc.id}/credit">${esc(L(lang, 'إشعار خصم من المورد', 'Supplier credit note'))}</a></div>` : ''}
  </div>

  <div>
    ${moneyBlock}
    <div class="card">
      <h2>${esc(L(lang, 'منظومة الفاتورة الإلكترونية', 'ETA e-invoicing'))}</h2>
      <dl class="dl">
        <dt>${esc(L(lang, 'الحالة', 'State'))}</dt><dd>${statePill}</dd>
        <dt>uuid</dt><dd class="mono">${esc(doc.eta_uuid || '—')}</dd>
        <dt>longId</dt><dd class="mono small">${esc(doc.eta_long_id || '—')}</dd>
        <dt>${esc(L(lang, 'البيئة', 'Environment'))}</dt><dd class="mono">${esc(etaCfg.env)}</dd>
      </dl>
      ${!etaApplies ? `<p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'ده مستند مورد، مش من إصدارنا: مش بيتبعت للمصلحة من هنا.',
        'This is a supplier document, not one we issued: it is not submitted to the authority from here.'))}</p>` : ''}
      ${etaApplies && isLiveDocument(doc.status) ? `<form method="post" action="/documents/${doc.id}/submit" style="margin-top:var(--s1)">
        <button class="btn sm">${esc(L(lang, 'إرسال إلى المصلحة', 'Submit to ETA'))}</button></form>` : ''}
      ${doc.eta_state === 'pending_credentials' ? `<p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'المستند مبني بالحقول المطلوبة كلها، لكن الإرسال متوقف على بيانات الاعتماد والختم الإلكتروني. الرد المسجل يسمّي الناقص.',
        'The document carries every required field; submission is waiting on credentials and the eSeal. The recorded attempt names what is missing.'))}</p>` : ''}
    </div>
    ${submissions.length ? `<div class="card">
      <h2>${esc(L(lang, 'محاولات الإرسال', 'Submission attempts'))}</h2>
      ${submissions.map((s) => `<div style="border-bottom:1px solid var(--line);padding:var(--s1) 0">
        <div class="actions" style="justify-content:space-between">
          <span class="small">#${s.attempt} · ${esc(s.state)}</span>
          <span class="small muted mono">${esc(asRun(fmtDateTime(s.created_at, lang)))}</span>
        </div>
        ${s.error ? `<div class="small muted">${esc(s.error)}</div>` : ''}
        ${s.response_json ? `<details><summary class="small">${esc(L(lang, 'الرد', 'Response'))}</summary><div class="pre"><code>${esc(s.response_json)}</code></div></details>` : ''}
      </div>`).join('')}
    </div>` : ''}
    ${showPayload ? `<div class="card">
      <h2>${esc(L(lang, 'بيانات الإرسال كما ستُرسل', 'Submission data as it will be sent'))}</h2>
      <p class="small muted">${esc(L(lang, 'هذه هي الحقول التي تُرسل إلى المصلحة، للمراجعة فقط. لا تُطبع مع الفاتورة.', 'These are the fields sent to the authority, for review only. They are not printed with the invoice.'))}</p>
      <div class="pre"><code>${esc(JSON.stringify(payload, null, 2))}</code></div>
    </div>` : (etaApplies ? `<p class="small"><a href="/invoices/${esc(detail.doc.id)}?payload=1">${esc(L(lang, 'عرض بيانات الإرسال للمراجعة', 'Show the submission data for review'))}</a></p>` : '')}
    ${etaApplies ? `<div class="card">
      <h2>${esc(L(lang, 'التحقق من بنية المصلحة (Invoice v1.0)', 'Check against ETA structure (Invoice v1.0)'))}</h2>
      ${check && !check.ok ? (() => {
        // What is actually missing, in the words of the screen that fixes it, before the
        // authority's own sentence ever reaches him.
        const named = explainCheck(check, lang);
        const buyer = named.filter((n) => n.path.startsWith('receiver.'));
        const rest = named.filter((n) => !n.path.startsWith('receiver.'));
        const issuer = named.filter((n) => n.path.startsWith('issuer.') || n.path === 'taxpayerActivityCode');
        return `<div class="msg err" style="margin-bottom:var(--s2)">
          <b>${esc(L(lang, 'لا تُرسل هذه الفاتورة قبل استكمال:', 'This invoice is not sent until these are filled:'))}</b>
          <ul class="small" style="margin:var(--s1) 0 0">${named.map((n) =>
            `<li>${esc(n.label)}${n.where ? ` — ${esc(L(lang, 'من', 'from'))} <a href="${n.path.startsWith('receiver.') && detail.doc.partner_id ? `/partners/${esc(detail.doc.partner_id)}` : '/settings'}">${esc(n.where)}</a>` : ''}</li>`).join('')}</ul>
          ${issuer.length ? `<form method="post" action="/settings/company" style="margin-top:var(--s2)">
            <input type="hidden" name="back" value="${esc(detail.doc.id)}">
            <p class="small" style="margin:0 0 var(--s1)">${esc(L(lang, 'بيانات شركتك الناقصة — تُحفظ هنا وتُرجعك لنفس الفاتورة:', "Your company's missing details — saved here, and you come back to this invoice:"))}</p>
            <div class="row2">
              <div class="field"><label>${esc(L(lang, 'المحافظة', 'Governorate'))}</label>
                <input name="governate" required value="${esc(company && company.governate || '')}"></div>
              <div class="field"><label>${esc(L(lang, 'المدينة', 'City'))}</label>
                <input name="region_city" required value="${esc(company && company.region_city || '')}"></div>
            </div>
            <div class="row2">
              <div class="field"><label>${esc(L(lang, 'الشارع', 'Street'))}</label>
                <input name="street" required value="${esc(company && company.street || '')}"></div>
              <div class="field"><label>${esc(L(lang, 'رقم المبنى', 'Building number'))}</label>
                <input name="building_number" required value="${esc(company && company.building_number || '')}"></div>
            </div>
            <div class="row2">
              <div class="field"><label>${esc(L(lang, 'كود النشاط', 'Activity code'))}</label>
                <input name="activity_code" dir="ltr" required value="${esc(company && company.activity_code || '')}"></div>
              <div class="field"><label>${esc(L(lang, 'الرقم الضريبي للشركة (9 أرقام)', "The company's tax number (9 digits)"))}</label>
                <input name="rin" dir="ltr" maxlength="9" required value="${esc(company && company.rin || '')}"></div>
            </div>
            <button class="btn">${esc(L(lang, 'احفظ بيانات الشركة وارجع للفاتورة', 'Save the company details and return to the invoice'))}</button>
          </form>` : ''}
        </div>
        ${buyer.length && detail.doc.partner_id ? `<form method="post" action="/partners/${esc(detail.doc.partner_id)}/fix">
          <input type="hidden" name="back" value="${esc(detail.doc.id)}">
          <div class="row2">
            <div class="field"><label>${esc(L(lang, 'الرقم الضريبي للعميل (9 أرقام)', "The customer's tax number (9 digits)"))}</label>
              <input name="rin" dir="ltr" maxlength="9" value="${esc((payload && payload.receiver && payload.receiver.id) || '')}"></div>
            <div class="field"><label>${esc(L(lang, 'المحافظة', 'Governorate'))}</label>
              <input name="governate" required value="${esc((payload && payload.receiver && payload.receiver.address && payload.receiver.address.governate) || '')}"></div>
          </div>
          <div class="row2">
            <div class="field"><label>${esc(L(lang, 'المدينة', 'City'))}</label>
              <input name="region_city" required value="${esc((payload && payload.receiver && payload.receiver.address && payload.receiver.address.regionCity) || '')}"></div>
            <div class="field"><label>${esc(L(lang, 'الشارع ورقم المبنى', 'Street and building number'))}</label>
              <input name="street" required value="${esc((payload && payload.receiver && payload.receiver.address && payload.receiver.address.street) || '')}"></div>
          </div>
          <button class="btn">${esc(L(lang, 'احفظ بيانات العميل', 'Save the customer record'))}</button>
        </form>` : ''}${rest.length ? '' : ''}`;
      })() : ''}
      ${check && check.ok
        ? pill(L(lang, 'كل الحقول المطلوبة موجودة', 'Every required field is present'), 'ok')
        : `<div class="small muted" style="margin-bottom:var(--s1)">${esc(L(lang,
            'هذه فحوص على بنية Invoice v1.0 كما تنشرها المصلحة. ليست المخطط الرسمي: القبول النهائي من بيئة الاختبار.',
            'These are checks against the Invoice v1.0 structure ETA publishes. They are not the official schema: only acceptance in the test environment settles it.'))}</div>
          <details><summary class="small">${esc(L(lang, 'تفاصيل تقنية: مسار كل حقل', 'Technical detail: the path of each field'))}</summary>
          <div class="tscroll"><table class="stack"><thead><tr>
            <th>${esc(L(lang, 'الحقل', 'Field'))}</th><th>${esc(L(lang, 'المشكلة', 'Problem'))}</th><th>${esc(L(lang, 'النوع', 'Kind'))}</th>
          </tr></thead><tbody>
          ${[...(check ? check.missing : []).map((m) => ({ ...m, kind: L(lang, 'ناقص', 'Missing') })),
             ...(check ? check.rejected : []).map((r) => ({ ...r, kind: L(lang, 'مرفوض', 'Rejected') }))]
            .map((p) => `<tr><td class="mono">${esc(p.path)}</td><td>${esc(whyText(p.why, lang))}</td><td>${esc(p.kind)}</td></tr>`).join('')}
          </tbody></table></div></details>`}
      <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'هذه بنية Invoice v1.0 كما تنشرها المصلحة. التوقيع (CAdES-BES) يضيفه وكيل التوقيع على جهاز العميل، لأن الشهادة مرتبطة برقم تسجيله.',
        'This is the Invoice v1.0 structure as ETA publishes it. The CAdES-BES signature is added by the signer on the customer side, because the certificate is bound to their registration number.'))}</p>
    </div>` : ''}
  </div>
</div>`;
}

// The VAT return, on the component library. Every figure is the same query result the old screen
// printed; the period selector is the one control that changes what the page shows.
export function vatBody({ lang, report, periods }) {
  const recon = report.reconciles;
  const periodRow = periods.find((p) => p.period === report.period) || null;
  const closed = periodRow && periodRow.status === 'closed';
  const outRows = report.outRate.map((r) => [
    `<span class="q-num">${esc((r.rate_bp / 100).toString())}%</span>`,
    `<span class="q-num">${esc(fmtMoney(r.base))}</span>`,
    `<span class="q-num">${esc(fmtMoney(r.tax))}</span>`,
  ]);
  const inRows = report.inRate.map((r) => [
    `<span class="q-num">${esc((r.rate_bp / 100).toString())}%</span>`,
    `<span class="q-num">${esc(fmtMoney(r.base))}</span>`,
    `<span class="q-num">${esc(fmtMoney(r.tax))}</span>`,
  ]);
  return `${C.pageHeader({
    title: L(lang, 'الإقرار الضريبي', 'VAT summary'),
    subtitle: L(lang, 'يُحسب من نفس القيود ويطابقها', 'Computed from the same entries, and reconciled to them'),
    actions: `<form method="get" action="/reports/vat" class="q-inline-form">
        <select id="vat-period" name="period" aria-label="${esc(L(lang, 'الفترة', 'Period'))}">${periods.map((p) => `<option value="${esc(p.period)}"${p.period === report.period ? ' selected' : ''}>${esc(fmtPeriod(p.period, lang))}</option>`).join('')}</select>
        ${C.button({ label: L(lang, 'عرض', 'Show'), type: 'submit', kind: 'ghost', size: 'sm' })}
      </form>
      ${closed
        ? `${C.badge({ label: L(lang, 'الفترة مقفلة', 'Period closed'), tone: 'neutral' })}
           ${periodRow.closing_entry_id ? C.button({ label: L(lang, 'قيد الإقفال', 'Closing entry'), href: `/entries/${periodRow.closing_entry_id}`, kind: 'ghost', size: 'sm' }) : ''}`
        : `<form method="post" action="/periods/close" class="q-inline-form"><input type="hidden" name="period" value="${esc(report.period)}">
             ${C.button({ label: L(lang, 'إقفال الفترة', 'Close period'), type: 'submit', kind: 'ghost', size: 'sm' })}</form>`}`,
  })}
  <div class="q-kpi-row">
    ${C.kpi({ label: L(lang, 'ضريبة المخرجات', 'Output VAT'), value: fmtMoney(report.outputTax), note: L(lang, 'من الفواتير الصادرة ناقص الإشعارات الدائنة', 'Issued invoices less credit notes') })}
    ${C.kpi({ label: L(lang, 'ضريبة المدخلات', 'Input VAT'), value: fmtMoney(report.inputTax), note: L(lang, 'من فواتير الشراء', 'From purchase invoices') })}
    ${C.kpi({ label: L(lang, 'المستحق', 'Net due'), value: fmtMoney(report.net), // The month used to be printed here too, and the period selector sits right above this row: on a
    // phone the two stack and the same words appear twice, one over the other. The period is chosen
    // in one place on this screen; this note says what the number is instead of repeating it.
    note: report.net < 0 ? L(lang, 'رصيد دائن يُرحَّل للفترة القادمة', 'Credit carried forward to next period') : L(lang, 'الصافي بعد خصم المدخلات', 'Net of input VAT') })}
    ${C.kpi({ label: L(lang, 'المطابقة مع الدفاتر', 'Ties to the ledger'), value: recon ? L(lang, 'مطابق', 'Matches') : L(lang, 'فرق', 'Difference'), note: `${L(lang, 'مخرجات', 'output')} ${fmtMoney(report.ledgerOutput)} · ${L(lang, 'مدخلات', 'input')} ${fmtMoney(report.ledgerInput)}` })}
  </div>
  ${report.withheld > 0 ? `<div class="q-dash">${C.card({
    title: L(lang, 'ضريبة الخصم والإضافة (نموذج 41)', 'Withholding tax (form 41)'),
    body: `${C.table({
      caption: L(lang, 'ما تم خصمه من الموردين في الفترة', 'What was withheld from suppliers in this period'),
      columns: [{ label: L(lang, 'المورد', 'Supplier') }, { label: L(lang, 'الرقم الضريبي', 'Tax number') }, { label: L(lang, 'المخصوم', 'Withheld'), num: true }],
      rows: report.withheldByPartner.map((r) => [
        esc(lang === 'en' ? (r.name_en || r.name) : r.name),
        `<span class="q-num">${esc(r.rin || '—')}</span>`,
        `<span class="q-num">${esc(fmtMoney(r.amount_cents))}</span>`,
      ]),
      foot: `<tr><th>${esc(L(lang, 'الإجمالي', 'Total'))}</th><th></th><th class="q-num">${esc(fmtMoney(report.withheld))}</th></tr>`,
    })}<p class="q-muted" style="margin-top:8px">${esc(L(lang,
      'المبلغ ده بيتحوّل للمصلحة مع النموذج 41؛ الإقرار نفسه بيتم برّه قيد.',
      'This amount is paid to the authority with form 41; filing it happens outside Qayd.'))}</p>`,
  })}</div>` : ''}
  <div class="q-dash">
    ${C.card({
      title: L(lang, 'التفصيل بنسبة الضريبة', 'Breakdown by rate'),
      body: `${C.table({
        caption: L(lang, 'ضريبة المخرجات بنسبة الضريبة', 'Output VAT by rate'),
        columns: [{ label: L(lang, 'النسبة', 'Rate') }, { label: L(lang, 'الوعاء', 'Base'), num: true }, { label: L(lang, 'الضريبة', 'VAT'), num: true }],
        rows: outRows,
        foot: outRows.length ? `<tr><th>${esc(L(lang, 'إجمالي المخرجات', 'Total output'))}</th><th class="q-num">${esc(fmtMoney(report.outRate.reduce((sum, r) => sum + r.base, 0)))}</th><th class="q-num">${esc(fmtMoney(report.outputTax))}</th></tr>` : '',
      })}${outRows.length ? '' : `<p class="q-muted">${esc(L(lang, 'لا توجد مبيعات في هذه الفترة', 'No sales in this period'))}</p>`}
      <div style="margin-top:16px">${C.table({
        caption: L(lang, 'ضريبة المدخلات بنسبة الضريبة', 'Input VAT by rate'),
        columns: [{ label: L(lang, 'النسبة', 'Rate') }, { label: L(lang, 'الوعاء', 'Base'), num: true }, { label: L(lang, 'الضريبة', 'VAT'), num: true }],
        rows: inRows,
      })}${inRows.length ? '' : `<p class="q-muted">${esc(L(lang, 'لا توجد حركة في هذه الفترة', 'No activity in this period'))}</p>`}</div>`,
    })}
    ${C.card({
      title: L(lang, 'فواتير لم تُرسل للمصلحة', 'Invoices not submitted to ETA'),
      body: report.unsubmitted.length ? `${C.table({
        caption: L(lang, 'فواتير بانتظار الإرسال', 'Invoices waiting to be submitted'),
        columns: [{ label: L(lang, 'المستند', 'Document') }, { label: L(lang, 'الإجمالي', 'Total'), num: true }, { label: L(lang, 'الحالة', 'Status') }],
        rows: report.unsubmitted.slice(0, 25).map((d) => [
          `<a href="/invoices/${d.id}"><span class="q-num">${esc(d.doc_no)}</span></a>`,
          `<span class="q-num">${esc(fmtMoney(d.total_cents))}</span>`,
          C.badge({ label: label(ETA_STATE_LABEL, d.eta_state, lang), tone: 'warn' }),
        ]),
      })}${report.unsubmitted.length > 25 ? `<p class="q-muted" style="margin-top:8px">${esc(L(lang,
        `تُعرض 25 من ${report.unsubmitted.length}. القائمة الكاملة في فواتير البيع.`,
        `Showing 25 of ${report.unsubmitted.length}. The full list is in sales invoices.`))}</p>` : ''}`
        : C.emptyState({
          title: L(lang, 'كل الفواتير لها حالة إرسال', 'Every invoice carries a submission state'),
          body: L(lang, 'لا يوجد ما ينتظر الإرسال إلى المصلحة في هذه الفترة.', 'Nothing in this period is waiting to be submitted to the ETA.'),
          action: C.button({ label: L(lang, 'فتح فواتير البيع', 'Open sales invoices'), href: '/invoices', size: 'sm' }),
        })
        + `<p class="q-muted" style="margin-top:16px;font-size:13px">${esc(L(lang,
          'الإقرار يُحسب من نفس القيود، لا من تصدير منفصل. رقم المطابقة أعلاه هو الفرق بين مجموع المستندات ورصيد حساب الضريبة في الدفاتر.',
          'The return is computed from the same entries, not a separate export. The reconciliation figure above is the difference between the documents and the VAT account balance in the ledger.'))}</p>`,
    })}
  </div>`;
}

// The picker: twelve accents as swatches, and one switch for light or dark. Choosing a colour keeps
// the mode you are in, and switching the mode keeps the colour, because a person picks one of each,
// not one of twenty-four names.
//
// A colour used to be applied by the click that chose it: the page reloaded in the new theme and
// the choice was already saved, so the only way to judge it was to live with it and change back.
// The swatches now preview first - the page repaints in the colour, with nothing written - and the
// bar under the grid says which colour is on screen and offers to keep it or drop it. Without
// scripting the swatches are still plain links and behave exactly as they did, so the screen is
// complete either way.
export function themeCard({ lang, theme }) {
  const parsed = parseTheme(theme);
  const colourKey = parsed ? parsed.colour.key : 'green';
  const mode = parsed ? parsed.mode : (theme === 'console' ? 'dark' : 'light');
  const swatches = COLOURS.map((c) => {
    const key = `${c.key}-${mode}`;
    const on = c.key === colourKey;
    const name = esc(L(lang, c.ar, c.en));
    // The current colour is marked on the swatch itself, not by a word under it: a tick drawn
    // white with a dark edge reads on a light dot and on a dark one, and it costs no line, so
    // twelve colours stay two rows of tiles.
    return `<a class="theme-swatch ${on ? 'on' : ''}" href="/switch?theme=${key}" data-theme-preview="${key}"
        data-theme-name="${name}" title="${name}" aria-label="${name}"${on ? ' aria-current="true"' : ''}>
        <span class="theme-dot" style="background:${tokensFor(key)['--brand']}">${on ? '<svg class="theme-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5.2 5.2L20 6.6"/></svg>' : ''}</span>
        <b>${name}</b>
      </a>`;
  }).join('');
  const modes = MODES.map((m) => {
    const key = `${colourKey}-${m}`;
    return `<a class="theme-mode ${m === mode ? 'on' : ''}" href="/switch?theme=${key}" data-theme-preview="${key}"
      data-theme-name="${esc(L(lang, m === 'light' ? 'فاتح' : 'غامق', m === 'light' ? 'Light' : 'Dark'))}">
      ${esc(L(lang, m === 'light' ? 'فاتح' : 'غامق', m === 'light' ? 'Light' : 'Dark'))}</a>`;
  }).join('');
  return `<div class="card theme-card">
    <div class="theme-head">
      <h2>${esc(L(lang, 'المظهر', 'Appearance'))}</h2>
      <div class="theme-modes">${modes}</div>
    </div>
    <p class="small muted" style="margin-top:0">${esc(L(lang,
      'اختر لونًا لتراه على الشاشة قبل حفظه. اختيارك يُحفظ في هذا المتصفح ويُطبَّق على كل الشاشات.',
      'Pick a colour to see it on the screen before keeping it. Your choice is remembered in this browser and applies to every screen.'))}</p>
    <div class="theme-grid">${swatches}</div>
    <div class="theme-preview" data-theme-preview-bar hidden>
      <span class="theme-preview-label">${esc(L(lang, 'معاينة:', 'Preview:'))} <b data-theme-preview-name></b></span>
      <a class="btn small" href="#" data-theme-preview-apply>${esc(L(lang, 'طبّق', 'Keep it'))}</a>
      <button class="btn small ghost" type="button" data-theme-preview-cancel>${esc(L(lang, 'رجّع', 'Undo'))}</button>
    </div>
    <script>
      (function () {
        var card = document.currentScript.closest('.theme-card');
        if (!card) return;
        var root = document.documentElement;
        var bar = card.querySelector('[data-theme-preview-bar]');
        var nameOut = card.querySelector('[data-theme-preview-name]');
        var apply = card.querySelector('[data-theme-preview-apply]');
        var cancel = card.querySelector('[data-theme-preview-cancel]');
        var original = root.getAttribute('data-theme') || '';
        var picked = null;
        var mark = function (key) {
          [].forEach.call(card.querySelectorAll('[data-theme-preview]'), function (el) {
            el.classList.toggle('on', el.getAttribute('data-theme-preview') === key);
          });
        };
        card.addEventListener('click', function (ev) {
          var link = ev.target.closest('[data-theme-preview]');
          if (link) {
            ev.preventDefault();
            ev.stopPropagation();
            document.body.removeAttribute('data-loading');
            picked = link.getAttribute('data-theme-preview');
            root.setAttribute('data-theme', picked);
            mark(picked);
            nameOut.textContent = link.getAttribute('data-theme-name') || '';
            apply.setAttribute('href', '/switch?theme=' + encodeURIComponent(picked));
            bar.hidden = false;
            return;
          }
          if (ev.target.closest('[data-theme-preview-cancel]')) {
            root.setAttribute('data-theme', original);
            picked = null;
            bar.hidden = true;
            mark(${JSON.stringify(`${colourKey}-${mode}`)});
          }
        });
      })();
    </script>
  </div>`;
}

export function trialBody({ lang, tb, asOf }) {
  return `<div class="card">
    ${/* The date, the button and the state are one toolbar: three rows of controls above a table
         push the table down and make the reader hunt for the figure they came for. */ ''}
    <div class="rep-bar">
      <form class="actions" method="get" action="/reports/trial-balance">
        <label for="trial-as-of">${esc(L(lang, 'كما في', 'As of'))}</label>
        <input id="trial-as-of" type="text" inputmode="numeric" autocomplete="off" name="as-of" value="${esc(fmtDayFirst(asOf))}" placeholder="${esc(dateHint(lang))}" required>
        <button class="btn" type="submit">${esc(L(lang, 'عرض', 'Apply'))}</button>
      </form>
      <div class="actions">
        ${tb.balanced ? pill(L(lang, 'متوازن', 'Balanced'), 'ok') : pill(L(lang, 'غير متوازن', 'Not balanced'), 'bad')}
      </div>
    </div>
    <div class="tscroll"><table class="stack"><thead><tr>
      <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الحساب', 'Account'))}</th>
      <th class="num">${esc(L(lang, 'مدين', 'Debit'))}</th><th class="num">${esc(L(lang, 'دائن', 'Credit'))}</th>
    </tr></thead><tbody>
    ${tb.rows.map((r) => `<tr><td class="mono" data-label="${esc(L(lang, 'الكود', 'Code'))}"><a href="/reports/account/${esc(r.code)}">${esc(r.code)}</a></td><td data-label="${esc(L(lang, 'الحساب', 'Account'))}"><a href="/reports/account/${esc(r.code)}">${esc(lang === 'en' ? r.name_en : r.name_ar)}</a></td>
      <td class="num" data-label="${esc(L(lang, 'مدين', 'Debit'))}">${r.debit ? money(r.debit) : ''}</td><td class="num" data-label="${esc(L(lang, 'دائن', 'Credit'))}">${r.credit ? money(r.credit) : ''}</td></tr>`).join('')}
    </tbody><tfoot><tr><th colspan="2">${esc(L(lang, 'الإجمالي', 'Total'))}</th>
      <th class="num">${money(tb.totalDebit)}</th><th class="num">${money(tb.totalCredit)}</th></tr></tfoot></table></div>
  </div>`;
}

// The report by cost centre: what each part of the business earned and spent, with the
// difference, and every row opening into the lines behind it.
export function costCenterReportBody({ lang, report, periods }) {
  return `<div class="card noprint">
    <form method="get" action="/reports/cost-centers" class="actions filters" style="margin:0;flex-wrap:wrap">
      <label style="margin:0">${esc(L(lang, 'الفترة', 'Period'))}</label>
      <select name="period" aria-label="${esc(L(lang, 'الفترة', 'Period'))}" style="max-width:180px">${periods.map((p) => `<option value="${esc(p.period)}" ${p.period === report.period ? 'selected' : ''}>${esc(fmtPeriod(p.period, lang))}</option>`).join('')}</select>
      <button class="btn sm">${esc(L(lang, 'عرض', 'Show'))}</button>
    </form>
  </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    <div class="kpi"><div class="k">${esc(L(lang, 'الإيرادات', 'Revenue'))}</div><div class="v">${money(report.totalRevenue)}</div><div class="n">${esc(fmtPeriod(report.period, lang))}</div></div>
    <div class="kpi"><div class="k">${esc(L(lang, 'المصروفات', 'Expenses'))}</div><div class="v">${money(report.totalExpense)}</div><div class="n">${esc(fmtPeriod(report.period, lang))}</div></div>
    <div class="kpi"><div class="k">${esc(L(lang, 'الصافي', 'Net'))}</div><div class="v">${money(report.totalNet)}</div><div class="n">${esc(L(lang, 'الإيرادات ناقص المصروفات', 'Revenue less expenses'))}</div></div>
  </div>
  <div class="card">
    <h2>${esc(L(lang, 'حسب مركز التكلفة', 'By cost centre'))}</h2>
    <div class="tscroll"><table class="stack"><thead><tr>
      <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'المركز', 'Cost centre'))}</th>
      <th class="num">${esc(L(lang, 'الإيرادات', 'Revenue'))}</th><th class="num">${esc(L(lang, 'المصروفات', 'Expenses'))}</th>
      <th class="num">${esc(L(lang, 'الصافي', 'Net'))}</th>
    </tr></thead><tbody>
    ${report.lines.map((l) => `<tr>
      <td class="mono"><a href="/reports/cost-centers/${esc(l.code || '-')}?period=${esc(report.period)}">${esc(l.code || '—')}</a></td>
      <td><a href="/reports/cost-centers/${esc(l.code || '-')}?period=${esc(report.period)}">${esc(lang === 'en' ? l.name_en : l.name_ar)}</a></td>
      <td class="num"><bdi>${money(l.revenue)}</bdi></td><td class="num"><bdi>${money(l.expense)}</bdi></td><td class="num"><bdi>${money(l.net)}</bdi></td></tr>`).join('')}
    </tbody><tfoot><tr><th colspan="2">${esc(L(lang, 'الإجمالي', 'Total'))}</th>
      <th class="num"><bdi>${money(report.totalRevenue)}</bdi></th><th class="num"><bdi>${money(report.totalExpense)}</bdi></th><th class="num"><bdi>${money(report.totalNet)}</bdi></th></tr></tfoot></table></div>
  </div>`;
}

// One cost centre, one period: the lines behind its number, each with its entry.
export function costCenterMovementsBody({ lang, mv, periods }) {
  const title = mv.center ? `${mv.center.code} — ${lang === 'en' ? mv.center.name_en : mv.center.name_ar}` : L(lang, 'بدون مركز تكلفة', 'No cost centre');
  return `<div class="card noprint">
    <div class="actions" style="justify-content:space-between;flex-wrap:wrap">
      <form method="get" action="/reports/cost-centers/${esc(mv.code)}" class="actions filters" style="margin:0;flex-wrap:wrap">
        <label style="margin:0">${esc(L(lang, 'الفترة', 'Period'))}</label>
        <select name="period" aria-label="${esc(L(lang, 'الفترة', 'Period'))}" style="max-width:180px">${periods.map((p) => `<option value="${esc(p.period)}" ${p.period === mv.period ? 'selected' : ''}>${esc(fmtPeriod(p.period, lang))}</option>`).join('')}</select>
        <button class="btn sm">${esc(L(lang, 'عرض', 'Show'))}</button>
      </form>
      <a class="btn ghost sm" href="/reports/cost-centers?period=${esc(mv.period)}">${esc(L(lang, 'رجوع للتقرير', 'Back to the report'))}</a>
    </div>
  </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    <div class="kpi"><div class="k">${esc(L(lang, 'الإيرادات', 'Revenue'))}</div><div class="v">${money(mv.revenue)}</div><div class="n">${esc(fmtPeriod(mv.period, lang))}</div></div>
    <div class="kpi"><div class="k">${esc(L(lang, 'المصروفات', 'Expenses'))}</div><div class="v">${money(mv.expense)}</div><div class="n">${esc(fmtPeriod(mv.period, lang))}</div></div>
    <div class="kpi"><div class="k">${esc(L(lang, 'الصافي', 'Net'))}</div><div class="v">${money(mv.net)}</div><div class="n">${esc(title)}</div></div>
  </div>
  <div class="card">
    <h2>${esc(title)}</h2>
    ${mv.rows.length ? `<div class="tscroll"><table class="stack"><thead><tr>
      <th>${esc(L(lang, 'التاريخ', 'Date'))}</th><th>${esc(L(lang, 'القيد', 'Entry'))}</th><th>${esc(L(lang, 'الحساب', 'Account'))}</th>
      <th>${esc(L(lang, 'البيان', 'Description'))}</th><th class="num">${esc(L(lang, 'مدين', 'Debit'))}</th><th class="num">${esc(L(lang, 'دائن', 'Credit'))}</th>
    </tr></thead><tbody>
    ${mv.rows.map((r) => `<tr>
      <td>${esc(fmtDate(r.entry_date, lang))}</td>
      <td><a class="mono" href="/entries/${esc(String(r.entry_id))}">JE-${esc(String(r.year))}-${esc(String(r.entry_no).padStart(4, '0'))}</a></td>
      <td class="mono">${esc(r.account_code)}</td>
      <td>${esc(r.description || (lang === 'en' ? r.name_en : r.name_ar))}</td>
      <td class="num">${r.debit_cents ? money(r.debit_cents) : ''}</td>
      <td class="num">${r.credit_cents ? money(r.credit_cents) : ''}</td></tr>`).join('')}
    </tbody></table></div>` : emptyState({
      icon: '/cost-centers',
      title: L(lang, 'لا حركة على هذا المركز في الفترة', 'No movement on this cost centre in the period'),
      body: L(lang, 'القيود التي تحمل هذا المركز تظهر هنا.', 'Entries that carry this cost centre appear here.'),
      href: '/entries/new', cta: L(lang, 'قيد جديد', 'New entry'),
    })}
  </div>`;
}

// One account, one period: the number from the report opened up, down to the entry.
// The account ledger: the one screen where a running balance belongs, because the rows are one
// account's lines in date order. Opening, movement, closing, and the balance after each line, all
// from the same query the reports use - this screen adds no arithmetic of its own.
export function accountBody({ lang, mv, periods }) {
  const a = mv.account;
  const name = lang === 'en' ? a.name_en : a.name_ar;
  const periodForm = `<form method="get" action="/reports/account/${esc(a.code)}" class="actions" style="margin:0;gap:var(--s1);flex-wrap:wrap">
      <label for="acct-period" class="small muted" style="margin:0">${esc(L(lang, 'الفترة', 'Period'))}</label>
      <select id="acct-period" name="period" style="max-width:180px">${periods.map((p) => `<option value="${esc(p.period)}" ${p.period === mv.period ? 'selected' : ''}>${esc(fmtPeriod(p.period, lang))}</option>`).join('')}</select>
      ${C.button({ label: L(lang, 'عرض', 'Show'), type: 'submit', size: 'sm' })}
      ${C.button({ label: L(lang, 'ميزان المراجعة', 'Trial balance'), href: '/reports/trial-balance', kind: 'ghost', size: 'sm' })}
    </form>`;
  const kpis = `<div class="q-grid-4">
    ${C.kpi({ label: L(lang, 'الرصيد الافتتاحي', 'Opening balance'), value: fmtMoney(mv.opening), note: `${L(lang, 'قبل', 'before')} ${mv.from}` })}
    ${C.kpi({ label: L(lang, 'مدين', 'Debit'), value: fmtMoney(mv.debit), note: fmtPeriod(mv.period, lang) })}
    ${C.kpi({ label: L(lang, 'دائن', 'Credit'), value: fmtMoney(mv.credit), note: fmtPeriod(mv.period, lang) })}
    ${C.kpi({ label: L(lang, 'الرصيد الختامي', 'Closing balance'), value: fmtMoney(mv.closing), note: `${L(lang, 'حتى', 'up to')} ${mv.to}` })}
  </div>`;
  const rows = mv.lines.map((l) => [
    esc(fmtDate(l.entry_date, lang)),
    `<a class="mono" href="/entries/${esc(String(l.entry_id))}">JE-${esc(String(l.year))}-${esc(String(l.entry_no).padStart(4, '0'))}</a>`,
    esc(l.description || l.memo || ''),
    l.debit_cents ? money(l.debit_cents) : '',
    l.credit_cents ? money(l.credit_cents) : '',
    `<bdi>${money(l.balance)}</bdi>`,
  ]);
  return C.breadcrumbs({ items: [
    { label: L(lang, 'الرئيسية', 'Home'), href: '/' },
    { label: L(lang, 'ميزان المراجعة', 'Trial balance'), href: '/reports/trial-balance' },
    { label: `${a.code} — ${name}` },
  ] })
  + C.card({ title: `${a.code} — ${name}`, actions: periodForm, body: kpis })
  + (mv.lines.length
    ? C.card({
      title: L(lang, 'حركة الحساب', 'Movements'),
      actions: `<span class="small muted">${esc(fmtPeriod(mv.period, lang))}</span>`,
      body: C.table({
        caption: L(lang, 'أسطر هذا الحساب بالترتيب الزمني مع الرصيد بعد كل سطر', 'This account’s lines in date order, with the balance after each line'),
        columns: [
          { key: 'date', label: L(lang, 'التاريخ', 'Date') },
          { key: 'entry', label: L(lang, 'القيد', 'Entry') },
          { key: 'desc', label: L(lang, 'البيان', 'Description') },
          { key: 'debit', label: L(lang, 'مدين', 'Debit'), num: true },
          { key: 'credit', label: L(lang, 'دائن', 'Credit'), num: true },
          { key: 'bal', label: L(lang, 'الرصيد', 'Balance'), num: true },
        ],
        rows,
        // A total row adds up columns. The running-balance column has no total - adding it
        // would give a number with no meaning - and its last line already ends at the closing
        // balance, which the card above states in words. Putting the closing balance under a
        // heading that says Total invited exactly that misreading, so the cell stays empty.
        foot: `<tr><th scope="row" colspan="3">${esc(L(lang, 'الإجمالي', 'Total'))}</th>`
          + `<th class="q-num">${money(mv.debit)}</th><th class="q-num">${money(mv.credit)}</th><th class="q-num"></th></tr>`,
      }),
    })
    : C.emptyState({
      title: L(lang, 'لا حركة على هذا الحساب في الفترة', 'No movement on this account in the period'),
      body: L(lang, 'الرصيد الافتتاحي هو الرصيد الختامي.', 'The opening balance is the closing balance.'),
      action: C.button({ label: L(lang, 'قيد جديد', 'New entry'), href: '/entries/new' }),
    }));
}

// One row shape for the settings screen: the label at the start of the row and its value at the end,
// so a column of settings reads down one edge instead of zig-zagging. A row that opens another screen
// carries a chevron; a row that reports a state carries the state and nothing to click. Both are one
// 16px line icon in --muted, because the screen has one kind of icon and one size of it.
const CHEVRON = '<svg class="set-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';

function setRow({ label, value }) {
  return `<div class="set-row"><span class="set-t">${esc(label)}</span><span class="set-v">${esc(value)}</span></div>`;
}

function setLink({ href, label, note }) {
  return `<a class="set-row" href="${esc(href)}"><span><span class="set-t">${esc(label)}</span>${
    note ? `<span class="small muted"> · ${esc(note)}</span>` : ''}</span>${CHEVRON}</a>`;
}

// The security card: where the account's own locks live. Both screens existed but only by typing the
// address, which is not a place a person can find.
function securityCard({ lang, twoFactor }) {
  const L2 = (ar, en) => esc(L(lang, ar, en));
  return `<div class="card">
    <h2>${L2('الأمان', 'Security')}</h2>
    <p class="small muted" style="margin-top:0">${L2(
      'من هنا تقفل حسابك: كلمة المرور، والتحقق بخطوتين، والأجهزة اللي الحساب مفتوح عليها.',
      'The account\'s own locks: the second factor at sign-in, and the devices this account is signed in on.')}</p>
    <div class="set-list">
      ${setRow({
        label: L(lang, 'التحقق بخطوتين', 'Two-factor'),
        value: twoFactor.enabled ? L(lang, 'مفعّل', 'On') : L(lang, 'غير مفعّل', 'Off'),
      })}
      ${setLink({
        href: '/account/two-factor',
        label: twoFactor.enabled ? L(lang, 'إدارة التحقق بخطوتين', 'Manage two-factor') : L(lang, 'تشغيل التحقق بخطوتين', 'Switch two-factor on'),
        note: L(lang, 'الدخول بيطلب كود من تليفونك', 'signing in asks for a code from your phone'),
      })}
      ${setLink({ href: '/account/sessions', label: L(lang, 'الأجهزة والجلسات', 'Devices and sessions') })}
    </div>
  </div>`;
}

// Archiving, on the company's own screen. A company that has posted a journal entry is never
// deleted, so this is the way out of it: the books stay, the writes stop, and the same card puts
// it back. The date is shown day first, the way it is written here.
function archiveCard({ lang, archivedAt }) {
  const ar = lang === 'ar';
  const L = (a, e) => (ar ? a : e);
  if (archivedAt) {
    // The date is written the way each language writes it: day first in Arabic, and in English
    // the day then the month by name, so 19/12 can never be read as a month.
    const raw = String(archivedAt).slice(0, 10).split('-');
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const shown = raw.length === 3
      ? (ar ? `${raw[2]}/${raw[1]}/${raw[0]}` : `${Number(raw[2])} ${MONTHS[Number(raw[1]) - 1] || raw[1]} ${raw[0]}`)
      : String(archivedAt).slice(0, 10);
    return `<div class="card" id="archive">
    <h2>${esc(L('الشركة مؤرشفة', 'This company is archived'))}</h2>
    <p class="small">${esc(L(`اتأرشفت في ${shown}. الكتب للقراءة والتصدير بس، وأي تعديل مرفوض لحد ما ترجعها.`, `Archived on ${shown}. The books stay readable and exportable, and every change is refused until it is restored.`))}</p>
    <form method="post" action="/settings/company/unarchive"><button class="btn" type="submit">${esc(L('إرجاع الشركة', 'Restore the company'))}</button></form>
  </div>`;
  }
  return `<div class="card" id="archive">
    <h2>${esc(L('أرشفة الشركة', 'Archive the company'))}</h2>
    <p class="small">${esc(L('الأرشفة تشيل الشركة من القوايم ومن التبديل، وتخلّي الكتب للقراءة والتصدير. مفيش حذف لأي قيد مرحّل.', 'Archiving takes the company out of the lists and the switcher and leaves its books readable and exportable. No posted entry is deleted.'))}</p>
    <form method="post" action="/settings/company/archive"><button class="btn danger" type="submit">${esc(L('أرشف الشركة', 'Archive the company'))}</button></form>
  </div>`;
}

export function settingsBody({ lang, company, etaCfg, periods, callback, missing, publicUrl = '', theme = 'console-light', twoFactor = { enabled: false }, archivedAt = null, platform = false, values = null }) {
  // A refused company form comes back with what was typed, over the stored record.
  const cv = values ? { ...company, ...values } : company;
  const on = !!etaCfg.enabled;
  // Settings is a place you come to find one section, not a document you read top to bottom, so
  // the sections are a grid of cards: each one names itself and opens its own screen. A section's
  // own page keeps the wide single column that a form wants.
  return `<div class="sec-grid">${themeCard({ lang, theme })}
  ${securityCard({ lang, twoFactor })}
  ${platform ? `<div class="card">
    <h2>${esc(L(lang, 'النسخ الاحتياطي والاستعادة', 'Backup and restore'))}</h2>
    <p class="small" style="margin:0 0 var(--s1)">${esc(L(lang,
      'نسخة مشفرة من كل البيانات تُكتب تلقائيًا كل يوم، واستعادة من داخل التطبيق. الملف بيحمل دفاتر كل الشركات، فالصفحة دي لمالك المنصّة وحده.',
      'An encrypted copy of everything, written every day, and a restore from inside the app. The file holds every company\'s books, so this screen belongs to the platform owner alone.'))}</p>
    <div class="set-list">${setLink({ href: '/settings/backup', label: L(lang, 'النسخ والاستعادة', 'Backup and restore') })}</div>
  </div>` : ''}
  <div class="card">
    <h2>${esc(L(lang, 'واتساب', 'WhatsApp'))}</h2>
    <p class="small" style="margin:0 0 var(--s1)">${esc(L(lang,
      'كل شركة ليها جلسة واتساب على تليفونها هي، بكود بيتقرأ من الموبايل. الفواتير وكشوف الحساب بتتحط في الطابور وبس تخرج من الجلسة دي.',
      'Every company has its own WhatsApp session on its own phone, linked with a code read from that phone. Invoices and statements wait in the queue and leave from that session only.'))}</p>
    <div class="set-list">${setLink({ href: '/settings/whatsapp', label: L(lang, 'جلسة واتساب', 'WhatsApp session') })}</div>
  </div>
  <div class="two">
  <div class="card">
    <h2>${esc(L(lang, 'بيانات الشركة (تظهر على الفاتورة)', 'Company details (printed on the invoice)'))}</h2>
    <form method="post" action="/settings/company">
      <div class="row2">
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" value="${esc(cv.name_ar)}"></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" value="${esc(cv.name_en)}"></div>
      </div>
      <div class="row3">
        <div class="field"><label>${esc(L(lang, 'رقم التسجيل الضريبي', 'Tax registration (RIN)'))}</label><input name="rin" value="${esc(cv.rin)}" maxlength="9"></div>
        <div class="field"><label>${esc(L(lang, 'كود النشاط', 'Activity code'))}</label><input name="activity_code" required value="${esc(cv.activity_code)}"></div>
        <div class="field"><label>${esc(L(lang, 'كود الفرع', 'Branch id'))}</label><input name="branch_id" required value="${esc(cv.branch_id)}"></div>
      </div>
      <div class="row3">
        <div class="field"><label>${esc(L(lang, 'المحافظة', 'Governorate'))}</label><input name="governate" value="${esc(cv.governate || '')}"></div>
        <div class="field"><label>${esc(L(lang, 'المدينة', 'City'))}</label><input name="region_city" value="${esc(cv.region_city || '')}"></div>
        <div class="field"><label>${esc(L(lang, 'الشارع', 'Street'))}</label><input name="street" value="${esc(cv.street || '')}"></div>
      </div>
      <div class="row3">
        <div class="field"><label>${esc(L(lang, 'رقم المبنى', 'Building'))}</label><input name="building_number" required value="${esc(cv.building_number || '')}"></div>
        <div class="field"><label>${esc(L(lang, 'الرمز البريدي', 'Postal code'))}</label><input name="postal_code" dir="ltr" value="${esc(cv.postal_code || '')}"></div>
        <div class="field"><label>${esc(L(lang, 'الهاتف', 'Phone'))}</label><input name="phone" dir="ltr" value="${esc(cv.phone || '')}"></div>
      </div>
      <button class="btn">${esc(L(lang, 'حفظ', 'Save'))}</button>
    </form>
  </div>
  <div>
    <div class="card">
      <h2>${esc(L(lang, 'الربط الإلكتروني', 'Electronic submission'))}</h2>
      <p class="small" style="margin:0 0 var(--s1)">
        <b>${esc(on ? L(lang, 'مفعّل', 'On') : L(lang, 'غير مفعّل', 'Off'))}</b> ·
        ${esc(on
          ? L(lang, 'المستندات تُرسل إلى مصلحة الضرائب عند الإصدار، وتظهر حالتها ومعرّفها على الشاشة والورق.',
              'Documents are submitted to the ETA when issued, and their state and identifier show on screen and on paper.')
          : L(lang, 'كل شيء يعمل بلا إرسال: بيع، مخزون، قيود، تقارير، وطباعة. المستند المطبوع يقول إنه غير مُرسل.',
              'Everything works without submission: sales, stock, entries, reports and printing. The printed document says it was not submitted.'))}
      </p>
      <form method="post" action="/settings/eta-switch">
        <input type="hidden" name="eta_enabled" value="${on ? '0' : '1'}">
        <button class="btn ${on ? 'ghost' : ''}">${esc(on ? L(lang, 'إيقاف الربط', 'Switch submission off') : L(lang, 'تشغيل الربط', 'Switch submission on'))}</button>
      </form>
      <p class="small muted" style="margin:var(--s1) 0 0">${esc(L(lang,
        'المفتاح لكل شركة على حدة. لا توجد شاشة أو خطوة تتوقف على الربط: بيانات الاعتماد الناقصة حالة تُقال بصراحة، لا خطأ يمنع البيع.',
        'The switch is per company. Nothing in the product waits on the connection: missing credentials are a state the app states plainly, never an error that stops a sale.'))}</p>
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'بيانات الاعتماد', 'Credentials'))}</h2>
      <form method="post" action="/settings/eta">
        <div class="field"><label>${esc(L(lang, 'البيئة', 'Environment'))}</label>
          <select name="eta_env">
            <option value="preprod" ${etaCfg.env === 'preprod' ? 'selected' : ''}>PreProd (${esc(L(lang, 'اختبار', 'test'))})</option>
            <option value="prod" ${etaCfg.env === 'prod' ? 'selected' : ''}>Production</option>
          </select></div>
        <div class="field"><label>${esc(L(lang, 'معرّف العميل من المصلحة', 'Client ID from ETA'))}</label><input name="eta_client_id" value="${esc(etaCfg.clientId)}" dir="ltr"></div>
        <div class="field"><label>${esc(L(lang, 'السر من المصلحة', 'Client secret from ETA'))}</label><input name="eta_client_secret" type="password" value="${esc(etaCfg.clientSecret)}" dir="ltr"></div>
        <div class="field"><label>${esc(L(lang, 'عنوان وكيل التوقيع', 'Signer endpoint'))}</label><input name="eta_signer_url" value="${esc(etaCfg.signerUrl)}" dir="ltr"></div>
        <button class="btn">${esc(L(lang, 'حفظ', 'Save'))}</button>
      </form>
      ${missing && missing.length ? `<div class="card" style="margin-top:var(--s1);background:var(--warn-soft);border:1px solid var(--warn);color:var(--ink)">
        <b>${esc(L(lang, 'غير مهيأ للإرسال', 'Not configured to submit'))}</b>
        <div class="small">${esc(L(lang, 'لن يُرسل أي مستند قبل توفير:', 'Nothing is submitted until these are provided:'))}</div>
        <ul class="small">${missing.map((m) => `<li>${esc(lang === 'en' ? m.en : m.ar)}</li>`).join('')}</ul>
      </div>` : ''}
      ${callback ? `<div class="hr"></div>
      <h2>${esc(L(lang, 'عناوين الإشعارات لتسجيلها عند المصلحة', 'Callback URLs to register with ETA'))}</h2>
      <div class="field"><label>${esc(L(lang, 'فحص الاتصال (Ping)', 'ERP ping'))}</label><input value="${esc(callback.ping)}" dir="ltr" readonly></div>
      <div class="field"><label>${esc(L(lang, 'إشعارات المستندات', 'Document notifications'))}</label><input value="${esc(callback.notifications)}" dir="ltr" readonly></div>
      <form method="post" action="/settings/public-url">
        <div class="field"><label>${esc(L(lang, 'العنوان العام للمنتج', 'The product\'s public address'))}</label>
          <input name="public_url" value="${esc(publicUrl)}" dir="ltr" placeholder="https://app.example.com" autocomplete="off">
          <div class="small muted">${esc(L(lang,
            'العنوان الذي تصل منه المصلحة إلى قيد. لو تُرك فارغًا يُبنى العنوانان أعلاه من الطلب الحالي، وهو ما يظهر هوست تطوير على شاشة العميل.',
            'The address ETA reaches Qayd on. Left empty, the two URLs above are built from the current request, which is how a development host ends up on a customer\'s screen.'))}</div>
        </div>
        <button class="btn ghost">${esc(L(lang, 'حفظ العنوان', 'Save the address'))}</button>
      </form>
      <p class="small muted">${esc(L(lang,
        'هذان العنوانان يجب أن يكونا متاحين للجمهور عبر HTTPS عند التسجيل في المصلحة. المفتاح داخل العنوان هو ما يعرّف الشركة، لأن المصلحة لا تحمل جلسة معنا.',
        'Both must be reachable publicly over HTTPS at registration. The token in the URL is what identifies the company, because ETA holds no session with us.'))}</p>` : ''}
      <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'بيانات الاعتماد تتحفظ لشركتك وحدها، ولا تظهر على أي شاشة بعد الحفظ. الختم الإلكتروني يبقى عند وكيل التوقيع، ولا يخرج منه غير التوقيع.',
        'The credentials are kept for your company alone and are never shown again after saving. The eSeal stays with the signing service, which returns nothing but the signature.'))}</p>
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'الفترات', 'Periods'))}</h2>
      <table><tbody>${periods.map((p) => `<tr><td class="mono">${esc(p.period)}</td>
        <td>${p.status === 'closed' ? pill(L(lang, 'مقفلة', 'Closed'), 'info') : pill(L(lang, 'مفتوحة', 'Open'), 'ok')}</td>
        <td>${p.status !== 'closed' ? ''
          : p.closing_entry_id
            ? `<div class="actions" style="gap:var(--s1)">
                 <a class="btn ghost sm" href="/entries/${esc(String(p.closing_entry_id))}">${esc(L(lang, 'قيد الإقفال', 'Closing entry'))}</a>
                 <form method="post" action="/periods/reopen" style="margin:0"><input type="hidden" name="period" value="${esc(p.period)}"><button class="btn ghost sm">${esc(L(lang, 'إعادة فتح', 'Reopen'))}</button></form>
               </div>
               <div class="small muted">${esc(L(lang, 'الإعادة تُرحّل قيدًا عكسيًا، والقيدان يبقيان في اليومية', 'Reopening posts a reversing entry; both entries stay in the journal'))}</div>`
            : `<form method="post" action="/periods/reopen"><input type="hidden" name="period" value="${esc(p.period)}"><button class="btn ghost sm">${esc(L(lang, 'إعادة فتح', 'Reopen'))}</button></form>`}</td></tr>`).join('')}</tbody></table>
    </div>
  </div>
  </div>
  </div>
  <section class="danger-zone">
    <h2>${esc(L(lang, 'منطقة الخطر', 'Danger zone'))}</h2>
    <p class="small muted">${esc(L(lang,
      'الإجراء الوحيد هنا يوقف الكتابة على الشركة. باقي الإعدادات فوق بتغيّر الشكل أو البيانات، ومفيش فيها حاجة بتقفل الشركة.',
      'The one action here stops writing to the company. Everything above changes how it looks or what it holds; nothing above closes it.'))}</p>
    ${archiveCard({ lang, archivedAt })}
  </section>`;
}

// ---------- financial statements ----------
// One shape for both: a heading, the lines, a total. Amounts are tabular and right
// aligned, so a column of them reads down the decimal like the ledger does.
function statementCard({ lang, title, rows, total, totalLabel, empty }) {
  const line = (r) => `<tr><td class="mono" data-label="${esc(L(lang, 'الكود', 'Code'))}">${esc(r.code)}</td>
      <td data-label="${esc(L(lang, 'الحساب', 'Account'))}">${esc(lang === 'en' ? r.name_en : r.name_ar)}</td>
      <td class="num" data-label="${esc(L(lang, 'المبلغ', 'Amount'))}">${money(r.balance)}</td></tr>`;
  return `<div class="card">
    <h2>${esc(title)}</h2>
    ${rows.length
      ? `<div class="tscroll"><table class="stack"><thead><tr>
          <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الحساب', 'Account'))}</th>
          <th class="num">${esc(L(lang, 'المبلغ', 'Amount'))}</th>
        </tr></thead><tbody>${rows.map(line).join('')}</tbody>
        <tfoot><tr><th colspan="2">${esc(totalLabel)}</th><th class="num">${money(total)}</th></tr></tfoot>
      </table></div>`
      : emptyState({
          icon: '/entries',
          title: empty,
          body: L(lang, 'لا يوجد ما يُعرض هنا بعد. أي قيد ترحّله يظهر في هذا القسم.',
            'Nothing to show here yet. Any entry you post appears in this section.'),
          href: '/entries/new', cta: L(lang, 'ترحيل قيد', 'Post an entry'),
        })}
  </div>`;
}

export function incomeBody({ lang, stmt, period, cmp, comparePeriod, periods }) {
  const periodLabel = fmtPeriod(period, lang);
  const list = (periods && periods.length ? periods : [{ period }]);
  const cmpLabel = comparePeriod ? fmtPeriod(comparePeriod, lang) : '';
  // The change is written as an amount and a direction, never as a bare sign, and the
  // percentage only appears when the comparison period actually had something to grow from.
  const delta = (now, then) => {
    if (cmp == null) return '';
    const diff = now - then;
    const pct = then === 0 ? null : Math.round((diff / Math.abs(then)) * 100);
    const word = diff === 0 ? L(lang, 'بلا تغيير', 'no change') : diff > 0 ? L(lang, 'أعلى', 'higher') : L(lang, 'أقل', 'lower');
    return `${diff === 0 ? word : `${word} ${fmtMoney(Math.abs(diff))}`}${pct === null ? '' : ` · ${pct > 0 ? '+' : ''}${pct}%`}`;
  };
  return `<div class="card">
    <form method="get" action="/reports/income" class="actions filters" style="margin:0;flex-wrap:wrap">
      <label style="margin:0">${esc(L(lang, 'الفترة', 'Period'))}</label>
      <select name="period" aria-label="${esc(L(lang, 'الفترة', 'Period'))}" style="max-width:180px">${list.map((p) => `<option value="${esc(p.period)}" ${p.period === period ? 'selected' : ''}>${esc(fmtPeriod(p.period, lang))}</option>`).join('')}</select>
      <label style="margin:0">${esc(L(lang, 'مقابل', 'Against'))}</label>
      <select name="compare" aria-label="${esc(L(lang, 'فترة المقارنة', 'Comparison period'))}" style="max-width:180px">${list.map((p) => `<option value="${esc(p.period)}" ${p.period === comparePeriod ? 'selected' : ''}>${esc(fmtPeriod(p.period, lang))}</option>`).join('')}</select>
      <button class="btn sm">${esc(L(lang, 'عرض', 'Show'))}</button>
    </form>
  </div>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    <div class="kpi"><div class="k">${esc(L(lang, 'الإيرادات', 'Revenue'))}</div><div class="v">${money(stmt.totalRevenue)}</div><div class="n">${esc(cmp ? delta(stmt.totalRevenue, cmp.totalRevenue) : periodLabel)}</div></div>
    <div class="kpi"><div class="k">${esc(L(lang, 'المصروفات', 'Expenses'))}</div><div class="v">${money(stmt.totalExpense)}</div><div class="n">${esc(cmp ? delta(stmt.totalExpense, cmp.totalExpense) : periodLabel)}</div></div>
    <div class="kpi"><div class="k">${esc(stmt.net >= 0 ? L(lang, 'صافي الربح', 'Net profit') : L(lang, 'صافي الخسارة', 'Net loss'))}</div><div class="v">${money(stmt.net)}</div><div class="n">${esc(cmp ? delta(stmt.net, cmp.net) : L(lang, 'الإيرادات ناقص المصروفات', 'Revenue less expenses'))}</div></div>
  </div>
  ${cmp ? `<div class="card">
    <h2>${esc(L(lang, `مقارنة مع ${cmpLabel}`, `Compared with ${cmpLabel}`))}</h2>
    <div class="tscroll"><table class="stack"><thead><tr>
      <th></th><th class="num">${esc(periodLabel)}</th><th class="num">${esc(cmpLabel)}</th><th class="num">${esc(L(lang, 'الفرق', 'Change'))}</th>
    </tr></thead><tbody>
      <tr><td data-label="${esc(L(lang, 'القسم', 'Section'))}">${esc(L(lang, 'الإيرادات', 'Revenue'))}</td><td class="num" data-label="${esc(periodLabel)}"><bdi>${money(stmt.totalRevenue)}</bdi></td><td class="num" data-label="${esc(cmpLabel)}"><bdi>${money(cmp.totalRevenue)}</bdi></td><td class="num" data-label="${esc(L(lang, 'الفرق', 'Change'))}"><bdi>${money(stmt.totalRevenue - cmp.totalRevenue)}</bdi></td></tr>
      <tr><td data-label="${esc(L(lang, 'القسم', 'Section'))}">${esc(L(lang, 'المصروفات', 'Expenses'))}</td><td class="num" data-label="${esc(periodLabel)}"><bdi>${money(stmt.totalExpense)}</bdi></td><td class="num" data-label="${esc(cmpLabel)}"><bdi>${money(cmp.totalExpense)}</bdi></td><td class="num" data-label="${esc(L(lang, 'الفرق', 'Change'))}"><bdi>${money(stmt.totalExpense - cmp.totalExpense)}</bdi></td></tr>
    </tbody><tfoot><tr><th>${esc(L(lang, 'صافي الربح', 'Net profit'))}</th>
      <th class="num"><bdi>${money(stmt.net)}</bdi></th><th class="num"><bdi>${money(cmp.net)}</bdi></th><th class="num"><bdi>${money(stmt.net - cmp.net)}</bdi></th></tr></tfoot></table></div>
  </div>` : ''}
  <div class="two">
    ${statementCard({ lang, title: L(lang, 'الإيرادات', 'Revenue'), rows: stmt.revenue, total: stmt.totalRevenue,
      totalLabel: L(lang, 'إجمالي الإيرادات', 'Total revenue'),
      empty: L(lang, 'لا إيرادات في هذه الفترة', 'No revenue in this period') })}
    ${statementCard({ lang, title: L(lang, 'المصروفات', 'Expenses'), rows: stmt.expense, total: stmt.totalExpense,
      totalLabel: L(lang, 'إجمالي المصروفات', 'Total expenses'),
      empty: L(lang, 'لا مصروفات في هذه الفترة', 'No expenses in this period') })}
  </div>
  <div class="card">
    <div class="actions" style="justify-content:space-between">
      <span>${esc(L(lang, 'صافي الدخل من', 'Net income from'))} <span class="mono">${esc(fmtDate(stmt.from, lang))}</span> ${esc(L(lang, 'إلى', 'to'))} <span class="mono">${esc(fmtDate(stmt.to, lang))}</span></span>
      <span class="mono" style="font-weight:var(--w-bold)">${money(stmt.net)}</span>
    </div>
  </div>`;
}

export function balanceSheetBody({ lang, bs }) {
  return `<form class="card actions" method="get" action="/reports/balance-sheet">
    <label for="balance-as-of">${esc(L(lang, 'كما في', 'As of'))}</label>
    <input id="balance-as-of" type="text" inputmode="numeric" autocomplete="off" name="as-of" value="${esc(fmtDayFirst(bs.asOf))}" placeholder="${esc(dateHint(lang))}" required>
    <button class="btn" type="submit">${esc(L(lang, 'عرض', 'Apply'))}</button>
  </form>
  <div class="grid" style="margin-bottom:var(--card-gap)">
    <div class="kpi"><div class="k">${esc(L(lang, 'إجمالي الأصول', 'Total assets'))}</div><div class="v">${money(bs.totalAssets)}</div><div class="n">${esc(L(lang, 'كما في', 'As of'))} <span class="mono">${esc(fmtDate(bs.asOf, lang))}</span></div></div>
    <div class="kpi"><div class="k">${esc(L(lang, 'الالتزامات', 'Liabilities'))}</div><div class="v">${money(bs.totalLiabilities)}</div><div class="n">${esc(L(lang, 'حقوق الملكية والأرباح', 'Equity and profit'))} <span class="mono">${money(bs.totalEquityAndProfit)}</span></div></div>
    <div class="kpi"><div class="k">${esc(L(lang, 'المعادلة', 'The equation'))}</div>
      <div class="v">${bs.balanced ? pill(L(lang, 'متوازنة', 'Balanced'), 'ok') : pill(L(lang, 'غير متوازنة', 'Not balanced'), 'bad')}</div>
      <div class="n">${esc(L(lang, 'الأصول = الالتزامات + حقوق الملكية', 'Assets = liabilities + equity'))}</div></div>
  </div>
  <div class="two">
    ${statementCard({ lang, title: L(lang, 'الأصول', 'Assets'), rows: bs.assets, total: bs.totalAssets,
      totalLabel: L(lang, 'إجمالي الأصول', 'Total assets'),
      empty: L(lang, 'لا أرصدة', 'No balances') })}
    <div>
      ${statementCard({ lang, title: L(lang, 'الالتزامات', 'Liabilities'), rows: bs.liabilities, total: bs.totalLiabilities,
        totalLabel: L(lang, 'إجمالي الالتزامات', 'Total liabilities'),
        empty: L(lang, 'لا أرصدة', 'No balances') })}
      <div class="card">
        <h2>${esc(L(lang, 'حقوق الملكية', 'Equity'))}</h2>
        <dl class="dl">
          ${bs.equity.map((r) => `<dt>${esc(r.code)} · ${esc(lang === 'en' ? r.name_en : r.name_ar)}</dt><dd><span class="mono">${money(r.balance)}</span></dd>`).join('')}
          <dt>${esc(L(lang, 'أرباح غير مقفلة', 'Profit not yet closed'))}</dt><dd><span class="mono">${money(bs.profit)}</span></dd>
          <dt class="span2"><b>${esc(L(lang, 'إجمالي حقوق الملكية', 'Total equity'))}</b> <span class="mono">${money(bs.totalEquityAndProfit)}</span></dt>
        </dl>
      </div>
    </div>
  </div>
  <div class="card">
    <div class="actions" style="justify-content:space-between">
      <span>${esc(L(lang, 'الأصول مقابل الالتزامات وحقوق الملكية', 'Assets against liabilities and equity'))}</span>
      <span class="mono">${money(bs.totalAssets)} ${esc(L(lang, 'مقابل', 'vs'))} ${money(bs.totalLiabilities + bs.totalEquityAndProfit)}</span>
    </div>
  </div>`;
}

// The printed invoice: one A4 page, its own stylesheet, nothing from the app shell. The
// browser's own print-to-PDF turns this into the PDF a customer receives, so the paper and
// the screen cannot disagree about a number.
// What a printed document says about the authority. Only the true outcome is printed: a document
// that reached the authority carries the reference it was given, and one that did not says nothing
// at all. A sentence about our own configuration ("switched off", "not configured", "awaiting
// submission") is not the customer's business and reads to them as a fault in their own invoice.
export function etaNotice(doc, etaEnabled) {
  const valid = doc.eta_state === 'valid' && doc.eta_uuid;
  if (!valid) return null;
  return {
    ar: `مُرسلة إلكترونيًا إلى مصلحة الضرائب المصرية · معرّف ${doc.eta_uuid}`,
    en: `Submitted electronically to the Egyptian Tax Authority · identifier ${doc.eta_uuid}`,
    tone: 'ok',
  };
}

export function printDocumentPage({ lang, detail, company, etaEnabled = false }) {
  const ar = lang === 'ar';
  const { doc, lines } = detail;
  const qr = documentQr(doc, { size: 96 });
  const notice = etaNotice(doc, etaEnabled);
  const byRate = new Map();
  for (const l of lines) byRate.set(l.tax_rate_bp, (byRate.get(l.tax_rate_bp) || 0) + l.tax_cents);
  const rateRows = [...byRate.entries()].map(([bp, cents]) => `<tr>
      <td>${esc(ar ? `ضريبة ${(bp / 100).toFixed(0)}%` : `VAT ${(bp / 100).toFixed(0)}%`)}</td>
      <td class="n">${esc(fmtMoney(cents))}</td></tr>`).join('');
  return `<!doctype html>
<html lang="${lang}" dir="${ar ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<title>${esc(doc.doc_no || (ar ? 'مسودة' : 'Draft'))}</title>
<style>
@font-face{font-family:'Cairo';font-weight:100 900;font-display:swap;src:url('/fonts/cairo-arabic.woff2') format('woff2');
  unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC}
@font-face{font-family:'Cairo';font-weight:100 900;font-display:swap;src:url('/fonts/cairo-latin.woff2') format('woff2');
  unicode-range:U+0000-00FF}
@page{size:A4;margin:64px}
*{box-sizing:border-box}
body{margin:0;font-family:'Cairo',sans-serif;color:#101828;font-size:12pt;line-height:1.5;background:#fff}
.sheet{max-width:680px;margin:0 auto}
.head{display:flex;align-items:flex-start;justify-content:space-between;gap:32px;border-bottom:2px solid #19634d;padding-bottom:16px}
.who{display:flex;align-items:center;gap:8px}
.mark{width:48px;height:48px;background:#19634d;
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
/* The digits run left to right so the percent stays beside the number, but that also
   makes text-align:start resolve to the left. A mono block on an Arabic sheet belongs at
   the sheet's start edge, which is the right. :where keeps this level with .mono so a
   table cell that aligns itself (td.n) still wins. */
[dir="rtl"] :where(.mono){text-align:right}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:8px 8px;border-bottom:1px solid #e7eaf0;text-align:start;font-size:10.5pt}
th{background:#f5f6f8;font-size:9pt;color:#475467;font-weight:500}
td.n,th.n{text-align:end;white-space:nowrap}
.totals{margin-top:16px;margin-inline-start:auto;width:264px}
.totals td{border:0;padding:8px 8px}
.totals tr.total td{border-top:2px solid #101828;font-weight:800;font-size:12pt}
.qr{margin-top:24px;display:flex;gap:16px;align-items:center}
.qr svg{width:112px;height:112px}
.foot{margin-top:32px;padding-top:16px;border-top:1px solid #e7eaf0;font-size:8.5pt;color:#667085;display:flex;justify-content:space-between;gap:16px}
.draft{margin-top:16px;padding:16px;border:1px solid #b54708;background:#fffaeb;color:#b54708;font-size:10pt;border-radius:8px}
.eta{margin-top:24px;padding:16px;border-radius:8px;font-size:9pt;line-height:1.5}
.eta.off{border:1px solid #98a2b3;background:#f9fafb;color:#344054}
.eta.wait{border:1px solid #b54708;background:#fffaeb;color:#93370d}
.eta.ok{border:1px solid #027a48;background:#ecfdf3;color:#05603a}
.eta .l{direction:ltr;unicode-bidi:isolate;display:block;margin-top:8px}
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
    <div class="doc"><b>${esc(ar ? (doc.doc_type === 'purchase_invoice' ? 'فاتورة شراء' : doc.doc_type === 'credit_note' ? 'إشعار دائن' : 'فاتورة ضريبية') : (doc.doc_type === 'purchase_invoice' ? 'Purchase invoice' : doc.doc_type === 'credit_note' ? 'Credit note' : 'Tax invoice'))}</b>
      <span class="mono">${esc(doc.doc_no || (ar ? 'مسودة بدون رقم' : 'Draft, not numbered'))}</span></div>
  </div>
  ${doc.status === 'draft' ? `<div class="draft">${esc(ar ? 'مسودة: لم تُصدر بعد، ولا رقم ضريبي لها ولا QR.' : 'Draft: not issued yet, with no tax number and no QR.')}</div>` : ''}
  ${notice ? `<div class="eta ${notice.tone}"><span>${esc(notice.ar)}</span><span class="l">${esc(notice.en)}</span></div>` : ''}
  <div class="meta">
    <div><h3>${esc(ar ? 'إلى' : 'To')}</h3>
      <p>${esc(ar ? doc.partner_name_ar : doc.partner_name_en)}</p>
      <p class="mono" style="font-size:9pt;color:#475467">${doc.partner_rin
        ? 'RIN ' + esc(doc.partner_rin)
        : esc(ar ? 'عميل غير مسجل بالضريبة (فرد)' : 'Individual customer, not VAT-registered')}</p></div>
    <div><h3>${esc(ar ? 'بيانات المستند' : 'Document')}</h3>
      <p>${esc(ar ? 'تاريخ الإصدار' : 'Issue date')}: <span class="mono">${esc(fmtDate(doc.issue_datetime, lang))}</span></p>
      ${qr ? `<p>${esc(ar ? 'معرّف المصلحة' : 'ETA identifier')}: <span class="mono" style="font-size:8.5pt">${esc(qr.uuid)}</span></p>` : ''}</div>
  </div>
  <table>
    <thead><tr>
      <th>${esc(ar ? 'الوصف' : 'Description')}</th>
      <th class="n">${esc(ar ? 'الكمية' : 'Qty')}</th>
      <th class="n">${esc(ar ? 'سعر الوحدة' : 'Unit price')}</th>
      <th class="n">${esc(ar ? 'الضريبة' : 'VAT')}</th>
      <th class="n">${esc(ar ? 'الإجمالي' : 'Total')}</th>
    </tr></thead>
    <tbody>
    ${lines.map((l) => `<tr>
      <td>${esc(l.description)}</td>
      <td class="n mono">${esc(fmtQty(l.quantity_milli))}</td>
      <td class="n mono">${esc(fmtMoney(l.unit_price_cents))}</td>
      <td class="n mono">${esc(fmtMoney(l.tax_cents))}</td>
      <td class="n mono">${esc(fmtMoney(l.total_cents))}</td>
    </tr>`).join('')}
    </tbody>
  </table>
  <table class="totals">
    <tr><td>${esc(ar ? 'الإجمالي قبل الضريبة' : 'Total before VAT')}</td><td class="n mono">${esc(fmtMoney(doc.net_cents))}</td></tr>
    ${rateRows}
    <tr class="total"><td>${esc(ar ? 'الإجمالي' : 'Total')}</td><td class="n mono">${esc(fmtMoney(doc.total_cents))}</td></tr>
  </table>
  ${qr ? `<div class="qr">${qr.svg}
    <div><div style="font-size:9pt;color:#475467">${esc(ar ? 'معرّف المصلحة' : 'ETA identifier')}</div>
      <div class="mono" style="font-size:9pt">${esc(qr.uuid)}</div></div></div>` : ''}
  <div class="foot">
    <span>${esc(ar ? 'قيد · محاسبة وفوترة إلكترونية' : 'Qayd · accounting and e-invoicing')}</span>
    <span>${esc(ar ? 'طُبعت في' : 'Printed')} <span class="mono">${esc(fmtDate(new Date().toISOString(), lang))}</span></span>
  </div>
</div></body></html>`;
}
