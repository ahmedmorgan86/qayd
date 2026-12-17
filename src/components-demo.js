// A development-only page that renders every component on the application's own tokens, so the
// library can be looked at in both themes and both directions before a real screen uses it.
import * as C from './components.js';

// The component tokens, per theme. The library reads these first and falls back to the public
// palette, which is how one component set serves a light marketing page and a dark console
// without either one leaking into the other.
export const CSS = `${C.COMPONENT_CSS}
[data-theme="console"]{
  --c-surface:#151d2b; --c-surface-2:#1b2536; --c-border:#26334a;
  --c-ok:#6ee7a8; --c-ok-bg:#10281c; --c-warn:#fbbf24; --c-warn-bg:#2a2110; --c-error:#fca5a5;
}
[data-theme="console-light"]{
  --c-surface:#fff; --c-surface-2:#f6f8fb; --c-border:#dde3ec;
  --c-ok:#15803d; --c-ok-bg:#e7f6ec; --c-warn:#8d6517; --c-warn-bg:#fdf3dd; --c-error:#b91c1c;
}`;

export function demo({ lang }) {
  const ar = lang !== 'en';
  const t = (a, b) => (ar ? a : b);
  const overlay = `<div class="row">`
    + C.dropdown({ label: t('خيارات', 'Options'), items: [{ label: t('تصدير', 'Export'), href: '#' }, { label: t('طباعة', 'Print'), href: '#' }] })
    + C.tooltip({ label: t('صافي الربح', 'Net profit'), text: t('بعد كل المصروفات', 'After all expenses'), id: 'd-tip' })
    + `</div>`
    + C.tabs({ items: [{ key: 'a', label: t('الكل', 'All') }, { key: 'b', label: t('غير مدفوعة', 'Unpaid') }], active: 'a', href: (k) => `?t=${k}` })
    + C.dialog({ id: 'd-dlg', title: t('تأكيد', 'Confirm'), body: t('هل تريد المتابعة؟', 'Continue?'), actions: C.button({ label: t('نعم', 'Yes') }) });
  return `<div class="wrap">
  ${C.breadcrumbs({ items: [{ label: t('الرئيسية', 'Home'), href: '/' }, { label: t('المكتبة', 'Library') }] })}
  ${C.pageHeader({ title: t('مكتبة المكوّنات', 'Component library'), subtitle: t('كل عنصر بحالاته', 'Every primitive and its states'),
    actions: C.button({ label: t('إجراء رئيسي', 'Primary action'), icon: 'q-plus' }) })}
  <div class="grid2">
    ${C.card({ title: t('الأزرار', 'Buttons'), body: `<div class="row">
      ${C.button({ label: t('حفظ', 'Save') })}
      ${C.button({ label: t('إلغاء', 'Cancel'), kind: 'ghost' })}
      ${C.button({ label: t('حذف', 'Delete'), kind: 'danger' })}
      ${C.button({ label: t('معطّل', 'Disabled'), disabled: true })}
      ${C.iconButton({ label: t('إضافة', 'Add'), icon: 'q-plus' })}
    </div>` })}
    ${C.card({ title: t('الحقول', 'Fields'), body: `<div class="row">
      ${C.field({ id: 'd-name', label: t('الاسم', 'Name'), hint: t('اسم الشركة كما في السجل', 'As registered'), required: true })}
      ${C.field({ id: 'd-amt', label: t('المبلغ', 'Amount'), value: '1,900.00', inputmode: 'decimal' })}
      ${C.field({ id: 'd-err', label: t('الرقم الضريبي', 'Tax number'), value: '12', error: t('الرقم يجب أن يكون 9 أرقام', 'Must be 9 digits') })}
      ${C.selectField({ id: 'd-br', label: t('الفرع', 'Branch'), options: [{ value: 1, label: t('الرئيسي', 'Main') }, { value: 2, label: t('فرع 2', 'Branch 2') }], value: 1 })}
    </div>` })}
  </div>
  <div class="grid3">
    ${C.kpi({ label: t('الإيرادات', 'Revenue'), value: '248,500', unit: 'EGP', note: t('هذا الشهر', 'This month') })}
    ${C.kpi({ label: t('المصروفات', 'Expenses'), value: '164,200', unit: 'EGP', note: t('هذا الشهر', 'This month') })}
    ${C.kpi({ label: t('صافي الربح', 'Net profit'), value: '84,300', unit: 'EGP', note: t('+18.2%', '+18.2%') })}
  </div>
  ${C.card({ title: t('الجدول', 'Table'), actions: C.button({ label: t('تصدير', 'Export'), kind: 'ghost', size: 'sm' }), body:
    C.table({ caption: t('فواتير هذا الشهر', 'Invoices this month'),
      columns: [{ key: 'no', label: t('الرقم', 'Number'), sortable: true }, { key: 'who', label: t('الطرف', 'Party') }, { key: 'total', label: t('الإجمالي', 'Total'), num: true }, { key: 'st', label: t('الحالة', 'Status') }],
      rows: [['INV-1024', t('شركة النور', 'Al Nour'), '18,500.00', C.badge({ label: t('مدفوعة', 'Paid'), tone: 'ok' })],
             ['INV-1023', t('شركة الأفق', 'Al Ofuq'), '12,400.00', C.badge({ label: t('مستحقة', 'Due'), tone: 'warn' })],
             ['INV-1022', t('مجموعة المدى', 'Al Mada'), '9,250.00', C.badge({ label: t('مدفوعة', 'Paid'), tone: 'ok' })]],
      sort: { by: 'no', dir: 'asc', href: (k) => `?sort=${k}` } }) + C.pagination({ page: 2, pages: 5, href: (n) => `?p=${n}` }) })}
  <div class="grid2">
    ${C.card({ title: t('الحالات', 'States'), body: C.alert({ tone: 'ok', title: t('تم الحفظ', 'Saved'), body: t('القيد رقم 14', 'Entry 14') })
      + C.alert({ tone: 'error', title: t('لم يتم الحفظ', 'Not saved'), body: t('الرصيد غير متوازن', 'The entry does not balance') })
      + C.emptyState({ title: t('لا توجد فواتير', 'No invoices yet'), body: t('ابدأ بأول فاتورة', 'Create your first invoice'), action: C.button({ label: t('فاتورة جديدة', 'New invoice') }) })
      + C.skeleton({ lines: 3 }) })}
    ${C.card({ title: t('الطبقات', 'Overlays'), body: overlay }) }
  </div>
</div>`;
}
