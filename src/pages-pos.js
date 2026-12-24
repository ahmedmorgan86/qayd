// Point of sale: the counter screen. An item grid on one side, a cart on the other, and one
// button that sells: the invoice is issued, its money is collected, and both entries are
// posted before the receipt is shown. Nothing here computes tax or totals on its own - the
// server does that - so the receipt cannot disagree with the books.
import { L, fmtDayFirst, dateHint } from './i18n.js';
import { esc } from './ui.js';
import { etaNotice } from './pages-docs.js';
import { fmtMoney } from './money.js';

const egp = (cents, ar) => fmtMoney(cents, ar ? 'ar' : 'en');
const METHOD_AR = { cash: 'نقدي', card: 'بطاقة', wallet: 'محفظة', bank: 'تحويل بنكي' };

export function posBody({ lang, items, branches, partners, taxCodes, today, lastSale, token }) {
  const ar = lang !== 'en';
  const tracked = items.filter((i) => Number(i.track_stock) !== 0 || String(i.track_stock) === 'true');
  const grid = items.map((i) => `<button type="button" class="pos-item" data-id="${i.id}" data-name="${esc(ar ? i.name_ar : i.name_en)}"
      data-price="${i.unit_price_cents}" data-tax="${esc(String(i.tax_code_id))}" data-unit="${esc(i.unit)}">
      <span class="pi-name">${esc(ar ? i.name_ar : i.name_en)}</span>
      <span class="pi-code mono">${esc(i.code)}</span>
      <span class="pi-price mono">${esc(egp(i.unit_price_cents, ar))}</span>
    </button>`).join('');

  const taxJson = JSON.stringify(taxCodes.map((t) => ({ id: String(t.id), rate: t.rate_bp })));

  return `<div class="pos">
    <div class="card pos-grid">
      <h2 style="margin-top:0">${esc(L(lang, 'الأصناف', 'Items'))}</h2>
      <input class="pos-search" placeholder="${esc(L(lang, 'ابحث بالكود أو الاسم', 'Search by code or name'))}" aria-label="${esc(L(lang, 'بحث', 'Search'))}">
      <div class="pos-items">${grid || `<p class="muted">${esc(L(lang, 'لا أصناف بعد.', 'No items yet.'))}</p>`}</div>
      <p class="small muted">${esc(L(lang, `${tracked.length} صنفًا يُخزَّن. البيع يخصم من مخزون الفرع المختار.`, `${tracked.length} stocked items. A sale takes from the branch you choose.`))}</p>
    </div>

    <div class="card pos-cart" data-field="lines">
      <h2 style="margin-top:0">${esc(L(lang, 'السلة', 'Cart'))}</h2>
      <form method="post" action="/pos/sell" id="pos-form">
        <input type="hidden" name="payload" id="pos-payload">
        <input type="hidden" name="cart_token" value="${esc(token || '')}">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الفرع', 'Branch'))}</label>
            <select name="branch_id">${branches.map((b) => `<option value="${b.id}"${b.is_default ? ' selected' : ''}>${esc(ar ? b.name_ar : b.name_en)}</option>`).join('')}</select></div>
          <div class="field"><label>${esc(L(lang, 'العميل', 'Customer'))}</label>
            <select name="partner_id" required><option value="" selected disabled>${esc(L(lang, 'اختر العميل', 'Select a customer'))}</option>${partners.map((p) => `<option value="${p.id}">${esc(ar ? p.name_ar : p.name_en)}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'طريقة الدفع', 'Payment'))}</label>
          <select name="method">
            <option value="cash">${esc(L(lang, 'نقدي', 'Cash'))}</option>
            <option value="card">${esc(L(lang, 'بطاقة', 'Card'))}</option>
            <option value="wallet">${esc(L(lang, 'محفظة', 'Wallet'))}</option>
          </select></div>
        <div class="field"><label>${esc(L(lang, 'التاريخ', 'Date'))}</label><input type="text" inputmode="numeric" name="issue_date" dir="ltr" autocomplete="off" placeholder="${esc(dateHint(lang))}" value="${esc(fmtDayFirst(today))}"></div>

        <table class="pos-lines"><tbody id="pos-lines"></tbody></table>
        <div class="pos-total">
          <div><span>${esc(L(lang, 'الإجمالي قبل الضريبة', 'Net'))}</span><b class="mono" id="pos-net">0.00</b></div>
          <div><span>${esc(L(lang, 'الضريبة', 'VAT'))}</span><b class="mono" id="pos-tax">0.00</b></div>
          <div class="grand"><span>${esc(L(lang, 'الإجمالي', 'Total'))}</span><b class="mono" id="pos-grand">0.00</b></div>
        </div>
        <button class="btn pos-pay" type="submit" disabled>${esc(L(lang, 'تحصيل وإصدار الفاتورة', 'Take payment and issue the invoice'))}</button>
      </form>
      ${lastSale ? `<div class="pos-done">
        <b>${esc(L(lang, 'تم البيع', 'Sold'))}</b>
        <span class="mono">${esc(lastSale.doc_no || '')}</span>
        <span class="mono">${esc(egp(lastSale.total_cents, ar))}</span>
        <a class="btn ghost sm" href="/invoices/${lastSale.id}/receipt" target="_blank" rel="noopener">${esc(L(lang, 'الإيصال', 'Receipt'))}</a>
      </div>` : ''}
    </div>
  </div>
  <script>
  (function(){
    var taxes = ${taxJson};
    var rate = function(id){ for (var i=0;i<taxes.length;i++) if (taxes[i].id === String(id)) return taxes[i].rate; return 0; };
    var cart = [];
    var form = document.getElementById('pos-form');
    var customer = form.elements.namedItem('partner_id');
    var pay = form.querySelector('.pos-pay');
    function updatePaymentAvailability(){ pay.disabled = !cart.length || !customer.value; }
    customer.addEventListener('change', updatePaymentAvailability);
    var lines = document.getElementById('pos-lines');
    var fmt = function(c){ return (c/100).toFixed(2); };
    var recalc = function(){
      var net=0, tax=0;
      cart.forEach(function(l){ var g=l.price*l.qty; var n=g; var t=Math.round(n*rate(l.tax)/10000); net+=n; tax+=t; });
      document.getElementById('pos-net').textContent = fmt(net);
      document.getElementById('pos-tax').textContent = fmt(tax);
      document.getElementById('pos-grand').textContent = fmt(net+tax);
      updatePaymentAvailability();
      document.getElementById('pos-payload').value = JSON.stringify(cart.map(function(l){ return {item_id:l.id, description:l.name, quantity_milli:l.qty*1000, unit_price_cents:l.price, tax_code_id:Number(l.tax), discount_cents:0}; }));
    };
    var draw = function(){
      lines.innerHTML = cart.map(function(l,i){
        return '<tr><td>'+l.name+'</td><td class="mono">'+l.qty+'</td><td class="mono">'+fmt(l.price*l.qty)+'</td>'+
               '<td><button type="button" class="btn ghost sm" data-i="'+i+'">×</button></td></tr>';
      }).join('');
      lines.querySelectorAll('button[data-i]').forEach(function(b){ b.addEventListener('click', function(){ cart.splice(Number(b.dataset.i),1); draw(); recalc(); }); });
      recalc();
    };
    document.querySelectorAll('.pos-item').forEach(function(btn){
      btn.addEventListener('click', function(){
        var id = btn.dataset.id;
        var found = cart.filter(function(l){ return l.id===id; })[0];
        if (found) found.qty += 1;
        else cart.push({ id:id, name:btn.dataset.name, price:Number(btn.dataset.price), tax:btn.dataset.tax, qty:1 });
        draw();
      });
    });
    var search = document.querySelector('.pos-search');
    if (search) search.addEventListener('input', function(){
      var q = search.value.trim().toLowerCase();
      document.querySelectorAll('.pos-item').forEach(function(b){
        b.style.display = (b.dataset.name.toLowerCase().indexOf(q) >= 0 || b.dataset.id.indexOf(q) >= 0 || b.textContent.toLowerCase().indexOf(q) >= 0) ? '' : 'none';
      });
    });
    document.getElementById('pos-form').addEventListener('submit', function(e){
      if (!cart.length || !customer.value) { e.preventDefault(); return; }
      recalc();
    });
  })();
  </script>`;
}

// The customer's receipt: narrow, one column, everything the person at the counter needs and
// nothing internal. It prints on a thermal roll or an A5 sheet.
export function receiptBody({ lang, company, doc, lines, payment, etaEnabled = false }) {
  const ar = lang !== 'en';
  const notice = etaNotice(doc, etaEnabled);
  return `<div class="receipt">
  <div class="r-head">
    <div class="r-name">${esc(ar ? company.name_ar : company.name_en)}</div>
    <div class="r-small mono">${esc(company.rin ? (ar ? 'س.ت ' : 'RIN ') + company.rin : '')}</div>
    <div class="r-small">${esc(ar ? 'فاتورة ضريبية' : 'Tax invoice')}</div>
  </div>
  <div class="r-meta mono"><span>${esc(doc.doc_no || '')}</span><span>${esc(String(doc.issue_datetime).slice(0, 10))}</span></div>
  <div class="r-small">${esc(ar ? 'العميل: ' : 'Customer: ')}${esc((ar ? doc.partner_name_ar : doc.partner_name_en) || '')}</div>
  <div class="r-small">${doc.partner_rin
    ? esc((ar ? 'س.ت العميل ' : 'Customer RIN ') + doc.partner_rin)
    : esc(ar ? 'عميل غير مسجل بالضريبة (فرد)' : 'Individual customer, not VAT-registered')}</div>
  <table class="r-lines"><tbody>
    ${lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="mono">${esc(String(Number(l.quantity_milli) / 1000))}</td><td class="mono">${esc(fmtMoney(l.net_cents + l.tax_cents, ar ? 'ar' : 'en'))}</td></tr>`).join('')}
  </tbody></table>
  <div class="r-tot"><span>${esc(ar ? 'الإجمالي قبل الضريبة' : 'Total before VAT')}</span><b class="mono">${esc(fmtMoney(doc.net_cents, ar ? 'ar' : 'en'))}</b></div>
  <div class="r-tot"><span>${esc(ar ? 'الضريبة' : 'VAT')}</span><b class="mono">${esc(fmtMoney(doc.tax_cents, ar ? 'ar' : 'en'))}</b></div>
  <div class="r-tot"><span>${esc(ar ? 'الإجمالي' : 'Total')}</span><b class="mono">${esc(fmtMoney(doc.total_cents, ar ? 'ar' : 'en'))}</b></div>
  <div class="r-tot"><span>${esc(ar ? 'المدفوع' : 'Paid')}</span><b class="mono">${esc(fmtMoney(payment ? payment.amount_cents : 0, ar ? 'ar' : 'en'))}</b></div>
  <div class="r-small">${esc(payment ? (ar ? 'طريقة الدفع: ' + METHOD_AR[payment.method] || payment.method : 'Paid by ' + payment.method) : '')}</div>
  ${notice ? `<div class="r-small r-eta">${esc(notice.ar)}<br><span dir="ltr">${esc(notice.en)}</span></div>` : ''}
  <div class="r-foot">${esc(ar ? 'شكرًا لتعاملكم معنا' : 'Thank you')}</div>
  <button class="btn r-print" type="button" data-print>${esc(ar ? 'اطبع' : 'Print')}</button><script>document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-print]');if(b){e.preventDefault();window.print();}});</script>
</div>`;
}
