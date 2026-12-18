// The audit trail as its own screen: every action that changed a row, in the order it happened,
// filtered by the things a person actually asks about - a date range, what kind of thing, who
// did it. The people page keeps its short list of the last forty; this is where the whole story
// lives, and where it can leave the product as a file.
import { esc } from './html.js';
import { L, fmtDateTime, fmtDayFirst } from './i18n.js';
import { auditLine } from './pages-people.js';
import * as C from './components.js';

const ENTITY_LABEL = {
  document: ['مستند', 'Document'],
  journal_entry: ['قيد', 'Entry'],
  account: ['حساب', 'Account'],
  partner: ['طرف', 'Party'],
  item: ['صنف', 'Item'],
  cost_center: ['مركز تكلفة', 'Cost centre'],
  period: ['فترة', 'Period'],
  membership: ['عضوية', 'Membership'],
  settings: ['إعدادات', 'Settings'],
  import: ['استيراد', 'Import'],
  eta_notification: ['إشعار مصلحة', 'ETA notice'],
};

const label = (map, key, lang) => {
  const v = map[key];
  return v ? v[lang === 'en' ? 1 : 0] : key || '';
};

export function auditBody({ lang, rows = [], total = 0, filters = {}, actors = [], entities = [] }) {
  const ar = lang !== 'en';
  const field = (name, value, labelText, type = 'text') => `<label class="field">${esc(labelText)}
      <input name="${esc(name)}" value="${esc(value || '')}"${type === 'date' ? ' inputmode="numeric" placeholder="DD/MM/YYYY"' : ''}></label>`;
  const select = (name, value, labelText, options) => `<label class="field">${esc(labelText)}
      <select name="${esc(name)}"><option value="">${esc(L(lang, 'الكل', 'All'))}</option>
      ${options.map((o) => `<option value="${esc(o.value)}"${String(value) === String(o.value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) query.set(k, v);

  const filterForm = `<form method="get" action="/audit" class="q-filters">
      <div class="q-grid-3">
        ${field('from', fmtDayFirst(filters.from), L(lang, 'من تاريخ', 'From'), 'date')}
        ${field('to', fmtDayFirst(filters.to), L(lang, 'إلى تاريخ', 'To'), 'date')}
        ${select('entity', filters.entity, L(lang, 'النوع', 'Kind'), entities.map((e) => ({ value: e, label: label(ENTITY_LABEL, e, lang) })))}
        ${select('actor', filters.actor, L(lang, 'من قام به', 'By'), actors.map((a) => ({ value: a.id, label: a.name || a.email })))}
      </div>
      <div class="q-page-actions">
        ${C.button({ type: 'submit', label: L(lang, 'تطبيق الفلاتر', 'Apply filters'), size: 'sm' })}
        ${C.button({ href: '/audit', label: L(lang, 'مسح الفلاتر', 'Clear filters'), kind: 'ghost', size: 'sm' })}
        ${C.button({ href: `/audit.csv${query.toString() ? '?' + query.toString() : ''}`, label: L(lang, 'تنزيل CSV', 'Download CSV'), kind: 'ghost', size: 'sm' })}
      </div>
    </form>`;

  const table = C.table({
    caption: null,
    columns: [
      { label: L(lang, 'الوقت', 'When') },
      { label: L(lang, 'من', 'By') },
      { label: L(lang, 'ما حدث', 'What happened') },
      { label: L(lang, 'التفاصيل', 'Details') },
    ],
    rows: rows.map((r) => [
      `<span class="q-num">${esc(fmtDateTime(r.at, lang))}</span>`,
      esc(r.actor_name || r.actor || ''),
      `${esc(auditLine(r, lang))}${r.entity_id ? ` <span class="q-num muted">#${esc(String(r.entity_id))}</span>` : ''}`,
      `<span class="small muted">${esc((r.details || '').slice(0, 120))}</span>`,
    ]),
  });

  return `${C.pageHeader({
    title: L(lang, 'سجل المراجعة', 'Audit log'),
    subtitle: L(lang, `${total} سجل`, `${total} records`),
  })}
  ${C.card({ body: filterForm })}
  ${C.card({ body: rows.length ? table : C.emptyState({ title: L(lang, 'لا يوجد سجل بهذه الفلاتر', 'No records match these filters'), body: L(lang, 'جرّب مدى تاريخ أوسع أو امسح الفلاتر.', 'Try a wider date range, or clear the filters.') }) })}`;
}
