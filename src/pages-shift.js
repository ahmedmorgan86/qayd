// The cash drawer screen: what is open now, what should be in it, and the close that asks for
// the counted amount and, when the two disagree, the reason.
import { esc } from './ui.js';
import { L, fmtDateTime } from './i18n.js';

const money = (cents) => new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  .format(Number(cents || 0) / 100);

export function shiftBody({ lang, shift, totals, past }) {
  const t = (ar, en) => esc(L(lang, ar, en));
  const rows = (past || []).map((s) => `<tr>
    <td class="small">${esc(fmtDateTime(s.opened_at, lang))}</td>
    <td class="small">${esc(s.closed_at ? fmtDateTime(s.closed_at, lang) : '—')}</td>
    <td class="n mono">${esc(money(s.opening_cents))}</td>
    <td class="n mono">${esc(s.expected_cents === null ? '—' : money(s.expected_cents))}</td>
    <td class="n mono">${esc(s.counted_cents === null ? '—' : money(s.counted_cents))}</td>
    <td class="n mono">${s.difference_cents === null ? '—' : `<b style="color:${Number(s.difference_cents) === 0 ? 'inherit' : 'var(--warn,#8a5a00)'}">${esc(money(s.difference_cents))}</b>`}</td>
    <td class="small">${esc(s.note || '')}</td>
  </tr>`).join('');
  return `
  ${shift ? `<div class="card">
    <h2>${t('وردية مفتوحة', 'Shift open')}</h2>
    <p class="small muted">${t('من', 'Since')} ${esc(fmtDateTime(shift.opened_at, lang))}</p>
    <div class="kpis" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin:12px 0">
      <div><span class="small muted">${t('رصيد البداية', 'Opening float')}</span><div class="mono">${esc(money(shift.opening_cents))}</div></div>
      <div><span class="small muted">${t('نقدي داخل', 'Cash in')}</span><div class="mono">${esc(money(totals.cashIn))}</div></div>
      <div><span class="small muted">${t('المتوقع في الدرج', 'Expected in the drawer')}</span><div class="mono"><b>${esc(money(totals.expectedCents))}</b></div></div>
      <div><span class="small muted">${t('تحصيلات غير نقدية', 'Non-cash receipts')}</span><div class="mono">${esc(money(totals.otherIn))}</div></div>
    </div>
    <form method="post" action="/shift/close" class="q-stack">
      <input type="hidden" name="id" value="${esc(String(shift.id))}">
      <div class="field"><label for="counted">${t('المبلغ المعدود في الدرج', 'Counted in the drawer')}</label>
        <input id="counted" name="counted" inputmode="decimal" required dir="ltr" placeholder="0.00"></div>
      <div class="field"><label for="note">${t('سبب الفرق (لو فيه فرق)', 'Reason for the difference (if any)')}</label>
        <input id="note" name="note" maxlength="500"></div>
      <div class="q-page-actions"><button class="btn">${t('إقفال الوردية', 'Close the shift')}</button></div>
    </form>
    <p class="small muted">${t('الفرق لازم يتكتب سببه قبل الإقفال. المتوقع = رصيد البداية + التحصيلات النقدية المسجلة والوردية مفتوحة.',
      'A difference cannot be closed without a reason. Expected = the opening float plus the cash receipts recorded while the shift is open.')}</p>
  </div>` : `<div class="card">
    <h2>${t('افتح وردية', 'Open a shift')}</h2>
    <form method="post" action="/shift/open" class="q-stack">
      <div class="field"><label for="opening">${t('رصيد البداية في الدرج', 'Opening float in the drawer')}</label>
        <input id="opening" name="opening" inputmode="decimal" dir="ltr" value="0.00"></div>
      <div class="q-page-actions"><button class="btn">${t('فتح الوردية', 'Open the shift')}</button></div>
    </form>
    <p class="small muted">${t('وردية واحدة مفتوحة في المرة. كل تحصيل نقدي يتسجل بعد الفتح يتحسب على الوردية.', 'One shift at a time. Every cash receipt recorded after the open counts towards it.')}</p>
  </div>`}
  <div class="card">
    <h2>${t('ورديات سابقة', 'Past shifts')}</h2>
    ${rows ? `<div class="tscroll"><table>
      <thead><tr><th>${t('فتح', 'Opened')}</th><th>${t('إقفال', 'Closed')}</th><th>${t('بداية', 'Float')}</th>
      <th>${t('متوقع', 'Expected')}</th><th>${t('معدود', 'Counted')}</th><th>${t('الفرق', 'Difference')}</th><th>${t('ملاحظة', 'Note')}</th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : `<p class="muted">${t('لا ورديات مقفولة بعد.', 'No closed shifts yet.')}</p>`}
  </div>`;
}
