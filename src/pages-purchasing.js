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

export function purchaseOrderPage({ lang, order, lines, receipts, receiptRows = [] }) {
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
    ${receiptBlock({ lang, order, receiptRows })}
  </div>`;
}

// A receipt is the middle of the chain: the order says what was asked for, the receipt says what
// arrived, and the supplier bill posts the entry. Without this block the module could record a
// receipt but no screen asked for one.
function receiptBlock({ lang, order, receiptRows }) {
  const open = ['ordered', 'partially_received', 'received'].includes(order.status);
  const rows = receiptRows.map((r) => `<tr>
      <td data-label="${esc(L(lang, 'الإذن', 'Receipt'))}"><span class="q-num">GR-${esc(String(r.year))}-${esc(String(r.receipt_no).padStart(4, '0'))}</span></td>
      <td data-label="${esc(L(lang, 'التاريخ', 'Date'))}"><span class="q-num q-muted">${esc(String(r.received_at || '').split('-').reverse().join('/'))}</span></td>
      <td data-label="${esc(L(lang, 'الحالة', 'Status'))}"><span class="q-pill">${esc(r.status === 'posted' ? L(lang, 'مُرحّل', 'Posted') : L(lang, 'مسودة', 'Draft'))}</span></td>
      <td>${r.status === 'posted' ? '' : `<form method="post" action="/goods-receipts/${esc(String(r.id))}/post" style="display:inline">
        <button class="btn ghost sm" type="submit">${esc(L(lang, 'رحّله', 'Post it'))}</button></form>`}</td>
    </tr>`).join('');
  return `<div style="margin-top:var(--s3)">
    <div class="actions" style="justify-content:space-between;align-items:center">
      <h3 style="margin:0">${esc(L(lang, 'إذون الاستلام', 'Goods receipts'))}</h3>
      ${open ? `<a class="btn ghost sm" href="/purchase-orders/${esc(String(order.id))}/receipts/new">${esc(L(lang, 'سجّل استلام', 'Record a receipt'))}</a>` : ''}
    </div>
    ${receiptRows.length ? `<table class="q-table" style="width:100%;margin-top:var(--s2)"><thead><tr>
      <th>${esc(L(lang, 'الإذن', 'Receipt'))}</th><th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
      <th>${esc(L(lang, 'الحالة', 'Status'))}</th><th></th>
    </tr></thead><tbody>${rows}</tbody></table>`
      : `<p class="small muted" style="margin-top:var(--s2)">${esc(L(lang, 'مفيش استلام مسجّل. الفاتورة مش هتترحّل قبل إذن استلام مُرحّل.', 'Nothing has arrived yet. The bill will not post before a receipt is posted.'))}</p>`}
  </div>`;
}

export function receiptForm({ lang, order, lines }) {
  const open = lines.filter((l) => Number(l.quantity_milli) - Number(l.received_milli) > 0);
  const rows = open.map((l) => {
    const left = (Number(l.quantity_milli) - Number(l.received_milli)) / 1000;
    return `<div class="entryline ln">
      <input type="hidden" name="po_line_id" value="${esc(String(l.id))}">
      <div class="field"><label>${esc(L(lang, `بند ${l.line_no}`, `Line ${l.line_no}`))}</label><input value="${esc(l.description)}" readonly></div>
      <div class="field"><label>${esc(L(lang, 'الباقي', 'Remaining'))}</label><input value="${esc(String(left))}" readonly dir="ltr"></div>
      <div class="field"><label>${esc(L(lang, 'وصل الآن', 'Arrived now'))}</label><input name="qty" inputmode="decimal" dir="ltr" placeholder="0" value="${esc(String(left))}"></div>
    </div>`;
  }).join('');
  return `<div class="card">
    <h2>${esc(L(lang, 'استلام على', 'A receipt against'))} PO-${esc(String(order.year))}-${esc(String(order.po_no).padStart(4, '0'))}</h2>
    <form method="post" action="/purchase-orders/${esc(String(order.id))}/receipts">
      <div class="row2">
        <div class="field"><label>${esc(L(lang, 'تاريخ الاستلام', 'Received on'))}</label><input name="received_at" required dir="ltr" placeholder="dd/mm/yyyy" value="${esc(new Date().toISOString().slice(0, 10).split('-').reverse().join('/'))}"></div>
        <div class="field"><label>${esc(L(lang, 'ملاحظات', 'Notes'))}</label><input name="notes" maxlength="500"></div>
      </div>
      <div class="entryhead"><span>${esc(L(lang, 'البند', 'Line'))}</span><span>${esc(L(lang, 'الباقي', 'Remaining'))}</span><span>${esc(L(lang, 'وصل الآن', 'Arrived now'))}</span></div>
      <div class="entrylines">${rows}</div>
      <p class="small muted">${esc(L(lang, 'الاستلام ما بيمسش الدفاتر. اللي بيمس الدفاتر فاتورة المورد، وهي بتستنى الاستلام ده يترحّل.', 'A receipt touches no books. The books move with the supplier bill, and that bill waits for this receipt to be posted.'))}</p>
      <div class="actions"><button class="btn" type="submit">${esc(L(lang, 'سجّل الاستلام', 'Record the receipt'))}</button></div>
    </form>
  </div>`;
}

// The other end of the chain: the supplier bill points at an order and the receipt it settles. One
// receipt settles one bill, so the card shows what is already taken rather than offering it again.
export function billLinkCard({ lang, doc, state, orders, receipts }) {
  const poLabel = (o) => `PO-${o.year}-${String(o.po_no).padStart(4, '0')}`;
  const grLabel = (r) => `GR-${r.year}-${String(r.receipt_no).padStart(4, '0')} (PO-${r.po_year}-${String(r.po_no).padStart(4, '0')})`;
  if (state && state.linked) {
    const po = orders.find((o) => Number(o.id) === Number(state.po_id));
    const gr = receipts.find((r) => Number(r.id) === Number(state.receipt_id));
    return `<div class="card">
      <h3>${esc(L(lang, 'أمر الشراء والاستلام', 'Order and receipt'))}</h3>
      <p class="small">${esc(L(lang, 'الفاتورة مربوطة بـ', 'This bill is linked to'))} <b class="q-num">${esc(po ? poLabel(po) : `#${state.po_id}`)}</b>${state.receipt_id
        ? ` · ${esc(L(lang, 'والاستلام', 'and receipt'))} <b class="q-num">${esc(gr ? grLabel(gr) : `#${state.receipt_id}`)}</b>`
        : ` · ${esc(L(lang, 'ولسه مستنية إذن استلام', 'and is still waiting for a receipt'))}`}</p>
      ${state.already_billed && state.receipt_id ? `<p class="small muted">${esc(L(lang, 'الإذن ده بيتحاسب مرة واحدة: لو فاتورة تانية حاولت تمسكه هتُرفض.', 'That receipt is billed once: another bill that tries to take it is refused.'))}</p>` : ''}
    </div>`;
  }
  if (!orders.length) {
    return `<div class="card">
      <h3>${esc(L(lang, 'أمر الشراء والاستلام', 'Order and receipt'))}</h3>
      <p class="small muted">${esc(L(lang, 'مفيش أمر شراء مفتوح للمورد ده. الفاتورة دي هتترحّل زي أي فاتورة شراء مربوطة بإذن استلام.', 'This supplier has no open purchase order. The bill posts like any purchase invoice, without a receipt behind it.'))}</p>
    </div>`;
  }
  const poOptions = orders.map((o) => `<option value="${esc(String(o.id))}">${esc(poLabel(o))} · ${esc(String(o.order_date || '').split('-').reverse().join('/'))}</option>`).join('');
  const grOptions = receipts.map((r) => `<option value="${esc(String(r.id))}">${esc(grLabel(r))} · ${esc(String(r.received_at || '').split('-').reverse().join('/'))}</option>`).join('');
  return `<div class="card">
    <h3>${esc(L(lang, 'أمر الشراء والاستلام', 'Order and receipt'))}</h3>
    <form method="post" action="/invoices/${esc(String(doc.id))}/link-order">
      <div class="row2">
        <div class="field"><label>${esc(L(lang, 'أمر الشراء', 'Purchase order'))}</label><select name="po_id" required>${poOptions}</select></div>
        <div class="field"><label>${esc(L(lang, 'إذن الاستلام', 'Goods receipt'))}</label><select name="receipt_id"><option value="">${esc(L(lang, 'لسه ماوصلش', 'Nothing arrived yet'))}</option>${grOptions}</select></div>
      </div>
      <p class="small muted">${esc(L(lang, 'الإذن الواحد بيتحاسب مرة واحدة. لو الإذن مربوط بفاتورة تانية، الربط بيترفض ويقول رقم الفاتورة الأولى.', 'One receipt is billed once. If it is already settled by another bill, the link is refused and names the first bill.'))}</p>
      <div class="actions"><button class="btn ghost" type="submit">${esc(L(lang, 'اربط الفاتورة بالأمر', 'Link the bill to the order'))}</button></div>
    </form>
  </div>`;
}
