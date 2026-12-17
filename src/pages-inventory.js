// Inventory: what is in stock, where, and every movement that got it there. The balance is
// never stored; it is the signed sum of the movements, so the screen cannot show a number the
// ledger disagrees with.
import { L, fmtDate, fmtDayFirst, count, COUNT } from './i18n.js';
import { esc, emptyState } from './ui.js';
import { isTrue } from './db.js';
import { fmtMoney } from './money.js';

const qty = (milli) => {
  const n = Number(milli) || 0;
  const whole = Math.trunc(n / 1000);
  const rest = Math.abs(n % 1000);
  return rest ? `${whole}.${String(rest).padStart(3, '0').replace(/0+$/, '')}` : String(whole);
};

export function inventoryBody({ lang, items, branches, units, movements, stock, branchId, today }) {
  const ar = lang !== 'en';
  const byItem = new Map();
  for (const s of stock) {
    if (!byItem.has(s.item_id)) byItem.set(s.item_id, { total: 0, value: 0, per: new Map() });
    const row = byItem.get(s.item_id);
    row.total += Number(s.quantity_milli);
    row.value += Number(s.value_cents);
    row.per.set(s.branch_id, (row.per.get(s.branch_id) || 0) + Number(s.quantity_milli));
  }
  const shown = items.filter((i) => byItem.has(i.id) || !branchId);
  const head = branches.map((b) => `<th class="num">${esc(ar ? b.name_ar : b.name_en)}</th>`).join('');
  const branchNames = branches.map((b) => (ar ? b.name_ar : b.name_en));

  const rows = shown.map((i) => {
    const row = byItem.get(i.id) || { total: 0, value: 0, per: new Map() };
    const cells = branches.map((b, bi) => {
      const q = row.per.get(b.id) || 0;
      return `<td class="num mono" data-label="${esc(branchNames[bi])}">${q ? esc(qty(q)) : '<span class="muted">—</span>'}</td>`;
    }).join('');
    const service = !isTrue(i.track_stock);
    return `<tr>
      <td class="mono" data-label="${esc(L(lang, 'الكود', 'Code'))}">${esc(i.code)}</td>
      <td class="stack-title">${esc(ar ? i.name_ar : i.name_en)}</td>
      <td data-label="${esc(L(lang, 'الوحدة', 'Unit'))}">${esc(i.unit)}</td>
      ${service ? branches.map((b, bi) => `<td class="num muted" data-label="${esc(branchNames[bi])}">—</td>`).join('') : cells}
      <td class="num mono" data-label="${esc(L(lang, 'الإجمالي', 'Total'))}">${service ? `<span class="muted">${esc(L(lang, 'خدمة', 'Service'))}</span>` : `<b>${esc(qty(row.total))}</b>`}</td>
      <td class="num mono" data-label="${esc(L(lang, 'القيمة', 'Value'))}">${esc(fmtMoney(row.value, ar ? 'ar' : 'en'))}</td>
    </tr>`;
  }).join('');

  const itemOptions = items.map((i) => `<option value="${i.id}">${esc(i.code)} — ${esc(ar ? i.name_ar : i.name_en)}</option>`).join('');
  const branchOptions = branches.map((b) => `<option value="${b.id}">${esc(ar ? b.name_ar : b.name_en)}</option>`).join('');
  const unitOptions = units.map((u) => `<option value="${esc(u.code)}">${esc(u.code)} — ${esc(ar ? u.name_ar : u.name_en)}</option>`).join('');

  const mvRows = movements.map((m) => `<tr>
      <td class="mono" data-label="${esc(L(lang, 'التاريخ', 'Date'))}">${esc(fmtDate(m.moved_on, lang))}</td>
      <td class="mono" data-label="${esc(L(lang, 'الكود', 'Code'))}">${esc(m.item_code || '')}</td>
      <td class="stack-title">${esc(ar ? (m.item_name_ar || '') : (m.item_name_en || ''))}</td>
      <td data-label="${esc(L(lang, 'الفرع', 'Branch'))}">${esc(ar ? (m.branch_name_ar || '') : (m.branch_name_en || ''))}</td>
      <td data-label="${esc(L(lang, 'الاتجاه', 'Direction'))}">${m.kind === 'in'
        ? `<span class="pill ok">${esc(L(lang, 'إضافة', 'In'))}</span>`
        : `<span class="pill info">${esc(L(lang, 'صرف', 'Out'))}</span>`}</td>
      <td class="num mono" data-label="${esc(L(lang, 'الكمية', 'Quantity'))}">${esc(qty(m.quantity_milli))}</td>
      <td class="num mono" data-label="${esc(L(lang, 'القيمة', 'Value'))}">${esc(fmtMoney(m.value_cents, ar ? 'ar' : 'en'))}</td>
      <td class="mono small muted" data-label="${esc(L(lang, 'المستند', 'Source'))}">${esc(m.ref_type)}${m.ref_id ? ' #' + esc(String(m.ref_id)) : ''}</td>
      <td class="mono small muted" data-label="${esc(L(lang, 'القيد', 'Entry'))}">${m.journal_entry_id ? '#' + esc(String(m.journal_entry_id)) : '—'}</td>
    </tr>`).join('');

  return `<div class="card">
    <div class="actions" style="justify-content:space-between;margin-bottom:var(--s1)">
      <h2 style="margin:0">${esc(L(lang, 'المخزون', 'Stock'))}</h2>
      <span class="small muted">${esc(count(lang, items.length, COUNT.item))} · ${esc(count(lang, branches.length, COUNT.branch))}</span>
    </div>
    ${items.length ? `<div class="tscroll"><table class="stack"><thead><tr>
      <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الصنف', 'Item'))}</th><th>${esc(L(lang, 'الوحدة', 'Unit'))}</th>
      ${head}
      <th class="num">${esc(L(lang, 'الإجمالي', 'Total'))}</th><th class="num">${esc(L(lang, 'القيمة', 'Value'))}</th>
    </tr></thead><tbody>${rows}</tbody></table></div>` : emptyState({
      icon: '/inventory',
      title: L(lang, 'لا أصناف بعد', 'No items yet'),
      body: L(lang, 'المخزون يبدأ بصنف: كود واسم ووحدة وتكلفة. بعدها كل حركة تُسجَّل على فرع.', 'Stock starts with an item: a code, a name, a unit and a cost. Every movement after that is recorded against a branch.'),
      href: '/items', cta: L(lang, 'أضف صنفًا', 'Add an item'),
    })}
    <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
      'الرصيد مجموع الحركات، لا رقم يُكتب بيد. كل حركة بقيمة تُنشئ قيدها: المخزون مقابل تكلفة البضاعة أو الأرباح المحتجزة للرصيد الافتتاحي.',
      'The balance is the sum of the movements, never a number typed by hand. Every movement with a value posts its own entry: inventory against cost of goods sold, or against retained earnings for opening stock.'))}</p>
  </div>

  <div class="two">
    <div class="card">
      <h2>${esc(L(lang, 'حركة مخزون', 'Stock movement'))}</h2>
      <form method="post" action="/inventory/move">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الصنف', 'Item'))}</label><select name="item_id" required>${itemOptions}</select></div>
          <div class="field"><label>${esc(L(lang, 'الفرع', 'Branch'))}</label><select name="branch_id">${branchOptions}</select></div>
        </div>
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الاتجاه', 'Direction'))}</label><select name="kind">
            <option value="in">${esc(L(lang, 'إضافة للمخزون', 'Into stock'))}</option>
            <option value="out">${esc(L(lang, 'صرف من المخزون', 'Out of stock'))}</option>
          </select></div>
          <div class="field"><label>${esc(L(lang, 'السبب', 'Reason'))}</label><select name="ref_type">
            <option value="opening">${esc(L(lang, 'رصيد افتتاحي', 'Opening stock'))}</option>
            <option value="adjustment">${esc(L(lang, 'تسوية جرد', 'Stock adjustment'))}</option>
          </select></div>
        </div>
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الكمية', 'Quantity'))}</label><input name="quantity" inputmode="decimal" dir="ltr" required placeholder="10"></div>
          <div class="field"><label>${esc(L(lang, 'تكلفة الوحدة (جنيه)', 'Unit cost (EGP)'))}</label><input name="unit_cost" inputmode="decimal" dir="ltr" placeholder="0.00"></div>
        </div>
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'التاريخ', 'Date'))}</label><input type="text" inputmode="numeric" name="moved_on" dir="ltr" autocomplete="off" placeholder="DD/MM/YYYY" value="${esc(fmtDayFirst(today))}"></div>
          <div class="field"><label>${esc(L(lang, 'ملاحظة', 'Note'))}</label><input name="note" maxlength="120"></div>
        </div>
        <button class="btn">${esc(L(lang, 'تسجيل الحركة', 'Record the movement'))}</button>
      </form>
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'فرع جديد', 'New branch'))}</h2>
      <form method="post" action="/inventory/branch">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" maxlength="12" dir="ltr" placeholder="ALX" required></div>
          <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" dir="ltr"></div>
        <button class="btn">${esc(L(lang, 'إضافة الفرع', 'Add the branch'))}</button>
      </form>
      <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'المخزون يُحفظ لكل فرع على حدة، والفاتورة تخصم من فرعها هي.',
        'Stock is kept per branch, and an invoice takes goods out of its own branch.'))}</p>
    </div>
    <div class="card">
      <h2>${esc(L(lang, 'الوحدات', 'Units'))}</h2>
      <p class="small muted">${esc(L(lang, 'وحدة الصنف واحدة من هذه. الوحدة تدخل في الفاتورة الضريبية كما هي.', 'An item\'s unit is one of these, and it goes on the tax invoice as it is.'))}</p>
      <div class="tscroll"><table class="stack"><thead><tr><th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th></tr></thead>
      <tbody>${units.map((u) => `<tr><td class="mono">${esc(u.code)}</td><td data-label="${esc(L(lang, 'الاسم', 'Name'))}">${esc(ar ? u.name_ar : u.name_en)}</td></tr>`).join('')}</tbody></table></div>
    </div>
  </div>

  <div class="card">
    <h2>${esc(L(lang, 'آخر الحركات', 'Recent movements'))}</h2>
    ${movements.length ? `<div class="tscroll"><table class="stack"><thead><tr>
      <th>${esc(L(lang, 'التاريخ', 'Date'))}</th><th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الصنف', 'Item'))}</th>
      <th>${esc(L(lang, 'الفرع', 'Branch'))}</th><th>${esc(L(lang, 'الاتجاه', 'Direction'))}</th>
      <th class="num">${esc(L(lang, 'الكمية', 'Qty'))}</th><th class="num">${esc(L(lang, 'القيمة', 'Value'))}</th>
      <th>${esc(L(lang, 'المصدر', 'Source'))}</th><th>${esc(L(lang, 'القيد', 'Entry'))}</th>
    </tr></thead><tbody>${mvRows}</tbody></table></div>` : `<p class="muted">${esc(L(lang, 'لا حركات بعد.', 'No movements yet.'))}</p>`}
  </div>`;
}

export function itemsBody({ lang, items, units, taxCodes, stock }) {
  const ar = lang !== 'en';
  const byItem = new Map();
  for (const s of stock) byItem.set(s.item_id, (byItem.get(s.item_id) || 0) + Number(s.quantity_milli));
  const unitOptions = units.map((u) => `<option value="${esc(u.code)}">${esc(u.code)} — ${esc(ar ? u.name_ar : u.name_en)}</option>`).join('');
  const taxOptions = taxCodes.map((t) => `<option value="${esc(t.code)}">${esc(t.code)} — ${esc(String(t.rate_bp / 100))}%</option>`).join('');
  const rows = items.map((i) => {
    const onHand = byItem.get(i.id) || 0;
    return `<tr>
      <td class="mono" data-label="${esc(L(lang, 'الكود', 'Code'))}">${esc(i.code)}</td>
      <td data-label="${esc(L(lang, 'الاسم', 'Name'))}">${esc(ar ? i.name_ar : i.name_en)}</td>
      <td data-label="${esc(L(lang, 'الوحدة', 'Unit'))}">${esc(i.unit)}</td>
      <td class="num mono" data-label="${esc(L(lang, 'سعر البيع', 'Sale price'))}">${esc(fmtMoney(i.unit_price_cents, ar ? 'ar' : 'en'))}</td>
      <td class="num mono" data-label="${esc(L(lang, 'التكلفة', 'Cost'))}">${esc(fmtMoney(i.unit_cost_cents, ar ? 'ar' : 'en'))}</td>
      <td class="num mono" data-label="${esc(L(lang, 'الرصيد', 'On hand'))}">${isTrue(i.track_stock) ? esc(qty(onHand)) : `<span class="muted">${esc(L(lang, 'خدمة', 'Service'))}</span>`}</td>
    </tr>`;
  }).join('');
  return `<a class="btn mobile-action" href="#new-item">${esc(L(lang, 'صنف جديد', 'New item'))}</a>
  <div class="two">
    <div class="card">
      <h2>${esc(L(lang, 'الأصناف', 'Items'))}</h2>
      ${items.length ? `<div class="tscroll"><table class="stack"><thead><tr>
        <th>${esc(L(lang, 'الكود', 'Code'))}</th><th>${esc(L(lang, 'الاسم', 'Name'))}</th><th>${esc(L(lang, 'الوحدة', 'Unit'))}</th>
        <th class="num">${esc(L(lang, 'سعر البيع', 'Sale price'))}</th><th class="num">${esc(L(lang, 'التكلفة', 'Cost'))}</th>
        <th class="num">${esc(L(lang, 'الرصيد', 'On hand'))}</th>
      </tr></thead><tbody>${rows}</tbody></table></div>` : emptyState({
        icon: '/inventory',
        title: L(lang, 'لا أصناف بعد', 'No items yet'),
        body: L(lang, 'الصنف هو ما تبيعه أو تشتريه: كود واسم ووحدة وسعر وتكلفة.', 'An item is what you sell or buy: a code, a name, a unit, a price and a cost.'),
        href: '/items', cta: L(lang, 'أضف الصنف الأول', 'Add the first item'),
      })}
      <p class="small muted" style="margin-top:var(--s1)">${esc(L(lang,
        'الخدمة ليست مخزونًا: علّم عليها خدمة فلا تحتاج رصيدًا ولا تُخصم من المخزون عند البيع.',
        'A service is not stock: mark it as a service and it needs no balance and is not taken out of stock when it is sold.'))}</p>
    </div>
    <div class="card" id="new-item">
      <h2>${esc(L(lang, 'صنف جديد', 'New item'))}</h2>
      <form method="post" action="/items">
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'الكود', 'Code'))}</label><input name="code" required maxlength="32" dir="ltr" placeholder="SKU-100"></div>
          <div class="field"><label>${esc(L(lang, 'الوحدة', 'Unit'))}</label><select name="unit">${unitOptions}</select></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالعربية', 'Name (Arabic)'))}</label><input name="name_ar" required></div>
        <div class="field"><label>${esc(L(lang, 'الاسم بالإنجليزية', 'Name (English)'))}</label><input name="name_en" dir="ltr"></div>
        <div class="row2">
          <div class="field"><label>${esc(L(lang, 'سعر البيع', 'Sale price'))}</label><input name="price" inputmode="decimal" dir="ltr" placeholder="0.00"></div>
          <div class="field"><label>${esc(L(lang, 'التكلفة', 'Cost'))}</label><input name="cost" inputmode="decimal" dir="ltr" placeholder="0.00"></div>
        </div>
        <div class="field"><label>${esc(L(lang, 'فئة الضريبة', 'Tax code'))}</label><select name="tax_code">${taxOptions}</select></div>
        <label class="field" style="display:flex;gap:var(--s1);align-items:center">
          <input type="checkbox" name="track_stock" value="1" checked> <span>${esc(L(lang, 'يُخزَّن في المخزون', 'Kept in stock'))}</span>
        </label>
        <button class="btn">${esc(L(lang, 'إضافة الصنف', 'Add the item'))}</button>
      </form>
    </div>
  </div>`;
}
