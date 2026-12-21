// Bilingual copy helper: Arabic first, English second.
// The hint inside an empty day-first date field names the order of the parts and nothing else.
// A real-looking date there reads as a value the page filled in; a future one reads as a default
// the reader never chose. Both are worse than saying "day/month/year".
export function dateHint(lang) {
  return lang === 'en' ? 'DD/MM/YYYY' : 'يوم/شهر/سنة';
}

export function L(lang, ar, en) {
  return lang === 'en' ? en : ar;
}

export function dir(lang) {
  return lang === 'en' ? 'ltr' : 'rtl';
}

// A date or a time is a left-to-right run dropped into an Arabic sentence. The digits are fine,
// but the space between a date and a time, and any slash or colon, are neutral characters: the
// paragraph's direction decides their order, and "05/12/2026 14:30" came out as "14:30 05/12/2026".
// These two invisible marks isolate the run so it reads the same in both directions. They are
// characters, not markup, so the value survives escaping on its way into the page.
const LRI = '\u2066';
const PDI = '\u2069';
// Only for text a person reads. A formatted date also travels into an input value, where an
// invisible mark would be data, so the isolation happens where the value is drawn, not here.
const ltr = (s) => (s ? LRI + s + PDI : s);

// For a value that is drawn as text: a date, a time, a number next to another number. The
// formatters above stay pure because a formatted date also travels into an input value, where an
// invisible mark would be data rather than layout.
export function asRun(value) {
  return ltr(String(value == null ? '' : value));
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
  // A plain date has no time to shift, and must not be pushed into the small hours by a zone.
  if (!/\d\d:\d\d/.test(raw)) return fmtDate(raw, lang);
  // A value can arrive as an ISO instant, as SQLite's naive UTC, or as whatever String(date)
  // says. The last one is what a driver hands back when the column is a timestamp, and reading
  // it with the wrong parser is how "Wed Dec 16 2026 21:41:06 GMT+0000" reached a screen.
  // A bare "2026-12-16 09:00:00" carries no zone and the engine would read it as the server's
  // own time; it is UTC, because that is what the database stores. Anything else is handed to
  // the engine as it is, which is what makes a driver's own String(date) readable at last.
  const naive = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw);
  let when = naive ? new Date(raw.replace(' ', 'T') + 'Z') : new Date(raw);
  if (Number.isNaN(when.getTime())) when = new Date(raw.replace(' ', 'T') + 'Z');
  if (Number.isNaN(when.getTime())) return fmtDate(raw, lang);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(when).reduce((a, p) => (a[p.type] = p.value, a), {});
  const hour = parts.hour === '24' ? '00' : parts.hour;
  // One shape everywhere: the day, the month by name, the year, then the clock in Cairo.
  const month = lang === 'en'
    ? MONTHS_SHORT.en[Number(parts.month) - 1]
    : MONTHS.ar[Number(parts.month) - 1];
  return `${Number(parts.day)} ${month} ${parts.year}${lang === 'en' ? ', ' : '، '}${hour}:${parts.minute}`;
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

// A date is written and read day first: 17/12/2026. The native date input follows the browser's
// locale, so an Egyptian reader was shown 12/17/2026 - a day of 12 and a month of 17. Every date
// field is a text field in the app's own order instead, and the server reads that order. The ISO
// form is still accepted so a stored value or an old link keeps working.
// The day a person means. The server keeps time in UTC; the books are kept in Cairo time, so at
// 01:00 in Cairo a UTC date is still yesterday. Every default date - an invoice's issue date, a
// payment's date, a report's "as of" - is the Cairo day, or a document written after midnight is
// dated a day early and, on the first of a month, lands in the previous period.
export const APP_TIME_ZONE = 'Africa/Cairo';
export function todayIsoCairo(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// The instant to store for a document dated `date` in Cairo, when that date is today. `date` is a
// Cairo calendar day; `new Date().toISOString()` is a UTC instant, and between 00:00 and 02:00 Cairo
// the two disagree about which day it is: at 00:30 on 1 January the UTC instant is 31 December, so
// the document took last year's number, posted into December's period and landed in the wrong VAT
// return. This returns a UTC instant whose Cairo date is exactly `date`, keeping the current Cairo
// time of day. The offset is read from the time zone itself rather than assumed, because Egypt moves
// between +02 and +03.
export function cairoInstant(date, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: APP_TIME_ZONE, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(now).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  const hh = String(parts.hour === '24' ? '00' : parts.hour).padStart(2, '0');
  const wall = `${date}T${hh}:${parts.minute}:${parts.second}`;
  // The Cairo wall clock the same instant shows, read as if it were UTC, is the offset between the
  // two. Subtract it from the wall clock we want and the result is the instant that shows it.
  const shownAsUtc = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${hh}:${parts.minute}:${parts.second}Z`);
  const offsetMs = shownAsUtc - now.getTime();
  if (!Number.isFinite(offsetMs)) return `${date}T09:00:00.000Z`;
  // The value carries its offset rather than being reduced to UTC: every reader in this product takes
  // the first ten characters as the business date, and a UTC instant for 00:30 Cairo is the previous
  // day. With the offset on it, the first ten characters are the Cairo date and `new Date()` still
  // reads the true moment.
  const sign = offsetMs < 0 ? '-' : '+';
  const mins = Math.abs(Math.round(offsetMs / 60000));
  const off = `${sign}${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  return `${wall}${off}`;
}

export function fmtDayFirst(iso) {
  if (!iso) return '';
  const s = String(iso).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
}

// A date that does not exist is not a date. "Day <= 31 and month <= 12" accepts 31 February, and
// that posted an entry dated 2026-02-31 into period 2026-02 while the payload sent to the authority
// carried 2026-03-03, because the Date constructor rolls the day over instead of refusing it. The
// check is the round trip: a real date comes back through UTC as itself.
function isRealDate(y, mo, d) {
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const back = new Date(Date.UTC(year, month - 1, day));
  return back.getUTCFullYear() === year && back.getUTCMonth() + 1 === month && back.getUTCDate() === day;
}

export function parseDayFirst(value, todayIsoValue) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return todayIsoValue || todayIsoCairo();
  let m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    if (!isRealDate(m[1], m[2], m[3])) throw new Error('invalid date: ' + raw);
    return `${m[1]}-${m[2]}-${m[3]}`;
  }
  m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const d = m[1].padStart(2, '0');
    const mo = m[2].padStart(2, '0');
    if (!isRealDate(m[3], mo, d)) throw new Error('invalid date: ' + raw);
    return `${m[3]}-${mo}-${d}`;
  }
  throw new Error('invalid date: ' + raw);
}

// A count in Arabic is not a number and a noun: the noun changes shape with the number. One
// helper, used wherever a screen counts something, so "8 مستند" cannot ship instead of
// "8 مستندات".
export function count(lang, n, forms) {
  const num = Number(n) || 0;
  if (lang === 'en') return `${num.toLocaleString('en-US')} ${num === 1 ? forms.enOne : forms.en}`;
  const abs = Math.abs(num);
  const digits = num.toLocaleString('en-US');
  if (abs === 1) return `${digits} ${forms.one}`;
  if (abs === 2) return `${forms.two}`;
  if (abs >= 3 && abs <= 10) return `${digits} ${forms.few}`;
  return `${digits} ${forms.many}`;
}

export const COUNT = {
  document: { one: 'مستند', two: 'مستندان', few: 'مستندات', many: 'مستندًا', enOne: 'document', en: 'documents' },
  item: { one: 'صنف', two: 'صنفان', few: 'أصناف', many: 'صنفًا', enOne: 'item', en: 'items' },
  entry: { one: 'قيد', two: 'قيدان', few: 'قيود', many: 'قيدًا', enOne: 'entry', en: 'entries' },
  partner: { one: 'طرف', two: 'طرفان', few: 'أطراف', many: 'طرفًا', enOne: 'party', en: 'parties' },
  account: { one: 'حساب', two: 'حسابان', few: 'حسابات', many: 'حسابًا', enOne: 'account', en: 'accounts' },
  branch: { one: 'فرع', two: 'فرعان', few: 'فروع', many: 'فرعًا', enOne: 'branch', en: 'branches' },
  member: { one: 'مستخدم', two: 'مستخدمان', few: 'مستخدمين', many: 'مستخدمًا', enOne: 'user', en: 'users' },
  asset: { one: 'أصل', two: 'أصلان', few: 'أصول', many: 'أصلًا', enOne: 'asset', en: 'assets' },
  request: { one: 'طلب', two: 'طلبان', few: 'طلبات', many: 'طلبًا', enOne: 'request', en: 'requests' },
  line: { one: 'سطر', two: 'سطران', few: 'سطور', many: 'سطرًا', enOne: 'line', en: 'lines' },
};

// A document kind is written by the program, so it is read in the language of the screen.
// Only the record's own data keeps the form it was entered in: a customer's name, a supplier's
// invoice number, a note somebody typed.
export const REF_LABELS = {
  opening: { ar: 'رصيد افتتاحي', en: 'Opening balance' },
  adjustment: { ar: 'تسوية جرد', en: 'Stock adjustment' },
  invoice: { ar: 'فاتورة', en: 'Invoice' },
  purchase_invoice: { ar: 'فاتورة شراء', en: 'Purchase invoice' },
  credit_note: { ar: 'إشعار دائن', en: 'Credit note' },
  payment: { ar: 'دفعة', en: 'Payment' },
  stock_movement: { ar: 'حركة مخزون', en: 'Stock movement' },
  transfer: { ar: 'تحويل بين الفروع', en: 'Branch transfer' },
  payroll: { ar: 'مرتبات', en: 'Payroll' },
  manual: { ar: 'قيد يدوي', en: 'Manual entry' },
  pos: { ar: 'بيع من نقطة البيع', en: 'Point of sale' },
};

export function refLabel(lang, code) {
  const key = String(code == null ? '' : code);
  const l = REF_LABELS[key];
  if (l) return lang === 'en' ? l.en : l.ar;
  // An unknown kind is shown as it is rather than invented: a wrong word is worse than a code.
  return key;
}

// "فاتورة رقم 14" / "Invoice 14": the kind in the screen's language, the number exactly as
// recorded. The number goes before its own mark, not after it: an RTL line that ends in "#14"
// is reordered by the bidi algorithm and reaches the reader as "14#".
export function refText(lang, code, id) {
  const label = refLabel(lang, code);
  if (id == null || id === '') return label;
  return lang === 'en' ? `${label} #${id}` : `${label} رقم ${id}`;
}
