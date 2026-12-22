// The purchase order screens: the list, and the form that creates one.
//
// The module (src/purchasing.js) could create an order, receive it and link a bill, but nothing in
// the product called it - a feature nobody can reach is not a feature. These are the two screens
// that make it reachable, plus the status buttons that move an order from draft to ordered.
import { L } from './i18n.js';
import { esc, money } from './ui.js';

const STATUS = {
  draft: { ar: 'مسودة', en: 'Draft' },
  approved: { ar: 'معتمد', en: 'Approved' },
  ordered: { ar: 'مُرسل للمورد', en: 'Sent to the supplier' },
  partially_received: { ar: 'مستلم جزئيًا', en: 'Partially received' },
  received: { ar: 'مستلم', en: 'Received' },
  cancelled: { ar: 'ملغي', en: 'Cancelled' },
};

export const poStatusLabel = (lang, status) => {
  const row = STATUS[status] || { ar: String(status || ''), en: String(status || '') };
  return lang === 'en' ? row.en : row.ar;
};

const progress = (row) => {
  const ordered = Number(row.ordered_milli) || 0;
  const got = Number(row.received_milli) || 0;
  if (!ordered) return '—';
  return `${(got / 1000).toLocaleString('en-US')} / ${(ordered / 1000).toLocaleString('en-US')}`;
};

export function purchaseOrdersBody({ lang, orders }) {
  const rows = orders.map((o) => `<tr>
      <td data-label="${esc(L(lang, 'رقم الأمر', 'Order'))}"><a href="/purchase-orders/${o.id}"><span class="q-num">PO-${esc(String(o.year))}-${esc(String(o.po_no).padStart(4, '0'))}</span></a></td>
      <td data-label="${esc(L(lang, 'التاريخ', 'Date'))}"><span class="q-num q-muted">${esc(String(o.order_date || '').split('-').reverse().join('/'))}</span></td>
      <td data-label="${esc(L(lang, 'المورد', 'Supplier'))}">${esc(lang === 'en' ? (o.supplier_en || o.supplier_ar || '') : (o.supplier_ar || o.supplier_en || ''))}</td>
      <td data-label="${esc(L(lang, 'المستلم', 'Received'))}"><span class="q-num">${esc(progress(o))}</span></td>
      <td class="q-num" data-label="${esc(L(lang, 'الإجمالي', 'Total'))}"><b>${esc(money(Number(o.total_cents) || 0))}</b></td>
      <td data-label="${esc(L(lang, 'الحالة', 'Status'))}"><span class="q-pill">${esc(poStatusLabel(lang, o.status))}</span></td>
    </tr>`).join('');
  return `<div class="card">
    <div class="actions" style="justify-content:space-between;align-items:center">
      <h2 style="margin:0">${esc(L(lang, 'أوامر الشراء', 'Purchase orders'))}</h2>
      <a class="btn" href="/purchase-orders/new">${esc(L(lang, 'أمر شراء جديد', 'New purchase order'))}</a>
    </div>
    ${orders.length ? `<table class="q-table" style="width:100%;margin-top:var(--s2)">
      <thead><tr>
        <th>${esc(L(lang, 'رقم الأمر', 'Order'))}</th><th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
        <th>${esc(L(lang, 'المورد', 'Supplier'))}</th><th>${esc(L(lang, 'المستلم', 'Received'))}</th>
        <th>${esc(L(lang, 'الإجمالي', 'Total'))}</th><th>${esc(L(lang, 'الحالة', 'Status'))}</th>
      </tr></thead><tbody>${rows}</tbody></table>`
      : `<p class="muted" style="margin-top:var(--s2)">${esc(L(lang, 'مفيش أوامر شراء بعد. أول أمر شراء بيفتح سلسلة: أمر ← استلام ← فاتورة المورد.', 'No purchase orders yet. The first one opens the chain: order, receipt, then the supplier bill.'))}</p>`}
  </div>`;
}

export function purchaseOrderForm({ lang, partners, taxCodes }) {
  const partnerOptions = partners.map((p) => `<option value="${esc(String(p.id))}">${esc(lang === 'en' ? (p.name_en || p.name_ar) : (p.name_ar || p.name_en))}</option>`).join('');
  const taxOptions = taxCodes.map((t) => `<option value="${esc(String(t.id))}">${esc(t.code)} — ${esc(String(Number(t.rate_bp) / 100))}%</option>`).join('');
  const lineRow = (n) => `<div class="entryline ln">
      <input type="hidden" name="item_id" value="">
      <div class="field"><label>${esc(L(lang, 'الوصف', 'Description'))}</label><input name="description" required maxlength="300" placeholder="${esc(L(lang, 'اكتب صنفًا أو وصفًا', 'An item or a description'))}"></div>
      <div class="field"><label>${esc(L(lang, 'الكمية', 'Quantity'))}</label><input name="qty" inputmode="decimal" dir="ltr" value="${n === 0 ? '1' : ''}" placeholder="1"></div>
      <div class="field"><label>${esc(L(lang, 'سعر الوحدة', 'Unit price'))}</label><input name="price" inputmode="decimal" dir="ltr" placeholder="0.00"></div>
      <div class="field"><label>${esc(L(lang, 'الضريبة', 'Tax'))}</label><select name="tax_code_id">${taxOptions}</select></div>
    </div>`;
  return `<div class="card">
    <h2>${esc(L(lang, 'أمر شراء جديد', 'New purchase order'))}</h2>
    <form method="post" action="/purchase-orders">
      <div class="row2">
        <div class="field"><label>${esc(L(lang, 'المورد', 'Supplier'))}</label><select name="partner_id" required><option value="">${esc(L(lang, 'اختر المورد', 'Choose the supplier'))}</option>${partnerOptions}</select></div>
        <div class="field"><label>${esc(L(lang, 'تاريخ الأمر', 'Order date'))}</label><input name="order_date" required dir="ltr" placeholder="dd/mm/yyyy" value="${esc(new Date().toISOString().slice(0, 10).split('-').reverse().join('/'))}"></div>
      </div>
      <div class="row2">
        <div class="field"><label>${esc(L(lang, 'التوريد المتوقع', 'Expected delivery'))}</label><input name="expected_date" dir="ltr" placeholder="dd/mm/yyyy"></div>
        <div class="field"><label>${esc(L(lang, 'ملاحظات', 'Notes'))}</label><input name="notes" maxlength="500"></div>
      </div>
      <div class="entryhead"><span>${esc(L(lang, 'الوصف', 'Description'))}</span><span>${esc(L(lang, 'الكمية', 'Quantity'))}</span><span>${esc(L(lang, 'سعر الوحدة', 'Unit price'))}</span><span>${esc(L(lang, 'الضريبة', 'Tax'))}</span></div>
      <div class="entrylines lines7" id="lines">${lineRow(0)}${lineRow(1)}${lineRow(2)}</div>
      <p class="small muted">${esc(L(lang, 'الأمر ما بيترحّلش ولا بيمس الدفاتر. القيد بيتولد من فاتورة المورد، والفاتورة بتستنى إذن استلام مُرحّل.', 'An order posts nothing and touches no books. The entry comes from the supplier bill, and that bill waits for a posted receipt.'))}</p>
      <div class="actions"><button class="btn" type="submit">${esc(L(lang, 'حفظ الأمر', 'Save the order'))}</button></div>
    </form>
  </div>`;
}

export function purchaseOrderPage({ lang, order, lines, receipts }) {
  const actions = [];
  if (order.status === 'draft' || order.status === 'approved') actions.push(['ordered', L(lang, 'أرسلته للمورد', 'Sent to the supplier')]);
  if (order.status === 'draft') actions.push(['approved', L(lang, 'اعتمده', 'Approve it')]);
  if (!['received', 'cancelled'].includes(order.status)) actions.push(['cancelled', L(lang, 'ألغِ الأمر', 'Cancel it')]);
  const buttons = actions.map(([status, label]) => `<form method="post" action="/purchase-orders/${esc(String(order.id))}/status" style="display:inline">
      <input type="hidden" name="status" value="${esc(status)}">
      <button class="btn ghost sm" type="submit">${esc(label)}</button>
    </form>`).join(' ');
  return `<div class="card">
    <div class="actions" style="justify-content:space-between;align-items:center">
      <h2 style="margin:0">PO-${esc(String(order.year))}-${esc(String(order.po_no).padStart(4, '0'))}</h2>
      <span class="q-pill">${esc(poStatusLabel(lang, order.status))}</span>
    </div>
    <p class="small muted">${esc(L(lang, 'المورد', 'Supplier'))}: ${esc(lang === 'en' ? (order.supplier_en || order.supplier_ar) : (order.supplier_ar || order.supplier_en))} · ${esc(L(lang, 'التاريخ', 'Date'))}: ${esc(String(order.order_date || '').split('-').reverse().join('/'))}</p>
    <table class="q-table" style="width:100%;margin-top:var(--s2)"><thead><tr>
      <th>${esc(L(lang, 'الوصف', 'Description'))}</th><th>${esc(L(lang, 'الكمية', 'Quantity'))}</th>
      <th>${esc(L(lang, 'المستلم', 'Received'))}</th><th>${esc(L(lang, 'سعر الوحدة', 'Unit price'))}</th>
    </tr></thead><tbody>${lines.map((l) => `<tr>
      <td>${esc(l.description)}</td>
      <td class="q-num">${esc(String(Number(l.quantity_milli) / 1000))}</td>
      <td class="q-num">${esc(String(Number(l.received_milli) / 1000))}</td>
      <td class="q-num">${esc(money(Number(l.unit_price_cents) || 0))}</td>
    </tr>`).join('')}</tbody></table>
    <div class="actions" style="margin-top:var(--s2)">${buttons}</div>
    <p class="small muted" style="margin-top:var(--s2)">${esc(L(lang, `إذون الاستلام: ${receipts}`, `Receipts recorded: ${receipts}`))}</p>
  </div>`;
}
