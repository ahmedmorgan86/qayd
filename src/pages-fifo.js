// The costing screen: which method the company uses, and the layers FIFO is holding. A layer is what
// one receipt brought and what it cost; an issue eats the oldest first. Nothing here posts an entry:
// the movement screen does that, and this screen shows what the costing decided.
import { L, fmtDayFirst } from './i18n.js';
import { esc, money, pill } from './ui.js';
import { driftSentence } from './stock-drift.js';

// Carrying stock on hand into layers. Every company that starts with stock on the shelf needs this
// once, so the card explains what it does and what it will write before anything is written, and it
// does not offer the button at all when the figures would not come out equal.
export function carryCard({ lang, carry }) {
  if (!carry || carry.method !== 'fifo') return '';
  const head = L(lang, 'ضمّ المخزون اللي على الرف للطبقات', 'Carry stock on hand into layers');
  const why = L(lang,
    'المخزون اللي دخل قبل ما الشركة تكلّف بالوارد أولًا مفيش وراه طبقة، فالصرف منه بيتكلّف بسعر الصنف. الخطوة دي بتكتب طبقة افتتاحية لكل صنف ليه رصيد ومن غير طبقة، بتكلفته المسجلة. مش بتعمل قيد ومش بتغيّر أي رصيد: المخزون أصلًا في الحساب، الناقص هو سعر ما دخل.',
    'Stock that arrived before the company costed first in, first out has no layer behind it, so an issue from it is costed at the item price. This writes an opening layer for each item that has stock and no layer, at the cost carried on the item. It posts no entry and changes no balance: the stock is already in the account, and what is missing is what it cost.');
  const rowsHtml = carry.lines.map((l) => `<tr>
      <td class="mono">${esc(l.code)}</td>
      <td>${esc(lang === 'en' ? l.name_en : l.name_ar)}</td>
      <td class="num mono">${esc((Number(l.quantity_milli) / 1000).toFixed(3))}</td>
      <td class="num">${money(Number(l.unit_cost_cents))}</td>
      <td class="num">${money(Number(l.value_cents))}</td>
    </tr>`).join('');
  const table = carry.lines.length ? `<div class="tscroll"><table class="stack" style="min-width:32rem"><thead><tr>
      <th>${esc(L(lang, 'الصنف', 'Item'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th>
      <th class="num">${esc(L(lang, 'الكمية', 'Quantity'))}</th>
      <th class="num">${esc(L(lang, 'تكلفة الوحدة', 'Unit cost'))}</th>
      <th class="num">${esc(L(lang, 'قيمة الطبقة', 'Layer value'))}</th>
    </tr></thead><tbody>${rowsHtml}</tbody>
    <tfoot><tr><th scope="row" colspan="4">${esc(L(lang, 'الإجمالي', 'Total'))}</th><th class="num">${money(carry.total_cents)}</th></tr></tfoot>
    </table></div>` : '';
  const verdict = carry.already
    ? `<p class="small muted">${esc(L(lang, 'كل المخزون اللي على الرف وراه طبقة، مفيش حاجة تتكتب.', 'Every item on the shelf already has a layer behind it, so there is nothing to write.'))}</p>`
    : carry.reconciles
      ? `<p class="small">${esc(L(lang, 'بعد الكتابة الطبقات تبقى', 'After this the layers come to'))}
          <b>${money(carry.after_cents)}</b> ${esc(L(lang, 'وحساب المخزون', 'and the inventory account holds'))}
          <b>${money(carry.account_cents)}</b>.</p>
        <form method="post" action="/fifo/carry" class="actions">
          <label class="small" style="display:flex;gap:var(--s1);align-items:center">
            <input type="checkbox" name="confirm" value="1" required> ${esc(L(lang, 'أكد إنك عايز تكتب الطبقات دي', 'I confirm these layers should be written'))}
          </label>
          <button class="btn">${esc(L(lang, 'اكتب الطبقات', 'Write the layers'))}</button>
        </form>`
      : `<p class="small">${esc(L(lang,
        'الطبقات اللي هتتكتب بتخلي الإجمالي', 'The layers this would write leave the total at'))}
          <b>${money(carry.after_cents)}</b> ${esc(L(lang, 'وحساب المخزون', 'against an account of'))}
          <b>${money(carry.account_cents)}</b>.
          ${esc(L(lang,
            'الفرق مش من الطبقات: التكلفة المسجلة على الأصناف نفسها مش مطابقة للحساب، فراجع تكاليف الأصناف قبل الخطوة دي.',
            'The difference is not in the layers: the costs carried on the items themselves do not match the account, so the item costs need looking at before this step.'))}</p>`;
  return `<div class="card" id="carry">
    <h2>${esc(head)}</h2>
    <p class="small muted">${esc(why)}</p>
    ${table}
    ${verdict}
  </div>`;
}

export function fifoBody({ lang, method, rows, totalValue, accountValue = 0, carry = null }) {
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
        ${esc(driftSentence({ lang, drift: { layers_cents: totalValue, account_cents: accountValue } }))}
        ${esc(L(lang, 'الفرق', 'The difference is'))} ${money(Math.abs(drift))} ${esc(L(lang,
          drift > 0 ? 'أكثر في الحساب.' : 'أكثر في الطبقات.', drift > 0 ? 'more in the account.' : 'more in the layers.'))}
        ${esc(L(lang, 'راجع حركات المخزون.', 'Check the stock movements.'))}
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
  </div>
  ${carryCard({ lang, carry })}`;
}
