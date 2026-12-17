// Bilingual copy helper: Arabic first, English second.
export function L(lang, ar, en) {
  return lang === 'en' ? en : ar;
}

export function dir(lang) {
  return lang === 'en' ? 'ltr' : 'rtl';
}

export function fmtDate(iso, lang) {
  // iso like 2026-12-16 or 2026-12-16T10:00:00Z
  if (!iso) return '';
  const d = String(iso).slice(0, 10).split('-');
  return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : String(iso);
}

// A document is issued at a moment, and a reader in Cairo must see Cairo time. Stored values
// are UTC (ISO with Z, or SQLite's naive UTC); a naive value is read as UTC, never as the
// server's own zone, so the same row prints the same time on the screen and on the paper copy.
export const APP_TZ = 'Africa/Cairo';

export function fmtDateTime(iso, lang, tz = APP_TZ) {
  if (!iso) return '';
  const raw = String(iso).trim();
  if (!/T|\s\d\d:/.test(raw)) return fmtDate(raw, lang); // a plain date has no time to shift
  const hasZone = /(Z|[+-]\d\d:?\d\d)$/.test(raw);
  const asInstant = new Date(hasZone ? raw : raw.replace(' ', 'T') + 'Z');
  if (Number.isNaN(asInstant.getTime())) return fmtDate(raw, lang);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(asInstant).reduce((a, p) => (a[p.type] = p.value, a), {});
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.day}/${parts.month}/${parts.year} ${hour}:${parts.minute}`;
}

export const MONTHS = {
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

// Month names for the trend axis. Arabic has no three-letter month abbreviations: "ينا" is
// the word يناير cut in half, which is how the axis came to read ينا، فبر، مار. So Arabic
// keeps the whole name and the axis shows fewer of them; English keeps the abbreviations it
// actually uses.
export const MONTHS_SHORT = {
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};

export function fmtMonthShort(period, lang) {
  const [, m] = String(period).split('-');
  return (MONTHS_SHORT[lang] || MONTHS_SHORT.ar)[Number(m) - 1] || String(m);
}

export function fmtPeriod(period, lang) {
  const [y, m] = String(period).split('-');
  const name = (MONTHS[lang] || MONTHS.ar)[Number(m) - 1] || m;
  return `${name} ${y}`;
}

export const DOC_TYPE_LABEL = {
  invoice: { ar: 'فاتورة بيع', en: 'Sales invoice' },
  credit_note: { ar: 'إشعار دائن', en: 'Credit note' },
  purchase_invoice: { ar: 'فاتورة شراء', en: 'Purchase invoice' },
};

export const STATUS_LABEL = {
  draft: { ar: 'مسودة', en: 'Draft' },
  issued: { ar: 'صادرة', en: 'Issued' },
  cancelled: { ar: 'ملغاة', en: 'Cancelled' },
};

export const ETA_STATE_LABEL = {
  not_submitted: { ar: 'لم تُرسل', en: 'Not submitted' },
  pending_credentials: { ar: 'بانتظار بيانات الاعتماد', en: 'Waiting for credentials' },
  submitted: { ar: 'مُرسلة', en: 'Submitted' },
  valid: { ar: 'مقبولة', en: 'Valid' },
  invalid: { ar: 'مرفوضة من المنظومة', en: 'Invalid' },
  rejected: { ar: 'مرفوضة من المشتري', en: 'Rejected' },
  cancelled: { ar: 'ملغاة', en: 'Cancelled' },
  error: { ar: 'فشل الإرسال', en: 'Submission failed' },
};

export function label(map, key, lang) {
  const item = map[key];
  if (!item) return key;
  return lang === 'en' ? item.en : item.ar;
}
