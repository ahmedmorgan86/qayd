// The stock-count screen: the sheets, the sheet itself with the book quantity frozen beside what
// somebody counted, and the single entry that posting writes. A line nobody counted stays blank
// and is not a difference.
import { L, fmtDayFirst } from './i18n.js';
import { esc, money, pill, emptyState } from './ui.js';

const qty = (milli) => (milli === null || milli === undefined ? '—' : (Number(milli) / 1000).toFixed(3));

export function stocktakeBody({ lang, counts, branches, today }) {
  const statusPill = (s) => (s === 'posted'
    ? pill(L(lang, 'مرحّل', 'Posted'), 'ok')
    : pill(L(lang, 'مسودة', 'Draft'), 'info'));
  return `<div class="two">
    <div class="card">
      <h2>${esc(L(lang, 'محاضر الجرد', 'Stock counts'))}</h2>
      ${counts.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
        <th>${esc(L(lang, 'الحالة', 'State'))}</th><th></th>
      </tr></thead><tbody>
      ${counts.map((c) => `<tr>
        <td class="mono">${esc(c.code)}</td>
        <td>${esc(fmtDayFirst(c.counted_on, lang))}</td>
        <td>${statusPill(c.status)}</td>
        <td><a class="btn ghost sm" href="/stocktake/${esc(String(c.id))}">${esc(L(lang, 'افتح', 'Open'))}</a></td>
      </tr>`).join('')}
      </tbody></table></div>
    <p class="small muted">${esc(L(lang, 'التقييم بفرق حركات المخزون في نفس تاريخ الجرد', 'Valued at what the stock movements say the stock is worth on the count date'))}</p>` : emptyState({
        icon: '/stocktake',
        title: L(lang, 'مفيش محاضر جرد بعد', 'No counts yet'),
        body: L(lang, 'المحضر بيفتح على فرع وتاريخ، وبيجمّد رصيد الدفاتر لكل صنف في اللحظة دي.', 'A sheet opens for one branch and one day, and freezes each item\'s book balance at that moment.'),
        href: '#new-count', cta: L(lang, 'افتح محضرًا', 'Open a count'),
      })}
    </div>
    <div class="card" id="new-count">
      <h2>${esc(L(lang, 'محضر جرد جديد', 'New stock count'))}</h2>
      <form method="post" action="/stocktake">
        <div class="field"><label>${esc(L(lang, 'كود المحضر', 'Count code'))}</label><input name="code" required maxlength="16" dir="ltr" placeholder="SC-1"></div>
        <div class="field"><label>${esc(L(lang, 'الفرع', 'Branch'))}</label>
          <select name="branch_id" required>${branches.map((b) => `<option value="${esc(String(b.id))}">${esc(b.code)} — ${esc(lang === 'en' ? b.name_en : b.name_ar)}</option>`).join('')}</select></div>
        <div class="field"><label>${esc(L(lang, 'تاريخ الجرد', 'Count date'))}</label><input name="counted_on" required value="${esc(fmtDayFirst(today, lang))}" dir="ltr"></div>
        <button class="btn">${esc(L(lang, 'افتح المحضر', 'Open the sheet'))}</button>
      </form>
    </div>
  </div>`;
}

export function countSheetBody({ lang, count, lines, summary, posted }) {
  const diff = (l) => (l.counted_milli === null || l.counted_milli === undefined ? null
    : Number(l.counted_milli) - Number(l.book_milli));
  return `<div class="card">
    <div class="actions">
      <h2>${esc(L(lang, 'محضر', 'Count'))} ${esc(count.code)}</h2>
      <span class="chip">${esc(fmtDayFirst(count.counted_on, lang))}</span>
      ${posted ? pill(L(lang, 'مرحّل', 'Posted'), 'ok') : pill(L(lang, 'مسودة', 'Draft'), 'info')}
    </div>
    <div class="q-kpi-row" style="margin-block:var(--s2)">
      <span class="chip">${esc(L(lang, 'أسطر', 'Lines'))} <b class="mono">${summary.lines}</b></span>
      <span class="chip">${esc(L(lang, 'اتعدّ', 'Counted'))} <b class="mono">${summary.counted}</b></span>
      <span class="chip">${esc(L(lang, 'فروق', 'Differences'))} <b class="mono">${summary.differences}</b></span>
      <span class="chip">${esc(L(lang, 'قيمة الفرق', 'Difference value'))} ${money(summary.value_cents)}</span>
    </div>
    <div class="tscroll"><table class="stack" style="min-width:44rem"><thead><tr>
      <th>${esc(L(lang, 'الصنف', 'Item'))}</th><th class="num">${esc(L(lang, 'رصيد الدفاتر', 'Book'))}</th>
      <th class="num">${esc(L(lang, 'تكلفة الرصيد', 'Balance cost'))}</th>
      <th class="num">${esc(L(lang, 'المعدود', 'Counted'))}</th><th class="num">${esc(L(lang, 'الفرق', 'Difference'))}</th>
      <th>${esc(L(lang, 'سجّل العد', 'Record the count'))}</th>
    </tr></thead><tbody>
    ${lines.map((l) => {
      const d = diff(l);
      return `<tr>
        <td>${esc(l.item_code)} — ${esc(lang === 'en' ? l.name_en : l.name_ar)}</td>
        <td class="num mono">${esc(qty(l.book_milli))}</td>
        <td class="num mono">${money(Number(l.unit_cost_cents) || 0)}</td>
        <td class="num mono">${esc(qty(l.counted_milli))}</td>
        <td class="num mono">${d === null ? '—' : esc((d / 1000).toFixed(3))}</td>
        <td>${posted ? '—' : `<form method="post" action="/stocktake/${esc(String(count.id))}/count" class="q-inline">
          <input type="hidden" name="item_id" value="${esc(String(l.item_id))}">
          <input name="counted" inputmode="decimal" placeholder="0.000" style="max-width:8rem">
          <button class="btn ghost sm">${esc(L(lang, 'حفظ', 'Save'))}</button>
        </form>`}</td>
      </tr>`;
    }).join('')}
    </tbody></table></div>
    <p class="small muted">${esc(L(lang, 'التقييم بفرق حركات المخزون في نفس تاريخ الجرد', 'Valued at what the stock movements say the stock is worth on the count date'))}</p>
    ${posted ? '' : `<form method="post" action="/stocktake/${esc(String(count.id))}/post" class="actions" style="margin-top:var(--s2)">
      <button class="btn">${esc(L(lang, 'ارحّل فرق الجرد', 'Post the difference'))}</button>
      <span class="small muted">${esc(L(lang, 'قيد واحد للفرق كله: العجز مصروف فروق جرد، والزيادة عكسه. مفيش ترحيل في شهر مقفول.', 'One entry for the whole difference: a shortage goes to the count-difference expense, a surplus the other way. Nothing posts into a closed month.'))}</span>
    </form>`}
  </div>`;
}
