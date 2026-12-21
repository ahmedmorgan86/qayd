// The audit trail as its own screen: every action that changed a row, in the order it happened,
// filtered by the things a person actually asks about - a date range, what kind of thing, who
// did it. The people page keeps its short list of the last forty; this is where the whole story
// lives, and where it can leave the product as a file.
import { esc } from './html.js';
import { L, fmtDateTime, fmtDayFirst, dateHint } from './i18n.js';
import { fmtMoney } from './money.js';
import { auditLine, actorLabel } from './pages-people.js';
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

// The stored details are JSON. A person reading the trail wants the document number, the entry
// number and the amount, not the braces, so the known keys are lifted out in that order.
const DETAIL_KEYS = ['docNo', 'entryNo', 'entry_no', 'code', 'nameAr', 'period', 'total', 'debit', 'reversal_entry', 'closing_entry'];
export function detailLine(details, lang) {
  if (!details) return '';
  let obj = null;
  try { obj = typeof details === 'string' ? JSON.parse(details) : details; } catch { return String(details).slice(0, 80); }
  if (!obj || typeof obj !== 'object') return String(obj);
  const parts = [];
  for (const k of DETAIL_KEYS) {
    const v = obj[k];
    if (v == null || v === '') continue;
    if (k === 'total' || k === 'debit') parts.push(fmtMoney(Number(v)));
    else if (k === 'entryNo' || k === 'entry_no' || k === 'reversal_entry' || k === 'closing_entry') parts.push(L(lang, `قيد ${v}`, `entry ${v}`));
    else parts.push(String(v));
  }
  return parts.slice(0, 3).join(' · ');
}

const label = (map, key, lang) => {
  const v = map[key];
  return v ? v[lang === 'en' ? 1 : 0] : key || '';
};

export function auditBody({ lang, rows = [], total = 0, filters = {}, actors = [], entities = [] }) {
  const ar = lang !== 'en';
  const field = (name, value, labelText, type = 'text') => `<label class="field">${esc(labelText)}
      <input name="${esc(name)}" value="${esc(value || '')}"${type === 'date' ? ' inputmode="numeric" placeholder="${esc(dateHint(lang))}"' : ''}></label>`;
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
      esc(r.actor_name && r.actor_name !== r.actor ? r.actor_name : actorLabel(r.actor, lang)),
      `${esc(auditLine(r, lang))}${r.entity_id ? ` <span class="q-num muted">#${esc(String(r.entity_id))}</span>` : ''}`,
      `<span class="small muted q-num">${esc(detailLine(r.details, lang))}</span>`,
    ]),
  });

  const count = `<p class="small muted" data-audit-count>${esc(L(lang, `${total} سجل`, `${total} records`))}</p>`;
  return `${C.card({ body: filterForm })}
  ${count}
  ${C.card({ body: rows.length ? table : C.emptyState({ title: L(lang, 'لا يوجد سجل بهذه الفلاتر', 'No records match these filters'), body: L(lang, 'جرّب مدى تاريخ أوسع أو امسح الفلاتر.', 'Try a wider date range, or clear the filters.') }) })}`;
}
