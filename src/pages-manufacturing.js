// The manufacturing screen: what a finished item is made of, and the orders that make it. The rule
// the screen has to show is the one in the module: an order that cannot be filled leaves nothing
// half-posted, and a finished item arrives at exactly what its components cost.
import { L, fmtDate } from './i18n.js';
import { esc, money, pill, emptyState } from './ui.js';

const qty = (milli) => (Number(milli || 0) / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
// An order carries the finished item's name in both languages; the English page shows the English one.
const itemName = (lang, order) => (lang === 'en'
  ? (order.item_name_en || order.item_name_ar || '')
  : (order.item_name_ar || ''));

export function manufacturingBody({ lang, orders, items, branches, bom, chosen, req, today }) {
  const itemOpts = items.map((i) => `<option value="${esc(String(i.id))}"${chosen && Number(chosen) === Number(i.id) ? ' selected' : ''}>${esc(i.code)} — ${esc(lang === 'en' ? i.name_en || i.name_ar : i.name_ar)}</option>`).join('');
  const branchOpts = branches.map((b) => `<option value="${esc(String(b.id))}">${esc(lang === 'en' ? b.name_en || b.name_ar : b.name_ar)}</option>`).join('');
  const componentOpts = items.filter((i) => Number(i.track_stock) === 1)
    .map((i) => `<option value="${esc(String(i.id))}">${esc(i.code)} — ${esc(lang === 'en' ? i.name_en || i.name_ar : i.name_ar)}</option>`).join('');

  return `<div class="two">
    <div class="card">
      <div class="actions"><h2>${esc(L(lang, 'أوامر التشغيل', 'Production orders'))}</h2></div>
      ${orders.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الصنف', 'Item'))}</th>
        <th>${esc(L(lang, 'الكمية', 'Quantity'))}</th><th>${esc(L(lang, 'التاريخ', 'Date'))}</th>
        <th>${esc(L(lang, 'التكلفة', 'Cost'))}</th><th>${esc(L(lang, 'الحالة', 'State'))}</th><th></th>
      </tr></thead><tbody>${orders.map((o) => `<tr>
        <td class="mono">${esc(o.code)}</td>
        <td>${esc(itemName(lang, o))}</td>
        <td class="num">${esc(qty(o.quantity_milli))}</td>
        <td>${esc(fmtDate(o.produced_on, lang))}</td>
        <td class="num mono">${o.cost_cents == null ? '—' : esc(money(Number(o.cost_cents)))}</td>
        <td>${o.status === 'done' ? pill(L(lang, 'مكتمل', 'Complete'), 'ok') : pill(L(lang, 'مفتوح', 'Open'), 'warn')}</td>
        <td>${o.status === 'done' ? '' : `<div class="actions">
          <a class="btn ghost sm" href="/manufacturing?order=${esc(String(o.id))}">${esc(L(lang, 'الاحتياج', 'What it needs'))}</a>
          <form method="post" action="/manufacturing/complete">
          <input type="hidden" name="order_id" value="${esc(String(o.id))}">
          <button type="submit" class="btn ghost sm">${esc(L(lang, 'أكمل الأمر', 'Complete'))}</button></form></div>`}</td>
      </tr>`).join('')}</tbody></table></div>`
    : emptyState({ icon: 'box', title: L(lang, 'مفيش أوامر تشغيل بعد', 'No production orders yet'),
        body: L(lang, 'أمر التشغيل بيقول كام قطعة تتعمل، ومن أنهي مكونات، وفي أي فرع.', 'An order says how many to make, from which components, in which branch.') })}

      <form method="post" action="/manufacturing" class="grid2">
        <div class="field"><label>${esc(L(lang, 'كود الأمر', 'Order code'))}</label>
          <input name="code" dir="ltr" placeholder="PO-1" required></div>
        <div class="field"><label>${esc(L(lang, 'الصنف النهائي', 'Finished item'))}</label>
          <select name="item_id" required>${itemOpts}</select></div>
        <div class="field"><label>${esc(L(lang, 'الكمية', 'Quantity'))}</label>
          <input name="quantity" dir="ltr" inputmode="decimal" value="1" required></div>
        <div class="field"><label>${esc(L(lang, 'الفرع', 'Branch'))}</label>
          <select name="branch_id" required>${branchOpts}</select></div>
        <div class="field"><label>${esc(L(lang, 'تاريخ الإنتاج', 'Produced on'))}</label>
          <input name="produced_on" type="date" value="${esc(today)}" required></div>
        <div class="field"><button type="submit">${esc(L(lang, 'أنشئ الأمر', 'Create the order'))}</button></div>
      </form>
    </div>

    <div class="card">
      <div class="actions"><h2>${esc(L(lang, 'قائمة المكونات', 'Bill of materials'))}</h2></div>
      <form method="get" action="/manufacturing" class="grid2">
        <div class="field"><label>${esc(L(lang, 'الصنف النهائي', 'Finished item'))}</label>
          <select name="item">${itemOpts}</select></div>
        <div class="field"><button type="submit">${esc(L(lang, 'اعرض المكونات', 'Show the components'))}</button></div>
      </form>
      ${bom && bom.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'المكوّن', 'Component'))}</th><th>${esc(L(lang, 'الكمية للوحدة', 'Per unit'))}</th>
      </tr></thead><tbody>${bom.map((b) => `<tr>
        <td>${esc(b.component_code)} — ${esc(b.component_name_ar || '')}</td>
        <td class="num">${esc(qty(b.quantity_milli))}</td>
      </tr>`).join('')}</tbody></table></div>`
    : `<p class="small muted">${esc(chosen ? L(lang, 'الصنف ده ملهوش قائمة مكونات بعد.', 'That item has no bill of materials yet.')
      : L(lang, 'اختار صنف تشوف مكوناته، أو اكتبها تحت.', 'Pick an item to see its components, or write them below.'))}</p>`}

      <form method="post" action="/manufacturing/bom" class="grid2">
        <input type="hidden" name="item_id" value="${esc(chosen ? String(chosen) : '')}">
        <div class="field"><label>${esc(L(lang, 'المكوّن الأول', 'First component'))}</label>
          <select name="component_id">${componentOpts}</select></div>
        <div class="field"><label>${esc(L(lang, 'كميته للوحدة', 'Its quantity per unit'))}</label>
          <input name="component_qty" dir="ltr" inputmode="decimal" value="1"></div>
        <div class="field"><label>${esc(L(lang, 'المكوّن الثاني (اختياري)', 'Second component (optional)'))}</label>
          <select name="component_id2"><option value="">—</option>${componentOpts}</select></div>
        <div class="field"><label>${esc(L(lang, 'كميته للوحدة', 'Its quantity per unit'))}</label>
          <input name="component_qty2" dir="ltr" inputmode="decimal" value=""></div>
        <div class="field"><button type="submit">${esc(L(lang, 'احفظ القائمة', 'Save the bill'))}</button></div>
      </form>
      <p class="small muted">${esc(L(lang, 'الحفظ بيستبدل القائمة كلها. الصنف ما يتكونش من نفسه، والمكوّن لازم يكون صنف مخزون.', 'Saving replaces the whole list. An item cannot be made of itself, and a component must be a stocked item.'))}</p>
    </div>
  </div>

  ${req ? `<div class="card">
    <div class="actions"><h2>${esc(L(lang, `احتياج الأمر ${req.order.code}`, `What order ${req.order.code} needs`))}</h2></div>
    <div class="tscroll"><table class="stack"><thead><tr>
      <th>${esc(L(lang, 'المكوّن', 'Component'))}</th><th>${esc(L(lang, 'المطلوب', 'Needed'))}</th>
      <th>${esc(L(lang, 'المتاح', 'On hand'))}</th><th>${esc(L(lang, 'يكفي؟', 'Enough?'))}</th>
    </tr></thead><tbody>${req.lines.map((l) => `<tr>
      <td>${esc(l.code)} — ${esc(l.name_ar || '')}</td>
      <td class="num">${esc(qty(l.needed_milli))}</td>
      <td class="num">${esc(qty(l.on_hand_milli))}</td>
      <td>${l.enough ? pill(L(lang, 'يكفي', 'Enough'), 'ok') : pill(L(lang, 'ناقص', 'Short'), 'bad')}</td>
    </tr>`).join('')}</tbody></table></div>
  </div>` : ''}`;
}
