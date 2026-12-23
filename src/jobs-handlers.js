// What each background job actually does. The work is the product's own function, unchanged: this
// file only decides which one a kind names, so a job and the route that used to run it inline do the
// same thing.
import { registerJob } from './jobs.js';
import { closePeriod } from './ledger.js';
import { isReport, REPORTS, assertWithinLimits, csvText, workbook } from './export.js';
import { submitDocument } from './eta.js';

registerJob('period_close', async ({ db, companyId, payload }) => {
  const period = String((payload && payload.period) || '');
  if (!/^\d{4}-\d{2}$/.test(period)) throw new Error(`period must be YYYY-MM, got "${period}"`);
  const out = await closePeriod(db, companyId, period, (payload && payload.actor) || 'owner');
  return { period, entry_no: out && out.entry ? out.entry.entry_no : null, unsubmitted: out ? out.unsubmitted : null };
});

// ---- export_report: the workbook a report screen offers, built away from the request.
//
// The bytes travel inside the job's own result, base64, so the file survives a restart exactly as
// long as the job does and is covered by the backup the database already takes. The status route
// strips the bytes and leaves the name, the type and a download path, so a poller never pulls a
// megabyte of base64 to learn that the file is ready.
const EXPORT_MAX_BYTES = 6 * 1024 * 1024;
const MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
};

function reportOf(payload) {
  const report = String((payload && payload.report) || '');
  if (!isReport(report)) throw new Error(`unknown report "${report}"`);
  return report;
}

function queryOf(payload) {
  const q = payload && payload.query;
  if (!q || typeof q !== 'object' || Array.isArray(q)) return {};
  const out = {};
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null) out[String(k)] = String(v);
  return out;
}

registerJob('export_report', async ({ db, companyId, payload }) => {
  const report = reportOf(payload);
  const format = String((payload && payload.format) || 'xlsx');
  if (!MIME[format]) throw new Error(`format must be xlsx or csv, got "${format}"`);
  const lang = payload && payload.lang === 'en' ? 'en' : 'ar';
  const model = await REPORTS[report].build(db, companyId, queryOf(payload));
  const sheets = model.sheets(lang);
  assertWithinLimits(sheets, format);
  const bytes = format === 'csv' ? Buffer.from(csvText(sheets), 'utf8') : workbook(sheets);
  if (bytes.length > EXPORT_MAX_BYTES) {
    throw new Error(`the ${format} file is ${bytes.length} bytes and a background export stops at ${EXPORT_MAX_BYTES}. Narrow the period.`);
  }
  const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
  return {
    report,
    format,
    rows: sheets.reduce((n, s) => n + s.rows.length, 0),
    file: {
      filename: `qayd-${report}-${stamp.slice(0, 10)}.${format}`,
      mime_type: MIME[format],
      byte_size: bytes.length,
    },
    data: bytes.toString('base64'),
  };
});

// ---- report_big: a report too heavy to hold a request open. The rows come back as the result, so
// the screen that asked shows exactly what the inline screen would have shown, only later.
registerJob('report_big', async ({ db, companyId, payload }) => {
  const report = reportOf(payload);
  const lang = payload && payload.lang === 'en' ? 'en' : 'ar';
  const model = await REPORTS[report].build(db, companyId, queryOf(payload));
  const sheets = model.sheets(lang);
  const rows = assertWithinLimits(sheets, 'xlsx');
  return {
    report,
    title: lang === 'en' ? REPORTS[report].title[1] : REPORTS[report].title[0],
    subtitle: lang === 'en' ? model.subtitle[1] : model.subtitle[0],
    row_count: rows,
    sheets: sheets.map((s) => ({ name: s.name, columns: s.columns, rows: s.rows })),
  };
});

// ---- eta_submit: the one job that leaves the building. It waits on the authority, so it is the
// job that most needed to stop holding a request open. A missing credential is not a failure: the
// seam reports it as a state, and the job records that state as its result.
registerJob('eta_submit', async ({ db, companyId, payload }) => {
  const raw = payload && payload.document_id;
  const docId = Number(raw);
  if (!Number.isInteger(docId) || docId <= 0) throw new Error(`document_id must be a positive integer, got "${raw}"`);
  const out = await submitDocument(db, companyId, docId);
  return {
    document_id: docId,
    state: out && out.state ? out.state : 'unknown',
    missing: (out && out.missing) || null,
    message: (out && out.message) || null,
  };
});
