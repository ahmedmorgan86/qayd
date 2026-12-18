// The subscription screen: how to pay, and what the company has already told us about it.
// It shows the two transfer methods and their numbers, the instructions, a form for the
// transaction number, and the history of claims. There is no card field and no gateway: the
// transfer happens in the owner's own app, and the activation is a person's decision.
import { esc } from './html.js';
import { L } from './i18n.js';
import { fmtMoney } from './money.js';
import { METHODS } from './billing.js';

const STATUS = {
  pending: { ar: 'بانتظار المراجعة', en: 'Waiting for review', tone: 'info' },
  approved: { ar: 'تم التفعيل', en: 'Approved', tone: 'ok' },
  rejected: { ar: 'مرفوض', en: 'Rejected', tone: 'bad' },
};

export function billingBody({ lang, claims, sub }) {
  const methodCards = METHODS.map((m) => `<div class="q-card" style="margin:0">
    <div class="small muted">${esc(L(lang, m.ar, m.en))}</div>
    <div class="mono" dir="ltr" style="font-size:20px;margin:6px 0">${esc(m.handle)}</div>
    <div class="small muted">${esc(L(lang, m.label.ar, m.label.en))}</div>
  </div>`).join('');

  const state = sub && sub.status === 'active'
    ? `<div class="q-note q-note-ok" style="margin-bottom:16px">${esc(L(lang,
      `الاشتراك مفعّل حتى ${sub.endsAt || '—'}`,
      `The subscription is active until ${sub.endsAt || '—'}`))}</div>`
    : `<div class="q-note" style="margin-bottom:16px">${esc(L(lang,
      'حوّل قيمة الاشتراك على أي من الطريقتين تحت، وبعدها اكتب رقم العملية هنا. التفعيل بيحصل بعد المراجعة، مش تلقائي.',
      'Transfer the subscription amount by either method below, then enter the transaction number here. Activation happens after review, not automatically.'))}</div>`;

  const rows = claims.map((c) => `<tr>
    <td class="mono" dir="ltr">${esc(c.reference)}</td>
    <td>${esc(c.method === 'instapay' ? L(lang, 'انستاباي', 'InstaPay') : L(lang, 'محفظة', 'Wallet'))}</td>
    <td class="num mono">${c.amount_cents ? esc(fmtMoney(c.amount_cents)) : '—'}</td>
    <td>${esc(String(c.submitted_at || '').slice(0, 10))}</td>
    <td><span class="q-pill ${STATUS[c.status] ? STATUS[c.status].tone : ''}">${esc(STATUS[c.status] ? L(lang, STATUS[c.status].ar, STATUS[c.status].en) : c.status)}</span></td>
    <td class="small muted">${esc(c.review_note || '—')}</td>
  </tr>`).join('');

  return `${state}
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:16px">${methodCards}</div>
  <div class="q-card" style="margin-bottom:16px">
    <h3 class="q-h3">${esc(L(lang, 'سجّل عملية الدفع', 'Record the payment'))}</h3>
    <form method="post" action="/billing/claim" class="q-stack">
      <label>${esc(L(lang, 'الطريقة', 'Method'))}
        <select name="method">
          <option value="instapay">${esc(L(lang, 'انستاباي', 'InstaPay'))}</option>
          <option value="wallet">${esc(L(lang, 'محفظة إلكترونية', 'Mobile wallet'))}</option>
        </select>
      </label>
      <label>${esc(L(lang, 'رقم العملية', 'Transaction number'))}
        <input name="reference" required minlength="4" dir="ltr" autocomplete="off">
      </label>
      <label>${esc(L(lang, 'المبلغ (جنيه)', 'Amount (EGP)'))}
        <input name="amount" inputmode="decimal" dir="ltr" placeholder="${esc(L(lang, 'اختياري', 'optional'))}">
      </label>
      <label>${esc(L(lang, 'ملاحظة', 'Note'))}
        <input name="note" maxlength="200">
      </label>
      <button class="q-btn q-btn-primary" type="submit">${esc(L(lang, 'إرسال للمراجعة', 'Send for review'))}</button>
    </form>
  </div>
  <div class="q-card">
    <h3 class="q-h3">${esc(L(lang, 'العمليات المسجلة', 'Recorded payments'))}</h3>
    ${claims.length ? `<div style="overflow-x:auto"><table class="q-table">
      <thead><tr>
        <th>${esc(L(lang, 'رقم العملية', 'Transaction'))}</th>
        <th>${esc(L(lang, 'الطريقة', 'Method'))}</th>
        <th>${esc(L(lang, 'المبلغ', 'Amount'))}</th>
        <th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
        <th>${esc(L(lang, 'الحالة', 'Status'))}</th>
        <th>${esc(L(lang, 'ملاحظة المراجعة', 'Review note'))}</th>
      </tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="q-muted">${esc(L(lang, 'مفيش عمليات مسجلة بعد.', 'No payments recorded yet.'))}</p>`}
  </div>`;
}
