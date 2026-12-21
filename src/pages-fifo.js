// The costing screen: which method the company uses, and the layers FIFO is holding. A layer is what
// one receipt brought and what it cost; an issue eats the oldest first. Nothing here posts an entry:
// the movement screen does that, and this screen shows what the costing decided.
import { L, fmtDayFirst } from './i18n.js';
import { esc, money, pill } from './ui.js';

export function fifoBody({ lang, method, rows, totalValue, accountValue = 0 }) {
  const isFifo = method === 'fifo';
  const drift = Number(accountValue) - Number(totalValue);
  return `<div class="card">
    <div class="actions">
      <h2>${esc(L(lang, 'تكلفة المخزون', 'Stock costing'))}</h2>
      ${isFifo ? pill(L(lang, 'الوارد أولًا يصرف أولًا (FIFO)', 'First in, first out (FIFO)'), 'ok')
        : pill(L(lang, 'المتوسط المرجّح', 'Weighted average'), 'info')}
      <a class="btn ghost sm" href="/inventory">${esc(L(lang, 'سجّل حركة مخزون', 'Record a movement'))}</a>
    </div>
    <form method="post" action="/fifo/method" class="actions" style="margin-block:var(--s2)">
      <label for="cost-method" class="small">${esc(L(lang, 'طريقة التكلفة', 'Costing method'))}</label>
      <select id="cost-method" name="method" style="max-width:16rem">
        <option value="average"${isFifo ? '' : ' selected'}>${esc(L(lang, 'المتوسط المرجّح', 'Weighted average'))}</option>
        <option value="fifo"${isFifo ? ' selected' : ''}>${esc(L(lang, 'الوارد أولًا يصرف أولًا', 'First in, first out'))}</option>
      </select>
      <button class="btn ghost sm">${esc(L(lang, 'احفظ', 'Save'))}</button>
      <span class="small muted">${esc(L(lang, 'تغيير الطريقة بيأثر على الحركات الجديدة، ومش بيعيد تكلفة اللي اتحرك قبل كده.', 'Switching affects new movements; it does not re-cost what already moved.'))}</span>
    </form>
    <div class="small muted" style="margin-block:var(--s1)">
      ${esc(L(lang, 'قيمة المخزون بالطبقات', 'Stock value in layers'))}: <b>${money(totalValue)}</b>
    </div>
    ${isFifo ? `<div class="small" style="margin-block:var(--s1)">
      ${esc(L(lang, 'القيمة في حساب المخزون', 'Value in the inventory account'))}: <b>${money(accountValue)}</b>
      ${drift === 0
        ? pill(L(lang, 'الطبقات مطابقة للحساب', 'The layers agree with the account'), 'ok')
        : pill(L(lang, 'الطبقات والحساب مش متساويين', 'The layers and the account disagree'), 'bad')}
      ${drift === 0 ? '' : `<div class="muted" style="margin-block-start:var(--s1)">
        ${esc(L(lang, 'الفرق', 'The difference is'))} ${money(Math.abs(drift))} ${esc(L(lang,
          drift > 0
            ? 'أكثر في الحساب: مخزون اتحرك والشركة لسه على المتوسط فمفيش له طبقة، أو حركة اتسجلت من غير طبقة. راجع حركات المخزون.'
            : 'أكثر في الطبقات: حركة سيبت طبقة من غير قيد، أو تكلفة اتحسبت مرتين. راجع حركات المخزون.',
          drift > 0
            ? 'more in the account: stock moved while the company was on average costing, so it has no layer, or a movement was recorded without one. Check the stock movements.'
            : 'more in the layers: a movement left a layer behind without its entry, or a cost was counted twice. Check the stock movements.'))}
      </div>`}
    </div>` : ''}
    ${rows.length ? `<div class="tscroll"><table class="stack" style="min-width:44rem"><thead><tr>
      <th>${esc(L(lang, 'الصنف', 'Item'))}</th><th>${esc(L(lang, 'الفرع', 'Branch'))}</th>
      <th>${esc(L(lang, 'تاريخ الطبقة', 'Layer date'))}</th><th class="num">${esc(L(lang, 'المتبقي', 'Remaining'))}</th>
      <th class="num">${esc(L(lang, 'تكلفة الوحدة', 'Unit cost'))}</th><th class="num">${esc(L(lang, 'قيمة الطبقة', 'Layer value'))}</th>
    </tr></thead><tbody>
    ${rows.map((r) => `<tr>
      <td>${esc(r.item_code)} — ${esc(lang === 'en' ? r.name_en : r.name_ar)}</td>
      <td>${esc(r.branch_code || '')}</td>
      <td>${esc(fmtDayFirst(r.moved_on, lang))}</td>
      <td class="num mono">${esc((Number(r.remaining_milli) / 1000).toFixed(3))}</td>
      <td class="num">${money(Number(r.unit_cost_cents))}</td>
      <td class="num">${money(Math.round((Number(r.remaining_milli) * Number(r.unit_cost_cents)) / 1000))}</td>
    </tr>`).join('')}
    </tbody></table></div>` : `<p class="muted">${esc(L(lang, 'مفيش طبقات مفتوحة. الطبقة بتتكوّن مع كل إذن إضافة تحت طريقة FIFO.', 'No open layers. A layer is created by every receipt while FIFO is the method.'))}</p>`}
  </div>`;
}
