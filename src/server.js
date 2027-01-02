// Qayd server: zero dependencies, server-rendered, bilingual.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, setTenant, setActor, setPlatformListing, setSignupWindow, withConnection, assertIsolation, ensureAccountingDefaults, tx, ID_TABLES, databaseUrlFor, detach } from './db.js';
import { THEME_KEYS } from './palette.js';
import { BUILD_COMMIT, BUILD_BRANCH, buildLine } from './build.js';
import { put as putDraft, take as takeDraft, linesOf, entryValuesOf } from './form-draft.js';
import { startTrial, trialDates } from './subscription.js';
import { backupConfig, backupSummary, backupAlert, backupAlertLine, createBackup, restoreBackup, startBackupScheduler, startBackupWatchdog, BackupError } from './backup.js';
import { backupBody } from './pages-backup.js';
import { memoryBody } from './pages-memory.js';
import { jobsBody } from './pages-jobs.js';
import { apiKeysBody } from './pages-api-keys.js';
import * as APIKEYS from './api-keys.js';
import { auditBody } from './pages-audit.js';
import { isReport, REPORTS, assertWithinLimits, csvText, printHtml, workbook, exportBar, ExportLimitError } from './export.js';
import { seedIfEmpty } from './seed.js';
import { mountHandsChartAll, mountHandsChart } from './chart-mount.js';
import { ENTITIES as IMPORT_ENTITIES, template as importTemplate, previewImport, commitImport, exportRows, importFailure } from './import.js';
import { importPanel } from './pages-import.js';
import { writeXlsx } from './xlsx.js';
import { ACCOUNTS } from './accounts.js';
import * as A from './assets.js';
import * as CM from './company-memory.js';
import * as J from './jobs.js';
import './jobs-handlers.js';
import * as BK from './banks.js';
import * as FX from './fx.js';
import * as MF from './manufacturing.js';
import * as PR from './projects.js';
import * as ST from './stocktake.js';
import * as RC from './recurring.js';
import * as FI from './fifo.js';
import { fifoBody } from './pages-fifo.js';
import { stockDrift, driftNote, zeroValueStock } from './stock-drift.js';
import { recurringBody } from './pages-recurring.js';
import { stocktakeBody, countSheetBody } from './pages-stocktake.js';
import { banksBody } from './pages-banks.js';
import { currenciesBody } from './pages-currencies.js';
import { manufacturingBody } from './pages-manufacturing.js';
import { partnerBody, printPartnerStatementPage } from './pages-partners.js';
import * as AG from './aging.js';
import * as CF from './cashflow.js';
import * as GL from './generalledger.js';
import * as ER from './eta-report.js';
import * as VY from './vat-year.js';
import * as VYP from './pages-vat-year.js';
import * as ERP from './pages-eta-report.js';
import * as GLP from './pages-ledger-book.js';
import * as CFP from './pages-cashflow.js';
import * as AGP from './pages-aging.js';
import { projectsBody } from './pages-projects.js';
import * as AP from './approvals.js';
import { bootFailureLines, bootStopLine } from './boot-guard.js';
import { withRetry } from './boot-retry.js';
import * as L from './ledger.js';
import * as P from './purchasing.js';
import * as PP from './pages-purchasing.js';
import { archiveCompany, unarchiveCompany, isArchived, deleteCompany, describeDeleteFailure } from './company.js';
import * as COMPONENTS from './components-demo.js';
import { whatsappBody } from './pages-whatsapp.js';
import { getSession as waGetSession, listMessages as waListMessages, startSession as waStartSession,
  refreshSession as waRefreshSession, closeSession as waCloseSession, providerReady as waProviderReady,
  startWorker as waStartWorker, handleWebhook as waHandleWebhook, waConfig,
  reviveUnreachable as waReviveUnreachable,
  queueMessage as waQueueMessage, processQueue as waProcessQueue, deleteSession as waDeleteSession,
  probeProvider as waProbeProvider,
  WA_STATE_LABEL as waStateLabel } from './whatsapp.js';
import { COMPONENT_CSS, alert as alertBox } from './components.js';
import { HEAD_ICONS } from './ui.js';
import { randomUUID } from 'node:crypto';
import { DomainError } from './ledger.js';
import { etaConfig, etaEnabled, submitDocument, buildDocumentPayload, missingCredentials } from './eta.js';
import { validateInvoicePayload, explainCheck } from './eta-schema.js';
import { cspFor } from './csp.js';
import { todayIsoCairo, cairoInstant, L as t, fmtPeriod, fmtDateTime, fmtDayFirst, parseDayFirst, STATUS_LABEL, ETA_STATE_LABEL } from './i18n.js';
import { linkFieldLabels, fieldForError, attachFieldError, ICON_TILE } from './ui.js';
import { pricingPage } from './pages-pricing.js';
import { REASONS, MIN_PASSWORD, passwordProblem } from './password-rule.js';

const BOOTED_AT = new Date().toISOString();
import { layout, esc, authPage, platformBody, platformNewBody, companyNewBody, refusalPage, refusalBody, signOutPage, money, THEMES, docList, passwordBody } from './ui.js';
import * as C from './pages-core.js';
import { shellPage } from './shell.js';
import * as D from './pages-docs.js';
import { parseAmount, parseQty } from './money.js';
import * as Auth from './auth.js';
import * as N from './notifications.js';
import { PLANS, TRIAL_DAYS, planByCode, defaultPlan } from './plans.js';
import * as Sub from './subscription.js';
import * as Feat from './features.js';
import { landingPage } from './pages-landing.js';
import { inventoryBody, itemsBody, itemsList, itemDetailBody } from './pages-inventory.js';
import { payrollBody } from './pages-payroll.js';
import { posBody, receiptBody } from './pages-pos.js';
import * as Inv from './inventory.js';
import * as Pay from './payroll.js';
import * as Perm from './permissions.js';
import { peoplePage } from './pages-people.js';
import * as Invites from './invites.js';
import { AREAS, ACTIONS } from './permissions.js';

// A refused page names the area the way the app names it, in the reader's language, taken
// from the same list the switches use. Nothing here may throw: a refusal is always a 403
// with a readable page, never a 500 because a label was missing.
function refusalAreaName(lang, area, action) {
  try {
    const ar = lang !== 'en';
    const found = AREAS.find((a) => a[0] === area);
    const name = found ? (ar ? found[1] : found[2]) : '';
    const verbs = ar
      ? { view: 'العرض', create: 'الإضافة', edit: 'التعديل', delete: 'الحذف' }
      : { view: 'viewing', create: 'adding', edit: 'editing', delete: 'deleting' };
    const verb = verbs[action] || '';
    if (!name) return ar ? 'هذه الصفحة' : 'this page';
    return ar ? `${verb} في ${name}` : `${verb} in ${name}`;
  } catch {
    return lang === 'en' ? 'this page' : 'هذه الصفحة';
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_FILE = process.env.QAYD_DB || path.join(__dirname, '..', 'data', 'qayd.db');
try {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
} catch {
  // A read-only filesystem (a serverless function) has no room for the SQLite demo,
  // and does not need one: DATABASE_URL points at a real server.
}
const db = await openDb(DB_FILE);

// How long this process has been trying to boot. The last line before the exit names the step and
// this number, so a start that stopped in the log's gap still leaves a figure behind it.
const BOOT_STARTED_AT = Date.now();

const bootFailure = (err, what) => {
  for (const line of bootFailureLines(err, what)) console.error(line);
  console.error(bootStopLine(what, Date.now() - BOOT_STARTED_AT));
  process.exit(1);
};

// The schema and the numbered migrations run before anything asserts the shape of the database.
// They used to run at the end of this file, after the isolation assert: on 21 Dec the assert asked
// for row level security on a table the migration had not created yet, and the boot refused to
// serve a database that was one statement away from being right.
const SCHEMA_WARNINGS = [];
// Whether schema.pg.sql applied cleanly. A file that failed AND left objects missing is a failed
// start, not a warning: the app would serve 500s from the first request that needs the missing
// object, which is what production did for twenty minutes on 21 Dec.
let SCHEMA_FILE_APPLIED = true;
if (db.driver === 'postgres' && process.env.QAYD_SKIP_BOOT_MIGRATE !== '1') {
  const { prepareSchema } = await import('./schema-prepare.js');
  const schemaUrl = databaseUrlFor(process.env);
  try {
    // A connection that is not open yet is retried inside the step's own budget: on 26 Dec the
    // service stopped twice at 12:32 and 12:33 and was back at 12:34, and a pool that answers
    // "not yet" for a second is the likeliest reading of those two minutes.
    const prepared = await withRetry('applying the schema and the numbered migrations', () => prepareSchema(schemaUrl));
    SCHEMA_WARNINGS.push(...prepared.warnings);
    SCHEMA_FILE_APPLIED = prepared.applied;
  } catch (err) {
    // The runner's message already starts with its own name, and prefixing it again produced
    // "migrations: migrations: 006 ... changed after being applied" in the log.
    const why = String((err && err.message) || err).replace(/^migrations:\s*/, '');
    console.error(`migrations: ${why}`);
    // What this means for the deploy, in the same breath: a boot that stops leaves the previous
    // instance serving, so the site is not down - it is running last night's code. Without this line
    // the log reads exactly like a crash, which is how three deploys tonight looked like build
    // failures rather than a database that is behind.
    console.error('migrations: this process stopped before serving. The previous instance keeps serving; '
      + 'nothing from this deploy is live until the migration runs.');
    process.exit(1);
  }
}


// Demo companies belong to the local demo. A hosted database is a company's real books,
// so the seed runs only when it is asked for by name.
if (db.driver === 'sqlite' || process.env.QAYD_SEED === '1') {
  try {
    await withConnection(db, () => seedIfEmpty(db));
  } catch (err) {
    bootFailure(err, 'seeding the demo companies');
  }
}
// Who runs this installation. The flag was never set by anything, so the person who does could not
// open /platform or press "make a backup now". It is read from the environment here, once, and the
// boot says what it found, so a missing name is visible in the log instead of a 403 nobody explains.
try {
  // Inside a connection, like every other statement the boot makes: on Postgres a query outside one
  // is refused with "the tenant would be undefined", and the boot stops with it. That is how the
  // Frankfurt service went down on 24 Dec the moment the variable was set - /platform and the
  // by-hand backup were then closed to everybody, with nothing in the log to say why.
  const owner = await withRetry('reading the platform owner from the environment',
    () => withConnection(db, () => Auth.syncPlatformOwner(db)));
  if (owner.state === 'flagged') console.log(`platform owner: ${owner.email} now holds the flag (QAYD_PLATFORM_OWNER_EMAIL)`);
  else if (owner.state === 'no_such_user') console.log(`platform owner: QAYD_PLATFORM_OWNER_EMAIL names ${owner.email}, and no account has that address`);
  else if (owner.state === 'unset') console.log('platform owner: QAYD_PLATFORM_OWNER_EMAIL is not set, so no account can open /platform or run a backup by hand');
} catch (err) {
  bootFailure(err, 'reading the platform owner from the environment');
}
// A database in the wrong state has to stop the boot with a sentence that names what is missing,
// not crash inside whichever function happened to query first. On 21 Dec a role that could not
// apply the schema left the tables uncreated, and the process died inside the chart mount with
// 'relation "companies" does not exist' and a stack trace - the deploy looked like a random
// failure instead of a database that had never been migrated.
// The chart of accounts from the HANDS workbook is mounted on every company that exists,
// including the ones created before it was written. It adds accounts and renames them; it
// never moves a code, a posting or a balance, and it runs once per company.
let chart;
try {
  // The same rule as the schema step: a step before the port opens gets a deadline and a sentence,
  // never silence. Mounting the chart touches every company's accounts, so it is the step most
  // likely to wait behind a connection the old instance still holds.
  chart = await withRetry('mounting the chart of accounts', () => withConnection(db, () => mountHandsChartAll(db)));
} catch (err) {
  bootFailure(err, 'mounting the chart of accounts');
}
// The queue is drained on a timer, one company at a time, each through its own session. With no
// provider configured the worker returns without touching anything, so a self-hosted install with
// WhatsApp off carries no background traffic.
// Before the worker takes its first tick, give back the messages that stopped because the provider
// was not answering. A deploy is a new start for the code and for the provider both, and the owner
// should not have to press a button that says "send a test message" to find that out.
try {
  const revived = await withConnection(db, () => waReviveUnreachable(db));
  if (revived) console.log(`whatsapp: ${revived} message(s) back in the queue after the restart`);
} catch (error) {
  console.error('whatsapp: revive after restart failed', error && (error.message || String(error)));
}
const waWorker = waStartWorker(db);
console.log(`whatsapp: worker ${waProviderReady() ? 'running' : 'idle, no provider configured'}`);
console.log(`chart: ${chart.companies} companies, ${chart.applied} mounted now`);
// Refuse to serve with isolation switched off, rather than discover it later.
let isolation;
try {
  isolation = await withRetry('checking that tenant isolation is switched on', () => assertIsolation(db));
} catch (err) {
  bootFailure(err, 'checking that tenant isolation is switched on');
}
if (db.driver === 'postgres') {
  console.log(`isolation: ${isolation.tables} tenant tables forced, role ${isolation.role}`);
}
// A database with no accounts lets every page through: that is the first-run state, and it is the
// right one on a fresh install. It is not the right state for a database that has books in it, so it
// says so on every boot instead of passing quietly.
try {
  if (!(await authConfigured())) {
    console.warn('auth: no accounts in this database, so every page is open until the first sign-up. '
      + 'That is the first-run state; if this database has books in it, someone must sign up now.');
  }
} catch (err) {
  console.warn(`auth: could not tell whether accounts exist (${err && err.message ? err.message : err})`);
}

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

// The parsed form is kept on the request: the refusal path below needs the values a person typed in
// order to hand them back, and by then the stream is long gone.
function readBody(req) {
  if (req.__form) return Promise.resolve(req.__form);
  return parseBody(req).then((body) => { req.__form = body; return body; });
}

function parseBody(req) {
  // On Vercel the platform parses the body before the handler runs and hands it over as
  // req.body; reading the stream there yields nothing. Use it when it is already there.
  const pre = req.body;
  if (pre && typeof pre === 'object' && !Buffer.isBuffer(pre)) {
    return Promise.resolve(pre);
  }
  const preText = Buffer.isBuffer(pre) ? pre.toString('utf8') : (typeof pre === 'string' ? pre : '');
  if (preText) {
    const parsed = new URLSearchParams(preText);
    const out = {};
    for (const key of new Set(parsed.keys())) {
      const all = parsed.getAll(key);
      out[key] = all.length > 1 ? all : all[0];
    }
    return Promise.resolve(out);
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 2e6) req.destroy(); });
    req.on('end', () => {
      const params = new URLSearchParams(raw);
      const out = {};
      for (const key of new Set(params.keys())) {
        const all = params.getAll(key);
        out[key] = all.length > 1 ? all : all[0];
      }
      resolve(out);
    });
  });
}

// ETA posts JSON, not a form. Parsed separately so a callback body is read the way the
// sender wrote it, and a body that is not JSON comes back as null instead of as an empty form.
function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 2e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : null); } catch { resolve(null); }
    });
  });
}

const todayIso = () => todayIsoCairo();
const currentPeriod = () => todayIso().slice(0, 7);

// Headers that cost nothing and close a class of attacks the pages cannot close themselves: no frame
// (so no clickjacking on an owner's buttons), no type sniffing, no referer to other origins, and no
// device permissions the product never asks for.
//
// Every response carries the policy, and an HTML page carries the one built from its own scripts
// (src/csp.js). The default here is the same policy for a response that has no body to inspect: a
// JSON answer, a CSV, a workbook. It is Report-Only everywhere, so it cannot break a screen.
function securityHeaders(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const https = proto === 'https' || Boolean(req.socket && req.socket.encrypted);
  const headers = {
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': cspFor(''),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  };
  // HSTS is hard to take back: a browser that has seen it refuses plain http to this host until it
  // expires. Five minutes was a first value and it protected almost nothing - a browser that saw it
  // once a week had forgotten it in between - so it is a year, with the subdomains, and without
  // preload: preload ships the value inside browsers, and taking it back is not in our hands.
  if (https) headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  return headers;
}

// A small JSON answer for the callback routes, which never render a page.
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function send(res, status, body, headers = {}) {
  // A signed-in page is never kept: after signing out, the back button must not be able to
  // paint a copy of the books out of the browser's cache.
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store, must-revalidate',
    'Pragma': 'no-cache',
    ...headers,
  });
  // Every page leaves through here, so every label is paired with its control exactly once.
  res.end(linkFieldLabels(body));
}

function redirect(res, location, cookies = []) {
  const headers = { Location: location };
  if (cookies.length) headers['Set-Cookie'] = cookies;
  res.writeHead(302, headers);
  res.end();
}

// The filing deadline is a real record, not a banner: written once per person per period
// when it comes inside the last two weeks, on the pages where the person would see it.
async function ensureDeadlines(companyId, userId) {
  if (!companyId || !userId) return;
  const now = new Date();
  const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  await N.syncDeadlines(db, companyId, [userId], period, now);
}

// A date the user typed that is not a date is a form mistake, not a server fault: it becomes the
// same DomainError the rest of the app uses, so it lands under the field instead of on a 500 page.
function dayOrThrow(value) {
  try {
    return parseDayFirst(value);
  } catch {
    throw new DomainError('bad_date', 'التاريخ غير صحيح', 'That date is not valid');
  }
}

// A caught error names the field it belongs to, so the message lands against the control and not
// only in the banner at the top of the form. A handler that catches its own error adds this to
// the redirect it was already writing; a DomainError that reaches the handler-wide catch below
// gets the field from ERROR_FIELD instead.
const errf = (field) => (field ? `&errf=${encodeURIComponent(field)}` : '');

// The one place a form's own page is trusted as a destination. A referer is the browser's to set,
// so it is followed only when it names this host and a path; anything else - an absolute URL on
// another site, a scheme-relative //host, a javascript: URL - falls back to the page the form names.
// Without this, a link to one of our forms with a crafted Referer handed the person to that other
// site the moment the form was refused, which looks exactly like the product doing it.
function backTo(req, fallback) {
  const raw = req.headers.referer || '';
  if (!raw) return fallback;
  try {
    const u = new URL(raw);
    if (u.host !== req.headers.host) return fallback;
    if (!u.pathname.startsWith('/') || u.pathname.startsWith('//')) return fallback;
    return u.pathname + u.search;
  } catch { return fallback; }
}

// Where a refused form sends the user back to. The referer is the usual answer, but it is the
// browser's to withhold, and a form whose error lands on a page that does not hold its fields
// leaves the message with nothing to sit against. Every form names its own page here.
// The pages whose forms can take their values back. A refused form that lands anywhere else has no
// field to put them in, so nothing is stored for it.
const DRAFT_PAGES = new Set(['/invoices/new', '/purchases/new', '/entries/new', '/partners', '/items',
  '/accounts', '/cost-centers', '/inventory', '/payroll', '/people', '/settings']);
// A credit note's form lives on the invoice it is against, so its way back is a numbered path.
const draftable = (back) => {
  const path = String(back || '').split('?')[0];
  return DRAFT_PAGES.has(path) || /^\/(invoices|purchases)\/\d+\/credit$/.test(path);
};

// The values a refused form left behind, read once from the key the redirect carried.
const draftValues = (url) => takeDraft(url.searchParams.get('draft'));
// A refusal answered without throwing has the body in hand; this is the same key, appended.
const withDraft = (back, body) => {
  const key = putDraft(body);
  return key ? `${back}${back.includes('?') ? '&' : '?'}draft=${key}` : back;
};

const documentValues = (url) => {
  const d = draftValues(url);
  return d ? { ...d, lines: linesOf(d) } : null;
};

const FORM_BACK = {
  '/accounts': '/accounts',
  '/entries': '/entries/new',
  '/invoices': '/invoices/new',
  '/purchases': '/purchases/new',
  '/items': '/items',
  '/inventory/branch': '/inventory',
  '/inventory/move': '/inventory',
  '/cost-centers': '/cost-centers',
  '/partners': '/partners',
  '/payroll/employee': '/payroll',
  '/payroll/run': '/payroll',
  '/people/invite': '/people',
  '/people/add': '/people',
  '/people/perm': '/people',
  '/settings/company': '/settings',
  '/settings/eta': '/settings',
};

// Which module a screen belongs to. The five modules a plan can withhold are listed here once, so
// the screen that opens and the write that is refused name the same feature.
const MODULE_OF_PATH = {
  '/shift': 'cash_drawer',
  '/payroll': 'payroll',
  '/inventory': 'stock',
  '/items': 'stock',
  '/cost-centers': 'cost_centres',
  '/reports/cost-centers': 'cost_centres',
};

// Closing a period is a button on a page that belongs to no module of its own, so there is no screen
// to carry the notice: its refusal is the page the button leads to. Named here so the gap is a line
// of code rather than something nobody noticed.
const ACTION_ONLY = new Set(['period_close']);

function moduleOf(path) {
  const p = String(path || '').replace(/\/+$/, '') || '/';
  if (MODULE_OF_PATH[p]) return MODULE_OF_PATH[p];
  for (const key of Object.keys(MODULE_OF_PATH)) {
    if (p.startsWith(key + '/')) return MODULE_OF_PATH[key];
  }
  return null;
}

// A screen inside a module the plan does not include stays readable - what was already recorded is
// the company's own history - and says at the top what it is and how to turn it on. Without this the
// person filled a form and only learned the module was not in the plan when the submit was refused.
function lockedNotice(ctx) {
  const key = moduleOf(ctx && ctx.path);
  if (!key || !ctx.features || !Feat.locked(ctx.features, key)) return '';
  const lang = ctx.lang;
  const ar = lang !== 'en';
  const href = Feat.upgradeHref(ctx.features, key, lang, '') || '/pricing';
  const cta = ar ? 'شوف الباقات' : 'See the plans';
  return `<div role="status" style="display:flex;gap:var(--s2,12px);align-items:center;justify-content:space-between;flex-wrap:wrap;margin:0 0 var(--s3,16px);padding:var(--s2,12px) var(--s3,16px);border:1px solid var(--c-border,#d9e9dc);border-inline-start:4px solid var(--c-brand,#19634d);border-radius:var(--r-in,12px);background:var(--c-surface,#fff)">`
    + `<span style="font-size:var(--t-14,14px)">${esc(Feat.lockedText(ctx.features, key, lang))}</span>`
    + `<a class="btn small" href="${esc(href)}">${esc(cta)}</a></div>`;
}

function page(res, ctx, title, subtitle, body, flash = {}) {
  send(res, 200, layout({
    lang: ctx.lang,
    theme: ctx.theme,
    company: ctx.company,
    companies: ctx.companies,
    active: ctx.path,
    title,
    subtitle,
    // The sentence stays in the banner at the top of the page, and the same sentence is placed
    // against the control it belongs to: on a long form the banner alone makes the user hunt.
    body: lockedNotice(ctx) + attachFieldError(body, flash.errField, flash.err),
    ok: flash.ok,
    err: flash.err,
    info: flash.info,
    platform: ctx.platform,
    headerCompany: ctx.headerCompany,
    me: ctx.me,
    notif: ctx.notif,
    hideTop: ctx.hideTop,
    sub: ctx.sub,
    demo: !!ctx.demo,
  }));
}


// Who acted, for the audit log. The log stores the id and the database turns it into the name the
// person had at that moment (migrations/012), so a rename does not rewrite history. Without a session
// there is no id: 'owner' names the role that acted, which is honest, and no user row is invented for
// it. Every route that writes an audit row goes through this.
const auditActor = (ctx) => (ctx && ctx.me && ctx.me.id ? ctx.me.id : 'owner');

function listLines(body) {
  const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
  const items = arr(body.item_id);
  const desc = arr(body.description);
  const qty = arr(body.qty);
  const price = arr(body.price);
  const disc = arr(body.discount);
  const tax = arr(body.tax_code_id);
  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    const description = String(desc[i] || '').trim();
    if (!description) {
      const enteredPrice = String(price[i] ?? '').trim();
      const started = (enteredPrice && Number(enteredPrice) !== 0)
        || (items[i] && !enteredPrice) || (qty[i] && Number(qty[i]) !== 1)
        || (disc[i] && Number(disc[i]) !== 0);
      if (started) throw new DomainError('line_description', 'أكمل وصف البند قبل الحفظ', 'Enter a description for the incomplete line');
      continue;
    }
    out.push({
      item_id: Number(items[i]) || null,
      description,
      quantity_milli: parseQty(qty[i]),
      unit_price_cents: parseAmount(price[i]),
      discount_cents: parseAmount(disc[i] || 0),
      tax_code_id: Number(tax[i]) || null,
    });
  }
  return out;
}

// The icon set and the manifest are served without a session: the tab icon and the sign-in
// page itself need them, and an icon is not data.
const STATIC_TYPES = {
  '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.js': 'text/javascript; charset=utf-8',
};

// The origin a previewer will fetch the image from. Behind Render the request arrives as http on an
// internal host, so the forwarded headers are what the outside world sees; the environment variable
// wins when it is set, which is how a custom domain can be named without a code change.
function publicOrigin(req) {
  if (process.env.QAYD_PUBLIC_ORIGIN) return String(process.env.QAYD_PUBLIC_ORIGIN).replace(/\/+$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : '';
}

function serveStatic(url, res) {
  if (!url.pathname.startsWith('/static/')) return false;
  const name = url.pathname.slice('/static/'.length);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) { send(res, 404, 'not found'); return true; }
  const file = path.join(__dirname, '..', 'public', 'static', name);
  try {
    const buf = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': STATIC_TYPES[path.extname(name)] || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=604800',
    });
    res.end(buf);
  } catch {
    send(res, 404, 'not found');
  }
  return true;
}

// The manifest is read by the phone's launcher, not by the stylesheet, so its two colours are
// copied from the app's own tokens at boot rather than typed here a second time.
const ICON_PAPER = (await import('./ui.js')).CSS.match(/--icon-paper:(#[0-9a-f]{6})/i)?.[1] || '#f6f5f2';

const MANIFEST = {
  name: 'Qayd — قيد',
  short_name: 'قيد',
  start_url: '/',
  display: 'standalone',
  background_color: ICON_PAPER,
  theme_color: ICON_TILE,
  dir: 'rtl',
  lang: 'ar',
  icons: [
    { src: '/static/qayd-pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/static/qayd-pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/static/qayd-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: '/static/qayd-app-icon-1024.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' },
    { src: '/static/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
  ],
};

function serveFont(url, res) {
  if (!url.pathname.startsWith('/fonts/')) return false;
  const name = url.pathname.slice('/fonts/'.length);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) { send(res, 404, 'not found'); return true; }
  const file = path.join(__dirname, '..', 'public', 'fonts', name);
  try {
    const buf = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': name.endsWith('.woff2') ? 'font/woff2' : 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
    res.end(buf);
  } catch {
    send(res, 404, 'not found');
  }
  return true;
}

const SESSION_COOKIE = 'qayd_session';
const sessionCookie = (token, maxAge) => `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const clearSessionCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

async function readSession(cookies) {
  try {
    return await withConnection(db, () => Auth.resolveSession(db, cookies[SESSION_COOKIE]));
  } catch {
    return null;
  }
}

// The lock is a stored flag, not a count of users: set at the first sign-up, never cleared.
// If the table is missing the app refuses to open rather than serving the books unguarded.
async function authConfigured() {
  if (process.env.QAYD_AUTH === '1') return true;
  try {
    return await withConnection(db, () => Auth.authRequired(db));
  } catch {
    return true;
  }
}

// The same guard, for the doors that are not a password: a burst of sign-ups from one host and a
// run of wrong invitation tokens are both a script trying its luck. The key is the caller, not an
// email, because a sign-up flood changes the email every time.
function callerKey(req) {
  return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.socket.remoteAddress || '');
}

// Sign in, sign up and sign out. They are answered before the session check, and they are
// found by a query marker because a platform rewrite does not always keep the path.
// The page a person sees while the door is waiting. It says the number of minutes, because
// "too many attempts" with no number is the message people retry against.
function lockedPage({ lang, minutes }) {
  const ar = lang !== 'en';
  return `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${ar ? 'قيد · الدخول متوقف مؤقتًا' : 'Qayd · Sign-in paused'}</title>
<style>body{font-family:"Segoe UI",Tahoma,system-ui,sans-serif;background:#f6f7f9;color:#14161a;margin:0;display:grid;place-items:center;min-height:100vh}
.card{background:#fff;border:1px solid #e3e5e9;border-radius:12px;padding:24px;max-width:26rem;margin:16px}
h1{font-size:18px;margin:0 0 8px}p{margin:0 0 16px;line-height:1.6}a{display:inline-flex;min-height:44px;align-items:center;padding:0 16px;border:1px solid #e3e5e9;border-radius:10px;color:inherit;text-decoration:none}</style>
</head><body><div class="card">
<h1>${ar ? 'الدخول متوقف مؤقتًا' : 'Sign-in is paused'}</h1>
<p>${ar
    ? `محاولات كلمة المرور كثُرت على هذا البريد. جرّب تاني بعد ${minutes} دقيقة، أو اطلب من صاحب الشركة إعادة تعيين كلمة المرور.`
    : `Too many password attempts for this address. Try again in ${minutes} minute(s), or ask the company owner to reset the password.`}</p>
<a href="/signin">${ar ? 'رجوع' : 'Back'}</a></div></body></html>`;
}

function signInDestination(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\x00-\x20\x7f]/.test(value)) return '';
  const destination = new URL(value, 'https://internal.invalid');
  if (destination.origin !== 'https://internal.invalid' || destination.pathname.startsWith('//')) return '';
  return destination.pathname + destination.search;
}

import { partnerStatement, signPartnerLink, verifyPartnerLink, checkPartnerLink, partnerLinkTheme, signInvoiceLink, verifyInvoiceLink } from './portal.js';
import { statementPage, portalRefusalPage } from './pages-portal.js';
import { currentShift, openShift, closeShift, shiftTotals, listShifts, ShiftError } from './shift.js';
import { shiftBody } from './pages-shift.js';
import { lockState, recordFailure, clearFailures, listSessions, revokeSession, revokeOtherSessions, describeDevice,
  createPending2fa, resolvePending2fa, spendPending2fa, secondFactorOk, totpState, redeemRecoveryCode,
  beginTotp, confirmTotp, disableTotp, issueRecoveryCodes, recoveryCodesLeft } from './security.js';
import { sessionsBody, twoFactorBody } from './pages-security.js';
import { mailConfig, mailReady, mailMissing, sendMail } from './mail.js';
import { createClaim, listClaims, pendingClaims, decideClaim, BillingError } from './billing.js';
import { billingBody } from './pages-billing.js';
import { canAddMember, canAddCompany, canAddBranch, planOf } from './plan-limits.js';
import { ask } from './assistant.js';
import { assistantBody } from './pages-assistant.js';

async function handleAuth(req, res, url, lang, cookies, theme) {
  // The sign-in page wears the same mode as the app, so a person who works in the dark mode
  // does not get a white flash on the way in, and the lockup is drawn for that surface.
  const themeParam = url.searchParams.get('theme');
  const authTheme = THEMES.includes(themeParam)
    ? themeParam
    : (THEMES.includes(cookies.qayd_theme) ? cookies.qayd_theme : 'console');
  const isSignin = url.pathname === '/signin' || url.searchParams.get('auth') === '1' && url.pathname.endsWith('/signin');
  const isSignup = url.pathname === '/signup';
  const isSignout = url.pathname === '/signout';

  // The pricing page is public: it is how someone who is not a customer yet decides.
  if (req.method === 'GET' && (url.pathname === '/pricing' || url.pathname === '/plans')) {
    send(res, 200, pricingPage({ lang, theme: authTheme }));
    return true;
  }
  // The front door, at its own address as well: it is the page to send someone a link to, and it
  // answers whether or not accounts are switched on.
  if (req.method === 'GET' && url.pathname === '/landing') {
    send(res, 200, landingPage({ lang, theme: authTheme, origin: publicOrigin(req) }));
    return true;
  }
  // The customer portal. The signed link is the permission, so these two routes answer before
  // the session gate, and each returns one partner's data or one document's page - never a way
  // into the books. A link that was edited, kept past its date, or pointed at another partner
  // gets a page that says so instead of a page that shows somebody else's invoices.
  // The provider's webhook. It answers before the session gate because the caller is a server, not
  // a person, and it is guarded by its own secret: a body that names a company is never trusted, the
  // session name is what maps a call back to one.
  if (url.pathname === '/api/whatsapp/webhook' && req.method === 'POST') {
    const hookSecret = process.env.QAYD_WA_HOOK_SECRET || '';
    // The name the provider actually sends. It is the server's header, not ours to rename.
    const given = String(req.headers['x-qayd-hook-secret'] || '');
    if (!hookSecret || given !== hookSecret) { send(res, 403, 'forbidden'); return true; }
    const payload = await readJsonBody(req);
    if (!payload) { send(res, 400, 'bad_json'); return true; }
    const out = await waHandleWebhook(db, payload);
    send(res, out.ok ? 200 : 202, JSON.stringify(out));
    return true;
  }

  const linkSecret = process.env.QAYD_LINK_SECRET || '';
  const portalMatch = url.pathname.match(/^\/p\/(\d+)\/(\d+)\/([^/]+)$/);
  if (portalMatch && req.method === 'GET') {
    const companyId = Number(portalMatch[1]);
    const partnerId = Number(portalMatch[2]);
    const token = portalMatch[3];
    const linkState = checkPartnerLink(companyId, partnerId, token, linkSecret);
    // The link's own theme, unless the viewer has chosen one: their choice wins over the sender's.
    // A customer who set a theme on this browser keeps it; one who has never chosen opens the page
    // the way the company sent it.
    const linked = partnerLinkTheme(companyId, partnerId, token, linkSecret);
    const portalTheme = THEMES.includes(cookies.qayd_theme) ? cookies.qayd_theme
      : (THEMES.includes(linked) ? linked : theme);
    if (linkState !== 'ok') {
      send(res, linkState === 'expired' ? 410 : 403,
        portalRefusalPage({ lang, reason: linkState === 'expired' ? 'expired' : 'invalid', theme: portalTheme }));
      return true;
    }
    // The link is verified above, so the company it names is the tenant this read runs in:
    // companies is row-level secured, and a read with nothing set returns no row at all - which
    // read as an invalid link and answered 404 to a link that was perfectly good.
    const company = await withConnection(db, async () => {
      await setTenant(db, companyId);
      return db.prepare('SELECT name_ar, name_en FROM companies WHERE id = ?').get(companyId);
    });
    const statement = await withConnection(db, () => partnerStatement(db, companyId, partnerId));
    if (!company || !statement) {
      send(res, 404, portalRefusalPage({ lang, reason: 'invalid', theme: portalTheme }));
      return true;
    }
    const expiresAt = Number(String(token).split('.')[0]) * 1000;
    const invoiceLinks = {};
    for (const doc of statement.invoices) {
      invoiceLinks[doc.id] = `/i/${companyId}/${doc.id}/${signInvoiceLink(companyId, doc.id, expiresAt, linkSecret)}`;
    }
    send(res, 200, statementPage({
      lang,
      company: lang === 'en' ? company.name_en || company.name_ar : company.name_ar || company.name_en,
      partner: statement.partner,
      invoices: statement.invoices,
      credits: statement.credits,
      totals: statement.totals,
      invoiceLinks,
      expiresAt,
      theme: portalTheme,
    }));
    return true;
  }
  const invoiceMatch = url.pathname.match(/^\/i\/(\d+)\/(\d+)\/([^/]+)$/);
  if (invoiceMatch && req.method === 'GET') {
    const companyId = Number(invoiceMatch[1]);
    const docId = Number(invoiceMatch[2]);
    if (!verifyInvoiceLink(companyId, docId, invoiceMatch[3], linkSecret)) {
      send(res, 403, portalRefusalPage({ lang, reason: 'invalid' }));
      return true;
    }
    const detail = await withConnection(db, () => L.getDocument(db, companyId, docId));
    const company = await withConnection(db, () => db.prepare('SELECT name_ar, name_en, rin, activity_code, governate, region_city, street, building_number, postal_code, phone FROM companies WHERE id = ?').get(companyId));
    if (!detail || !company) {
      send(res, 404, portalRefusalPage({ lang, reason: 'invalid' }));
      return true;
    }
    send(res, 200, D.printDocumentPage({ lang, detail, company, etaEnabled: await etaEnabled(db, companyId) }));
    return true;
  }

  // An invitation link works without a session: the person has no account yet, which is the
  // whole point. The token names the company, the role and the switches.
  if (url.pathname.startsWith('/invite/')) {
    const token = url.pathname.slice('/invite/'.length);
    // A token that names nothing is the shape of a guess, so it is counted like a wrong password:
    // otherwise the whole space of tokens is free to walk, one 404 at a time.
    const caller = callerKey(req);
    const inviteLock = await lockState(db, caller, new Date(), 'invite');
    if (inviteLock.locked) {
      send(res, 429, lockedPage({ lang, minutes: inviteLock.minutesLeft }));
      return true;
    }
    const invite = await withConnection(db, () => Invites.inviteByToken(db, token));
    if (!invite || invite.used || invite.expired) {
      const failed = await recordFailure(db, caller, new Date(), 'invite');
      if (failed.locked) { send(res, 429, lockedPage({ lang, minutes: failed.minutesLeft })); return true; }
      send(res, invite && invite.used ? 410 : 404, authPage({
        lang, mode: 'signin', theme: authTheme,
        err: invite && invite.used ? 'invite_used' : invite && invite.expired ? 'invite_expired' : 'invite_not_found',
      }));
      return true;
    }
    if (req.method === 'GET') {
      // The invitation names its company, and that is the tenant this read runs in: companies is
      // row-level secured, so a read with nothing set returns no row and the page showed an empty
      // company name to the person deciding whether to accept.
      const company = await withConnection(db, async () => {
        await setTenant(db, Number(invite.company_id));
        return await db.prepare('SELECT name_ar, name_en FROM companies WHERE id = ?').get(invite.company_id);
      });
      send(res, 200, authPage({
        lang, mode: 'invite', theme: authTheme, token, email: invite.email,
        company: company ? (lang === 'en' ? company.name_en : company.name_ar) : '',
        role: (Perm.ROLE_LABEL[invite.role] || [invite.role, invite.role])[lang === 'en' ? 1 : 0],
      }));
      return true;
    }
    const body = await readBody(req);
    try {
      const out = await withConnection(db, () => Invites.acceptInvite(db, token, { password: body.password, name: body.name }));
      const { token: sessionToken, expiresAt } = await withConnection(db, () => Auth.createSession(db, out.user.id));
      const maxAge = Math.max(60, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
      await clearFailures(db, caller, 'invite');
      redirect(res, '/', [sessionCookie(sessionToken, maxAge)]);
    } catch (err) {
      const failed = await recordFailure(db, caller, new Date(), 'invite');
      if (failed.locked) { send(res, 429, lockedPage({ lang, minutes: failed.minutesLeft })); return true; }
      send(res, 400, authPage({ lang, mode: 'invite', theme: authTheme, token, email: invite.email, err: err && err.code ? err.code : 'invite_failed' }));
    }
    return true;
  }

  if (req.method === 'GET' && isSignin) { send(res, 200, authPage({ lang, mode: 'signin', theme: authTheme, next: signInDestination(url.searchParams.get('next')) })); return true; }
  if (req.method === 'GET' && isSignup) {
    const wanted = planByCode(url.searchParams.get('plan')) || defaultPlan();
    send(res, 200, authPage({ lang, mode: 'signup', theme: authTheme, plan: wanted.code }));
    return true;
  }
  // Signing out is a POST, because a GET that ends a session can be fired by a prefetch,
  // a crawler or an <img src>. A GET here changes nothing and shows the button instead.
  if (req.method === 'GET' && isSignout) { send(res, 200, signOutPage({ lang, theme: authTheme })); return true; }

  if (req.method === 'POST' && isSignout) {
    await withConnection(db, () => Auth.revokeSession(db, cookies[SESSION_COOKIE]));
    // Out means out: back to the public site, not to a sign-in page with no way home. The theme
    // and language cookies stay - they are the person's preferences, not their session, and
    // flipping the language on the way out would be a surprise on top of being signed out.
    redirect(res, '/landing', [clearSessionCookie]);
    return true;
  }

  if (req.method === 'POST' && isSignin) {
    const body = await readBody(req);
    const email = String(body.email || '');
    const password = String(body.password || '');
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.socket.remoteAddress || '');
    const userAgent = String(req.headers['user-agent'] || '');
    // The door waits after five wrong passwords in fifteen minutes, and says how long is left
    // rather than pretending the password is wrong again. The record is in the database, so a
    // restart does not hand the attacker a fresh set of tries.
    const lock = await lockState(db, email);
    if (lock.locked) {
      send(res, 429, lockedPage({ lang, minutes: lock.minutesLeft }));
      return true;
    }
    const user = await withConnection(db, () => Auth.findUserByEmail(db, email));
    if (!user || !Auth.verifyPassword(password, user.password_hash)) {
      const failure = await recordFailure(db, email);
      // A failed sign-in is a security event, and it left no trace: the counter in login_attempts is
      // deleted when its window passes, so an attack showed up only as a lock and then as nothing.
      // One line per attempt, with the id when the address belongs to somebody, so the log answers
      // "who tried, from where, and did it lock" after the fact.
      console.error(`signin: failed email=${email.slice(0, 120)} user=${user ? user.id : 'unknown'} `
        + `ip=${ip.slice(0, 60)} locked=${failure.locked ? 'yes' : 'no'} agent=${userAgent.slice(0, 120)}`);
      if (failure.locked) {
        send(res, 429, lockedPage({ lang, minutes: failure.minutesLeft }));
        return true;
      }
      send(res, 401, authPage({ lang, mode: 'signin', theme: authTheme, err: 'bad_credentials', email, next: signInDestination(body.next) }));
      return true;
    }
    await clearFailures(db, email);
    // The operator's flag is read at boot, and the account it names may not exist yet at that moment
    // (a fresh install: the person signs up after the deploy). So the address is checked again when a
    // password is accepted, which is one indexed lookup per successful sign-in and never per request.
    if (process.env.QAYD_PLATFORM_OWNER_EMAIL && String(user.email).toLowerCase() === String(process.env.QAYD_PLATFORM_OWNER_EMAIL).trim().toLowerCase()) {
      try { await withConnection(db, () => Auth.syncPlatformOwner(db)); } catch { /* the boot logs it; a sign-in must not fail over it */ }
    }
    // A person with a second factor does not get a session from a password alone: the password
    // opens the door to the code screen, and the code opens the session.
    const tf = await withConnection(db, () => totpState(db, user.id));
    if (tf.enabled) {
      const pending = await withConnection(db, () => createPending2fa(db, user.id, { ip, userAgent }));
      send(res, 200, authPage({ lang, mode: 'code', theme: authTheme, token: pending.token, next: signInDestination(body.next) }));
      return true;
    }
    const { token, expiresAt } = await withConnection(db, () => Auth.createSession(db, user.id, { ip, userAgent }));
    const maxAge = Math.max(60, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
    redirect(res, signInDestination(body.next) || '/', [sessionCookie(token, maxAge)]);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/signin/code') {
    const body = await readBody(req);
    const pending = await withConnection(db, () => resolvePending2fa(db, String(body.pending || '')));
    if (!pending) {
      send(res, 401, authPage({ lang, mode: 'signin', theme: authTheme, err: 'code_expired' }));
      return true;
    }
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.socket.remoteAddress || '');
    const userAgent = String(req.headers['user-agent'] || '');
    const code = String(body.code || '').trim();
    // A six-digit code, or one of the recovery codes. Both are single use in effect: the code moves
    // with the clock, and a recovery code is marked used the moment it works.
    const okCode = await withConnection(db, () => secondFactorOk(db, pending.user_id, code));
    const okRecovery = okCode ? false : await withConnection(db, () => redeemRecoveryCode(db, pending.user_id, code));
    if (!okCode && !okRecovery) {
      send(res, 401, authPage({ lang, mode: 'code', theme: authTheme, token: String(body.pending || ''), err: 'code_wrong', next: signInDestination(body.next) }));
      return true;
    }
    await withConnection(db, () => spendPending2fa(db, String(body.pending || '')));
    const { token, expiresAt } = await withConnection(db, () => Auth.createSession(db, pending.user_id, { ip, userAgent }));
    const maxAge = Math.max(60, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
    redirect(res, signInDestination(body.next) || '/', [sessionCookie(token, maxAge)]);
    return true;
  }

  if (req.method === 'POST' && isSignup) {
    // Accounts are free to create and expensive to clean up, so the same five-tries guard that
    // watches a password watches a flood of sign-ups from one host.
    const signupCaller = callerKey(req);
    const signupLock = await lockState(db, signupCaller, new Date(), 'signup');
    if (signupLock.locked) {
      send(res, 429, lockedPage({ lang, minutes: signupLock.minutesLeft }));
      return true;
    }
    const body = await readBody(req);
    const email = String(body.email || '');
    const password = String(body.password || '');
    const name = String(body.name || '');
    const companyName = String(body.company || '').trim();
    // A company name is a label on every page and every printed document, so it has a ceiling like
    // every other typed field: 120 characters, refused with the limit named.
    if (companyName.length > 120) {
      send(res, 422, authPage({ lang, mode: 'signup', theme: authTheme, err: 'company_name', email, name, plan: String(body.plan || '') }));
      return true;
    }
    if (!companyName) {
      const failed = await recordFailure(db, signupCaller, new Date(), 'signup');
      if (failed.locked) { send(res, 429, lockedPage({ lang, minutes: failed.minutesLeft })); return true; }
      send(res, 400, authPage({ lang, mode: 'signup', theme: authTheme, err: 'company_name', email, name, plan: String(body.plan || '') }));
      return true;
    }
    let created;
    try {
      created = await tx(db, async () => {
        const user = await Auth.createUser(db, { email, password, name });
        // The one INSERT into companies that has no company yet: the row being made. Named, not
        // allowed by an empty setting, and closed again as soon as the id exists.
        await setSignupWindow(db);
        const res2 = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                                       VALUES (?, ?, ?, ?, ?)`)
          .run(companyName, companyName, '', '6201', new Date().toISOString());
        await setSignupWindow(db, false);
        const companyId = Number(res2.lastInsertRowid);
        await ensureAccountingDefaults(db, companyId);
        await Inv.ensureInventory(db, companyId);
        // A company made now gets the workbook's chart now: waiting for the next restart would
        // leave the new books on the old 25 accounts.
        await mountHandsChart(db, companyId);
        // The stored dates are available for subscription management. Signup collects no payment.
        const chosen = planByCode(String(body.plan || '')) || defaultPlan();
        await L.setSetting(db, companyId, 'plan', chosen.code);
        // Both dates in one row: the trial is a period, and a screen that can only say when it ends
        // cannot answer "when did this company start". The length is TRIAL_DAYS, inside startTrial.
        const trial = await startTrial(db, companyId);
        await Auth.addMember(db, { userId: user.id, companyId, role: 'owner' });
        // The lock goes on with the first account and stays on.
        await Auth.lockAuth(db);
        return user;
      });
    } catch (err) {
      // A signup whose answer was lost in transit is retried by the browser. The retry finds
      // the account it already made, so the same email and password that just created it are
      // the proof that it is theirs: sign them in instead of telling them the email is taken.
      if (err.message === 'email_taken') {
        const existing = await withConnection(db, () => Auth.findUserByEmail(db, email));
        if (existing && Auth.verifyPassword(password, existing.password_hash)) {
          const { token, expiresAt } = await withConnection(db, () => Auth.createSession(db, existing.id));
          const age = Math.max(60, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
          redirect(res, '/', [sessionCookie(token, age)]);
          return true;
        }
      }
      // A refusal we did not anticipate says so. Blaming the email address for a failure it
      // did not cause sends the person to fix the wrong field.
      const known = ['email_taken', 'password_rule', 'email_invalid'].includes(err.message) ? err.message : 'unexpected';
      const failed = await recordFailure(db, signupCaller, new Date(), 'signup');
      if (failed.locked) { send(res, 429, lockedPage({ lang, minutes: failed.minutesLeft })); return true; }
      send(res, known === 'unexpected' ? 500 : 400, authPage({
        lang, mode: 'signup', theme: authTheme, err: known, email, name, company: companyName, plan: String(body.plan || ''),
      }));
      return true;
    }
    await clearFailures(db, signupCaller, 'signup');
    const { token, expiresAt } = await withConnection(db, () => Auth.createSession(db, created.id));
    const maxAge = Math.max(60, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
    redirect(res, '/', [sessionCookie(token, maxAge)]);
    return true;
  }

  return false;
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  // The platform rewrite carries the original path in __path, because a rewrite does not
  // always leave req.url alone. Setting it back here means every route below matches the
  // path the person actually asked for, on a server and on Vercel alike.
  const carried = url.searchParams.get('__path');
  if (carried && carried !== url.pathname) {
    const clean = carried.split('?')[0];
    if (clean.startsWith('/')) url.pathname = clean;
  }
  const cookies = parseCookies(req.headers.cookie);
  const langParam = url.searchParams.get('lang');
  const lang = langParam === 'en' || langParam === 'ar'
    ? langParam
    : (cookies.qayd_lang === 'en' ? 'en' : 'ar');
  // The product ships one design in two modes: console-light (light, the default) and console
  // (night). The earlier names still resolve so an old cookie does not break, but a first visit
  // gets the light theme, which is the one every design review has been done against. This used
  // to fall back to console, so a visitor with no cookie saw the night palette while the person
  // reviewing saw light: the same page looked like two different generations.
  const ALL = ['clean', 'glassy', 'neutral', 'dark', 'editorial', 'words', 'ledger', 'console', 'console-light', ...THEME_KEYS];
  const themeParam = url.searchParams.get('theme');
  const theme = ALL.includes(themeParam)
    ? themeParam
    : (ALL.includes(cookies.qayd_theme) ? cookies.qayd_theme : 'console-light');
  // The theme is decided here, before any route runs: the customer portal and the public pages are
  // answered before the line that used to compute it, and a page that reads it late reads a name
  // that is not defined yet.
  // Fonts and static files are served without a session: the sign-in page is set in them,
  // and a font file is not data.
  if (serveFont(url, res)) return;
  if (serveStatic(url, res)) return;
  // Browsers ask for /favicon.ico by themselves, whatever a page declares, and a text or
  // JSON answer has no <head> to declare anything. The file is the same icon set.
  // Which build is serving. Render sets the commit on every deploy, so a plain GET answers
  // "is what I pushed the thing people are using" without opening a dashboard.
  // What a browser sends when the Report-Only policy above is violated. It is a report, not a page:
  // it is logged so the policy can be tightened on evidence, and answered 204 so the browser stops
  // retrying. Nothing is stored per visitor.
  if (url.pathname === '/csp-report' && req.method === 'POST') {
    const report = await readJsonBody(req);
    const body = (report && (report['csp-report'] || report)) || {};
    const line = String(body['violated-directive'] || body.effectiveDirective || 'unknown');
    const where = String(body['document-uri'] || body.documentURL || '').slice(0, 200);
    console.error(`csp: ${line} at ${where}`);
    send(res, 204, '');
    return;
  }
  // A health answer a monitor can trust: the process is up and the schema it needs is there. A
  // database missing an object is a 500 here and nowhere else, with the names in the body.
  if (url.pathname === '/api/health') {
    // A red answer has to say which kind of red it is. This process is answering the request, so it
    // is serving: everything listed is work to do, not an outage. A monitor can tell the two apart
    // from `blocking` without reading the message text, and `reasons` says what to fix.
    await refreshDrift();
    const reasons = { migrations: [], columns_missing: [], columns_extra: COLUMN_EXTRA.slice(),
      id_tables_mismatch: [], missing_objects: [], views_stale: [], grants: [], other: [] };
    for (const line of SCHEMA_DRIFT) {
      const [tag, ...rest] = String(line).split(':');
      const text = rest.join(':').trim();
      if (tag === 'migrations') reasons.migrations.push(text);
      else if (tag === 'columns') reasons.columns_missing.push(text);
      else if (tag === 'id_tables') reasons.id_tables_mismatch.push(text);
      else if (tag === 'missing_object') reasons.missing_objects.push(text);
      else if (tag === 'views') reasons.views_stale.push(text);
      else if (tag === 'grants') reasons.grants.push(text);
      else reasons.other.push(String(line));
    }
    // A database with no payment guard table refuses every collection (fail closed, decided 23 Dec:
    // docs/decisions/payments-fail-closed.md). The refusal is loud at the till, and this line makes
    // it visible to a monitor before somebody phones to ask why the money stopped going in.
    if (L.paymentTokenMissing() && !reasons.other.some((l) => /fail closed/.test(l))) {
      reasons.other.push('payments: fail closed - this database has no payment_tokens table, so collections are refused');
    }
    // Not every drift line is the same size of problem, and saying they are cost production two red
    // windows on 22 Dec: a table the database has and the schema file has not learned yet stopped
    // the answer for work that was never in danger (src/schema-drift-class.js).
    const driftClass = (await import('./schema-drift-class.js')).classifyDrift(SCHEMA_DRIFT);
    // A copy that failed, or one older than a day and a half, is found out only when somebody needs
    // it - which is the worst possible moment. It is not schema drift and it does not stop the
    // product, so it is a warning and a block of its own, never a red answer: `backup.problem` is
    // what a monitor reads, and the same number is on the screen.
    const backup = await backupAlert(db).catch(() => null);
    const backupLine = backupAlertLine(backup);
    // A green answer means the books can be recovered. A copy that is only on the container's own
    // filesystem is not a copy - the next deploy replaces it - so the answer stays red until the
    // newest copy is on the durable target with a matching hash. An installation with no backup key
    // configured is not red for that reason: nobody asked for copies there.
    const backupDurable = !(backup && backup.checked && backup.expected && backup.durable !== true);
    const body = JSON.stringify({
      ok: SCHEMA_DRIFT.length === 0 && backupDurable,
      serving: true,
      // `drift_level` is the honest name for what this measures: how much work is left, not whether
      // the product is stopped. `impact` says what it costs a person. `blocking` stays for the
      // monitors already reading it, and is the same value as drift_level until they move: it goes on
      // 29 Dec 2026, a week after it was measured to be misleading.
      drift_level: driftClass.drift_level,
      impact: driftClass.impact,
      blocking: driftClass.drift_level,
      warnings: backupLine ? [...driftClass.soft, backupLine] : driftClass.soft,
      backup,
      reasons: { ...reasons, function_body_stale: FUNCTION_STALE.slice(), unverified: DRIFT_UNCHECKED.slice(), append_only_update_grants: APPEND_ONLY_OPEN.slice() },
      unverified: DRIFT_UNCHECKED.slice(),
      commit: process.env.RENDER_GIT_COMMIT || process.env.QAYD_COMMIT || 'dev',
      // Zero here on Postgres means the view check did not run, which is a failure above, not a
      // pass: SQLite has no views and answers zero honestly.
      views_checked: VIEWS_CHECKED,
      checked_at: new Date().toISOString(),
      missing_schema_objects: SCHEMA_DRIFT,
      // The free instance has a hard memory ceiling and no metrics page, so the process reports its
      // own footprint here: a monitor can watch it without a paid dashboard.
      memory_mb: Math.round(process.memoryUsage().rss / 1048576),
      uptime_s: Math.round(process.uptime()),
    });
    res.writeHead(SCHEMA_DRIFT.length ? 500 : 200, { 'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
    // The answer above is on its way before any mail is attempted, so a slow mail server can never
    // slow a health check and a failed send can never turn a green answer red. The alert itself is
    // the point: until now this number was computed here and read by nobody.
    const alertPayload = JSON.parse(body);
    // Detached: an alert that outlives this response must not write on this request's connection.
    detach(() => import('./alerts.js').then(({ maybeAlert }) => maybeAlert(db, alertPayload)).catch(() => {}));
    return;
  }
  if (url.pathname === '/api/version') {
    const body = JSON.stringify({
      commit: BUILD_COMMIT,
      branch: BUILD_BRANCH,
      started_at: BOOTED_AT,
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body) });
    res.end(body);
    return;
  }
  // An accounting book has no business in a search index. Only the two pages a stranger may
  // legitimately reach are open; everything behind a sign-in stays out.
  if (url.pathname === '/robots.txt') {
    const body = 'User-agent: *\nAllow: /pricing$\nAllow: /signin$\nDisallow: /\n';
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
    return;
  }
  if (url.pathname === '/favicon.ico') {
    try {
      const buf = fs.readFileSync(path.join(__dirname, '..', 'public', 'static', 'favicon.ico'));
      res.writeHead(200, { 'Content-Type': 'image/x-icon', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=604800' });
      res.end(buf);
    } catch {
      send(res, 404, 'not found');
    }
    return;
  }
  if (url.pathname === '/manifest.webmanifest') {
    const body = JSON.stringify(MANIFEST, null, 2);
    res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
    return;
  }

  // ETA's callbacks are served without a session. The authority has no session with us, so the
  // token in the path is what names the company; a wrong or missing token is a 404 and
  // never another company's data.
  const cb = url.pathname.match(/^\/eta\/callback\/([A-Za-z0-9]+)\/(ping|notifications)$/);
  if (cb) {
    const cbCompany = await L.companyByCallbackToken(db, cb[1]);
    if (!cbCompany) { sendJson(res, 404, { error: 'unknown_callback_token' }); return; }
    if (cb[2] === 'ping') {
      // ETA pings this during registration to prove the endpoint is reachable.
      sendJson(res, 200, { status: 'ok' });
      return;
    }
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'post_required' }); return; }
    const body = await readJsonBody(req);
    const items = Array.isArray(body) ? body : (body && Array.isArray(body.notifications) ? body.notifications : (body ? [body] : []));
    const stored = [];
    for (const n of items) {
      const correlationId = String(n.correlationId || n.correlation_id || n.uuid || '') || null;
      if (!correlationId) continue;
      const kind = String(n.type || n.status || n.kind || 'notification').toLowerCase();
      const documentUuid = n.documentUuid || n.document_uuid || (n.document && n.document.uuid) || null;
      const r = await L.recordEtaNotification(db, cbCompany, { kind, correlationId, documentUuid, payload: n });
      stored.push({ correlationId, stored: r.stored });
    }
    sendJson(res, 200, { received: stored.length, stored });
    return;
  }

  // ---- language and company switching
  if (url.pathname === '/lang/ar' || url.pathname === '/lang/en') {
    const langWanted = url.pathname.endsWith('en') ? 'en' : 'ar';
    // Where to come back to. A page says so explicitly with ?next=; the referer is the fallback;
    // and the last resort is the public site, never '/', because '/' is the dashboard and a
    // visitor who is not signed in was being sent to the sign-in screen in the new language -
    // which is what "English on the landing opened sign-in" was.
    const asked = url.searchParams.get('next') || '';
    const referer = req.headers.referer || '';
    let back = '';
    if (asked.startsWith('/') && !asked.startsWith('//')) back = asked;
    else if (referer) {
      try {
        const u = new URL(referer);
        if (u.host === req.headers.host && u.pathname !== '/') back = u.pathname + u.search;
      } catch { /* a malformed referer is not a destination */ }
    }
    // Someone already inside the application carries its cookies, so the root is where they
    // belong; a visitor who has only ever seen the public site goes back to the public site.
    const inside = Boolean(cookies.qayd_theme || cookies.qayd_company);
    redirect(res, back || (inside ? '/' : '/landing'), [`qayd_lang=${langWanted}; Path=/; Max-Age=31536000; SameSite=Lax`]);
    return;
  }
  // ---- accounts and sessions
  if (await handleAuth(req, res, url, lang, cookies, theme)) return;
  const session = await readSession(cookies);
  // A scoped API key is the other way in: no session, no cookie, one company named by the key itself.
  // It is resolved here, before the door, because a machine never signs in and a 401 would be the
  // wrong answer to a request that carries its own credential.
  const apiKey = await APIKEYS.fromRequest(db, req);
  // A request that presents a key is a machine, and a machine gets an answer it can read. A key that
  // is wrong or revoked is 401 JSON, never the sign-in page: a client following a redirect to an HTML
  // form learns nothing, and the reason it failed is the one thing it needs.
  if (APIKEYS.secretFrom(req) && !apiKey) {
    sendJson(res, 401, { error: 'invalid_key', detail: 'the key is unknown, revoked, or not a Qayd key' });
    return;
  }
  const authRequired = (await authConfigured()) || process.env.QAYD_AUTH === '1';
  if (authRequired && !session && !apiKey) {
    // A stranger at the front door gets the front door, not a sign-in form: the public page says
    // what Qayd is and what it costs, and offers both ways in. Every other screen still sends an
    // unauthenticated visitor to sign in.
    if (url.pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      const pubTheme = THEMES.includes(cookies.qayd_theme) ? cookies.qayd_theme : 'console';
      send(res, 200, landingPage({ lang, theme: pubTheme, origin: publicOrigin(req) }));
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') { redirect(res, '/signin?next=' + encodeURIComponent(url.pathname + url.search)); return; }
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'session_required' }));
    return;
  }

  // With accounts in place the companies a request can see are the person's memberships,
  // and the company it acts on is one of them. A value the browser sends can only select
  // among memberships; it can never reach a company the person does not belong to.
  let companies;
  let companyId;
  let role = null;
  const platformOwner = !apiKey && Auth.isPlatformOwner(session);
  if (apiKey) {
    // A key names one company and nothing else. There is no company switcher here and no cookie to
    // argue with it: the company is the key's own, and a company that is gone is a refusal.
    // The company is read inside its own tenant: `companies` is row-level secured, so a read with
    // nothing set returns no row at all, and a key that names its company would have looked like a
    // key pointing at a company that is gone - a 500 saying "no company seeded". The key's own row
    // is what names the company, so this is the tenant the request will run in anyway.
    const one = await withConnection(db, async () => {
      await setTenant(db, apiKey.companyId);
      return L.getCompany(db, apiKey.companyId).catch(() => null);
    });
    companies = one ? [{ id: Number(one.id), name_ar: one.name_ar, name_en: one.name_en, rin: one.rin }] : [];
    companyId = one ? Number(one.id) : null;
    role = 'machine';
  } else if (session) {
    // The platform owner stands above the companies, so the set of companies a request can
    // reach is every company on the installation. Everyone else reaches only their own
    // memberships. Both branches end in the same place: one company id, checked below.
    companies = platformOwner
      ? (await withConnection(db, async () => { await setPlatformListing(db); return L.listCompanies(db); })).map((c) => ({
        id: Number(c.id), name_ar: c.name_ar, name_en: c.name_en, rin: c.rin,
      }))
      : session.memberships.map((m) => ({
        id: Number(m.company_id), name_ar: m.name_ar, name_en: m.name_en, rin: m.rin,
      }));
    const wanted = Number(url.searchParams.get('company') || cookies.qayd_company);
    companyId = platformOwner
      ? (companies.some((c) => c.id === wanted) ? wanted : (companies[0] && companies[0].id))
      : Auth.pickCompany(session, wanted);
    role = Auth.roleIn(session, companyId) || (platformOwner ? 'owner' : null);
    // A person whose last company is gone - deleted by the operator, or closed for any reason -
    // has nothing to open. Without this the next page threw "no company seeded" as a 500, which
    // tells them nothing and leaves the session alive. The sentence does not say why the company
    // went: an operator's decision and any other reason read the same from here.
    if (!platformOwner && companies.length === 0) {
      await withConnection(db, () => Auth.revokeAllSessions(db, session.user.id)).catch(() => {});
      send(res, 200, signOutPage({
        lang, theme,
        notice: {
        title: t(lang, 'مفيش شركة على حسابك', 'There is no company on your account'),
        body: t(lang,
          'الشركة اللي كان حسابك مربوط بيها مش متاحة دلوقتي، فمفيش دفاتر تفتحها. الحساب خرج من الأجهزة، ولو الشركة رجعت هتقدر تدخل تاني.',
          'The company your account belonged to is not available now, so there are no books to open. The account is signed out on every device, and you can sign in again if it comes back.'),
        },
      }), { 'Set-Cookie': sessionCookie('', 0) });
      return;
    }
  } else {
    companies = await withConnection(db, async () => { await setPlatformListing(db); return L.listCompanies(db); });
    companyId = Number(url.searchParams.get('company') || cookies.qayd_company) || (companies[0] && companies[0].id);
    // An installation that has just been set up has no company yet, and companies[0] on an empty
    // array is a TypeError: every page answered 500 to the first person who opened the product.
    if (companies.length && !companies.some((c) => c.id === companyId)) companyId = companies[0].id;
  }
  // A company that has been archived stays reachable: its books are readable and exportable, and
  // the way back to it is the switcher. So it is marked there instead of being removed, and every
  // write to it is refused further down.
  if (session && companies.length) {
    const archivedIds = new Set((await withConnection(db, async () => {
      // The platform owner reads every company; everybody else reads the ones they belong to, and
      // the policy names a person as well as a company. Without the grant this read answered
      // nothing for a signed-in member, so an archived company was never marked in their switcher.
      if (platformOwner) await setPlatformListing(db);
      else await setActor(db, session.user.id);
      return db.prepare('SELECT id FROM companies WHERE archived_at IS NOT NULL').all();
    }))
      .map((r) => Number(r.id)));
    companies = companies.map((c) => ({ ...c, archived: archivedIds.has(Number(c.id)) }));
  }

  if (!companies.length) {
    // Nothing to open yet, and nothing is broken: the first company is the way in. A 500 here read
    // as a fault in the product on the one screen where there is nobody to ask.
    redirect(res, '/signup');
    return;
  }

  // The machine's gate. A key has no role, no membership and no switches, so what it may do is
  // exactly what the owner wrote on it. The same function decides, which is the point: a path a
  // person's switches would refuse is refused here by the same rule, and the money, plan and
  // operator paths are closed before a scope is even read.
  if (apiKey) {
    if (APIKEYS.neverAllowed(url.pathname)) {
      sendJson(res, 403, { error: 'scope_denied', detail: 'this path is closed to API keys' });
      return;
    }
    const verdict = Perm.check(APIKEYS.permsFor(apiKey.scopes), url.pathname, req.method);
    if (!verdict.allowed) {
      sendJson(res, 403, { error: 'scope_denied', area: verdict.area, action: verdict.action });
      return;
    }
  }

  // Permissions, decided here before any route runs, so a switch the owner turned off is
  // refused whether it was clicked in the browser or called straight at the API. The owner
  // always passes: a company cannot lock itself out of its own books.
  //
  // A request that carries a key is decided by the key alone, even when the browser also sent a
  // session cookie: the machine asked with its own credential, and answering with the person's
  // permissions would let a tab that happens to be signed in as the owner widen what the key can do.
  if (session && !apiKey) {
    // Closing a period stays with the owner. Everything else is decided by the switches, so
    // a refusal shows the app's own page instead of a bare "forbidden".
    // The company's WhatsApp connection is the owner's: it is the company's phone, and a wrong
    // link sends the company's invoices from the wrong number.
    const OWNER_ONLY = ['/periods/close', '/periods/reopen', '/settings/backup', '/settings/memory',
      '/settings/whatsapp/start', '/settings/whatsapp/refresh', '/settings/whatsapp/close'];
    const writing = req.method !== 'GET' && req.method !== 'HEAD';
    // An account whose subscription ended keeps every book readable and stops taking new work.
    // The operator is exempt, because turning it back on is his job, and signing out is exempt,
    // because a person must always be able to leave.
    const SUB_EXEMPT = ['/signout'];
    if (writing && !platformOwner && companyId && !SUB_EXEMPT.some((p) => url.pathname.startsWith(p))) {
      const sub = await Sub.state(db, companyId);
      if (sub.readOnly) {
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(layout({
          lang, company: null, headerCompany: null, companies, active: url.pathname,
          title: t(lang, 'الحساب للقراءة فقط', 'The account is read only'),
          subtitle: '',
          sub,
          body: `<div class="card"><h2>${esc(t(lang, 'الاشتراك انتهى، والبيانات كلها موجودة', 'The subscription ended, and all the data is here'))}</h2>
            <p class="muted">${esc(t(lang,
              'تقدر تفتح أي شاشة وتطبع وتصدّر. الإضافة والتعديل والترحيل مقفولين لحد ما يتجدد الاشتراك.',
              'You can open any screen, print and export. Adding, editing and posting stay closed until the subscription is renewed.'))}</p>
            <p><a class="btn" href="/">${esc(t(lang, 'رجوع للوحة التحكم', 'Back to the dashboard'))}</a></p></div>`,
          me: session && session.user ? { name: session.user.name || '', email: session.user.email || '' } : null,
          theme, notif: 0,
        }));
        return;
      }
    }
    // Who may write is decided by the switches on the person's own row, one area and one action
    // at a time. It used to be a rank floor as well, and a rank puts a cashier, a storekeeper, an
    // accountant and a manager on the same number: a role added later would have inherited every
    // write in the app by sharing that number. A rank is a label now, not a key.
    // The platform owner is the operator of the installation: a backup is one encrypted dump of
    // every company, not one company's books, and the button that makes it by hand belongs to him.
    // The company role is the wrong question for it - he enters a company from /platform with
    // owner rights, and his own row in that company can be anything or nothing - so the guard asks
    // who he is, not what rank he holds inside the company he happens to be looking at. Measured on
    // the deployed build: pressing that button as the platform owner answered 403.
    if (OWNER_ONLY.some((p) => url.pathname.startsWith(p)) && role !== 'owner' && !platformOwner) {
      send(res, 403, 'forbidden');
      return;
    }
    // The platform owner is the operator of Qayd itself: he enters a company from the platform
    // page with owner rights, which is the whole point of that page, and every action he takes
    // is written to that company's audit log with his own name.
    const mine = await Perm.permsFor(db, session && session.user ? session.user.id : 0, companyId);
    const verdict = platformOwner ? { allowed: true } : Perm.check(mine ? mine.perms : null, url.pathname, req.method);
    if (!verdict.allowed) {
      // Two different people get refused here. One cannot open the screen at all; the other reads it
      // every day and is refused the change. "Ask the owner to open it for you" is true for the first
      // and useless for the second, who is looking at the screen while being told it is closed: the
      // accountant on /currencies could read the rates and was told the page was not theirs.
      const canRead = verdict.action !== 'view'
        && (platformOwner || (mine && Perm.check(mine.perms, url.pathname, 'GET').allowed));
      const why = canRead
        ? t(lang,
          'الشاشة دي متاحة لك للعرض بس، والتعديل فيها لصاحب الشركة.',
          'This screen is open to you to read; changing it belongs to the company owner.')
        : t(lang,
          'صاحب الشركة هو من يمنح الصلاحيات. اطلب منه فتحها لك من صفحة الأشخاص.',
          'The company owner grants permissions. Ask them to turn this on for you from the People screen.');
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(layout({
        lang, company: null, headerCompany: null, companies, active: url.pathname,
        title: t(lang, 'لا صلاحية', 'Not allowed'),
        subtitle: '',
        body: `<div class="card"><h2>${esc(t(lang, 'لا تملك صلاحية لهذا', 'You do not have permission for this'))}</h2>
          <p class="muted">${esc(why)}</p>
          <p class="small muted">${esc(refusalAreaName(lang, verdict.area, verdict.action))}</p></div>`,
        theme, people: false, platform: false,
        me: { name: session.user.name || '', email: session.user.email || '' }, notif: 0,
      }));
      return;
    }
  }
  // Existing workspaces created before onboarding prepared the chart can be used immediately
  // after the owner opens the dashboard. Existing account and tax definitions are kept.
  if (url.pathname === '/' && req.method === 'GET' && session && role === 'owner' && companyId) {
    await setTenant(db, companyId);
    const ready = await db.prepare(`SELECT
      EXISTS (SELECT 1 FROM v_accounts WHERE code = ?) AS sales,
      EXISTS (SELECT 1 FROM v_accounts WHERE code = ?) AS receivables,
      EXISTS (SELECT 1 FROM v_tax_codes WHERE code = 'VAT14') AS standard_vat`).get(ACCOUNTS.sales, ACCOUNTS.ar);
    if (!ready.sales || !ready.receivables || !ready.standard_vat) {
      await tx(db, async () => { await ensureAccountingDefaults(db, companyId); await mountHandsChart(db, companyId); });
    }
  }
  // A date in an Arabic sentence is drawn reversed by the bidi algorithm ("2027-01-15" comes
  // out as "15-01-2027"), and a flash message is plain text, so it carries the marks itself.
  const ltrDate = (v) => `\u200E${fmtDayFirst(v)}\u200E`;
  // A date is typed day first, in the app's own order. Empty is empty: it must not quietly
  // become today, because "activate with no end date" is a free plan.
  const readDate = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try { return parseDayFirst(raw); } catch { return ''; }
  };

// One item at a time, in order, for work that sets shared connection state before it reads. The
// tenant lives on the connection, so two of these reads started together interleave and the last
// tenant set wins for both: a page that maps over companies with Promise.all shows one company's
// settings on every card. Promise.all is right for independent work and wrong for this.
async function sequentially(list, fn) {
  const out = [];
  for (const item of list) out.push(await fn(item));
  return out;
}

  // ---- the platform: one person above every company
  // A backup is one encrypted dump of the whole installation, not a company's own books: the run
  // list, a new run, a restore and the download all belong to the platform owner. A company owner
  // who types the address is refused here, before any route reads a row of it.
  if (url.pathname === '/settings/backup' || url.pathname.startsWith('/settings/backup/')) {
    if (!platformOwner) {
      const me = session && session.user ? { name: session.user.name || '', email: session.user.email || '' } : null;
      send(res, 403, layout({
        lang, theme, company: null, companies, active: '', platform: false,
        title: t(lang, 'هذه الصفحة لمالك المنصّة وحده', 'This page belongs to the platform owner alone'),
        subtitle: null, me, notif: 0,
        body: refusalBody({
          lang,
          title: t(lang, 'هذه الصفحة لمالك المنصّة وحده', 'This page belongs to the platform owner alone'),
          body: t(lang,
            'النسخة الاحتياطية ملف واحد فيه دفاتر كل الشركات، مش دفاتر شركتك وحدها. عشان كده صفحة النسخ والاستعادة لمالك المنصّة وحده.',
            'A backup is one file holding every company\'s books, not just your own. That is why the backup and restore screen belongs to the platform owner alone.'),
          href: '/settings', cta: t(lang, 'العودة إلى الإعدادات', 'Back to settings'),
        }),
      }));
      return;
    }
  }

  // One flag on the user, read in one place, checked at this one door. A company owner is
  // refused whether they type the address, follow a link, or post a form to it.
  if (url.pathname === '/platform' || url.pathname.startsWith('/platform/')) {
    if (!platformOwner) {
      // The refusal wears the app's own shell too: the person is still inside Qayd, and the
      // page says what happened without pretending they left.
      const rctx = {
        lang, theme, company: null, companies, path: url.pathname,
        platform: false, me: session && session.user ? { name: session.user.name || '', email: session.user.email || '' } : null,
        notif: 0,
      };
      send(res, 403, layout({
        lang, theme, company: null, companies, active: '', platform: false,
        title: t(lang, 'هذه الصفحة لمالك المنصّة وحده', 'This page belongs to the platform owner alone'),
        subtitle: null,
        me: rctx.me, notif: 0,
        body: refusalBody({
          lang,
          title: t(lang, 'هذه الصفحة لمالك المنصّة وحده', 'This page belongs to the platform owner alone'),
          body: t(lang,
            'حسابك يدير شركتك وحدها. لا يرى الشركات الأخرى، ولا يفتح هذه الصفحة.',
            'Your account runs your own company. It does not see the other companies, and it does not open this page.'),
          href: '/', cta: t(lang, 'العودة إلى لوحة التحكم', 'Back to the dashboard'),
        }),
      }));
      return;
    }
    // The owner's own diagnostic: what the provider actually answers, for the three questions that
    // decide whether a missing QR is a timing problem or a wrong endpoint. Facts only - the key goes
    // into the header and never into the answer, and nothing here identifies a customer.
    if (url.pathname === '/platform/whatsapp-probe' && req.method === 'GET') {
      const row = await waGetSession(db, companyId);
      const facts = await waProbeProvider(waConfig(), row.session_name);
      send(res, 200, JSON.stringify(facts));
      return;
    }
    if (url.pathname === '/platform/company/delete' && req.method === 'POST') {
      // The platform owner alone, behind the guard above, and only after typing the company's own
      // name: a company created by mistake needs a way out, and a company with books needs a wall.
      const body = await readBody(req);
      const target = Number(body.company_id);
      // A value that is not an id names no company; it is refused before the SELECT, which used to
      // answer 500 on Postgres instead of "that company is not there".
      if (!Auth.isId(target)) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang, 'الشركة مش موجودة.', 'That company is not there.')));
        return;
      }
      const row = await withConnection(db, () => db.prepare('SELECT id, name_ar, name_en FROM companies WHERE id = ?').get(target));
      if (!row) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang, 'الشركة مش موجودة.', 'That company is not there.')));
        return;
      }
      const typed = String(body.confirm_name || '').trim();
      const wanted = String(row.name_ar || row.name_en || '').trim();
      const also = String(row.name_en || row.name_ar || '').trim();
      if (typed !== wanted && typed !== also) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang,
          'الاسم المكتوب مش مطابق لاسم الشركة، فمفيش حاجة اتحذفت.',
          'The name typed does not match the company, so nothing was deleted.')));
        return;
      }
      // The counts are read here rather than taken off the thrown error: a refusal that cannot say
      // what is inside is a refusal the operator cannot act on.
      const inside = await withConnection(db, async () => {
        await setTenant(db, target);
        const e = await db.prepare('SELECT count(*) AS n FROM journal_entries WHERE company_id = ?').get(target);
        const d = await db.prepare('SELECT count(*) AS n FROM documents WHERE company_id = ?').get(target);
        const posted = await db.prepare("SELECT count(*) AS n FROM journal_entries WHERE company_id = ? AND status = 'posted'").get(target);
        const issued = await db.prepare("SELECT count(*) AS n FROM documents WHERE company_id = ? AND status <> 'draft'").get(target);
        return { entries: Number(e.n), documents: Number(d.n), posted: Number(posted.n), issued: Number(issued.n) };
      });
      // A posted entry cannot be deleted by anything, and that is the promise the books rest on.
      // So a company with posted books is archived, never deleted, whatever box is ticked.
      if (inside.posted > 0) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang,
          `الشركة فيها ${inside.posted} قيد مرحّل، والقيد المرحّل مايتحذفش. أرشفها بدل ما تحذفها.`,
          `The company holds ${inside.posted} posted entries, and a posted entry is never deleted. Archive it instead.`)));
        return;
      }
      // Any entry at all, not only a posted one: the database refuses to delete a journal entry or a
      // line, so the delete would stop halfway and the operator would read a driver's sentence. The
      // refusal says what is inside and where the way out is - the company's own settings page.
      if (inside.entries > 0) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang,
          `الشركة فيها ${inside.entries} قيد، وسطور القيود مايتحذفوش. مفيش حذف — صاحب الشركة يقدر يأرشفها من إعداداتها.`,
          `The company holds ${inside.entries} entries, and a journal line is never deleted. Nothing was deleted; the company's owner can archive it from its settings.`)));
        return;
      }
      if (inside.issued > 0) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang,
          `الشركة فيها ${inside.issued} مستند صادر، والمستند الصادر مايتحذفش. مفيش حذف — صاحب الشركة يقدر يأرشفها من إعداداتها.`,
          `The company holds ${inside.issued} issued documents, and an issued document is never deleted. Nothing was deleted; the company's owner can archive it from its settings.`)));
        return;
      }
      const forced = String(body.force || '') === '1';
      if (!forced && (inside.entries > 0 || inside.documents > 0)) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang,
          `الشركة فيها ${inside.documents} مستند و${inside.entries} قيد، فمفيش حذف. لو متأكد، علّم على الخيار اللي بيسمح بالحذف.`,
          `The company holds ${inside.documents} documents and ${inside.entries} entries, so nothing was deleted. Tick the box that allows it if you are sure.`)));
        return;
      }
      try {
        const removed = await withConnection(db, () => deleteCompany(db, target, { force: forced }));
        await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                          VALUES (?, 'companies', ?, 'delete', ?, ?, ?)`)
          .run(target, String(target), String(session.user.id), new Date().toISOString(), JSON.stringify({ rows: removed })));
        // The link back to what was just removed: the trail is the only record of the deletion, and
        // the company is gone from every list the page can read, so it is carried in the URL.
        redirect(res, '/platform?ok=' + encodeURIComponent(t(lang, 'اتحذفت الشركة.', 'The company was deleted.')) + '&deleted=' + target);
      } catch (error) {
        console.error('platform: delete company failed', error && (error.stack || error.message || String(error)));
        const code = error && error.message === 'company_not_empty'
          ? t(lang,
            `الشركة فيها ${error.documents} مستند و${error.entries} قيد، فمفيش حذف. لو متأكد، علّم على الخيار اللي بيسمح بالحذف.`,
            `The company holds ${error.documents} documents and ${error.entries} entries, so nothing was deleted. Tick the box that allows it if you are sure.`)
          : error && (error.message === 'company_has_journal_lines' || error.message === 'company_has_issued_documents'
            || error.message === 'company_has_posted_entries')
            ? t(lang,
              'الشركة فيها قيود أو مستندات صادرة مايتحذفوش. مفيش حذف — أرشفها من إعداداتها.',
              'The company holds entries or issued documents that are never deleted. Nothing was deleted; archive it from its settings.')
          : (() => {
            // A foreign key that still points somewhere is the operator's problem to fix, so the
            // sentence names what is in the way. Anything else keeps the short fallback rather than
            // putting the driver's own words on the screen.
            const related = describeDeleteFailure(error);
            return related
              ? t(lang, related.ar, related.en)
              : t(lang, 'مقدرتش أحذف الشركة.', 'The company could not be deleted.');
          })();
        redirect(res, '/platform?err=' + encodeURIComponent(code));
      }
      return;
    }
    if (url.pathname === '/platform' && req.method === 'GET') {
      const all = await withConnection(db, () => L.listCompanies(db));
      // The platform owner counts members across every company. A membership row is visible to
      // its own person or inside its own company, so this count is the one read that needs to
      // cross tenants: it goes through a SECURITY DEFINER function that returns counts and
      // nothing else, and the route is refused above for anyone who is not the platform owner.
      const counts = await withConnection(db, async () => (db.driver === 'postgres'
        ? await db.prepare('SELECT company_id, n FROM qayd_member_counts()').all()
        : await db.prepare('SELECT company_id, count(*) AS n FROM memberships GROUP BY company_id').all()));
      const byId = new Map(counts.map((r) => [Number(r.company_id), Number(r.n)]));
      // The platform page wears the same shell as the rest of the app: same sidebar, same
      // header, same type ramp. Only what is inside it is different.
      // The header keeps its search field and its bell on this page too, bound to the last
      // company the person opened: a header that loses two controls is not the same header.
      const lastId = Number(cookies.qayd_company) || (all[0] && Number(all[0].id));
      const lastCompany = all.find((c) => Number(c.id) === lastId) || all[0] || null;
      const pctx = {
        lang, theme, company: null, headerCompany: lastCompany, companies: all, path: '/platform',
        platform: platformOwner, me: session && session.user ? { name: session.user.name || '', email: session.user.email || '' } : null,
        notif: lastCompany && session && session.user ? await N.unreadCount(db, Number(lastCompany.id), session.user.id) : 0,
      };
      page(res, pctx, t(lang, 'المنصّة', 'Platform'),
        t(lang, 'تفتح أي شركة وتعمل داخلها، والشركات لا ترى بعضها',
          'Open any company and work inside it; the companies do not see each other'),
        platformBody({
          lang,
          deletedId: Number(url.searchParams.get('deleted') || 0) || null,
          // One company at a time, and not Promise.all: every one of these reads sets the tenant
          // before it reads, and on one connection - which is what a request holds - started together
          // they interleave, the last tenant wins for all of them, and every card shows the same
          // company's plan. Measured on the live installation on 21 Dec: three companies with no
          // settings rows at all each showed another company's plan and trial date.
          companies: await sequentially(all, async (c) => {
            // The plan is a setting the company chose when it signed up. The console showed a
            // date and no plan, so the owner could not tell what he was activating.
            // Through planOf, not the row: a scheduled change is promoted there, so the console
            // shows the plan the company is actually on, not the one it is waiting to leave.
            const plan = await planOf(db, Number(c.id));
            return {
              ...c,
              members: byId.get(Number(c.id)) || 0,
              sub: await Sub.state(db, Number(c.id)),
              planName: plan ? (lang === 'en' ? plan.nameEn : plan.nameAr) : '',
            };
          }),
          invite: url.searchParams.get('invite') || '',
          inviteSent: url.searchParams.get('sent') === '1',
          claims: await sequentially(await pendingClaims(db), async (c) => {
            // A transfer is a month. The date is offered, not demanded: +30 days from what the
            // company already paid for, or from today when nothing is paid, and he can change it.
            const paid = await L.getSetting(db, Number(c.company_id), 'paid_until', '');
            const base = paid && paid >= Sub.todayCairo() ? paid : Sub.todayCairo();
            const d = new Date(`${base}T00:00:00Z`);
            d.setUTCDate(d.getUTCDate() + 30);
            return { ...c, suggested: d.toISOString().slice(0, 10) };
          }),
          ok: url.searchParams.get('ok'),
          err: url.searchParams.get('err'),
          // What the service tried to tell someone, and whether a recipient exists at all. An alert
          // nobody can receive is still recorded, and this is the screen where that is visible.
          alerts: await withConnection(db, () => db.prepare(
            'SELECT kind, reason, sent_at, delivered, code FROM alerts ORDER BY id DESC LIMIT 10').all()),
          alertRecipient: Boolean(process.env.QAYD_ALERT_EMAIL),
        }));
      return;
    }
    if (url.pathname === '/platform/new' && req.method === 'GET') {
      const all = await withConnection(db, () => L.listCompanies(db));
      const lastId = Number(cookies.qayd_company) || (all[0] && Number(all[0].id));
      const lastCompany = all.find((c) => Number(c.id) === lastId) || all[0] || null;
      page(res, {
        lang, theme, company: null, headerCompany: lastCompany, companies: all, path: '/platform/new',
        platform: platformOwner, me: session && session.user ? { name: session.user.name || '', email: session.user.email || '' } : null,
        notif: 0,
      }, t(lang, 'شركة جديدة', 'New company'),
        t(lang, 'الشركة تُنشأ بدليل حسابات جاهز، وتُسلَّم لمالكها بحسابه',
          'A company is created with its chart of accounts ready, and handed to its owner'),
        platformNewBody({ lang }));
      return;
    }
    // A transfer claim is decided here, by the platform owner, and the decision is what writes
    // paid_until. Approving without a date is refused: an activation with no end is a free plan.
    if (url.pathname === '/platform/claim' && req.method === 'POST') {
      const body = await readBody(req);
      const approve = String(body.decision || '') === 'approve';
      const until = readDate(body.paid_until);
      if (approve && !until) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang,
          'للموافقة اكتب التاريخ بصيغة يوم/شهر/سنة، مثال 15/01/2027.',
          'To approve, write the date as DD/MM/YYYY, for example 15/01/2027.')));
        return;
      }
      try {
        const decided = await decideClaim(db, Number(body.claim_id), {
          approve, note: body.note, actor: session && session.user ? session.user.id : 0,
        });
        if (approve) {
          await L.setSetting(db, decided.companyId, 'subscription_status', 'active');
          await L.setSetting(db, decided.companyId, 'paid_until', until);
          await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
            VALUES (?, 'subscription', ?, 'activate', ?, ?, ?)`)
            .run(decided.companyId, String(decided.companyId), session && session.user ? session.user.id : 0,
                 new Date().toISOString(), JSON.stringify({ paid_until: until, claim: decided.id, method: 'transfer' })));
        }
        redirect(res, '/platform?ok=' + encodeURIComponent(t(lang,
          approve ? `تم تفعيل الاشتراك حتى ${ltrDate(until)}` : 'تم رفض العملية',
          approve ? `Subscription active until ${ltrDate(until)}` : 'That payment was rejected')));
      } catch (error) {
        const msg = error instanceof BillingError
          ? (lang === 'en' ? error.messageEn : error.messageAr)
          : t(lang, 'تعذر تنفيذ القرار', 'That decision could not be saved');
        redirect(res, '/platform?err=' + encodeURIComponent(msg));
      }
      return;
    }
    // Manual activation: the operator decides when an account is paid up and until when. Nothing
    // is charged here and no price is involved; this is a date a person types, written to the
    // company's own settings and to its audit log with his name on it.
    if (url.pathname === '/platform/subscribe' && req.method === 'POST') {
      const body = await readBody(req);
      const id = Number(body.company_id);
      if (!Auth.isId(id)) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang, 'الشركة غير موجودة', 'Company not found')));
        return;
      }
      const until = readDate(body.paid_until);
      const exists = await withConnection(db, () => L.getCompany(db, id));
      if (!exists) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang, 'الشركة غير موجودة', 'Company not found')));
        return;
      }
      if (!until) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang,
          'اكتب التاريخ بصيغة يوم/شهر/سنة، مثال 15/01/2027.',
          'Write the date as DD/MM/YYYY, for example 15/01/2027.')));
        return;
      }
      const before = await Sub.state(db, id);
      await L.setSetting(db, id, 'subscription_status', 'active');
      await L.setSetting(db, id, 'paid_until', until);
      await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
        VALUES (?, 'subscription', ?, 'activate', ?, ?, ?)`)
        .run(id, String(id), session && session.user ? session.user.id : 0, new Date().toISOString(),
             JSON.stringify({ paid_until: until, was: before.status, was_ends: before.endsAt || null })));
      redirect(res, '/platform?ok=' + encodeURIComponent(t(lang,
        `تم تفعيل اشتراك ${exists.name_ar || exists.name_en} حتى ${ltrDate(until)}`,
        `Subscription active until ${ltrDate(until)}`)));
      return;
    }
    if (url.pathname === '/platform/enter' && req.method === 'POST') {
      const body = await readBody(req);
      const id = Number(body.company_id);
      if (!Auth.isId(id)) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang, 'الشركة غير موجودة', 'Company not found')));
        return;
      }
      const exists = await withConnection(db, () => L.getCompany(db, id));
      if (!exists) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang, 'الشركة غير موجودة', 'Company not found')));
        return;
      }
      // The choice is a cookie, and every later request re-checks it against the flag.
      redirect(res, '/', [`qayd_company=${id}; Path=/; Max-Age=31536000; SameSite=Lax`]);
      return;
    }
    if (url.pathname === '/platform/new' && req.method === 'POST') {
      const body = await readBody(req);
      const nameAr = String(body.name_ar || '').trim();
      const nameEn = String(body.name_en || '').trim() || nameAr;
      const rin = String(body.rin || '').trim();
      if (!nameAr || !rin) {
        redirect(res, '/platform?err=' + encodeURIComponent(t(lang,
          'اسم الشركة ورقم التسجيل الضريبي مطلوبان.', 'The company name and tax number are required.')));
        return;
      }
      const ownerEmail = Auth.normaliseEmail(body.owner_email);
      const ownerName = String(body.owner_name || '').trim();
      try {
        const made = await tx(db, async () => {
          // The one INSERT into companies that has no company yet: the row being made. Named, not
          // allowed by an empty setting, and closed again as soon as the id exists.
          await setSignupWindow(db);
          const r = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                                      VALUES (?, ?, ?, ?, ?)`)
            .run(nameAr, nameEn, rin, String(body.activity_code || '6201'), new Date().toISOString());
          await setSignupWindow(db, false);
          const newId = Number(r.lastInsertRowid);
          await ensureAccountingDefaults(db, newId);
          await mountHandsChart(db, newId);
          await Inv.ensureInventory(db, newId);
          // The plan he chose, and the same trial a signup gets (TRIAL_DAYS, 14 since 22 Dec): a company made here is
          // not left with no record at all, which is what "لا سجل اشتراك — مفتوح" was.
          const chosen = planByCode(String(body.plan || '')) || defaultPlan();
          const trial = await startTrial(db, newId);
          await L.setSetting(db, newId, 'plan', chosen.code);
          // Nobody's password is set here and none is handed over: an email that already has an
          // account is made the owner, and a new one gets an invitation to set its own password.
          let owner = ownerEmail ? await Auth.findUserByEmail(db, ownerEmail) : null;
          if (owner) await Auth.addMember(db, { userId: owner.id, companyId: newId, role: 'owner' });
          return { hasOwner: !!owner, email: ownerEmail, companyId: newId, plan: chosen, trialEnds: trial.endsAt };
        });
        const planName = lang === 'en' ? made.plan.nameEn : made.plan.nameAr;
        const msg = !made.hasOwner
          ? t(lang, `أُنشئت الشركة على باقة ${planName}، وتجربتها ${TRIAL_DAYS} يوم لحد ${ltrDate(made.trialEnds)}. بلا مالك لحد ما تضيف واحد من صفحة الأشخاص.`,
            `The company is created on the ${planName} plan, its ${TRIAL_DAYS}-day trial runs to ${ltrDate(made.trialEnds)}. It has no owner until you add one from the People page.`)
          : t(lang, `أُنشئت الشركة على باقة ${planName}، وتجربتها ${TRIAL_DAYS} يوم لحد ${ltrDate(made.trialEnds)}. و${made.email} صار مالكها بحسابه الحالي.`,
            `The company is created on the ${planName} plan, its ${TRIAL_DAYS}-day trial runs to ${ltrDate(made.trialEnds)}. ${made.email} is its owner with the account they already have.`);
        // No account and no password: an invitation, and the link is on the page for him to send.
        if (ownerEmail && !made.hasOwner) {
          const made2 = await withConnection(db, () => Invites.createInvite(db, made.companyId, {
            email: ownerEmail, role: 'owner',
          }, session && session.user ? session.user.id : 0));
          const link = `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host || ''}/invite/${made2.token}`;
          let sentNote = '';
          const cfg = mailConfig();
          if (mailReady(cfg)) {
            const sent = await sendMail({
              to: ownerEmail,
              subject: t(lang, 'دعوة لإدارة شركتك على قيد', 'An invitation to run your company on Qayd'),
              text: t(lang,
                `أُنشئت لك شركة ${nameAr} على قيد، وأنت مالكها. افتح الرابط لتعمل كلمة مرورك: ${link}`,
                `Your company ${nameAr} is on Qayd and you are its owner. Open this link to set your password: ${link}`),
            }, cfg);
            sentNote = sent.ok ? '&sent=1' : '&warn=' + encodeURIComponent(sent.code || 'mail_failed');
          }
          redirect(res, '/platform?ok=' + encodeURIComponent(msg)
            + '&invite=' + encodeURIComponent(link) + sentNote);
          return;
        }
        redirect(res, '/platform?ok=' + encodeURIComponent(msg));
        return;
      } catch (err) {
        const known = err && REASONS[err.message] ? REASONS[err.message] : null;
        redirect(res, '/platform?err=' + encodeURIComponent(known
          ? (lang === 'en' ? known.en : known.ar)
          : t(lang, 'لم تُنشأ الشركة. راجع البيانات.', 'The company was not created. Check the details.')));
        return;
      }
    }
    send(res, 404, 'not found');
    return;
  }

  await setTenant(db, companyId);
  const company = await L.getCompany(db, companyId);
  const canManagePeople = !!session && role === 'owner';
  // The bar names who is signed in, so it needs the person as well as the company.
  const ctx = { lang, theme, company: company ? { ...company, archived: companies.some((c) => Number(c.id) === Number(company.id) && c.archived) } : company, companies, path: url.pathname, people: canManagePeople, platform: platformOwner,
    // The id as well as the name: the audit log stores the id and the database writes the name
    // beside it at the moment of the act (migrations/012). Without it here, every route fell back to
    // the word 'owner' and the log never named a person.
    // A machine's acts are written to the audit trail under the key's own name, not the owner's: the
    // log has to say which credential did it, or a key is a way to act without a trace.
    me: apiKey ? { id: `api_key:${apiKey.name}`, name: `API key ${apiKey.name}`, email: '' }
      : session && session.user ? { id: session.user.id, name: session.user.name || '', email: session.user.email || '' } : null };
  // One count for the bell, on every page, so the number is the same everywhere it shows.
  // It is the unread notification records of this person, not a figure worked out again here.
  ctx.notif = company && session && session.user ? await N.unreadCount(db, companyId, session.user.id) : 0;
  // The subscription state every page reads, computed once per request.
  ctx.sub = company ? await Sub.state(db, companyId) : null;
  // Whether this company's books are the worked example the trial starts with. Read once per request
  // and carried on the context, so every screen that shows a figure shows the same banner and none of
  // them decides for itself: the dashboard had it and the reports did not, and a trial user could print
  // an income statement with no sign that the figures were sample figures.
  ctx.demo = company ? (await L.getSetting(db, companyId, 'demo_data', '')) === '1' : false;
  // What this company's plan opens. Computed once per request, like the subscription state, so a
  // page cannot read one answer in its menu and another in its gate.
  ctx.features = company ? await Feat.companyFeatures(db, companyId) : null;
  // A module outside the plan is shown, not hidden: the person sees what the product does and what
  // it costs, which is how the owner sells an upgrade (his rule from the gym project: keep it visible
  // and say what turning it on needs). Entering it is refused; reading what was already recorded in
  // it is not, and that is the next thing to build on top of this.
  const lockedModule = (key) => (ctx.features && Feat.locked(ctx.features, key) ? ctx.features : null);
  // A write inside a module the plan does not include is refused, and the screen that lists what is
  // already recorded stays open: a company that drops a plan keeps its history, its payslips and its
  // stock counts, and only the new entry is closed. Returns true when it refused, so the route stops.
  const gateWrite = async (key) => {
    // mayCreate, not locked: a company with no plan row keeps its screens and creates nothing, and
    // the refusal it gets says that instead of naming a plan it never chose. No features at all
    // (a platform screen with no company behind it) is not a refusal either.
    if (!ctx.features || Feat.mayCreate(ctx.features, key)) return false;
    await refuseLocked(key);
    return true;
  };
  // A locked module with no way out is a dead end, and the product sells by conversation. The button
  // opens a message to the platform owner with the module and the plan already written; when there is
  // no owner to write to, it goes to the plans page instead of opening nothing.
  const refuseLocked = async (key) => {
    let ownerEmail = '';
    try {
      const row = await withConnection(db, () => db.prepare('SELECT email FROM users WHERE is_platform_owner = 1 ORDER BY id LIMIT 1').get());
      ownerEmail = row && row.email ? String(row.email) : '';
    } catch { ownerEmail = ''; }
    const ask = Feat.upgradeHref(ctx.features, key, lang, ownerEmail);
    // No plan row is not "not in your plan": there is no plan to be outside of, and telling a company
    // to upgrade would be selling it a plan it may already have paid for. It says what is true.
    const unset = ctx.features && ctx.features.unset === true;
    send(res, 403, layout({
      lang, theme, company: ctx.company, companies, active: url.pathname, path: url.pathname,
      title: unset ? t(lang, 'الباقة مش محددة', 'No plan is set') : t(lang, 'مش ضمن باقتك', 'Not in your plan'), subtitle: null,
      me: ctx.me, notif: ctx.notif || 0, sub: ctx.sub,
      body: refusalBody({
        lang,
        title: unset ? t(lang, 'الباقة مش محددة على الشركة دي', 'No plan is set on this company')
          : t(lang, 'الميزة دي مش ضمن باقتك', 'This module is not part of your plan'),
        body: unset ? t(lang, Feat.UNSET_TEXT.ar, Feat.UNSET_TEXT.en) : Feat.lockedText(ctx.features, key, lang),
        href: ask || '/pricing',
        cta: ask ? t(lang, 'اطلب الترقية', 'Ask for the upgrade') : t(lang, 'شوف الباقات', 'See the plans'),
      }),
    }));
  };
  const ok = url.searchParams.get('ok');
  const err = url.searchParams.get('err');
  const errField = url.searchParams.get('errf');
  // A warning is neither a success nor a failure: the link was made, the mail was not sent.
  const info = url.searchParams.get('warn');
  const flash = { ok, err, errField, info };

  if (url.pathname === '/switch') {
    const themeWanted = url.searchParams.get('theme');
    if (THEMES.includes(themeWanted)) {
      // Stay on the page the user was looking at so the switch shows the same data.
      redirect(res, backTo(req, '/'), [`qayd_theme=${themeWanted}; Path=/; Max-Age=31536000; SameSite=Lax`]);
      return;
    }
    const id = Number(url.searchParams.get('company')) || companyId;
    redirect(res, '/', [`qayd_company=${id}; Path=/; Max-Age=31536000; SameSite=Lax`]);
    return;
  }

  // ---- layout harness (development only): renders a page inside an iframe of a
  // given width so the layout can be measured at real phone widths, which headless
  // Chrome clamps to 500px. Not available unless QAYD_DEV_HARNESS=1.
  // The component library, rendered on the application's own tokens. Development only: it is how
  // the components are looked at in both themes and both directions without a screen to hang them
  // on yet, and it is behind the same switch as the frame harness.
  if (url.pathname === '/__components' && process.env.QAYD_DEV_HARNESS === '1') {
    send(res, 200, layout({
      lang, company, headerCompany: company, companies: [], active: '', theme,
      title: t(lang, 'مكتبة المكوّنات', 'Component library'),
      body: `<style>${COMPONENTS.CSS}</style>${COMPONENTS.demo({ lang })}`,
    }));
    return true;
  }
  // The design lab: the section library and the twenty-four themes, looked at before a page uses
  // them. Development only, behind the same switch as the component library, and it carries no
  // company's data: every figure on it is written into the page.
  if (url.pathname === '/__design' && process.env.QAYD_DEV_HARNESS === '1') {
    const { designLab } = await import('./design-lab.js');
    const wanted = url.searchParams.get('theme');
    send(res, 200, designLab({ lang, theme: THEMES.includes(wanted) ? wanted : theme }));
    return true;
  }
  if (url.pathname === '/__shell' && process.env.QAYD_DEV_HARNESS === '1') {
    // The shell on its own, before any screen is switched to it: what it looks like in both
    // themes at both widths, with the company switcher and the phone bar in place.
    const { appShell } = await import('./shell.js');
    const body = `<style>${COMPONENT_CSS}</style><div class="q-card"><h2 class="q-h2">${t(lang, 'قيد تجريبي', 'Sample entry')}</h2>
      <p class="q-muted">${t(lang, 'هذه شاشة تجريبية داخل الهيكل الجديد، لا شاشة منتج.', 'This is a sample inside the new shell, not a product screen.')}</p></div>`;
    send(res, 200, `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" data-theme="${theme}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${HEAD_ICONS}
<title>shell</title></head><body>${appShell({ lang, company, companies: [], active: '/entries', title: t(lang, 'القيود اليومية', 'Journal entries'), subtitle: t(lang, 'الهيكل الجديد', 'The new shell'), body, theme, people: true })}</body></html>`);
    return true;
  }
  if (url.pathname === '/__frame' && process.env.QAYD_DEV_HARNESS === '1') {
    const target = url.searchParams.get('u') || '/';
    const w = Number(url.searchParams.get('w')) || 390;
    const h = Number(url.searchParams.get('h')) || 1600;
    send(res, 200, `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${esc(target)}" style="width:${w}px;height:${h}px;border:0"></iframe>
<script>
document.getElementById('f').addEventListener('load', function () {
  var d = this.contentDocument.documentElement;
  document.documentElement.setAttribute('data-inner-scroll', String(d.scrollWidth));
  document.documentElement.setAttribute('data-inner-viewport', String(this.contentWindow.innerWidth));
});
</script>
</body></html>`);
    return;
  }

  // ---- dashboard
  if (url.pathname === '/' && req.method === 'GET') {
    await ensureDeadlines(companyId, session && session.user ? session.user.id : 0);
    ctx.notif = company && session && session.user ? await N.unreadCount(db, companyId, session.user.id) : 0;
    const period = url.searchParams.get('period') || (await L.defaultPeriod(db, companyId));
    const data = await L.dashboard(db, companyId, period);
    // The layers against the account, so a gap is met on the screen a person opens first rather
    // than only on the costing screen they may never visit.
    const drift = await stockDrift(db, companyId);
    // The integration card states the configuration that actually exists: which credentials
    // are saved and which are missing. It never claims a connection nobody has made.
    const cfg = await etaConfig(db, companyId);
    const missing = await missingCredentials(cfg);
    // The trial's own row, not a setting: the dashboard asks the same question the write lock asks.
    const trialEnds = role === 'owner' && !company.rin
      ? (await trialDates(db, companyId)).endsAt : '';
    const setup = trialEnds ? `<section class="card">
      <h2>${esc(t(lang, 'ابدأ إعداد شركتك', 'Set up your company'))}</h2>
      <p>${esc(t(lang, 'تاريخ انتهاء التجربة', 'Trial end date'))} · ${esc(trialEnds)}</p>
      <p>${esc(t(lang, 'تفعيل الاشتراك المدفوع يتم يدويًا.', 'Paid subscriptions are activated manually.'))}</p>
      <div class="actions">
        <a href="/settings">${esc(t(lang, 'راجع بيانات الشركة', 'Review company details'))}</a>
        <a href="/partners?kind=customer">${esc(t(lang, 'أضف أول عميل', 'Add your first customer'))}</a>
        <a href="/items#new-item">${esc(t(lang, 'أضف أول صنف', 'Add your first item'))}</a>
        <a href="/invoices/new">${esc(t(lang, 'أنشئ أول مسودة', 'Create your first draft'))}</a>
      </div>
    </section>` : '';
    // The dashboard is the first screen drawn inside the application shell: the same frame,
    // the same navigation, the same company and person, on the component library.
    const flashHtml = flash.ok ? alertBox({ tone: 'ok', title: flash.ok })
      : flash.err ? alertBox({ tone: 'error', title: flash.err }) : '';
    send(res, 200, shellPage({
      lang, theme, head: HEAD_ICONS, active: '/',
      title: t(lang, 'لوحة التحكم', 'Dashboard'),
      company, companies, people: canManagePeople, platform: platformOwner,
      me: ctx.me ? ctx.me.name || '' : '', meEmail: ctx.me ? ctx.me.email || '' : '', notif: ctx.notif || 0,
      sub: ctx.sub,
      flash: flashHtml,
      demo: !!ctx.demo,
      body: setup + C.dashboardBody({ lang, data, company, me: ctx.me, drift, eta: { configured: missing.length === 0, missing, env: cfg.env } }),
    }));
    return;
  }

  // ---- import from Excel: a template, a preview that writes nothing, and one atomic save
  const expPath = url.pathname.match(/^\/export\/([a-z-]+)\.xlsx$/);
  if (expPath && IMPORT_ENTITIES[expPath[1]] && req.method === 'GET') {
    const entity = expPath[1];
    const rows = await exportRows(db, companyId, entity);
    const buf = writeXlsx(rows, { sheet: entity });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="qayd-${entity}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
    });
    res.end(buf);
    return;
  }
  const impPath = url.pathname.match(/^\/import\/([a-z-]+)\/(template\.xlsx|preview|commit)$/);
  if (impPath && IMPORT_ENTITIES[impPath[1]]) {
    const entity = impPath[1];
    const what = impPath[2];
    if (what === 'template.xlsx' && req.method === 'GET') {
      const buf = importTemplate(entity, lang);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="qayd-${entity}-${lang}.xlsx"`,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      res.end(buf);
      return;
    }
    if (req.method === 'POST' && (what === 'preview' || what === 'commit')) {
      const body = await readJsonBody(req);
      const b64 = body && typeof body.file === 'string' ? body.file : '';
      if (!b64) { sendJson(res, 400, { error: t(lang, 'مفيش ملف مرفوع', 'No file was uploaded') }); return; }
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length) { sendJson(res, 400, { error: t(lang, 'الملف فاضي', 'The file is empty') }); return; }
      if (buf.length > 4 * 1024 * 1024) { sendJson(res, 413, { error: t(lang, 'الملف أكبر من 4 ميجا', 'The file is larger than 4 MB') }); return; }
      const mode = body.mode === 'update' ? 'update' : 'skip';
      const kind = body.kind === 'supplier' ? 'supplier' : body.kind === 'customer' ? 'customer' : undefined;
      const actor = ctx.me ? (ctx.me.name || ctx.me.email || 'owner') : 'owner';
      try {
        const result = what === 'preview'
          ? await previewImport(db, companyId, entity, buf, { mode, kind })
          : await commitImport(db, companyId, entity, buf, { mode, kind, actor });
        sendJson(res, 200, result);
      } catch (err) {
        const failure = importFailure(err, lang);
        // The sentence above is for the reader. The raw text is for the log, because it names
        // constraints, columns and tables, and a client that can read it learns the schema.
        if (failure.status >= 500) console.error(`import ${entity} ${what} failed: ${String((err && err.message) || err).slice(0, 300)}`);
        sendJson(res, failure.status, { error: failure.error });
      }
      return;
    }
  }

  // ---- accounts
  if (url.pathname === '/accounts' && req.method === 'GET') {
    // A chart is a hundred rows and more: finding one is a search, not a scroll. The search reads
    // the code and both names, and the type filter narrows the list to one side of the books.
    const all = await L.listAccounts(db, companyId);
    const q = String(url.searchParams.get('q') || '').trim();
    const type = String(url.searchParams.get('type') || '').trim();
    const needle = q.toLowerCase();
    const accounts = all.filter((a) => {
      if (type && String(a.type) !== type) return false;
      if (!needle) return true;
      return String(a.code).includes(needle)
        || String(a.name_ar || '').toLowerCase().includes(needle)
        || String(a.name_en || '').toLowerCase().includes(needle);
    });
    page(res, ctx, t(lang, 'دليل الحسابات', 'Chart of accounts'), null,
      C.accountsBody({ lang, accounts, total: all.length, q, type, companyId, values: draftValues(url) }) + importPanel({ lang, entity: 'accounts', title: 'accounts' }), flash);
    return;
  }
  if (url.pathname === '/accounts' && req.method === 'POST') {
    const body = await readBody(req);
    await L.createAccount(db, companyId, body, auditActor(ctx));
    redirect(res, '/accounts?ok=' + encodeURIComponent(t(lang, 'تمت إضافة الحساب', 'Account added')));
    return;
  }

  // ---- journal
  if (url.pathname === '/entries' && req.method === 'GET') {
    page(res, ctx, t(lang, 'القيود اليومية', 'Journal entries'), null,
      C.entriesBody({ lang, entries: await L.listEntries(db, companyId) })
        + importPanel({ lang, entity: 'opening-entries', title: 'opening-entries' }), flash);
    return;
  }
  if (url.pathname === '/entries/new' && req.method === 'GET') {
    page(res, ctx, t(lang, 'قيد جديد', 'New entry'), t(lang, 'قيد مزدوج، لا يُرحَّل إلا إذا توازن', 'Double entry, posted only when it balances'),
      C.entryFormBody({ lang, accounts: await L.listAccounts(db, companyId), today: todayIso(),
        costCenters: await L.listCostCenters(db, companyId, { activeOnly: true }), err, errField,
        values: entryValuesOf(draftValues(url)) }), flash);
    return;
  }
  if (url.pathname === '/entries' && req.method === 'POST') {
    const body = await readBody(req);
    const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
    const acc = arr(body.account_code);
    const deb = arr(body.debit);
    const cre = arr(body.credit);
    const dsc = arr(body.description);
    const cc = arr(body.cost_center);
    // A row with nothing in it is not a line. The form shows three rows and a person may use two;
    // sending the third as a zero line made the ledger refuse the whole entry for a row nobody
    // filled in. Only rows that carry an amount are posted, and the ledger still refuses a real
    // line that is both debit and credit, or zero on both sides.
    const lines = acc.map((a, i) => ({
      account_code: a,
      debit_cents: parseAmount(deb[i] || 0),
      credit_cents: parseAmount(cre[i] || 0),
      description: dsc[i] || '',
      cost_center: (cc[i] || '').trim() || null,
    })).filter((l) => l.debit_cents !== 0 || l.credit_cents !== 0);
    // The token is the form's own, and here it is not optional. Without one, a script that posts this
    // body twice writes two entries that no index can tell apart, and the books double - the same hole
    // the till had, in a third path. The form always carries one, so a request without one did not come
    // from the form: it is a client, and a client reads a status, not a page with a sentence on it.
    const clientToken = String(body.client_token || '').trim();
    if (!clientToken) {
      sendJson(res, 400, {
        error: 'token_required',
        message: 'A manual entry has to come from the entry form; this request carried no token',
        message_ar: 'القيد اليدوي لازم ييجي من فورم القيد نفسه، والطلب ده مفيهوش توكن',
      });
      return;
    }
    const result = await L.postEntry(db, companyId, { date: dayOrThrow(body.date), memo: body.memo, lines, client_token: clientToken }, auditActor(ctx));
    // A replay is not a second posting: the person who clicked twice is sent to the entry that
    // already exists, with a sentence that says so, instead of a duplicate entry nobody asked for.
    const done = result.replayed
      ? t(lang, 'القيد ده اترحّل قبل كده، ودي نفس القيد', 'This entry was already posted; here it is')
      : t(lang, 'تم ترحيل القيد', 'Entry posted');
    redirect(res, `/entries/${result.id}?ok=` + encodeURIComponent(done));
    return;
  }
  // A page that is not there answers in the product's own clothes: the brand, one sentence
  // saying what is missing, and the way back. A bare "not found" is a dead end on a phone.
  const notFoundPage = (title, body, href, cta) =>
    send(res, 404, refusalPage({ lang, title, body, href, cta, theme }));

  let m = url.pathname.match(/^\/entries\/(\d+)$/);
  if (m && req.method === 'GET') {
    const detail = await L.getEntry(db, companyId, Number(m[1]));
    if (!detail) { notFoundPage(t(lang, 'القيد غير موجود', 'Entry not found'), t(lang, 'لا يوجد قيد بهذا الرقم في هذه الشركة.', 'No entry with that number in this company.'), '/entries', t(lang, 'إلى القيود', 'To the entries')); return; }
    const document = await db.prepare('SELECT id, doc_no FROM v_documents WHERE journal_entry_id = ? ORDER BY id LIMIT 1').get(detail.entry.id);
    const sourceLink = document
      ? `<p><a class="btn ghost" href="/invoices/${esc(document.id)}">${esc(t(lang, 'فتح المستند الأصلي', 'Open source document'))} · ${esc(document.doc_no)}</a></p>`
      : '';
    page(res, ctx, t(lang, 'قيد', 'Entry'), null,
      sourceLink + C.entryViewBody({ lang, entry: detail.entry, lines: detail.lines }), flash);
    return;
  }

  // ---- documents: lists and forms
  // The printed invoice: a page of its own, sized for A4, which the browser turns into a PDF.
  m = url.pathname.match(/^\/invoices\/(\d+)\/print$/);
  if (m && req.method === 'GET') {
    const detail = await L.getDocument(db, companyId, Number(m[1]));
    if (!detail) { notFoundPage(t(lang, 'المستند غير موجود', 'Document not found'), t(lang, 'لا يوجد مستند بهذا الرقم في هذه الشركة.', 'No document with that number in this company.'), '/invoices', t(lang, 'إلى الفواتير', 'To the invoices')); return; }
    send(res, 200, D.printDocumentPage({ lang, detail, company, etaEnabled: await etaEnabled(db, companyId) }));
    return;
  }

  if ((url.pathname === '/invoices' || url.pathname === '/purchases') && req.method === 'GET') {
    // Paginated: the list used to ship every document in one 1 MB page.
    const isPurchase = url.pathname === '/purchases';
    const perPage = 50;
    const wanted = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1));
    const params = url.searchParams;
    const allowed = (key, choices) => Object.hasOwn(choices, params.get(key)) ? params.get(key) : '';
    const dateFilter = (key) => {
      let value = params.get(key) || '';
      // An empty field is no filter. It must not reach the date parser, which answers an empty
      // value with today's date: that turned an unfiltered list into "only today".
      if (!value) return '';
      // The field prints a Cairo date as dd/mm/yyyy and an old link may carry ISO: both are read
      // here, and anything else drops the filter instead of reaching the query as a string.
      try { value = parseDayFirst(value, ''); } catch { return ''; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
      const date = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
    };
    const partnerId = Number(params.get('partner'));
    const filters = {
      number: (params.get('number') || '').trim().slice(0, 80),
      status: allowed('status', STATUS_LABEL),
      etaState: allowed('etaState', ETA_STATE_LABEL),
      partnerId: Number.isSafeInteger(partnerId) && partnerId > 0 ? partnerId : '',
      from: dateFilter('from'),
      to: dateFilter('to'),
    };
    const filter = { ...filters, ...(isPurchase ? { docType: 'purchase_invoice' } : { excludeType: 'purchase_invoice' }) };
    const after = L.decodeDocCursor(params.get('after'));
    const before = L.decodeDocCursor(params.get('before'));
    const total = await L.countDocuments(db, companyId, filter);
    const pages = Math.max(1, Math.ceil(total / perPage));
    // A cursor page carries its own place in the list; the page number is the "3 / 40" readout
    // and the fallback. `?page=N` with no cursor is an old link and still works, by OFFSET, once.
    const pageNo = Math.min(wanted, pages);
    const docs = await L.listDocuments(db, companyId, {
      ...filter, limit: perPage,
      ...(after ? { after } : before ? { before } : { offset: (Math.min(wanted, pages) - 1) * perPage }),
    });
    const listHref = (extra) => {
      const query = new URLSearchParams(extra);
      for (const [key, value] of Object.entries(filters)) if (value) query.set(key === 'partnerId' ? 'partner' : key, value);
      return `${url.pathname}?${query}`;
    };
    const first = docs[0], last = docs[docs.length - 1];
    const prevHref = first && pageNo > 1 ? listHref({ page: String(pageNo - 1), before: L.encodeDocCursor(first) }) : null;
    const nextHref = last && docs.length === perPage && pageNo < pages ? listHref({ page: String(pageNo + 1), after: L.encodeDocCursor(last) }) : null;
    // The list is the second screen on the application shell, after the dashboard.
    const listFlash = flash.ok ? alertBox({ tone: 'ok', title: flash.ok })
      : flash.err ? alertBox({ tone: 'error', title: flash.err }) : '';
    send(res, 200, shellPage({
      lang, theme, head: HEAD_ICONS, active: url.pathname, skel: 'list',
      title: t(lang, isPurchase ? 'فواتير الشراء' : 'فواتير البيع', isPurchase ? 'Purchase invoices' : 'Sales invoices'),
      demo: !!ctx.demo,
      company, companies, people: canManagePeople, platform: platformOwner,
      me: ctx.me ? ctx.me.name || '' : '', meEmail: ctx.me ? ctx.me.email || '' : '', notif: ctx.notif || 0,
      flash: listFlash,
      body: D.documentsBody({
        lang, kind: isPurchase ? 'purchase' : 'sales',
        docs, prevHref, nextHref,
        page: pageNo, pages, total, filters,
        partners: await L.listPartners(db, companyId, isPurchase ? 'supplier' : 'customer'),
      })
        + importPanel({ lang, entity: isPurchase ? 'purchases' : 'invoices', title: isPurchase ? 'purchases' : 'invoices' }),
    }));
    return;
  }
  if ((url.pathname === '/invoices/new' || url.pathname === '/purchases/new') && req.method === 'GET') {
    const kind = url.pathname.startsWith('/purchases') ? 'purchase' : 'sales';
    page(res, ctx,
      kind === 'purchase' ? t(lang, 'فاتورة شراء جديدة', 'New purchase invoice') : t(lang, 'فاتورة بيع جديدة', 'New sales invoice'),
      // No technical subtitle above the form: the first thing a person meets is the heading and
      // the first field. How the totals are computed is said once, small, next to the totals.
      '',
      D.documentFormBody({
        lang,
        kind,
        partners: await L.listPartners(db, companyId, kind === 'purchase' ? 'supplier' : 'customer'),
        items: await L.listItems(db, companyId),
        taxCodes: await L.listTaxCodes(db, companyId),
        today: todayIso(),
        branches: await Inv.ensureInventory(db, companyId),
        err, errField,
        values: documentValues(url),
      }), flash);
    return;
  }
  if ((url.pathname === '/invoices' || url.pathname === '/purchases') && req.method === 'POST') {
    const body = await readBody(req);
    const docType = url.pathname === '/purchases' ? 'purchase_invoice' : 'invoice';
    const partnerId = Number(body.partner_id);
    if (!Number.isInteger(partnerId) || partnerId <= 0) {
      // A post without a partner is a person who has not filled the form in yet, not a
      // server fault: answer with the form and a message.
      redirect(res, withDraft(`${url.pathname}/new?err=` + encodeURIComponent((docType === 'purchase_invoice' ? t(lang, 'اختر المورد أولًا', 'Choose the supplier first') : t(lang, 'اختر العميل أولًا', 'Choose the customer first'))) + errf('partner_id'), body));
      return;
    }
    const date = dayOrThrow(body.issue_date);
    const issueDatetime = date === todayIso() ? cairoInstant(date) : `${date}T09:00:00.000Z`;
    const id = await L.createDocument(db, companyId, {
      doc_type: docType,
      partner_id: partnerId,
      issue_datetime: issueDatetime,
      notes: body.notes,
      branch_id: body.branch_id,
      // Withholding tax is typed in pounds and stored in piastres, and only on a purchase.
      withheld_cents: docType === 'purchase_invoice' ? Math.round((Number(String(body.withheld || '').replace(/,/g, '')) || 0) * 100) : 0,
      lines: listLines(body),
    }, auditActor(ctx));
    // The event is the draft itself: it exists in the database, so the notification names it.
    const made = await withConnection(db, () => db.prepare('SELECT doc_no, total_cents, doc_type FROM documents WHERE id = ?').get(id));
    await N.notify(db, companyId, {
      kind: 'invoice',
      ref: `document:${id}`,
      titleAr: docType === 'purchase_invoice' ? 'فاتورة شراء جديدة' : 'فاتورة بيع جديدة',
      titleEn: docType === 'purchase_invoice' ? 'New purchase invoice' : 'New sales invoice',
      // Plain text: the row escapes what it is given, so a money() fragment would show as markup.
      bodyAr: `${made && made.doc_no ? made.doc_no : 'مسودة'} · ${made ? (Number(made.total_cents || 0) / 100).toFixed(2) : ''}`,
      bodyEn: `${made && made.doc_no ? made.doc_no : 'Draft'} · ${made ? (Number(made.total_cents || 0) / 100).toFixed(2) : ''}`,
      href: `/invoices/${id}`,
      userIds: await N.companyUserIds(db, companyId),
      actorId: session && session.user ? session.user.id : 0,
    });
    redirect(res, `/invoices/${id}?ok=` + encodeURIComponent(t(lang, 'تم حفظ المسودة. رقم المستند يُمنح عند الإصدار.', 'Draft saved. The document number is assigned at issue time.')));
    return;
  }

  // ---- credit note form
  m = url.pathname.match(/^\/invoices\/(\d+)\/credit$/);
  if (m && req.method === 'GET') {
    const detail = await L.getDocument(db, companyId, Number(m[1]));
    if (!detail) { notFoundPage(t(lang, 'المستند غير موجود', 'Document not found'), t(lang, 'لا يوجد مستند بهذا الرقم في هذه الشركة.', 'No document with that number in this company.'), '/invoices', t(lang, 'إلى الفواتير', 'To the invoices')); return; }
    page(res, ctx, t(lang, 'إشعار دائن', 'Credit note'),
      t(lang, 'يخصم من نفس الفاتورة ولا يتجاوزها', 'It reduces the same invoice and cannot exceed it'),
      D.documentFormBody({
        lang,
        kind: 'credit',
        partners: (await L.listPartners(db, companyId, 'customer')).filter((p) => p.id === detail.doc.partner_id),
        items: await L.listItems(db, companyId),
        taxCodes: await L.listTaxCodes(db, companyId),
        today: todayIso(),
        reference: detail,
        values: documentValues(url),
      }), flash);
    return;
  }
  // ---- a supplier's credit note: the same form as a sales credit note, against a purchase invoice
  m = url.pathname.match(/^\/purchases\/(\d+)\/credit$/);
  if (m && req.method === 'GET') {
    const detail = await L.getDocument(db, companyId, Number(m[1]));
    if (!detail) { notFoundPage(t(lang, 'المستند غير موجود', 'Document not found'), t(lang, 'لا يوجد مستند بهذا الرقم في هذه الشركة.', 'No document with that number in this company.'), '/purchases', t(lang, 'إلى المشتريات', 'To purchases')); return; }
    page(res, ctx, t(lang, 'إشعار خصم من المورد', 'Supplier credit note'),
      t(lang, 'يخصم من نفس فاتورة الشراء ولا يتجاوزها، ويرجّع ضريبة المدخلات', 'It reduces the same purchase invoice, cannot exceed it, and takes back the input VAT'),
      D.documentFormBody({
        lang,
        kind: 'purchase-credit',
        partners: (await L.listPartners(db, companyId, 'supplier')).filter((p) => p.id === detail.doc.partner_id),
        items: await L.listItems(db, companyId),
        taxCodes: await L.listTaxCodes(db, companyId),
        today: todayIso(),
        reference: detail,
        values: documentValues(url),
      }), flash);
    return;
  }
  if (url.pathname === '/purchases/credit' && req.method === 'POST') {
    const body = await readBody(req);
    // Both ids are written into the document rows. A value that is not an id is refused before the
    // insert: Postgres answers 22P02 for it, and the request used to die with a 500 there.
    if (!Auth.isId(Number(body.partner_id)) || !Auth.isId(Number(body.reference_document_id))) {
      redirect(res, withDraft('/purchases/new?err=' + encodeURIComponent(t(lang, 'اختر المورد والفاتورة الأصلية أولًا', 'Choose the supplier and the original invoice first')), body));
      return;
    }
    const date = dayOrThrow(body.issue_date);
    const issueDatetime = date === todayIso() ? cairoInstant(date) : `${date}T09:00:00.000Z`;
    const id = await L.createDocument(db, companyId, {
      doc_type: 'purchase_credit_note',
      partner_id: Number(body.partner_id),
      reference_document_id: Number(body.reference_document_id),
      issue_datetime: issueDatetime,
      notes: body.notes,
      branch_id: body.branch_id,
      lines: listLines(body),
    }, auditActor(ctx));
    redirect(res, `/invoices/${id}?ok=` + encodeURIComponent(t(lang, 'تم حفظ إشعار الخصم كمسودة', 'Supplier credit note saved as draft')));
    return;
  }

  if (url.pathname === '/invoices/credit' && req.method === 'POST') {
    const body = await readBody(req);
    // Same rule as the supplier credit note: the two ids reach the insert, so they are checked here.
    if (!Auth.isId(Number(body.partner_id)) || !Auth.isId(Number(body.reference_document_id))) {
      redirect(res, withDraft('/invoices/new?err=' + encodeURIComponent(t(lang, 'اختر العميل والفاتورة الأصلية أولًا', 'Choose the customer and the original invoice first')), body));
      return;
    }
    const date = dayOrThrow(body.issue_date);
    const issueDatetime = date === todayIso() ? cairoInstant(date) : `${date}T09:00:00.000Z`;
    const id = await L.createDocument(db, companyId, {
      doc_type: 'credit_note',
      partner_id: Number(body.partner_id),
      reference_document_id: Number(body.reference_document_id),
      issue_datetime: issueDatetime,
      notes: body.notes,
      branch_id: body.branch_id,
      lines: listLines(body),
    }, auditActor(ctx));
    redirect(res, `/invoices/${id}?ok=` + encodeURIComponent(t(lang, 'تم حفظ الإشعار كمسودة', 'Credit note saved as draft')));
    return;
  }

  // Nothing is deleted from the books. A draft is marked cancelled; an issued invoice is cancelled by
  // a credit note against it. Either way the row stays in the list, marked, and the audit log records
  // who did it and when - which is the difference between a correction and a hole.
  const cancelMatch = url.pathname.match(/^\/invoices\/(\d+)\/cancel$/);
  if (cancelMatch && req.method === 'POST') {
    const id = Number(cancelMatch[1]);
    const detail = await L.getDocument(db, companyId, id);
    if (!detail) { notFoundPage(t(lang, 'المستند غير موجود', 'Document not found'), t(lang, 'لا يوجد مستند بهذا الرقم في هذه الشركة.', 'No document with that number in this company.'), '/invoices', t(lang, 'إلى الفواتير', 'To the invoices')); return; }
    try {
      const out = await L.cancelDocument(db, companyId, id, ctx.me ? ctx.me.id : 'owner');
      const msg = out.cancelled
        ? t(lang, 'اتلغت المسودة، وفضلت في القايمة معلّمة «ملغاة»', 'The draft is cancelled and stays in the list, marked cancelled')
        : t(lang, `اتلغت بإشعار دائن رقم ${out.creditNoteId} — الفاتورة محفوظة برقمها والإشعار بيرجّع المبلغ والضريبة`, `Cancelled by credit note ${out.creditNoteId}: the invoice keeps its number and the credit note reverses the money and the tax`);
      redirect(res, `/invoices/${id}?ok=` + encodeURIComponent(msg));
    } catch (error) {
      const known = error instanceof L.DomainError || (error && error.ar);
      redirect(res, `/invoices/${id}?err=` + encodeURIComponent(known
        ? t(lang, error.ar, error.en)
        : t(lang, 'المستند ماتلغيش. جرّب تاني أو راجع السبب.', 'The document was not cancelled. Try again, or check the reason.')));
    }
    return;
  }

  // ---- document detail and actions
  m = url.pathname.match(/^\/invoices\/(\d+)$/);
  if (m && req.method === 'GET') {
    const detail = await L.getDocument(db, companyId, Number(m[1]));
    if (!detail) { notFoundPage(t(lang, 'المستند غير موجود', 'Document not found'), t(lang, 'لا يوجد مستند بهذا الرقم في هذه الشركة.', 'No document with that number in this company.'), '/invoices', t(lang, 'إلى الفواتير', 'To the invoices')); return; }
    const cfg = etaConfig(db, companyId);
    // awaited: without it the payload read a Promise and every invoice looked as if the customer's
    // name and tax number were empty, which is the warning INV-2026-0008 showed while both were saved.
    const partner = await db.prepare('SELECT * FROM v_partners WHERE id = ?').get(detail.doc.partner_id);
    const payload = await buildDocumentPayload(db, companyId, detail.doc, detail.lines, company, partner);
    const check = validateInvoicePayload(payload);
    const typeLabel = detail.doc.doc_type === 'credit_note'
      ? t(lang, 'إشعار دائن', 'Credit note')
      : detail.doc.doc_type === 'purchase_invoice'
        ? t(lang, 'فاتورة شراء', 'Purchase invoice')
        : t(lang, 'فاتورة بيع', 'Sales invoice');
    // The same list sits beside the record on a tablet, so a person can move from one invoice to
    // the next without going back. On a phone the list is hidden and the record has the screen.
    const siblings = await L.listDocuments(db, companyId, { limit: 50 });
    page(res, ctx, typeLabel,
      `${detail.doc.doc_no || t(lang, 'مسودة', 'Draft')} · ${fmtDateTime(detail.doc.issue_datetime, lang)}`,
      `<div class="split split--detail">
        <div class="split-list"><div class="card">${docList({ lang, docs: siblings, scroll: true,
          empty: t(lang, 'لا توجد مستندات', 'No documents yet'), emptyBody: '', emptyHref: '/invoices/new',
          emptyCta: t(lang, 'فاتورة بيع', 'Sales invoice') })}</div></div>
        <div class="split-detail">${D.documentViewBody({ lang, detail, company, etaCfg: cfg, payload, check, partner,
          today: todayIso(),
          etaOn: await etaEnabled(db, companyId), showPayload: url.searchParams.get('payload') === '1' })}${detail.doc.doc_type === 'purchase_invoice'
          ? PP.billLinkCard({
            lang,
            doc: detail.doc,
            state: await P.billReceiptState(db, companyId, Number(m[1])),
            orders: await withConnection(db, () => db.prepare(`SELECT id, year, po_no, order_date, status FROM purchase_orders
                WHERE company_id = ? AND partner_id = ? AND status IN ('ordered', 'partially_received', 'received')
                ORDER BY year DESC, po_no DESC LIMIT 50`).all(companyId, Number(detail.doc.partner_id))),
            receipts: await withConnection(db, () => db.prepare(`SELECT r.*, po.year AS po_year, po.po_no AS po_no
                FROM goods_receipts r JOIN purchase_orders po ON po.company_id = r.company_id AND po.id = r.po_id
                WHERE r.company_id = ? AND po.partner_id = ? AND r.status = 'posted'
                ORDER BY r.id DESC LIMIT 50`).all(companyId, Number(detail.doc.partner_id))),
          })
          : ''}</div>
      </div>`, flash);
    return;
  }
  // The bill says which order it came from and which delivery it settles. One receipt settles one
  // bill, and the refusal names the bill that took it (migration 028).
  const linkOrder = url.pathname.match(/^\/invoices\/(\d+)\/link-order$/);
  if (linkOrder && req.method === 'POST') {
    const id = Number(linkOrder[1]);
    const body = await readBody(req);
    try {
      const made = await P.linkBill(db, companyId, {
        document_id: id,
        po_id: Number(body.po_id),
        receipt_id: body.receipt_id ? Number(body.receipt_id) : null,
      }, auditActor(ctx));
      redirect(res, `/invoices/${id}?ok=` + encodeURIComponent(made.receipt_id
        ? t(lang, 'تم ربط الفاتورة بالأمر والاستلام.', 'The bill is linked to the order and the receipt.')
        : t(lang, 'تم ربط الفاتورة بالأمر، ولسه مستنية استلام مُرحّل.', 'The bill is linked to the order and waits for a posted receipt.')));
    } catch (err) {
      if (!(err instanceof L.DomainError)) throw err;
      redirect(res, `/invoices/${id}?err=` + encodeURIComponent(err.messageFor(lang)));
    }
    return;
  }
  // Collecting against an invoice. The engine could already record a payment - the till used it -
  // but no route reached it, so an invoice issued on credit could never be marked paid.
  m = url.pathname.match(/^\/documents\/(\d+)\/pay$/);
  if (m && req.method === 'POST') {
    const body = await readBody(req);
    const cents = parseAmount(body.amount);
    if (!Number.isFinite(cents) || cents <= 0) {
      throw new DomainError('bad_amount', 'اكتب مبلغًا صحيحًا أكبر من صفر', 'Enter an amount above zero');
    }
    // The token is not optional on this route. The form always carries one, so a request without one
    // did not come from the form: it is a script or an old client, and letting it through means a
    // payment that no unique index protects from a repeat. The verifier measured exactly that - a
    // POST with amount and method and no token answered 302 and wrote the money.
    const token = String(body.token || '').trim();
    if (!token) {
      // Answered here rather than thrown: a DomainError is the product's way of telling a person
      // something (it redirects back to the page with a sentence), and this is not a person. A
      // request with no token is a client, and a client reads a status.
      sendJson(res, 400, {
        error: 'token_required',
        message: 'A collection has to come from the invoice form; this request carried no token',
        message_ar: 'التحصيل لازم ييجي من فورم الفاتورة نفسه، والطلب ده مفيهوش توكن',
      });
      return;
    }
    const paid = await L.recordPayment(db, companyId, {
      document_id: Number(m[1]),
      amount_cents: cents,
      method: body.method,
      paid_on: body.paid_on ? dayOrThrow(body.paid_on) : undefined,
      note: body.note,
      token,
    }, ctx.me ? ctx.me.id : 'owner');
    redirect(res, `/invoices/${m[1]}?ok=` + encodeURIComponent(t(lang,
      `سُجّل تحصيل ${(paid.amount_cents / 100).toFixed(2)} وترحيل قيده`,
      `Collected ${(paid.amount_cents / 100).toFixed(2)} and posted the entry`)));
    return;
  }
  m = url.pathname.match(/^\/documents\/(\d+)\/refund$/);
  if (m && req.method === 'POST') {
    const body = await readBody(req);
    const cents = parseAmount(body.amount);
    if (!Number.isFinite(cents) || cents <= 0) {
      throw new DomainError('bad_amount', 'اكتب مبلغًا صحيحًا أكبر من صفر', 'Enter an amount above zero');
    }
    // A refund is money leaving, so it is as repeatable as a collection by a double click: the form
    // carries a token, and the engine refuses an amount above the credit, which is what a second
    // submit would be.
    const back = await L.refundPayment(db, companyId, {
      document_id: Number(m[1]),
      amount_cents: cents,
      method: body.method,
      paid_on: body.paid_on ? dayOrThrow(body.paid_on) : undefined,
      note: body.note,
    }, auditActor(ctx));
    redirect(res, `/invoices/${m[1]}?ok=` + encodeURIComponent(t(lang,
      `اترد ${(back.amount_cents / 100).toFixed(2)} للعميل وترحيل قيده`,
      `Refunded ${(back.amount_cents / 100).toFixed(2)} to the customer and posted the entry`)));
    return;
  }
  m = url.pathname.match(/^\/documents\/(\d+)\/issue$/);
  if (m && req.method === 'POST') {
    const result = await L.issueDocument(db, companyId, Number(m[1]), auditActor(ctx));
    redirect(res, `/invoices/${m[1]}?ok=` + encodeURIComponent(t(lang, `تم الإصدار برقم ${result.doc_no} وترحيل القيد`, `Issued as ${result.doc_no} and posted to the ledger`)));
    return;
  }
  m = url.pathname.match(/^\/partners\/(\d+)\/fix$/);
  if (m && req.method === 'POST') {
    const body = await readBody(req);
    const back = String(body.back || '').replace(/[^0-9]/g, '');
    try {
      await L.fixPartnerIdentity(db, companyId, Number(m[1]), body);
      redirect(res, (back ? `/invoices/${back}` : `/partners/${m[1]}`) + '?ok=' + encodeURIComponent(t(lang,
        'حفظنا بيانات العميل. أعد المحاولة الآن.', 'The customer record is saved. Try again now.')));
    } catch (err) {
      const msg = err && err.messageFor ? err.messageFor(lang) : t(lang, 'لم تُحفظ البيانات', 'That was not saved');
      redirect(res, (back ? `/invoices/${back}` : `/partners/${m[1]}`) + '?err=' + encodeURIComponent(msg));
    }
    return;
  }
  m = url.pathname.match(/^\/documents\/(\d+)\/submit$/);
  if (m && req.method === 'POST') {
    const detailForCheck = await L.getDocument(db, companyId, Number(m[1]));
    const partnerForCheck = await db.prepare('SELECT * FROM v_partners WHERE id = ?').get(detailForCheck.doc.partner_id);
    const checkForSubmit = validateInvoicePayload(
      await buildDocumentPayload(db, companyId, detailForCheck.doc, detailForCheck.lines, company, partnerForCheck));
    if (!checkForSubmit.ok) {
      // The authority would answer "receiver.id — required by the structure and not filled".
      // That names a path, not a box. Say which field on which screen is empty instead.
      const named = explainCheck(checkForSubmit, lang);
      const first = named[0] || { label: '', where: '' };
      redirect(res, `/invoices/${m[1]}?err=` + encodeURIComponent(t(lang,
        `لم يُرسل المستند. ناقص: ${first.label}${first.where ? ` — من ${first.where}` : ''}.`,
        `The document was not sent. Missing: ${first.label}${first.where ? ` — from ${first.where}` : ''}.`)));
      return;
    }
    const result = await submitDocument(db, companyId, Number(m[1]));
    if (result.state === 'pending_credentials') {
      const names = (result.missing || []).map((x) => (lang === 'en' ? x.en : x.ar)).join(' · ');
      redirect(res, `/invoices/${m[1]}?err=` + encodeURIComponent(t(lang,
        `الإرسال متوقف على: ${names}`,
        `Submission is waiting on: ${names}`)));
      return;
    }
    redirect(res, `/invoices/${m[1]}?ok=` + encodeURIComponent(t(lang, `حالة الإرسال: ${result.state}`, `Submission state: ${result.state}`)));
    return;
  }

  // ---- a second set of books, for the person who already runs one
  // Qayd is multi-company by design and the cards say so (1 / 3 / 10), but the only way to make a
  // company was the platform owner's screen. So the number on the card promised something no
  // customer could do. This is that path, and it goes through canAddCompany: the limit is the
  // person's own plan, counted across the companies they own.
  if (url.pathname === '/companies/new' && (req.method === 'GET' || req.method === 'POST')) {
    // The session itself is the gate's business, not this route's: with auth off (the demo, the
    // ui gate) there is no account to be the owner of, and a screen that refuses to draw is a
    // screen nobody measured.
    const me = session && session.user ? session.user : null;
    if (req.method === 'GET') {
      const room = me ? await withConnection(db, () => canAddCompany(db, me.id)) : { ok: true, plan: null, limit: null, count: 0 };
      // The way to ask for more is the same one every locked feature offers: a message already
      // written, addressed to whoever runs the platform. With no address there is still the
      // subscription screen, so the refusal never ends in a dead end.
      let askHref = '';
      if (room && room.ok === false) {
        try {
          const row = await withConnection(db, () => db.prepare('SELECT email FROM users WHERE is_platform_owner = 1 ORDER BY id LIMIT 1').get());
          const to = row && row.email ? String(row.email) : '';
          const planName = room.plan ? (lang === 'en' ? room.plan.nameEn : room.plan.nameAr) : '';
          if (to) askHref = `mailto:${to}?subject=${encodeURIComponent(t(lang, 'ترقية باقة لإضافة شركة', 'A plan upgrade to add a company'))}&body=${encodeURIComponent(t(lang,
            `أنا على باقة ${planName}، ومسموح لي بـ${room.limit} شركة، وعندي ${room.count}. محتاج باقة تسمح بشركة كمان.`,
            `I am on the ${planName} plan, which covers ${room.limit} companies, and I have ${room.count}. I need a plan that allows one more.`))}`;
        } catch { askHref = ''; }
      }
      page(res, ctx, t(lang, 'شركة جديدة', 'New company'),
        t(lang, 'دفاتر تانية تحت نفس حسابك، وبياناتها لوحدها',
          'Another set of books under your account, with its own data'),
        companyNewBody({
          lang,
          room,
          askHref,
          denied: me && role !== 'owner'
            ? t(lang, 'إنشاء شركة جديدة لمالك الشركة بس.', 'Only the company owner can create another company.')
            : '',
        }), flash);
      return;
    }
    if (!me) { redirect(res, '/?err=' + encodeURIComponent(t(lang, 'إنشاء شركة جديدة محتاج حساب.', 'Creating a company needs an account.'))); return; }
    if (role !== 'owner') {
      redirect(res, '/?err=' + encodeURIComponent(t(lang,
        'إنشاء شركة جديدة لمالك الشركة بس.', 'Only the company owner can create another company.')));
      return;
    }
    const room = await withConnection(db, () => canAddCompany(db, me.id));
    // The refusal is the page, not a redirect with a sentence: the person sees the number their
    // plan covers and the way to ask for more, in the same shape as every other locked feature.
    if (!room.ok) { redirect(res, '/companies/new?err=' + encodeURIComponent(t(lang, room.messageAr, room.messageEn))); return; }
    const body = await readBody(req);
    const nameAr = String(body.name_ar || '').trim();
    const nameEn = String(body.name_en || '').trim() || nameAr;
    const rin = String(body.rin || '').trim();
    if (!nameAr || !rin) {
      redirect(res, '/companies/new?err=' + encodeURIComponent(t(lang,
        'اسم الشركة ورقم التسجيل الضريبي مطلوبان.', 'The company name and tax number are required.')));
      return;
    }
    let made;
    try {
      made = await tx(db, async () => {
        // The one INSERT into companies that has no company yet: the row being made. Named, not
        // allowed by an empty setting, and closed again as soon as the id exists.
        await setSignupWindow(db);
        const r = await db.prepare(`INSERT INTO companies (name_ar, name_en, rin, activity_code, created_at)
                                    VALUES (?, ?, ?, ?, ?)`)
          .run(nameAr, nameEn, rin, String(body.activity_code || '6201'), new Date().toISOString());
        await setSignupWindow(db, false);
        const newId = Number(r.lastInsertRowid);
        await ensureAccountingDefaults(db, newId);
        await mountHandsChart(db, newId);
        await Inv.ensureInventory(db, newId);
        // The plan the person already holds covers the new company - the limit is counted per
        // person - so the new books sit on the same plan instead of starting a second trial.
        await L.setSetting(db, newId, 'plan', room.plan.code);
        await Auth.addMember(db, { userId: me.id, companyId: newId, role: 'owner' });
        return newId;
      });
    } catch (error) {
      console.error('companies: create failed', error && (error.stack || error.message || String(error)));
      redirect(res, '/companies/new?err=' + encodeURIComponent(t(lang,
        'الشركة ماتعملتش. راجع البيانات وجرّب تاني.', 'The company was not created. Check the details and try again.')));
      return;
    }
    await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                      VALUES (?, 'companies', ?, 'create', ?, ?, ?)`)
      .run(Number(made), String(made), String(me.id), new Date().toISOString(), JSON.stringify({ plan: room.plan.code, from: companyId })));
    // Straight into the new books: the person made them to work in them, and the switch is the same
    // one the company menu uses, so there is no second way to change company.
    redirect(res, `/switch?company=${made}`);
    return;
  }

  // ---- the assistant: answers from the guide and from the company's own numbers
  if (url.pathname === '/assistant' && req.method === 'GET') {
    if (lockedModule('assistant')) { await refuseLocked('assistant'); return; }
    const question = String(url.searchParams.get('q') || '').trim();
    const result = await ask(db, companyId, { question, lang, role });
    page(res, ctx, t(lang, 'المساعد', 'Assistant'),
      t(lang, 'اسأل عن شاشة، أو عن رقم في دفاترك', 'Ask about a screen, or about a number in your books'),
      assistantBody({ lang, question, result }), flash);
    return;
  }

  // The list under the top bar's search field: three letters, and the accounts, contacts and
  // invoice numbers that match. It answers with rows rather than a page, so the field stays where
  // it is and the person picks a record instead of typing one and pressing enter.
  if (url.pathname === '/api/search/suggest' && req.method === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim();
    if (!companyId || q.length < 3) { sendJson(res, 200, { items: [] }); return; }
    try {
      const found = await L.searchSuggest(db, companyId, q);
      sendJson(res, 200, { items: C.searchSuggestItems({ lang, ...found }) });
    } catch (error) {
      // A half-typed word is not an error a person can act on: the list stays empty and the
      // detail goes to the log.
      console.error('search suggest failed', error && (error.stack || error.message || String(error)));
      sendJson(res, 200, { items: [] });
    }
    return;
  }

  // The same question the screen answers, for the circle that lives on every page. One answer, one
  // source named: the panel must not become a second assistant with its own opinions.
  if (url.pathname === '/assistant/ask' && req.method === 'GET') {
    if (lockedModule('assistant')) { sendJson(res, 403, { error: 'locked' }); return; }
    const question = String(url.searchParams.get('q') || '').trim();
    try {
      const result = await ask(db, companyId, { question, lang, role });
      sendJson(res, 200, {
        question,
        answer: (result && result.answer) || '',
        source: (result && result.source) || '',
        href: (result && result.href) || '',
      });
    } catch (error) {
      // A driver's sentence is not an answer. The detail goes to the log and the panel says what a
      // person can act on: try again.
      console.error('assistant: ask failed', error && (error.stack || error.message || String(error)));
      sendJson(res, 500, { error: 'assistant_failed' });
    }
    return;
  }

  // ---- the sessions this account is signed in on
  // With auth on, an anonymous request never reaches here: the gate above sends it to the door.
  // In the demo (no auth) there is no account to list, so the page says that instead of failing.
  if (url.pathname === '/account/sessions' && req.method === 'GET') {
    // A driver error must never reach the person as the database's own sentence: it names
    // columns and types, and it is not something they can act on. The detail goes to the log.
    let rows = [];
    try {
      rows = session && session.user
        ? await listSessions(db, session.user.id, cookies.qayd_session || '') : [];
    } catch (error) {
      console.error('sessions: the list could not be read', error && error.message ? error.message : error);
      page(res, ctx, t(lang, 'الجلسات والأجهزة', 'Sessions and devices'),
        t(lang, 'من أين الحساب مفتوح الآن', 'Where this account is signed in'),
        `<div class="q-note q-note-bad">${esc(t(lang,
          'تعذر قراءة الجلسات دلوقتي. جرّب تاني بعد شوية.',
          'The sessions could not be read just now. Try again in a moment.'))}</div>`, flash);
      return;
    }
    page(res, ctx, t(lang, 'الجلسات والأجهزة', 'Sessions and devices'),
      t(lang, 'من أين الحساب مفتوح الآن', 'Where this account is signed in'),
      sessionsBody({ lang, sessions: rows.map((s) => ({ ...s, device: describeDevice(s.userAgent) })) }), flash);
    return;
  }
  if (url.pathname === '/account/two-factor' && req.method === 'GET') {
    if (!session || !session.user) { redirect(res, '/signin'); return; }
    const state = await totpState(db, session.user.id);
    const left = state.enabled ? await recoveryCodesLeft(db, session.user.id) : 0;
    page(res, ctx, t(lang, 'التحقق بخطوتين', 'Two-factor'),
      t(lang, 'خطوة تانية عند الدخول', 'A second step at sign-in'),
      twoFactorBody({ lang, state: { ...state, codesLeft: left } }), flash);
    return;
  }
  if (url.pathname === '/account/two-factor/start' && req.method === 'POST') {
    if (!session || !session.user) { redirect(res, '/signin'); return; }
    const started = await beginTotp(db, session.user.id, session.user.email);
    page(res, ctx, t(lang, 'التحقق بخطوتين', 'Two-factor'),
      t(lang, 'خطوة تانية عند الدخول', 'A second step at sign-in'),
      twoFactorBody({ lang, state: { enabled: false, pending: true }, secret: started.secret, otpauth: started.otpauth }), flash);
    return;
  }
  if (url.pathname === '/account/two-factor/confirm' && req.method === 'POST') {
    if (!session || !session.user) { redirect(res, '/signin'); return; }
    const body = await readBody(req);
    try {
      await confirmTotp(db, session.user.id, String(body.code || ''));
    } catch (error) {
      const state = await totpState(db, session.user.id);
      const row = await db.prepare('SELECT secret FROM user_totp WHERE user_id = ?').get(session.user.id);
      page(res, ctx, t(lang, 'التحقق بخطوتين', 'Two-factor'),
        t(lang, 'خطوة تانية عند الدخول', 'A second step at sign-in'),
        twoFactorBody({ lang, state, secret: row ? row.secret : '',
          otpauth: row ? `otpauth://totp/${encodeURIComponent(`Qayd:${session.user.email}`)}?secret=${row.secret}` : '',
          error: t(lang, 'الكود مش صح. جرّب الكود اللي في التطبيق دلوقتي.', 'That code is not right. Try the code the app shows now.') }), flash);
      return;
    }
    // Turning the second step on signs every other device out, and this one gets a fresh session:
    // a session opened before two-factor existed would otherwise walk past the thing it protects.
    await withConnection(db, () => Auth.revokeAllSessions(db, session.user.id));
    const fresh2fa = await withConnection(db, () => Auth.createSession(db, session.user.id, {
      ip: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.socket.remoteAddress || ''),
      userAgent: String(req.headers['user-agent'] || ''),
    }));
    const maxAge2fa = Math.max(60, Math.floor((new Date(fresh2fa.expiresAt).getTime() - Date.now()) / 1000));
    res.setHeader('Set-Cookie', sessionCookie(fresh2fa.token, maxAge2fa));
    // The codes are shown once, in this answer, and never again: a redirect would lose them.
    const codes = await issueRecoveryCodes(db, session.user.id);
    page(res, ctx, t(lang, 'التحقق بخطوتين', 'Two-factor'),
      t(lang, 'خطوة تانية عند الدخول', 'A second step at sign-in'),
      twoFactorBody({ lang, state: { enabled: true }, recoveryCodes: codes }), flash);
    return;
  }
  if (url.pathname === '/account/two-factor/codes' && req.method === 'POST') {
    if (!session || !session.user) { redirect(res, '/signin'); return; }
    const state = await totpState(db, session.user.id);
    if (!state.enabled) { redirect(res, '/account/two-factor'); return; }
    const codes = await issueRecoveryCodes(db, session.user.id);
    page(res, ctx, t(lang, 'التحقق بخطوتين', 'Two-factor'),
      t(lang, 'خطوة تانية عند الدخول', 'A second step at sign-in'),
      twoFactorBody({ lang, state, recoveryCodes: codes }), flash);
    return;
  }
  if (url.pathname === '/account/two-factor/off' && req.method === 'POST') {
    if (!session || !session.user) { redirect(res, '/signin'); return; }
    const body = await readBody(req);
    const ok = await secondFactorOk(db, session.user.id, String(body.code || ''));
    if (!ok) {
      page(res, ctx, t(lang, 'التحقق بخطوتين', 'Two-factor'),
        t(lang, 'خطوة تانية عند الدخول', 'A second step at sign-in'),
        twoFactorBody({ lang, state: { enabled: true },
          error: t(lang, 'الكود مش صح، فالتحقق بخطوتين فضل شغّال.', 'That code is not right, so two-factor stays on.') }), flash);
      return;
    }
    await disableTotp(db, session.user.id);
    await withConnection(db, () => Auth.revokeAllSessions(db, session.user.id));
    const freshOff = await withConnection(db, () => Auth.createSession(db, session.user.id, {
      ip: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.socket.remoteAddress || ''),
      userAgent: String(req.headers['user-agent'] || ''),
    }));
    const maxAgeOff = Math.max(60, Math.floor((new Date(freshOff.expiresAt).getTime() - Date.now()) / 1000));
    redirect(res, '/account/two-factor?ok=' + encodeURIComponent(t(lang, 'اتوقف التحقق بخطوتين.', 'Two-factor is off.')), [sessionCookie(freshOff.token, maxAgeOff)]);
    return;
  }
  if (url.pathname === '/account/sessions/revoke' && req.method === 'POST') {
    if (!session || !session.user) { redirect(res, '/account/sessions'); return; }
    const body = await readBody(req);
    const rows = await listSessions(db, session.user.id, cookies.qayd_session || '');
    const target = rows.find((s) => s.id === String(body.id || ''));
    if (target) {
      const ended = await revokeSession(db, session.user.id, target.tokenHash);
      // Ending one session is the same security act as ending the others, and it leaves the same
      // kind of gap when nothing is written: the screen said the session ended, and an audit months
      // later cannot say who ended it or when. Only a session that actually ended is logged.
      if (ended) {
        await withConnection(db, () => L.audit(db, companyId, 'session', session.user.id, 'revoke',
          auditActor(ctx), { revoked: ended }));
      }
    }
    redirect(res, '/account/sessions?ok=' + encodeURIComponent(t(lang, 'تم إنهاء الجلسة', 'That session was ended')));
    return;
  }
  if (url.pathname === '/account/password' && req.method === 'GET') {
    if (!session || !session.user) { redirect(res, '/signin'); return; }
    page(res, ctx, t(lang, 'تغيير كلمة المرور', 'Change your password'),
      t(lang, 'كلمة مرورك أنت، مش كلمة مرور حد تاني', 'Your own password, not anyone else'),
      passwordBody({ lang, err: url.searchParams.get('err') || '' }), flash);
    return;
  }
  if (url.pathname === '/account/password' && req.method === 'POST') {
    if (!session || !session.user) { redirect(res, '/signin'); return; }
    const body = await readBody(req);
    const current = String(body.current || '');
    const next = String(body.password || '');
    const confirm = String(body.confirm || '');
    const back = (msg) => redirect(res, '/account/password?err=' + encodeURIComponent(msg));
    const me = await withConnection(db, () => Auth.getUser(db, session.user.id));
    if (!me) { redirect(res, '/signin'); return; }
    // The current password is asked for even though the session already says who this is: a
    // laptop left open must not hand the account to whoever walks past it.
    if (!Auth.verifyPassword(current, me.password_hash)) {
      back(t(lang, 'كلمة المرور الحالية مش صح.', 'That is not the current password.'));
      return;
    }
    if (next !== confirm) {
      back(t(lang, 'كلمتا المرور الجديدتان مش زي بعض.', 'The two new passwords are not the same.'));
      return;
    }
    const problem = passwordProblem(next);
    if (problem) {
      back(t(lang, REASONS[problem].ar, REASONS[problem].en));
      return;
    }
    await withConnection(db, () => Auth.setPassword(db, me.id, next));
    // Every other device signs out, and this one gets a fresh session: a password change is the
    // moment someone believes their account was opened by somebody else.
    await withConnection(db, () => Auth.revokeAllSessions(db, me.id));
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.socket.remoteAddress || '');
    const userAgent = String(req.headers['user-agent'] || '');
    const fresh = await withConnection(db, () => Auth.createSession(db, me.id, { ip, userAgent }));
    const maxAge = Math.max(60, Math.floor((new Date(fresh.expiresAt).getTime() - Date.now()) / 1000));
    await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                      VALUES (?, 'users', ?, 'password_change', ?, ?, ?)`)
      .run(companyId || null, String(me.id), String(me.id), new Date().toISOString(), JSON.stringify({ by: 'self' })));
    redirect(res, '/account/password?ok=' + encodeURIComponent(t(lang, 'اتغيرت كلمة المرور', 'Your password was changed')), [sessionCookie(fresh.token, maxAge)]);
    return;
  }

  if (url.pathname === '/people/password' && req.method === 'POST') {
    // The owner resets a member's password from the members list, because there is no other way
    // back in for that member today, and the lockout screen sends them here.
    if (!session || !session.user || !companyId) { redirect(res, '/people'); return; }
    const body = await readBody(req);
    const raw = String(body.user_id == null ? '' : body.user_id).trim();
    // A value that is not an id is not a person, and it gets the same sentence a stranger gets:
    // telling the two apart would say whether an id exists. It also never reaches the driver,
    // where Postgres would answer 22P02 and the person would see a 500. "Never reaches" is a guard
    // in the code below, not this comment: /^[0-9]+$/ on "abc" used to produce NaN, and NaN is the
    // value that crashed. So a non-number is null here, and null is refused before any query.
    const targetId = /^[0-9]+$/.test(raw) ? Number(raw) : null;
    const fail = (msg) => redirect(res, '/people?err=' + encodeURIComponent(msg));
    if (role !== 'owner' && !platformOwner) {
      fail(t(lang, 'تعيين كلمة مرور عضو من صلاحيات صاحب الشركة.', 'Setting a member password is the company owner job.'));
      return;
    }
    if (!Auth.isId(targetId)) {
      fail(t(lang, 'العضو ده مش في الشركة دي.', 'That person is not a member of this company.'));
      return;
    }
    const theirs = await withConnection(db, () => Auth.memberRole(db, targetId, companyId));
    if (!theirs) {
      fail(t(lang, 'العضو ده مش في الشركة دي.', 'That person is not a member of this company.'));
      return;
    }
    const password = String(body.password || '');
    const problem = passwordProblem(password);
    if (problem) {
      fail(t(lang, REASONS[problem].ar, REASONS[problem].en));
      return;
    }
    await withConnection(db, () => Auth.setPassword(db, targetId, password));
    // Their other devices sign out: a reset exists because the person could not get in.
    await withConnection(db, () => Auth.revokeAllSessions(db, targetId));
    await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
                      VALUES (?, 'users', ?, 'password_reset_by_owner', ?, ?, ?)`)
      .run(companyId, String(targetId), String(session.user.id), new Date().toISOString(), JSON.stringify({ by: 'owner' })));
    redirect(res, '/people?ok=' + encodeURIComponent(t(lang, 'اتعيّنت كلمة مرور مؤقتة، والمفروض العضو يغيّرها.', 'A temporary password is set; the member should change it.')));
    return;
  }

  if (url.pathname === '/account/sessions/revoke-others' && req.method === 'POST') {
    if (!session || !session.user) { redirect(res, '/account/sessions'); return; }
    const ended = await revokeOtherSessions(db, session.user.id, cookies.qayd_session || '');
    // Ending somebody's other sessions is a security act, and the person who did it, how many
    // sessions ended and when belong in the log next to every other change to who can get in. The
    // flash message told the person; the row is what an audit reads months later, when the message
    // is long gone. Measured on the deployed build: sessions were revoked correctly and the audit
    // log held no row for it.
    await withConnection(db, () => L.audit(db, companyId, 'session', session.user.id, 'revoke_others',
      auditActor(ctx), { revoked: ended }));
    redirect(res, '/account/sessions?ok=' + encodeURIComponent(t(lang,
      `تم إنهاء ${ended} جلسة أخرى`, `${ended} other sessions ended`)));
    return;
  }

  // ---- paying for the subscription by transfer
  // The company records the transaction it paid with; the platform owner decides. Nothing here
  // charges anyone: the money moved in Ahmed's own InstaPay app or wallet.
  if (url.pathname === '/billing' && req.method === 'GET') {
    page(res, ctx, t(lang, 'الاشتراك والدفع', 'Subscription and payment'),
      t(lang, 'تحويل على انستاباي أو المحفظة، وتفعيل بعد المراجعة', 'Transfer by InstaPay or wallet, activated after review'),
      billingBody({ lang, claims: await listClaims(db, companyId), sub: ctx.sub }), flash);
    return;
  }
  if (url.pathname === '/billing/claim' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      await createClaim(db, companyId, {
        method: body.method,
        reference: body.reference,
        amountCents: body.amount ? Math.round(Number(String(body.amount).replace(/[^\d.]/g, '')) * 100) : null,
        note: body.note,
        actor: session && session.user ? session.user.id : 0,
      });
      redirect(res, '/billing?ok=' + encodeURIComponent(t(lang,
        'تم تسجيل العملية. التفعيل بيحصل بعد المراجعة.',
        'The payment is recorded. Activation happens after review.')));
    } catch (error) {
      const msg = error instanceof BillingError
        ? (lang === 'en' ? error.messageEn : error.messageAr)
        : t(lang, 'تعذر تسجيل العملية', 'That payment could not be recorded');
      redirect(res, '/billing?err=' + encodeURIComponent(msg));
    }
    return;
  }

  // ---- the cash drawer
  if (url.pathname === '/shift' && req.method === 'GET') {
    const open = await currentShift(db, companyId);
    const totals = open ? await shiftTotals(db, companyId, open) : null;
    page(res, ctx, t(lang, 'الخزينة', 'Cash drawer'),
      t(lang, 'وردية مفتوحة، ومتوقع مقابل معدود', 'The open shift, expected against counted'),
      shiftBody({ lang, shift: open, totals, past: await listShifts(db, companyId) }), flash);
    return;
  }
  if (url.pathname === '/shift/open' && req.method === 'POST') {
    if (await gateWrite('cash_drawer')) return;
    const body = await readBody(req);
    try {
      await openShift(db, companyId, {
        openingCents: parseAmount(body.opening || 0),
        actor: session && session.user ? session.user.id : 0,
      });
      redirect(res, '/shift?ok=' + encodeURIComponent(t(lang, 'الوردية مفتوحة', 'The shift is open')));
    } catch (error) {
      const msg = error instanceof ShiftError ? (lang === 'en' ? error.messageEn : error.messageAr) : t(lang, 'تعذر فتح الوردية', 'The shift could not be opened');
      redirect(res, '/shift?err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/shift/close' && req.method === 'POST') {
    if (await gateWrite('cash_drawer')) return;
    const body = await readBody(req);
    try {
      const done = await closeShift(db, companyId, {
        id: Number(body.id),
        countedCents: parseAmount(body.counted || 0),
        note: body.note,
        actor: session && session.user ? session.user.id : 0,
      });
      redirect(res, '/shift?ok=' + encodeURIComponent(t(lang,
        `الوردية اتقفلت. المتوقع ${(done.expectedCents / 100).toFixed(2)} والمعدود ${(done.countedCents / 100).toFixed(2)}`,
        `Shift closed. Expected ${(done.expectedCents / 100).toFixed(2)}, counted ${(done.countedCents / 100).toFixed(2)}`)));
    } catch (error) {
      const msg = error instanceof ShiftError ? (lang === 'en' ? error.messageEn : error.messageAr) : t(lang, 'تعذر إقفال الوردية', 'The shift could not be closed');
      redirect(res, '/shift?err=' + encodeURIComponent(msg));
    }
    return;
  }

  // ---- reports
  // One export route for every report: the model is built from the same ledger functions the
  // screen uses, so a file can never disagree with the page it came from.
  if (url.pathname.startsWith('/reports/') && url.pathname.endsWith('/export') && req.method === 'GET') {
    const kind = url.pathname.slice('/reports/'.length, -'/export'.length);
    if (!isReport(kind)) {
      send(res, 404, t(lang, 'لا تقرير بهذا الاسم', 'There is no report by that name'));
      return;
    }
    const format = url.searchParams.get('format') || 'xlsx';
    const query = Object.fromEntries(url.searchParams.entries());
    try {
      const model = await REPORTS[kind].build(db, companyId, query);
      const sheets = model.sheets(lang);
      assertWithinLimits(sheets, format);
      const title = lang === 'en' ? REPORTS[kind].title[1] : REPORTS[kind].title[0];
      const subtitle = lang === 'en' ? model.subtitle[1] : model.subtitle[0];
      const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
      if (format === 'csv') {
        const body = csvText(sheets);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="qayd-${kind}-${stamp.slice(0, 10)}.csv"`,
          'Cache-Control': 'no-store, must-revalidate',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(body);
        return;
      }
      if (format === 'print') {
        send(res, 200, printHtml({
          sheets, title, subtitle, lang, generatedAt: stamp,
          company: (company && (lang === 'en' ? company.name_en : company.name_ar)) || '',
        }));
        // The policy for this page is the one every page gets, built from the scripts it carries
        // (src/csp.js). It used to be written here by hand with script-src 'unsafe-inline', which
        // meant a printable report ran under a weaker policy than the screen that produced it - and
        // an enforcing one, while every other page carried only the report-only policy. Two policies
        // for one product is how the stricter one quietly stops being true.
        return;
      }
      const bytes = workbook(sheets);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="qayd-${kind}-${stamp.slice(0, 10)}.xlsx"`,
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(bytes);
      return;
    } catch (error) {
      if (error instanceof ExportLimitError) {
        send(res, 413, error.messageAr && lang !== 'en' ? error.messageAr : error.messageEn);
        return;
      }
      throw error;
    }
  }
  if (url.pathname === '/reports/vat' && req.method === 'GET') {
    const period = url.searchParams.get('period') || (await L.defaultPeriod(db, companyId));
    const periods = await L.listPeriods(db, companyId);
    if (!periods.some((p) => p.period === period)) periods.unshift({ period, status: 'open' });
    const report = await L.vatReport(db, companyId, period);
    const { n: drafts } = await db.prepare("SELECT COUNT(*) AS n FROM v_documents WHERE status = 'draft' AND substr(issue_datetime, 1, 7) = ?").get(period);
    const closeReview = Number(drafts) > 0
      ? alertBox({ tone: 'error', title: t(lang, 'مسودات تمنع إقفال الفترة', 'Drafts prevent closing this period'), body: t(lang, `المسودات في الفترة: ${drafts}`, `Drafts in this period: ${drafts}`) })
      : '';
    const vatFlash = flash.ok ? alertBox({ tone: 'ok', title: flash.ok })
      : flash.err ? alertBox({ tone: 'error', title: flash.err }) : '';
    send(res, 200, shellPage({
      lang, theme, head: HEAD_ICONS, active: '/reports/vat', skel: 'dashboard',
      title: t(lang, 'الإقرار الضريبي', 'VAT summary'),
      demo: !!ctx.demo,
      company, companies, people: canManagePeople, platform: platformOwner,
      me: ctx.me ? ctx.me.name || '' : '', meEmail: ctx.me ? ctx.me.email || '' : '', notif: ctx.notif || 0,
      flash: vatFlash,
      body: exportBar(lang, 'vat', { period }) + closeReview + D.vatBody({ lang, report, periods: periods.length ? periods : [{ period }] }),
    }));
    return;
  }
  if (url.pathname === '/reports/trial-balance' && req.method === 'GET') {
    const asOf = dayOrThrow(url.searchParams.get('as-of') || todayIso());
    const tb = await L.trialBalance(db, companyId, asOf);
    page(res, ctx, t(lang, 'ميزان المراجعة', 'Trial balance'), null,
      exportBar(lang, 'trial-balance', { 'as-of': asOf }) + D.trialBody({ lang, tb, asOf }), flash);
    return;
  }

  if (url.pathname === '/reports/income' && req.method === 'GET') {
    const periods = await L.listPeriods(db, companyId);
    const period = url.searchParams.get('period') || (await L.defaultPeriod(db, companyId));
    // The month the figures are for has to be in the control above them. A period list that comes
    // only from the periods table can leave it out, and then the report is computed for one month
    // while the select shows another - which is how a December report opened on January and read
    // zero. Adding the computed month to the list makes the label unable to disagree with the data.
    if (!periods.some((p) => String(p.period) === String(period))) periods.unshift({ period });
    const range = L.periodRange(period);
    const stmt = await L.incomeStatement(db, companyId, range.from, range.to);
    // Comparison period: whatever was asked for, or the month before, so the statement can
    // be read against something without anyone choosing it first.
    const comparePeriod = url.searchParams.get('compare') || L.previousPeriod(period);
    const compareRange = L.periodRange(comparePeriod);
    const cmp = comparePeriod === period ? null
      : await L.incomeStatement(db, companyId, compareRange.from, compareRange.to);
    page(res, ctx, t(lang, 'قائمة الدخل', 'Income statement'),
      t(lang, 'من نفس القيود، لنفس الفترة', 'From the same entries, for the same period'),
      exportBar(lang, 'income', { period, compare: comparePeriod }) + D.incomeBody({ lang, stmt, period, cmp, comparePeriod, periods: periods.length ? periods : [{ period }] }), flash);
    return;
  }
  if (url.pathname === '/reports/vat-year' && req.method === 'GET') {
    const year = String(url.searchParams.get('year') || todayIso().slice(0, 4)).replace(/[^0-9]/g, '').slice(0, 4)
      || todayIso().slice(0, 4);
    const report = await VY.vatYear(db, companyId, year);
    const thisYear = Number(todayIso().slice(0, 4));
    const years = [thisYear, thisYear - 1, thisYear - 2, Number(year)].filter((y, i, a) => a.indexOf(y) === i)
      .sort((a, b) => b - a).map(String);
    page(res, ctx, t(lang, 'ضريبة القيمة المضافة للسنة', 'VAT for the year'), t(lang, 'اثنا عشر شهرًا، وكل شهر هو تقريره', 'Twelve months, each one its own report'),
      exportBar(lang, 'vat-year', { year }) + VYP.vatYearBody({ lang, report, years }), flash);
    return;
  }
  if (url.pathname === '/reports/vat-year/print' && req.method === 'GET') {
    const year = String(url.searchParams.get('year') || todayIso().slice(0, 4)).replace(/[^0-9]/g, '').slice(0, 4)
      || todayIso().slice(0, 4);
    const report = await VY.vatYear(db, companyId, year);
    send(res, 200, VYP.printVatYearPage({ lang, report, company }));
    return;
  }
  if (url.pathname === '/reports/eta' && req.method === 'GET') {
    const to = dayOrThrow(url.searchParams.get('to') || todayIso());
    const from = dayOrThrow(url.searchParams.get('from') || `${to.slice(0, 4)}-01-01`);
    const state = ETA_STATE_LABEL[url.searchParams.get('state')] ? url.searchParams.get('state') : null;
    const report = await ER.etaReport(db, companyId, { from, to, state });
    page(res, ctx, t(lang, 'حالة الإرسال للمصلحة', 'Submission to the authority'), t(lang, 'كل مستند صادر، وواقف فين في الطريق', 'Every issued document, and where it stands on the way'),
      exportBar(lang, 'eta', { from, to, ...(state ? { state } : {}) }) + ERP.etaReportBody({ lang, report }), flash);
    return;
  }
  if (url.pathname === '/reports/ledger' && req.method === 'GET') {
    const to = dayOrThrow(url.searchParams.get('to') || todayIso());
    const from = dayOrThrow(url.searchParams.get('from') || `${to.slice(0, 7)}-01`);
    const code = String(url.searchParams.get('code') || '').replace(/[^0-9]/g, '') || null;
    const book = await GL.generalLedger(db, companyId, { from, to, code });
    const allAccounts = await db.prepare('SELECT code, name_ar, name_en FROM v_accounts WHERE postable = 1 ORDER BY code').all();
    page(res, ctx, t(lang, 'دفتر الأستاذ العام', 'General ledger'), t(lang, 'الدفتر كله، حسابًا حسابًا', 'The whole book, account by account'),
      exportBar(lang, 'ledger', { from, to, ...(code ? { code } : {}) }) + GLP.generalLedgerBody({ lang, book, accounts: allAccounts }), flash);
    return;
  }
  if (url.pathname === '/reports/cash-flow' && req.method === 'GET') {
    const to = dayOrThrow(url.searchParams.get('to') || todayIso());
    // The default range is the year the reader is in, to the day: a cash-flow statement is read
    // against a year, and a single month hides the investing and financing lines entirely.
    const from = dayOrThrow(url.searchParams.get('from') || `${to.slice(0, 4)}-01-01`);
    const report = await CF.cashFlow(db, companyId, { from, to });
    page(res, ctx, t(lang, 'التدفقات النقدية', 'Cash flow'), t(lang, 'الفلوس اللي دخلت وخرجت، ومن أنهي باب', 'Money in and out, and through which door'),
      exportBar(lang, 'cash-flow', { from, to }) + CFP.cashFlowBody({ lang, report }), flash);
    return;
  }
  if (url.pathname === '/reports/aging' && req.method === 'GET') {
    const asOf = dayOrThrow(url.searchParams.get('as-of') || todayIso());
    const side = ['all', 'receivable', 'payable'].includes(url.searchParams.get('side')) ? url.searchParams.get('side') : 'all';
    const report = await AG.agingReport(db, companyId, { asOf, side });
    page(res, ctx, t(lang, 'أعمار الديون', 'Aging'), t(lang, 'من عليه فلوس، ومن إمتى', 'Who owes what, and for how long'),
      exportBar(lang, 'aging', { 'as-of': asOf, side }) + AGP.agingBody({ lang, report }), flash);
    return;
  }
  if (url.pathname === '/reports/cost-centers' && req.method === 'GET') {
    const periods = await L.listPeriods(db, companyId);
    const period = url.searchParams.get('period') || (await L.latestEntryPeriod(db, companyId)) || todayIso().slice(0, 7);
    const report = await L.costCenterReport(db, companyId, period);
    page(res, ctx, t(lang, 'التقرير حسب مركز التكلفة', 'Report by cost centre'),
      t(lang, 'ما أنتجه كل جزء من النشاط وما تحمّله من مصروف', 'What each part of the business earned and what it carried'),
      exportBar(lang, 'cost-centers', { period }) + D.costCenterReportBody({ lang, report, periods: periods.length ? periods : [{ period }] }), flash);
    return;
  }
  const ccMv = url.pathname.match(/^\/reports\/cost-centers\/([A-Za-z0-9-]+)$/);
  if (ccMv && req.method === 'GET') {
    const periods = await L.listPeriods(db, companyId);
    const period = url.searchParams.get('period') || (await L.latestEntryPeriod(db, companyId)) || todayIso().slice(0, 7);
    const mv = await L.costCenterMovements(db, companyId, ccMv[1], period);
    const title = mv.center ? `${mv.center.code} — ${lang === 'en' ? mv.center.name_en : mv.center.name_ar}` : t(lang, 'بدون مركز تكلفة', 'No cost centre');
    page(res, ctx, title, t(lang, 'حركة المركز في الفترة', 'The cost centre movements in the period'),
      D.costCenterMovementsBody({ lang, mv, periods: periods.length ? periods : [{ period }] }), flash);
    return;
  }

  m = url.pathname.match(/^\/reports\/account\/([0-9A-Za-z]+)$/);
  if (m && req.method === 'GET') {
    const period = url.searchParams.get('period') || (await L.latestEntryPeriod(db, companyId)) || todayIso().slice(0, 7);
    const mv = await L.accountMovements(db, companyId, m[1], period);
    const periods = await L.listPeriods(db, companyId);
    const name = lang === 'en' ? mv.account.name_en : mv.account.name_ar;
    page(res, ctx, `${mv.account.code} — ${name}`, t(lang, 'حركة الحساب في الفترة', 'The account movements in the period'),
      D.accountBody({ lang, mv, periods: periods.length ? periods : [{ period }] }), flash);
    return;
  }

  if (url.pathname === '/reports/balance-sheet' && req.method === 'GET') {
    // Default to the last date anything was posted, so the statement covers the whole
    // ledger instead of stopping at midnight and looking short.
    const asOf = dayOrThrow(url.searchParams.get('as-of') || (await L.latestEntryDate(db, companyId)) || todayIso());
    const bs = await L.balanceSheet(db, companyId, asOf);
    page(res, ctx, t(lang, 'الميزانية العمومية', 'Balance sheet'),
      t(lang, 'الأصول = الالتزامات + حقوق الملكية', 'Assets = liabilities + equity'),
      exportBar(lang, 'balance-sheet', { 'as-of': bs.asOf || todayIso() }) + D.balanceSheetBody({ lang, bs }), flash);
    return;
  }

  // ---- cost centres
  // ---- point of sale
  if (url.pathname === '/pos' && req.method === 'GET') {
    if (lockedModule('pos')) { await refuseLocked('pos'); return; }
    const branches = await Inv.ensureInventory(db, companyId);
    const partners = await L.listPartners(db, companyId, 'customer');
    const lastId = Number(url.searchParams.get('doc')) || 0;
    const lastSale = lastId ? await withConnection(db, () => db.prepare('SELECT id, doc_no, total_cents FROM v_documents WHERE id = ?').get(lastId)) : null;
    page(res, ctx, t(lang, 'نقطة البيع', 'Point of sale'),
      t(lang, 'اضغط الصنف، حصّل، واطبع الإيصال. الفاتورة والقيد والتحصيل مرة واحدة', 'Tap the item, take the money, print the receipt. Invoice, entry and payment in one go'),
      posBody({
        lang,
        items: await L.listItems(db, companyId),
        branches,
        partners,
        taxCodes: await L.listTaxCodes(db, companyId),
        today: todayIso(),
        lastSale,
        // One token per cart, made when the page opens: two taps on pay carry the same one and are
        // one sale. A new cart is a new page and a new token.
        token: randomUUID(),
      }), flash);
    return;
  }
  if (url.pathname === '/pos/sell' && req.method === 'POST') {
    // The till is refused before the body is read: a sale that was never going to be recorded must
    // not touch stock, a document or the drawer on its way to the refusal.
    if (await gateWrite('pos')) return;
    const body = await readBody(req);
    // Every sale carries the cart's token. A request without one did not come from the till, and a
    // till sale with no token is a sale nothing stops from happening twice.
    if (!String(body.cart_token || '').trim()) {
      sendJson(res, 400, {
        error: 'token_required',
        message: 'A sale has to come from the till screen; this request carried no cart token',
        message_ar: 'البيعة لازم تيجي من شاشة الكاشير نفسها، والطلب ده مفيهوش توكن',
      });
      return;
    }
    try {
      const payload = JSON.parse(String(body.payload || '[]'));
      if (!Array.isArray(payload) || !payload.length) throw Object.assign(new Error('empty'), { ar: 'السلة فاضية', en: 'The cart is empty' });
      const sale = await L.posSale(db, companyId, {
        partner_id: Number(body.partner_id),
        branch_id: Number(body.branch_id),
        method: body.method,
        issue_datetime: body.issue_date ? `${dayOrThrow(body.issue_date)}T09:00:00.000Z` : cairoInstant(todayIso()),
        client_token: body.cart_token,
        lines: payload,
      }, auditActor(ctx));
      const done = sale.replayed
        ? t(lang, 'البيعة دي اتسجلت قبل كده، ودي نفس الفاتورة', 'This sale was already recorded; here is the same invoice')
        : t(lang, 'تم البيع والتحصيل', 'Sold and paid');
      redirect(res, `/pos?doc=${sale.document_id}&ok=` + encodeURIComponent(done));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : (err && err.message === 'empty' ? t(lang, 'السلة فاضية', 'The cart is empty') : t(lang, 'لم يتم البيع', 'That sale did not go through'));
      // An empty cart belongs to the cart, so the message sits on it rather than only at the top.
      redirect(res, '/pos?err=' + encodeURIComponent(msg) + errf(err && err.message === 'empty' ? 'lines' : fieldForError(err && err.code)));
    }
    return;
  }
  const receiptMv = url.pathname.match(/^\/invoices\/(\d+)\/receipt$/);
  if (receiptMv && req.method === 'GET') {
    const id = Number(receiptMv[1]);
    // The receipt needs the buyer as well as the document: the registration number of a
    // registered business, or the plain statement that the buyer is an individual.
    const detail = await withConnection(db, () => L.getDocument(db, companyId, id));
    if (!detail) { send(res, 404, refusalPage({ lang, title: t(lang, 'الإيصال غير موجود', 'Receipt not found'), body: t(lang, 'لا يوجد مستند بهذا الرقم.', 'There is no document with that number.'), href: '/pos', cta: t(lang, 'إلى نقطة البيع', 'To the point of sale') })); return; }
    const doc = detail.doc;
    const lines = detail.lines;
    const payment = await withConnection(db, () => db.prepare('SELECT * FROM v_payments WHERE document_id = ? ORDER BY id DESC LIMIT 1').get(id));
    const company = await L.getCompany(db, companyId);
    send(res, 200, layout({
      lang, company, headerCompany: company, companies: [], active: '/pos',
      title: t(lang, 'إيصال', 'Receipt'), subtitle: '', theme,
      body: receiptBody({ lang, company, doc, lines, payment, etaEnabled: await etaEnabled(db, companyId) }),
      hideTop: true, people: false, platform: false, me: null, notif: 0,
    }));
    return;
  }

  // ---- payroll
  if (url.pathname === '/payroll' && req.method === 'GET') {
    const employees = await Pay.listEmployees(db, companyId);
    const runs = await Pay.listRuns(db, companyId);
    const latest = runs[0];
    const lines = latest ? await Pay.runLines(db, companyId, latest.id) : [];
    const month = new Date().toISOString().slice(0, 7);
    // The row the run will use for this month: the screen's numbers, its source and the fact that a
    // new year's figures may still be an announcement rather than a published decision all come from
    // it, so the card cannot tell a company something the run will not do.
    const band = Pay.insurancePeriodFor(month);
    const insurance = await Pay.insuranceSettings(db, companyId, band);
    page(res, ctx, t(lang, 'المرتبات', 'Payroll'),
      t(lang, 'موظفوك، ومرتب الشهر، والقيد الذي يرحّله', 'Your staff, the month, and the entry it posts'),
      payrollBody({ lang, employees, runs, lines, rates: Pay.PAYROLL_RATES, insurance, band,
        // The share is the company's own setting and a new year does not move it, so a January run
        // would be computed on last year's share in silence. The screen says so; nothing changes it.
        shareNotice: Pay.staleShareNotice({ employee_bp: insurance.employee_bp, is_default: insurance.is_default, period: month }),
        period: month, today: todayIso(), values: draftValues(url) }) + importPanel({ lang, entity: 'employees', title: 'employees' }), flash);
    return;
  }
  if (url.pathname === '/payroll/employee' && req.method === 'POST') {
    if (await gateWrite('payroll')) return;
    const body = await readBody(req);
    try {
      await Pay.addEmployee(db, companyId, {
        code: body.code,
        name_ar: body.name_ar,
        name_en: body.name_en,
        hired_on: body.hired_on ? dayOrThrow(body.hired_on) : null,
        gross_cents: Math.round(Number(String(body.gross || '0').replace(/,/g, '')) * 100),
        insured: body.insured ? true : false,
      }, auditActor(ctx));
      redirect(res, '/payroll?ok=' + encodeURIComponent(t(lang, 'تمت إضافة الموظف', 'Employee added')));
    } catch (err) {
      const msgs = {
        employee_code_required: ['كود الموظف مطلوب', 'The employee code is required'],
        employee_name_required: ['اسم الموظف مطلوب', 'The employee name is required'],
        employee_gross_required: ['الراتب لازم يكون أكبر من صفر', 'The gross must be more than zero'],
        employee_code_taken: ['الكود مستخدم لموظف آخر', 'That code is already used by another employee'],
      };
      const pair = msgs[err && err.message];
      const msg = pair ? t(lang, pair[0], pair[1]) : t(lang, 'تعذر إضافة الموظف', 'That employee was not added');
      const field = { employee_code_required: 'code', employee_code_taken: 'code',
        employee_name_required: 'name_ar', employee_gross_required: 'gross' }[err && err.message] || null;
      redirect(res, withDraft('/payroll?err=' + encodeURIComponent(msg) + errf(field), body));
    }
    return;
  }
  if (url.pathname === '/payroll/insurance' && req.method === 'POST') {
    if (await gateWrite('payroll')) return;
    const body = await readBody(req);
    const actor = ctx.me ? (ctx.me.name || ctx.me.email || 'owner') : 'owner';
    try {
      // The screen sends percentages; the store keeps basis points so a half percent is exact.
      const pct = (v) => Math.round(Number(String(v).replace(',', '.')) * 100);
      const out = await Pay.setInsuranceRate(db, companyId, { employee_bp: pct(body.employee), employer_bp: pct(body.employer) }, actor);
      redirect(res, '/payroll?ok=' + encodeURIComponent(t(lang,
        `تم تأكيد نسبة التأمينات: ${out.employee_bp / 100}% على العامل و${out.employer_bp / 100}% على صاحب العمل`,
        `Insurance confirmed: ${out.employee_bp / 100}% employee, ${out.employer_bp / 100}% employer`)));
    } catch (error) {
      const msg = error && error.message === 'insurance_rate_out_of_range'
        ? t(lang, 'النسبة لازم تكون بين 0% و50%', 'The rate has to be between 0% and 50%')
        : t(lang, 'لم تُحفظ النسبة', 'The rate was not saved');
      redirect(res, '/payroll?err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/payroll/run' && req.method === 'POST') {
    if (await gateWrite('payroll')) return;
    const body = await readBody(req);
    try {
      const out = await Pay.runPayroll(db, companyId, body.period, auditActor(ctx));
      redirect(res, '/payroll?ok=' + encodeURIComponent(t(lang,
        `تم ترحيل مرتب ${body.period}: قيد رقم ${out.entry_no}`, `Payroll ${body.period} posted: entry ${out.entry_no}`)) + '&entry=' + out.entry_id);
    } catch (err) {
      const msgs = {
        payroll_rates_unverified: ['أسعار الضريبة والتأمينات لم تُعتمد بعد', 'The tax and insurance rates are not confirmed yet'],
        payroll_insurance_unconfirmed: ['أكّد نسبة التأمينات للشركة قبل الترحيل', 'Confirm the insurance share for this company before a run posts'],
        payroll_no_employees: ['أضف موظفًا أولًا', 'Add an employee first'],
        payroll_already_posted: ['مرتب هذا الشهر مرحَّل بالفعل', 'This month is already posted'],
        bad_period: ['الشهر غير صحيح', 'Invalid month'],
      };
      const pair = msgs[err && err.message];
      const msg = pair ? t(lang, pair[0], pair[1]) : t(lang, 'تعذر ترحيل المرتب', 'That run did not post');
      const field = ['bad_period', 'payroll_already_posted'].includes(err && err.message) ? 'period' : null;
      redirect(res, '/payroll?err=' + encodeURIComponent(msg) + errf(field));
    }
    return;
  }

  // ---- inventory
  if (url.pathname === '/inventory' && req.method === 'GET') {
    const branches = await Inv.ensureInventory(db, companyId);
    const items = await L.listItems(db, companyId);
    const units = await Inv.listUnits(db, companyId);
    const stock = await Inv.stockOnHand(db, companyId, {});
    const movements = await Inv.listMovements(db, companyId, { limit: 40 });
    const drift = await stockDrift(db, companyId);
    const zeroValue = await zeroValueStock(db, companyId);
    page(res, ctx, t(lang, 'المخزون', 'Stock'),
      t(lang, 'ما عندك، وفي أي فرع، وكل حركة وصلت به إلى هنا', 'What you hold, in which branch, and every movement that got it there'),
      inventoryBody({ lang, items, branches, units, movements, stock, branchId: null, today: todayIso(), drift, values: draftValues(url), zeroValue })
        + importPanel({ lang, entity: 'branches', title: 'branches' })
        + importPanel({ lang, entity: 'opening-stock', title: 'opening-stock' }), flash);
    return;
  }
  // Purchase orders: the list, the form, one order, and the two writes that move it.
  if (url.pathname === '/purchase-orders' && req.method === 'GET') {
    const orders = await withConnection(db, () => db.prepare(`SELECT po.*, p.name_ar AS supplier_ar, p.name_en AS supplier_en,
        (SELECT COALESCE(SUM(l.quantity_milli), 0) FROM purchase_order_lines l WHERE l.company_id = po.company_id AND l.po_id = po.id) AS ordered_milli,
        (SELECT COALESCE(SUM(l.received_milli), 0) FROM purchase_order_lines l WHERE l.company_id = po.company_id AND l.po_id = po.id) AS received_milli,
        (SELECT COALESCE(SUM(l.quantity_milli * l.unit_price_cents), 0) / 1000 FROM purchase_order_lines l WHERE l.company_id = po.company_id AND l.po_id = po.id) AS total_cents
      FROM purchase_orders po JOIN partners p ON p.company_id = po.company_id AND p.id = po.partner_id
      WHERE po.company_id = ? ORDER BY po.year DESC, po.po_no DESC LIMIT 200`).all(companyId));
    page(res, ctx, t(lang, 'أوامر الشراء', 'Purchase orders'),
      t(lang, 'الأمر اللي بيتبعت للمورد، وإيه اللي وصل منه', 'What was ordered from a supplier, and what has arrived'),
      PP.purchaseOrdersBody({ lang, orders }), flash);
    return;
  }
  if (url.pathname === '/purchase-orders/new' && req.method === 'GET') {
    page(res, ctx, t(lang, 'أمر شراء جديد', 'New purchase order'),
      t(lang, 'الأمر ما بيمسش الدفاتر: القيد بيتولد من فاتورة المورد بعد الاستلام', 'An order touches no books: the entry comes from the supplier bill, after the receipt'),
      PP.purchaseOrderForm({
        lang,
        partners: await L.listPartners(db, companyId, 'supplier'),
        taxCodes: await L.listTaxCodes(db, companyId),
      }), flash);
    return;
  }
  const poMatch = url.pathname.match(/^\/purchase-orders\/(\d+)$/);
  if (poMatch && req.method === 'GET') {
    const id = Number(poMatch[1]);
    const order = await withConnection(db, () => db.prepare(`SELECT po.*, p.name_ar AS supplier_ar, p.name_en AS supplier_en
        FROM purchase_orders po JOIN partners p ON p.company_id = po.company_id AND p.id = po.partner_id
        WHERE po.company_id = ? AND po.id = ?`).get(companyId, id));
    if (!order) { notFoundPage(t(lang, 'الأمر غير موجود', 'Order not found'), t(lang, 'مفيش أمر شراء بالرقم ده في الشركة.', 'No purchase order with that number in this company.'), '/purchase-orders', t(lang, 'إلى أوامر الشراء', 'To purchase orders')); return; }
    const lines = await withConnection(db, () => db.prepare('SELECT * FROM purchase_order_lines WHERE company_id = ? AND po_id = ? ORDER BY line_no').all(companyId, id));
    const receiptRows = await withConnection(db, () => db.prepare('SELECT * FROM goods_receipts WHERE company_id = ? AND po_id = ? ORDER BY id DESC').all(companyId, id));
    const receipts = receiptRows.filter((r) => r.status === 'posted').length;
    page(res, ctx, `PO-${order.year}-${String(order.po_no).padStart(4, '0')}`,
      t(lang, 'أمر شراء لمورد', 'A purchase order'), PP.purchaseOrderPage({ lang, order, lines, receipts, receiptRows }), flash);
    return;
  }
  // Recording what arrived. The module could do it and no screen asked; the receipt is the step
  // that lets the supplier bill post at all.
  const grNew = url.pathname.match(/^\/purchase-orders\/(\d+)\/receipts\/new$/);
  if (grNew && req.method === 'GET') {
    const id = Number(grNew[1]);
    const order = await withConnection(db, () => db.prepare(`SELECT po.*, p.name_ar AS supplier_ar, p.name_en AS supplier_en
        FROM purchase_orders po JOIN partners p ON p.company_id = po.company_id AND p.id = po.partner_id
        WHERE po.company_id = ? AND po.id = ?`).get(companyId, id));
    if (!order) { notFoundPage(t(lang, 'الأمر غير موجود', 'Order not found'), t(lang, 'مفيش أمر شراء بالرقم ده في الشركة.', 'No purchase order with that number in this company.'), '/purchase-orders', t(lang, 'إلى أوامر الشراء', 'To purchase orders')); return; }
    const lines = await withConnection(db, () => db.prepare('SELECT * FROM purchase_order_lines WHERE company_id = ? AND po_id = ? ORDER BY line_no').all(companyId, id));
    const left = lines.some((l) => Number(l.quantity_milli) - Number(l.received_milli) > 0);
    if (!left) {
      redirect(res, `/purchase-orders/${id}?err=` + encodeURIComponent(t(lang, 'الأمر ده وصل بالكامل، مفيش باقي يستلم.', 'Everything on this order has arrived; there is nothing left to receive.')));
      return;
    }
    page(res, ctx, t(lang, 'استلام', 'Receipt'),
      t(lang, 'اللي وصل فعلاً، مش اللي اتطلب', 'What actually arrived, not what was ordered'),
      PP.receiptForm({ lang, order, lines }), flash);
    return;
  }
  const grPost = url.pathname.match(/^\/purchase-orders\/(\d+)\/receipts$/);
  if (grPost && req.method === 'POST') {
    const id = Number(grPost[1]);
    const body = await readBody(req);
    const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
    const ids = arr(body.po_line_id);
    const qtys = arr(body.qty);
    const lines = [];
    for (let i = 0; i < ids.length; i += 1) {
      const raw = String(qtys[i] ?? '').trim();
      if (!raw || Number(raw) === 0) continue;
      lines.push({ po_line_id: Number(ids[i]), quantity_milli: parseQty(raw) });
    }
    try {
      const made = await P.createReceipt(db, companyId, {
        po_id: id,
        received_at: dayOrThrow(body.received_at),
        notes: body.notes,
        client_token: String(body.client_token || '').trim(),
        lines,
      }, auditActor(ctx));
      // A receipt that stays a draft moves nothing: the bill waits for a posted one. Posting it in
      // the same submit is what a person means by "record what arrived".
      const posted = await P.postReceipt(db, companyId, made.id, auditActor(ctx));
      redirect(res, `/purchase-orders/${id}?ok=` + encodeURIComponent(t(lang,
        `تم تسجيل الاستلام GR-${made.year}-${String(made.receipt_no).padStart(4, '0')} وترحيله.`,
        `Receipt GR-${made.year}-${String(made.receipt_no).padStart(4, '0')} recorded and posted.`)));
    } catch (err) {
      if (!(err instanceof L.DomainError)) throw err;
      redirect(res, `/purchase-orders/${id}/receipts/new?err=` + encodeURIComponent(err.messageFor(lang)));
    }
    return;
  }
  const grPostOne = url.pathname.match(/^\/goods-receipts\/(\d+)\/post$/);
  if (grPostOne && req.method === 'POST') {
    const id = Number(grPostOne[1]);
    const receipt = await withConnection(db, () => db.prepare('SELECT po_id FROM goods_receipts WHERE company_id = ? AND id = ?').get(companyId, id));
    try {
      if (!receipt) throw new L.DomainError('missing', 'الإذن غير موجود', 'That receipt does not exist', 404);
      await P.postReceipt(db, companyId, id, auditActor(ctx));
      redirect(res, `/purchase-orders/${receipt.po_id}?ok=` + encodeURIComponent(t(lang, 'تم ترحيل الاستلام.', 'The receipt is posted.')));
    } catch (err) {
      if (!(err instanceof L.DomainError)) throw err;
      redirect(res, `${receipt ? `/purchase-orders/${receipt.po_id}` : '/purchase-orders'}?err=` + encodeURIComponent(err.messageFor(lang)));
    }
    return;
  }
  if (url.pathname === '/purchase-orders' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const made = await P.createPurchaseOrder(db, companyId, {
        partner_id: Number(body.partner_id),
        order_date: dayOrThrow(body.order_date),
        expected_date: body.expected_date ? dayOrThrow(body.expected_date) : null,
        notes: body.notes,
        client_token: String(body.client_token || '').trim(),
        lines: listLines(body),
      }, auditActor(ctx));
      redirect(res, `/purchase-orders?ok=` + encodeURIComponent(t(lang, `تم حفظ الأمر PO-${made.year}-${String(made.po_no).padStart(4, '0')}.`, `Order PO-${made.year}-${String(made.po_no).padStart(4, '0')} saved.`)));
    } catch (err) {
      if (!(err instanceof L.DomainError)) throw err;
      redirect(res, '/purchase-orders/new?err=' + encodeURIComponent(err.messageFor(lang)));
    }
    return;
  }
  const poStatus = url.pathname.match(/^\/purchase-orders\/(\d+)\/status$/);
  if (poStatus && req.method === 'POST') {
    const body = await readBody(req);
    try {
      await P.setPurchaseOrderStatus(db, companyId, Number(poStatus[1]), String(body.status || ''), auditActor(ctx));
      redirect(res, `/purchase-orders/${poStatus[1]}?ok=` + encodeURIComponent(t(lang, 'تم تحديث حالة الأمر.', 'Order status updated.')));
    } catch (err) {
      if (!(err instanceof L.DomainError)) throw err;
      redirect(res, `/purchase-orders/${poStatus[1]}?err=` + encodeURIComponent(err.messageFor(lang)));
    }
    return;
  }
  if (url.pathname === '/items' && req.method === 'GET') {
    const units = await Inv.listUnits(db, companyId);
    const stock = await Inv.stockOnHand(db, companyId, {});
    page(res, ctx, t(lang, 'الأصناف', 'Items'),
      t(lang, 'ما تبيعه وتشتريه، ووحدته وسعره وتكلفته', 'What you sell and buy, with its unit, price and cost'),
      itemsBody({ lang, items: await L.listItems(db, companyId), units, taxCodes: await L.listTaxCodes(db, companyId), stock, values: draftValues(url) }) + importPanel({ lang, entity: 'items', title: 'items' }), flash);
    return;
  }
  m = url.pathname.match(/^\/items\/(\d+)$/);
  if (m && req.method === 'GET') {
    const allItems = await L.listItems(db, companyId);
    const item = allItems.find((i) => Number(i.id) === Number(m[1]));
    if (!item) { notFoundPage(t(lang, 'الصنف غير موجود', 'Item not found'), t(lang, 'لا يوجد صنف بهذا الرقم في هذه الشركة.', 'No item with that number in this company.'), '/items', t(lang, 'إلى الأصناف', 'To the items')); return; }
    const branches = await Inv.ensureInventory(db, companyId);
    const allStock = await Inv.stockOnHand(db, companyId, {});
    const stock = allStock.filter((s) => Number(s.item_id) === Number(item.id));
    const movements = await Inv.listMovements(db, companyId, { itemId: item.id, limit: 20 });
    // On a tablet the list stays beside the item, so a person can move from one item to the
    // next without going back. On a phone the list is hidden and the item has the screen.
    page(res, ctx, lang !== 'en' ? item.name_ar : (item.name_en || item.name_ar), item.code,
      `<div class="split split--detail">
        <div class="split-list">${itemsList({ lang, items: allItems, stock: allStock, selectedId: item.id })}</div>
        <div class="split-detail">${itemDetailBody({ lang, item, branches, stock, movements })}</div>
      </div>`, flash);
    return;
  }
  if (url.pathname === '/items' && req.method === 'POST') {
    if (await gateWrite('stock')) return;
    const body = await readBody(req);
    try {
      await L.createItem(db, companyId, {
        code: body.code, name_ar: body.name_ar, name_en: body.name_en, unit: body.unit,
        tax_code: body.tax_code, unit_price_cents: Math.round(Number(String(body.price || '0').replace(/,/g, '')) * 100),
        unit_cost_cents: Math.round(Number(String(body.cost || '0').replace(/,/g, '')) * 100),
        track_stock: body.track_stock ? true : false,
      }, auditActor(ctx));
      redirect(res, '/items?ok=' + encodeURIComponent(t(lang, 'تمت إضافة الصنف', 'Item added')));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إضافة الصنف', 'That item was not added');
      redirect(res, withDraft('/items?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)), body));
    }
    return;
  }
  if (url.pathname === '/inventory/branch' && req.method === 'POST') {
    if (await gateWrite('stock')) return;
    // The body is read first: a refusal below has to hand back what was typed, and the values are in
    // it. (Read after the check, and the refusal had nothing to give back.)
    const body = await readBody(req);
    // The plan's branch count is checked where a branch is created, like seats: a refusal in words,
    // not a button that opens a form which then fails.
    const room = await canAddBranch(db, companyId);
    if (!room.ok) {
      redirect(res, withDraft('/inventory?err=' + encodeURIComponent(t(lang, room.messageAr, room.messageEn)), body));
      return;
    }
    try {
      await Inv.addBranch(db, companyId, { code: body.code, name_ar: body.name_ar, name_en: body.name_en });
      redirect(res, '/inventory?ok=' + encodeURIComponent(t(lang, 'تمت إضافة الفرع', 'Branch added')));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إضافة الفرع', 'That branch was not added');
      redirect(res, withDraft('/inventory?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)), body));
    }
    return;
  }
  if (url.pathname === '/inventory/move' && req.method === 'POST') {
    if (await gateWrite('stock')) return;
    const body = await readBody(req);
    try {
      const out = await Inv.recordMovement(db, companyId, {
        item_id: body.item_id,
        branch_id: body.branch_id,
        kind: body.kind,
        ref_type: body.ref_type,
        quantity: String(body.quantity || '').replace(/,/g, ''),
        unit_cost_cents: Math.round(Number(String(body.unit_cost || '0').replace(/,/g, '')) * 100),
        moved_on: dayOrThrow(body.moved_on),
        note: body.note,
      }, auditActor(ctx));
      redirect(res, '/inventory?ok=' + encodeURIComponent(t(lang, 'تم تسجيل الحركة', 'Movement recorded')) + (out.journal_entry_id ? '&entry=' + out.journal_entry_id : ''));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر تسجيل الحركة', 'That movement did not go through');
      redirect(res, '/inventory?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }

  if (url.pathname === '/cost-centers' && req.method === 'GET') {
    page(res, ctx, t(lang, 'مراكز التكلفة', 'Cost centres'),
      t(lang, 'أي جزء من النشاط تحمّل المصروف أو حقق الإيراد', 'Which part of the business carried the expense or earned the revenue'),
      C.costCentersBody({ lang, centers: await L.listCostCenters(db, companyId), values: draftValues(url) }) + importPanel({ lang, entity: 'cost-centers', title: 'cost-centers' }), flash);
    return;
  }
  if (url.pathname === '/cost-centers' && req.method === 'POST') {
    if (await gateWrite('cost_centres')) return;
    const body = await readBody(req);
    await L.addCostCenter(db, companyId, body, auditActor(ctx));
    redirect(res, '/cost-centers?ok=' + encodeURIComponent(t(lang, 'تمت إضافة مركز التكلفة', 'Cost centre added')));
    return;
  }
  const ccToggle = url.pathname.match(/^\/cost-centers\/([A-Za-z0-9-]+)\/toggle$/);
  if (ccToggle && req.method === 'POST') {
    const row = (await L.listCostCenters(db, companyId)).find((c) => c.code === ccToggle[1]);
    await L.setCostCenterActive(db, companyId, ccToggle[1], !(row && row.active), auditActor(ctx));
    redirect(res, '/cost-centers?ok=' + encodeURIComponent(t(lang, 'تم تحديث مركز التكلفة', 'Cost centre updated')));
    return;
  }

  // ---- fixed assets: the register, and one entry per month for the whole register
  if (url.pathname === '/assets' && req.method === 'GET') {
    const assets = await A.listAssets(db, companyId, { activeOnly: false });
    const rows = [];
    for (const asset of assets) {
      const accumulated = await A.accumulatedFor(db, companyId, asset);
      // An asset that has been disposed of is still in the register because its history is, but no
      // month charges it again: showing a charge the run will not post is a figure someone plans
      // around.
      const disposed = asset.disposed_on !== null && asset.disposed_on !== undefined;
      rows.push({
        ...asset,
        accumulated_cents: accumulated,
        monthly_cents: disposed ? 0 : A.monthlyDepreciation(asset, accumulated),
        book_cents: Number(asset.cost_cents) - accumulated,
      });
    }
    const period = String(url.searchParams.get('period') || new Date().toISOString().slice(0, 7));
    page(res, ctx, t(lang, 'الأصول الثابتة', 'Fixed assets'),
      t(lang, 'الأصل وإهلاكه، بنسب القانون', 'Each asset and its depreciation, at the rates the law sets'),
      C.assetsBody({ lang, assets: rows, runs: await A.listRuns(db, companyId),
        accounts: await L.listAccounts(db, companyId), period, source: A.ASSET_SOURCE, groups: A.ASSET_GROUPS,
        // The posted charges whose description names no asset in the register: they are left out of the
        // accumulated figure above, so the screen has to show them and ask what they are.
        orphans: await A.orphanDepreciationLines(db, companyId) })
        + importPanel({ lang, entity: 'fixed-assets', title: 'fixed-assets' }), flash);
    return;
  }
  // The answer about one orphan depreciation line: it belongs to this asset, or it belongs to none and
  // here is why. Both write a record; neither edits a posted amount.
  if (url.pathname === '/assets/orphans' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      if (body.action === 'link') {
        await A.linkDepreciationLine(db, companyId, Number(body.line_id), Number(body.asset_id), ctx.user.role);
        redirect(res, '/assets?ok=' + encodeURIComponent(t(lang, 'تم ربط السطر بالأصل', 'The line now names its asset')) + '#orphans');
      } else if (body.action === 'exclude') {
        await A.excludeDepreciationLine(db, companyId, Number(body.line_id), body.reason, ctx.user.role);
        redirect(res, '/assets?ok=' + encodeURIComponent(t(lang, 'تم استبعاد السطر بسبب', 'The line is excluded, with its reason')) + '#orphans');
      } else {
        redirect(res, '/assets?err=' + encodeURIComponent(t(lang, 'مفيش إجراء محدد', 'No action was named')) + '#orphans');
      }
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'الإجراء ما اتنفذش', 'That answer did not go through');
      redirect(res, '/assets?err=' + encodeURIComponent(msg) + '#orphans');
    }
    return;
  }
  if (url.pathname === '/assets' && req.method === 'POST') {
    const body = await readBody(req);
    // The date arrives day-first, the way it is written here: 01/12/2026 is 1 December, never 12
    // January. A date that cannot be read stops the form instead of being guessed at.
    let acquired;
    try {
      acquired = parseDayFirst(body.acquired_on);
    } catch {
      redirect(res, '/assets?err=' + encodeURIComponent(t(lang,
        'التاريخ لازم يكون يوم/شهر/سنة، زي 01/12/2026', 'The date must be day/month/year, like 01/12/2026')));
      return;
    }
    try {
      await A.addAsset(db, companyId, { ...body, acquired_on: acquired, cost_cents: parseAmount(body.cost) });
      redirect(res, '/assets?ok=' + encodeURIComponent(t(lang, 'تمت إضافة الأصل', 'Asset added')));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إضافة الأصل', 'That asset did not go through');
      redirect(res, '/assets?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }
  // ---- approvals: what is waiting, the rules that made it wait, and the decisions taken
  if (url.pathname === '/approvals' && req.method === 'GET') {
    page(res, ctx, t(lang, 'الموافقات', 'Approvals'),
      t(lang, 'مين بيعتمد المستندات اللي بتعدّي حد القاعدة', 'Who signs off the documents that cross a rule'),
      C.approvalsBody({ lang, pending: await AP.pending(db, companyId), rules: await AP.listRules(db, companyId),
        decided: await AP.decided(db, companyId), roleCounts: await AP.roleCounts(db, companyId) }), flash);
    return;
  }
  if (url.pathname === '/approvals/rules' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const r = await AP.setRule(db, companyId, { doc_type: body.doc_type, min_amount_cents: parseAmount(body.min_amount),
        approver_role: body.approver_role, min_discount_percent: Number(body.min_discount_percent || 0) });
      redirect(res, '/approvals?ok=' + encodeURIComponent(t(lang, r.updated ? 'تم تحديث القاعدة' : 'تمت إضافة القاعدة',
        r.updated ? 'Rule updated' : 'Rule added')));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر حفظ القاعدة', 'That rule was not saved');
      redirect(res, '/approvals?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }
  if (url.pathname === '/approvals/decide' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const me = session && session.user ? session.user : null;
      const r = await AP.decide(db, companyId, body.id,
        { approve: String(body.decision) === 'approve', note: body.note,
          role: me ? await Auth.memberRole(db, me.id, companyId) : 'owner' },
        auditActor(ctx));
      redirect(res, '/approvals?ok=' + encodeURIComponent(t(lang,
        r.status === 'approved' ? 'تم اعتماد الطلب' : 'تم رفض الطلب',
        r.status === 'approved' ? 'Request approved' : 'Request rejected')));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر تسجيل القرار', 'That decision was not recorded');
      redirect(res, '/approvals?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }
  // ---- stock costing: the method and the FIFO layers it is holding
  if (url.pathname === '/fifo' && req.method === 'GET') {
    const method = await FI.costMethod(db, companyId);
    const rows = await db.prepare(`SELECT l.*, i.code AS item_code, i.name_ar, i.name_en, b.code AS branch_code
        FROM v_stock_layers l JOIN v_items i ON i.id = l.item_id LEFT JOIN v_branches b ON b.id = l.branch_id
       WHERE l.remaining_milli > 0 ORDER BY l.moved_on, l.id`).all();
    // The layers are the stock subledger and the inventory account is what the books say. Both come
    // from stock-drift, the one place that computes them, so every screen shows the same two figures.
    const drift = await stockDrift(db, companyId);
    page(res, ctx, t(lang, 'تكلفة المخزون', 'Stock costing'),
      t(lang, 'الطريقة اللي بتحسب بيها تكلفة الصرف، والطبقات اللي ماسكة القيمة', 'The method that costs an issue, and the layers holding the value'),
      fifoBody({ lang, method, rows, totalValue: drift.layers_cents, accountValue: drift.account_cents,
        carry: await FI.carryPreview(db, companyId) }), flash);
    return;
  }
  if (url.pathname === '/fifo/carry' && req.method === 'POST') {
    if (await gateWrite('stock')) return;
    const body = await readBody(req);
    try {
      const r = await FI.carryInto(db, companyId, { confirm: String(body.confirm) === '1' },
        auditActor(ctx));
      redirect(res, '/fifo?ok=' + encodeURIComponent(t(lang,
        `اتكتبت ${r.wrote} طبقة بقيمة ${(r.total_cents / 100).toFixed(2)}`,
        `${r.wrote} layers written, worth ${(r.total_cents / 100).toFixed(2)}`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'الطبقات ما اتكتبتش', 'The layers were not written');
      redirect(res, '/fifo?err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/fifo/method' && req.method === 'POST') {
    if (await gateWrite('stock')) return;
    const body = await readBody(req);
    try {
      const r = await FI.setCostMethod(db, companyId, body.method, auditActor(ctx));
      redirect(res, '/fifo?ok=' + encodeURIComponent(t(lang,
        `طريقة التكلفة بقت ${r.method === 'fifo' ? 'الوارد أولًا يصرف أولًا' : 'المتوسط المرجّح'}`,
        `Costing method is now ${r.method === 'fifo' ? 'first in, first out' : 'weighted average'}`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر تغيير الطريقة', 'That method was not saved');
      redirect(res, '/fifo?err=' + encodeURIComponent(msg));
    }
    return;
  }

  // ---- recurring entries: a template, and one posting per template per month
  if (url.pathname === '/recurring' && req.method === 'GET') {
    const templates = await RC.listTemplates(db, companyId);
    const chart = await L.listAccounts(db, companyId);
    page(res, ctx, t(lang, 'القيود المتكررة', 'Recurring entries'),
      t(lang, 'قيد بيتكرر كل شهر في يوم محدد، مرة واحدة في الشهر', 'An entry that repeats every month on a set day, once a month'),
      recurringBody({ lang, templates, accounts: chart.filter((a) => a.postable), today: todayIso() }), flash);
    return;
  }
  if (url.pathname === '/recurring' && req.method === 'POST') {
    const body = await readBody(req);
    const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
    const codes = arr(body.account_code);
    const sides = arr(body.side);
    const amounts = arr(body.amount);
    try {
      const made = await RC.addTemplate(db, companyId, {
        code: body.code, name_ar: body.name_ar, name_en: body.name_en, memo: body.memo,
        day_of_month: Number(body.day_of_month),
        lines: codes.map((c, i) => ({
          account_code: c, side: sides[i] || 'debit',
          amount_cents: Math.round(Number(String(amounts[i] || '0').replace(/,/g, '')) * 100),
        })).filter((l) => l.account_code),
      }, auditActor(ctx));
      redirect(res, '/recurring?ok=' + encodeURIComponent(t(lang, `تم إنشاء القالب ${made.code}`, `Template ${made.code} created`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إنشاء القالب', 'That template was not created');
      redirect(res, '/recurring?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }
  if (url.pathname === '/recurring/post' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const posted = await RC.postDue(db, companyId, dayOrThrow(body.on_date), auditActor(ctx));
      redirect(res, '/recurring?ok=' + encodeURIComponent(posted.length
        ? t(lang, `تم ترحيل ${posted.length} قالب: ${posted.map((p) => `${p.code} #${p.entry_no}`).join(' · ')}`,
          `Posted ${posted.length} template(s): ${posted.map((p) => `${p.code} #${p.entry_no}`).join(' · ')}`)
        : t(lang, 'مفيش قوالب مستحقة على التاريخ ده', 'No template is due on that date')));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر ترحيل القيود المتكررة', 'Nothing was posted');
      redirect(res, '/recurring?err=' + encodeURIComponent(msg));
    }
    return;
  }
  const recToggle = url.pathname.match(/^\/recurring\/(\d+)\/toggle$/);
  if (recToggle && req.method === 'POST') {
    const all = await RC.listTemplates(db, companyId);
    const row = all.find((t) => Number(t.id) === Number(recToggle[1]));
    if (row) await RC.setTemplateActive(db, companyId, Number(recToggle[1]), !row.active);
    redirect(res, '/recurring?ok=' + encodeURIComponent(t(lang, 'تم تحديث القالب', 'Template updated')));
    return;
  }

  // ---- stock counts: a sheet per branch and day, what was counted, and one entry for the difference
  if (url.pathname === '/stocktake' && req.method === 'GET') {
    const counts = await ST.listCounts(db, companyId);
    const branches = await Inv.ensureInventory(db, companyId);
    page(res, ctx, t(lang, 'الجرد', 'Stock counts'),
      t(lang, 'اللي الدفاتر بتقوله، واللي اتعدّ، والقيد اللي بيخليهم يتفقوا', 'What the books say, what was counted, and the entry that makes them agree'),
      stocktakeBody({ lang, counts, branches, today: todayIso() }), flash);
    return;
  }
  if (url.pathname === '/stocktake' && req.method === 'POST') {
    if (await gateWrite('stock')) return;
    const body = await readBody(req);
    try {
      const made = await ST.openCount(db, companyId, {
        code: body.code, branch_id: Number(body.branch_id), counted_on: dayOrThrow(body.counted_on),
      }, auditActor(ctx));
      redirect(res, `/stocktake/${made.id}?ok=` + encodeURIComponent(t(lang,
        `اتفتح المحضر ${made.code} بـ${made.lines} صنف`, `Count ${made.code} opened with ${made.lines} items`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر فتح المحضر', 'That count was not opened');
      redirect(res, '/stocktake?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }
  const countPath = url.pathname.match(/^\/stocktake\/(\d+)(\/count|\/post)?$/);
  if (countPath) {
    const countId = Number(countPath[1]);
    const action = countPath[2] || '';
    if (!action && req.method === 'GET') {
      const count = (await ST.listCounts(db, companyId)).find((c) => Number(c.id) === countId);
      if (!count) { redirect(res, '/stocktake?err=' + encodeURIComponent(t(lang, 'المحضر مش موجود', 'That count is not here'))); return; }
      const lines = await ST.countLines(db, companyId, countId);
      const summary = await ST.countSummary(db, companyId, countId);
      page(res, ctx, t(lang, `محضر جرد ${count.code}`, `Stock count ${count.code}`),
        t(lang, 'سجّل اللي اتعدّ، وبعدها ارحّل الفرق بقيد واحد', 'Record what was counted, then post the difference as one entry'),
        countSheetBody({ lang, count, lines, summary, posted: count.status === 'posted' }), flash);
      return;
    }
    if (action === '/count' && req.method === 'POST') {
      if (await gateWrite('stock')) return;
      const body = await readBody(req);
      try {
        await ST.setCounted(db, companyId, countId, Number(body.item_id),
          String(body.counted || '').trim() === '' ? null : Math.round(Number(String(body.counted).replace(/,/g, '')) * 1000));
        redirect(res, `/stocktake/${countId}?ok=` + encodeURIComponent(t(lang, 'تم تسجيل العد', 'The count was recorded')));
      } catch (err) {
        const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر تسجيل العد', 'That count was not recorded');
        redirect(res, `/stocktake/${countId}?err=` + encodeURIComponent(msg));
      }
      return;
    }
    if (action === '/post' && req.method === 'POST') {
      if (await gateWrite('stock')) return;
      try {
        const r = await ST.postCount(db, companyId, countId, auditActor(ctx));
        redirect(res, '/stocktake?ok=' + encodeURIComponent(t(lang,
          `تم ترحيل فرق الجرد: ${r.differences} سطر بقيد #${r.entry_no}`, `Posted the count difference: ${r.differences} lines on entry #${r.entry_no}`)));
      } catch (err) {
        const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر ترحيل الجرد', 'That count was not posted');
        redirect(res, `/stocktake/${countId}?err=` + encodeURIComponent(msg));
      }
      return;
    }
  }

  // ---- banks: the accounts, the book balance at a month end, and the monthly sign-off
  if (url.pathname === '/banks' && req.method === 'GET') {
    const month = String(url.searchParams.get('period') || '').match(/^\d{4}-\d{2}$/)
      ? url.searchParams.get('period') : new Date().toISOString().slice(0, 7);
    const today = todayIso();
    const raw = await BK.listBankAccounts(db, companyId);
    const accounts = [];
    for (const a of raw) {
      // The book balance is read per account at the moment the screen is drawn, from posted
      // entries only, so the list and the reconciliation agree with the ledger and each other.
      const book = await BK.bookBalance(db, companyId, a.account_code, today);
      accounts.push({ ...a, book_cents: book });
    }
    const reconciliations = await BK.listReconciliations(db, companyId, null);
    const transferTo = await BK.transferAccounts(db, companyId);
    // The reconciliation picker offers the same accounts the transfer form does. It used to be every
    // postable asset, so a bank statement could be reconciled against accrued revenue or a customer
    // retention: two balances that are not money and have no statement to reconcile against.
    const assetsToReconcile = transferTo;
    // The movements behind the balance, for the account and month asked for. Nothing is drawn until
    // an account is chosen: a page that lists every movement of every account is not a reconciliation.
    const askedAcct = Number(String(url.searchParams.get('acct') || '').replace(/[^0-9]/g, ''));
    const movements = askedAcct ? await BK.reconMovements(db, companyId, askedAcct, month) : null;
    page(res, ctx, t(lang, 'البنوك والتسويات', 'Banks and reconciliation'),
      t(lang, 'كل حساب بنكي، اللي الدفاتر بتقوله، وكشف البنك جنبه', 'Each bank account, what the books say, and the statement beside it'),
      banksBody({ lang, accounts, reconciliations, assets: assetsToReconcile, period: month, today, movements, transferTo })
        + importPanel({ lang, entity: 'banks', title: 'banks' }), flash);
    return;
  }
  // A transfer between two of the company's own accounts. It posts one balanced entry and nothing
  // else: the money does not leave, so there is no payment and no counterparty to record.
  if (url.pathname === '/banks/transfer' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const made = await BK.recordTransfer(db, companyId, {
        from_account: body.from_account, to_account: body.to_account,
        amount_cents: Math.round(Number(String(body.amount || '0').replace(/,/g, '')) * 100),
        date: body.date, note: body.note, client_token: body.client_token,
      }, auditActor(ctx));
      await L.audit(db, companyId, 'journal_entries', made.entry.id, 'transfer', auditActor(ctx),
        { from: made.from, to: made.to, amount_cents: made.amount_cents, date: made.date });
      redirect(res, '/banks?ok=' + encodeURIComponent(t(lang,
        `تم التحويل: ${(made.amount_cents / 100).toFixed(2)} من ${made.from} إلى ${made.to}`,
        `Transfer posted: ${(made.amount_cents / 100).toFixed(2)} from ${made.from} to ${made.to}`)));
    } catch (err) {
      const msg = err && err.messageFor ? err.messageFor(lang) : (err.message || String(err));
      redirect(res, '/banks?err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/banks' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      await BK.addBankAccount(db, companyId, body, auditActor(ctx));
      redirect(res, '/banks?ok=' + encodeURIComponent(t(lang, 'تمت إضافة الحساب البنكي', 'Bank account added')));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إضافة الحساب البنكي', 'That bank account was not added');
      redirect(res, '/banks?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }
  if (url.pathname === '/banks/tick' && req.method === 'POST') {
    const body = await readBody(req);
    const back = `/banks?period=${encodeURIComponent(String(body.period || ''))}&acct=${encodeURIComponent(String(body.bank_account_id || ''))}`;
    try {
      await BK.tickItem(db, companyId, {
        bank_account_id: Number(body.bank_account_id),
        period: String(body.period || ''),
        entry_id: Number(body.entry_id),
        line_no: Number(body.line_no),
        ticked: String(body.ticked) === '1',
      }, ctx.me ? ctx.me.id : 'owner');
      redirect(res, back);
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'ماتعلّمش على الحركة', 'That movement was not ticked');
      redirect(res, back + '&err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/banks/reconcile' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const r = await BK.reconcile(db, companyId, {
        bank_account_id: Number(body.bank_account_id),
        period: String(body.period || ''),
        statement_cents: Math.round(Number(String(body.statement || '0').replace(/,/g, '')) * 100),
        note: body.note,
      }, auditActor(ctx));
      redirect(res, '/banks?period=' + encodeURIComponent(r.period) + '&ok=' + encodeURIComponent(t(lang,
        `تم اعتماد تسوية ${r.period}: كشف البنك ${(r.statement_cents / 100).toFixed(2)} والدفاتر ${(r.book_cents / 100).toFixed(2)} والفرق ${(r.difference_cents / 100).toFixed(2)}`,
        `Reconciled ${r.period}: statement ${(r.statement_cents / 100).toFixed(2)}, books ${(r.book_cents / 100).toFixed(2)}, difference ${(r.difference_cents / 100).toFixed(2)}`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر اعتماد التسوية', 'That reconciliation was not signed off');
      redirect(res, '/banks?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }

  // Currencies. The screen exists to make the strict rule visible: no default rate, no rate of one,
  // and a rate older than a week stops the conversion instead of costing a document at a stale price.
  if (url.pathname === '/currencies' && req.method === 'GET') {
    const today = todayIso();
    const currencies = await FX.listCurrencies(db, companyId);
    const rates = await db.prepare(`SELECT currency_code, rate_date, rate_to_egp, source FROM v_fx_rates
                                    ORDER BY rate_date DESC, currency_code LIMIT 60`).all();
    let conv = null;
    if (url.searchParams.get('convert')) {
      const amount = String(url.searchParams.get('amount') || '').trim().replace(/,/g, '');
      const currency = String(url.searchParams.get('currency') || '').trim().toUpperCase();
      const on = String(url.searchParams.get('on') || today).slice(0, 10);
      conv = { amount, currency, on };
      const minor = Math.round(Number(amount) * 100);
      if (!Number.isFinite(minor)) {
        conv.ok = false;
        conv.message = t(lang, 'المبلغ غير صحيح', 'The amount is invalid');
      } else {
        try {
          const r = await FX.toEgp(db, companyId, minor, currency, on);
          Object.assign(conv, { ok: true, egp_cents: r.egp_cents, rate: r.rate, rate_date: r.rate_date });
        } catch (err) {
          conv.ok = false;
          conv.message = err && err.ar ? t(lang, err.ar, err.en) : String((err && err.message) || err);
        }
      }
    }
    page(res, ctx, t(lang, 'العملات', 'Currencies'),
      t(lang, 'العملات اللي الشركة بتتعامل بيها، والسعر اللي كل مستند بيتحوّل بيه', 'The currencies this company keeps, and the rate each document is converted at'),
      currenciesBody({ lang, currencies, rates, conv, today })
        + importPanel({ lang, entity: 'currencies', title: 'currencies' }), flash);
    return;
  }
  if (url.pathname === '/currencies' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const r = await FX.addCurrency(db, companyId, {
        code: body.code, name_ar: body.name_ar, name_en: body.name_en,
        decimals: Number(body.decimals == null || body.decimals === '' ? 2 : body.decimals),
        is_base: Boolean(body.is_base),
      }, auditActor(ctx));
      redirect(res, '/currencies?ok=' + encodeURIComponent(t(lang, `تم تسجيل ${r.code}`, `${r.code} was added`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر تسجيل العملة', 'That currency was not added');
      redirect(res, '/currencies?err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/currencies/rate' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const r = await FX.setRate(db, companyId, {
        currency_code: body.currency_code, rate_date: body.rate_date,
        rate_to_egp: String(body.rate_to_egp || '').replace(/,/g, ''), source: body.source,
      }, auditActor(ctx));
      redirect(res, '/currencies?ok=' + encodeURIComponent(t(lang,
        `تم تسجيل سعر ${r.currency_code} بتاريخ ${r.rate_date}: ${r.rate_to_egp}`,
        `${r.currency_code} rate recorded for ${r.rate_date}: ${r.rate_to_egp}`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر تسجيل السعر', 'That rate was not recorded');
      redirect(res, '/currencies?err=' + encodeURIComponent(msg));
    }
    return;
  }

  // Manufacturing: a bill of materials says what one finished item is made of, and an order says how
  // many to make. The screen shows both, and completing an order is the one action that moves stock.
  if (url.pathname === '/manufacturing' && req.method === 'GET') {
    const today = todayIso();
    const orders = await MF.listOrders(db, companyId);
    const items = await db.prepare('SELECT * FROM v_items ORDER BY code').all();
    const branches = await Inv.listBranches(db, companyId);
    const chosen = url.searchParams.get('item') || '';
    const bom = chosen ? await MF.getBom(db, companyId, chosen) : null;
    const orderId = Number(url.searchParams.get('order') || 0);
    let req = null;
    if (orderId) {
      try { req = await MF.requirements(db, companyId, orderId); }
      catch (err) { req = null; }
    }
    page(res, ctx, t(lang, 'التصنيع', 'Manufacturing'),
      t(lang, 'المكوّنات اللي بيدخل فيها الصنف، وأوامر التشغيل اللي بتعمله', 'What each finished item is made of, and the orders that make it'),
      manufacturingBody({ lang, orders, items, branches, bom, chosen, req, today })
        + importPanel({ lang, entity: 'bom', title: 'bom' }), flash);
    return;
  }
  if (url.pathname === '/manufacturing' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const r = await MF.createOrder(db, companyId, {
        code: body.code, item_id: Number(body.item_id), quantity: body.quantity,
        branch_id: Number(body.branch_id), produced_on: body.produced_on,
      }, auditActor(ctx));
      redirect(res, '/manufacturing?ok=' + encodeURIComponent(t(lang, `تم إنشاء أمر التشغيل ${r.code}`, `Production order ${r.code} created`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إنشاء أمر التشغيل', 'That order was not created');
      redirect(res, '/manufacturing?err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/manufacturing/bom' && req.method === 'POST') {
    const body = await readBody(req);
    const itemId = Number(body.item_id);
    // A NaN here was not a crash, but it was printed at the person in the redirect they land on.
    if (!Auth.isId(itemId)) {
      redirect(res, '/manufacturing?err=' + encodeURIComponent(t(lang, 'اختر الصنف أولًا', 'Choose the item first')));
      return;
    }
    const lines = [];
    if (Number(body.component_id)) lines.push({ component_item_id: Number(body.component_id), quantity: body.component_qty });
    if (Number(body.component_id2)) lines.push({ component_item_id: Number(body.component_id2), quantity: body.component_qty2 });
    try {
      const r = await MF.setBom(db, companyId, itemId, lines, auditActor(ctx));
      redirect(res, `/manufacturing?item=${itemId}&ok=` + encodeURIComponent(t(lang, `تم حفظ ${r.lines} مكوّن`, `${r.lines} component(s) saved`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر حفظ قائمة المكونات', 'That bill of materials was not saved');
      redirect(res, `/manufacturing?item=${itemId}&err=` + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/manufacturing/complete' && req.method === 'POST') {
    const body = await readBody(req);
    const orderId = Number(body.order_id);
    if (!Auth.isId(orderId)) {
      redirect(res, '/manufacturing?err=' + encodeURIComponent(t(lang, 'اختر أمر التشغيل أولًا', 'Choose the production order first')));
      return;
    }
    try {
      const r = await MF.completeOrder(db, companyId, orderId, auditActor(ctx));
      redirect(res, '/manufacturing?ok=' + encodeURIComponent(t(lang,
        `تم إتمام ${r.code}: تكلفة ${(r.cost_cents / 100).toFixed(2)} وتكلفة الوحدة ${(r.unit_cost_cents / 100).toFixed(2)}`,
        `${r.code} completed: cost ${(r.cost_cents / 100).toFixed(2)}, unit cost ${(r.unit_cost_cents / 100).toFixed(2)}`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إتمام أمر التشغيل', 'That order was not completed');
      redirect(res, `/manufacturing?order=${orderId}&err=` + encodeURIComponent(msg));
    }
    return;
  }

  // Projects: a budget and a cost centre, with what the project actually cost read from the posted
  // entries against that centre. Nothing on this screen types the spent figure in.
  if (url.pathname === '/projects' && req.method === 'GET') {
    const today = todayIso();
    const projects = await PR.budgetVsActual(db, companyId);
    const centres = await db.prepare('SELECT code, name_ar, name_en FROM v_cost_centers ORDER BY code').all();
    page(res, ctx, t(lang, 'المشاريع', 'Projects'),
      t(lang, 'ميزانية كل مشروع، واللي اتصرف فعلًا من القيود المرحّلة على مركز تكلفته', 'Each project budget, and what the posted entries against its cost centre say it cost'),
      projectsBody({ lang, projects, centres, today }) + importPanel({ lang, entity: 'projects', title: 'projects' }), flash);
    return;
  }
  if (url.pathname === '/projects' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const r = await PR.addProject(db, companyId, {
        code: body.code, name_ar: body.name_ar, name_en: body.name_en, cost_center: body.cost_center,
        budget_cents: Math.round(Number(String(body.budget || '0').replace(/,/g, '')) * 100),
        starts_on: body.starts_on, ends_on: body.ends_on,
      }, auditActor(ctx));
      redirect(res, '/projects?ok=' + encodeURIComponent(t(lang, `تم إضافة المشروع ${r.code}`, `Project ${r.code} added`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إضافة المشروع', 'That project was not added');
      redirect(res, '/projects?err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/projects/close' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const r = await PR.closeProject(db, companyId, String(body.code || ''), 'owner', { note: body.note });
      redirect(res, '/projects?ok=' + encodeURIComponent(t(lang, `تم إقفال ${r.code}`, `${r.code} closed`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر إقفال المشروع', 'That project was not closed');
      redirect(res, '/projects?err=' + encodeURIComponent(msg));
    }
    return;
  }

  if (url.pathname === '/assets/depreciation' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      // The month comes from two lists of our own, so a post may carry year and month instead of
      // one period string; both shapes end up as the same period.
      const period = body.period || (body.year && body.month
        ? `${body.year}-${String(body.month).padStart(2, '0')}` : '');
      const r = await A.postDepreciation(db, companyId, period, auditActor(ctx));
      redirect(res, '/assets?period=' + encodeURIComponent(r.period) + '&ok=' + encodeURIComponent(
        t(lang, `تم ترحيل إهلاك ${r.period}: ${r.assets} أصل بقيد #${r.entry_no}`,
          `Posted ${r.period} depreciation: ${r.assets} assets on entry #${r.entry_no}`)));
    } catch (err) {
      const msg = err && err.ar ? t(lang, err.ar, err.en) : t(lang, 'تعذر ترحيل الإهلاك', 'That month did not post');
      redirect(res, '/assets?err=' + encodeURIComponent(msg) + errf(fieldForError(err && err.code)));
    }
    return;
  }

  // ---- periods
  if (url.pathname === '/periods/close' && req.method === 'POST') {
    if (await gateWrite('period_close')) return;
    const body = await readBody(req);
    const r = await L.closePeriod(db, companyId, body.period, auditActor(ctx));
    redirect(res, `/reports/vat?period=${encodeURIComponent(body.period)}&ok=` + encodeURIComponent(t(lang,
      `تم إقفال الفترة${r.unsubmitted ? ` (${r.unsubmitted} فاتورة لم تُرسل للمصلحة)` : ''}`,
      `Period closed${r.unsubmitted ? ` (${r.unsubmitted} invoice(s) not submitted to ETA)` : ''}`)));
    return;
  }
  if (url.pathname === '/periods/reopen' && req.method === 'POST') {
    if (await gateWrite('period_close')) return;
    const body = await readBody(req);
    await L.reopenPeriod(db, companyId, body.period, auditActor(ctx));
    redirect(res, '/settings?ok=' + encodeURIComponent(t(lang, 'تمت إعادة فتح الفترة', 'Period reopened')));
    return;
  }

  // ---- settings
  // The three names a person naturally types. They are not routes in this app, so they
  // go to the page that does the job instead of answering 404.
  if (req.method === 'GET') {
    const ALIASES = { '/companies': '/accounts', '/journal': '/entries', '/reports': '/reports/vat' };
    const to = ALIASES[url.pathname];
    if (to) { redirect(res, to); return; }
  }

  // The audit trail, whole: filtered, counted, and downloadable. Reading it is the same right as
  // managing people, so it sits in that area of the permission matrix.
  if ((url.pathname === '/audit' || url.pathname === '/audit.csv') && req.method === 'GET') {
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    const entity = url.searchParams.get('entity') || '';
    const actor = url.searchParams.get('actor') || '';
    const parse = (v) => {
      const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
    };
    const fromIso = parse(from);
    const toIso = parse(to);
    // The platform owner can read the trail of a company that no longer exists. The row recording a
    // deletion is written inside that company's tenant, so filtering through the session's company
    // list - the deleted one is gone from it - left the record of the most destructive action in the
    // product reachable by no screen at all.
    let auditCompany = companyId;
    const named = Number(url.searchParams.get('company') || 0);
    if (platformOwner && Number.isSafeInteger(named) && named > 0) {
      auditCompany = named;
      await withConnection(db, () => setTenant(db, named));
    }
    const where = ['company_id = ?'];
    const args = [auditCompany];
    if (fromIso) { where.push('substr(at, 1, 10) >= ?'); args.push(fromIso); }
    if (toIso) { where.push('substr(at, 1, 10) <= ?'); args.push(toIso); }
    if (entity) { where.push('entity = ?'); args.push(entity); }
    if (actor) { where.push('actor = ?'); args.push(String(actor)); }
    const clause = where.join(' AND ');
    const totalRow = await withConnection(db, () => db.prepare(`SELECT count(*) AS n FROM audit_log WHERE ${clause}`).get(...args));
    const rawRows = await withConnection(db, () => db.prepare(`SELECT at, entity, entity_id, action, actor, actor_label, details
        FROM audit_log WHERE ${clause} ORDER BY at DESC, id DESC LIMIT 500`).all(...args));
    const actorRows = await withConnection(db, () => db.prepare('SELECT id, name, email FROM users').all());
    const nameById = new Map(actorRows.map((u) => [String(u.id), u.name || u.email]));
    // The stored label first: it says what the person was called when they acted, and it does not
    // change when they rename themselves. The live lookup is the fallback for rows written before the
    // label existed, and the id is the last resort.
    const rows = rawRows.map((r) => ({ ...r, actor_name: r.actor_label || nameById.get(String(r.actor)) || r.actor }));

    if (url.pathname === '/audit.csv') {
      const head = ['at', 'actor', 'entity', 'entity_id', 'action', 'details'];
      const cell = (v) => {
        const t = String(v == null ? '' : v);
        return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
      };
      const body = [head.join(','), ...rows.map((r) => head.map((k) => cell(k === 'actor' ? (r.actor_name || r.actor) : r[k])).join(','))].join('\n');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="qayd-audit.csv"',
        'Cache-Control': 'no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end('\uFEFF' + body);
      return;
    }

    const entities = await withConnection(db, () => db.prepare('SELECT DISTINCT entity FROM audit_log WHERE company_id = ? ORDER BY entity').all(auditCompany));
    page(res, ctx, t(lang, 'سجل المراجعة', 'Audit log'),
      t(lang, 'كل تغيير على بيانات الشركة، بمن فعله ومتى', 'Every change to the company data, who made it and when'),
      auditBody({
        lang, rows, total: totalRow ? Number(totalRow.n) : rows.length,
        filters: { from, to, entity, actor },
        actors: actorRows, entities: entities.map((e) => e.entity),
      }));
    return;
  }

  if (url.pathname === '/people' && req.method === 'GET') {
    const rows = await withConnection(db, () => db.prepare(`SELECT m.user_id, m.role, m.perms, u.email, u.name
        FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.company_id = ? ORDER BY m.role DESC, u.email`).all(companyId));
    const members = rows.map((m) => ({ ...m, perms: Perm.resolvePerms(m.role, m.perms) }));
    // The actor is stored as text on the audit row, so the name is looked up here rather
    // than joined: a join across the two types is not the same comparison on every driver.
    const rawAudit = await withConnection(db, () => db.prepare(`SELECT at, entity, entity_id, action, actor, actor_label
        FROM audit_log WHERE company_id = ? ORDER BY at DESC, id DESC LIMIT 40`).all(companyId));
    const actors = await withConnection(db, () => db.prepare('SELECT id, name, email FROM users').all());
    const nameById = new Map(actors.map((u) => [String(u.id), u.name || u.email]));
    const audit = rawAudit.map((a) => ({ ...a, actor_name: a.actor_label || nameById.get(String(a.actor)) || a.actor }));
    page(res, ctx, t(lang, 'الأشخاص', 'People'), t(lang, 'من يستطيع الدخول، وما يستطيعه كل واحد منهم', 'Who can get in, and what each of them may do'),
      peoplePage({
        lang, members, me: session && session.user ? session.user.id : 0, audit,
        inviteToken: url.searchParams.get('invite') || '',
        origin: `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host || ''}`,
        canManage: role === 'owner'
          || (session && session.user && Perm.can((await Perm.permsFor(db, session.user.id, companyId) || {}).perms, 'people', 'edit')),
        values: draftValues(url),
      }), flash);
    return;
  }
  if (url.pathname === '/people/invite' && req.method === 'POST') {
    const body = await readBody(req);
    const seats = await canAddMember(db, companyId);
    if (!seats.ok) {
      redirect(res, withDraft('/people?err=' + encodeURIComponent(lang === 'en' ? seats.messageEn : seats.messageAr), body));
      return;
    }
    try {
      const made = await withConnection(db, () => Invites.createInvite(db, companyId, {
        email: body.email, role: String(body.role || 'viewer'),
      }, session && session.user ? session.user.id : 0));
      const link = `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host || ''}/invite/${made.token}`;
      // With a mailbox configured the invitation is actually sent. Without one the product says
      // so plainly and shows the link: a form that reports success while nothing was sent is the
      // one failure a person cannot see.
      const cfg = mailConfig();
      if (!mailReady(cfg)) {
        redirect(res, `/people?invite=${encodeURIComponent(made.token)}&warn=` + encodeURIComponent(t(lang,
          `رابط الدعوة جاهز، بس مفيش مُرسل بريد متظبط على السيرفر (ناقص: ${mailMissing(cfg).join(', ')}) — الدعوة مش هتوصل لوحدها. انسخ الرابط وابعته بنفسك.`,
          `The invitation link is ready, but no mail sender is configured on the server (missing: ${mailMissing(cfg).join(', ')}), so it will not be delivered on its own. Copy the link and send it yourself.`)));
        return;
      }
      const sent = await sendMail({
        to: made.email || body.email,
        subject: t(lang, 'دعوة للانضمام إلى قيد', 'An invitation to join Qayd'),
        text: t(lang,
          `تمت دعوتك للانضمام إلى ${(ctx.company && (ctx.company.name_ar || ctx.company.name_en)) || 'قيد'}. افتح الرابط لتصبح عضوًا: ${link}`,
          `You have been invited to join ${(ctx.company && (ctx.company.name_en || ctx.company.name_ar)) || 'Qayd'}. Open this link to join: ${link}`),
      }, cfg);
      if (!sent.ok) {
        redirect(res, `/people?invite=${encodeURIComponent(made.token)}&warn=` + encodeURIComponent(t(lang,
          `الرابط جاهز، لكن الإرسال فشل (${sent.code}). ابعت الرابط بنفسك.`,
          `The link is ready, but sending failed (${sent.code}). Send it yourself.`)));
        return;
      }
      redirect(res, `/people?invite=${encodeURIComponent(made.token)}&ok=` + encodeURIComponent(t(lang,
        'تم إنشاء رابط الدعوة وإرساله بالبريد. لو ماوصلش، انسخ الرابط من تحت وابعته بنفسك.',
        'The invitation was created and sent by email. If it does not arrive, copy the link below and send it yourself.')));
    } catch (err) {
      const msg = err && err.code === 'email_invalid'
        ? t(lang, 'البريد غير صحيح', 'That email address is not valid')
        : t(lang, 'تعذر إنشاء الدعوة', 'That invitation was not created');
      redirect(res, '/people?err=' + encodeURIComponent(msg) + errf('email'));
    }
    return;
  }
  if (url.pathname === '/people/perm' && req.method === 'POST') {
    const body = await readBody(req);
    // The id is read here and handed to two queries below; a value that is not one is not a person,
    // and it is refused before the first of them rather than crashing inside it.
    const userId = Number(body.user_id);
    if (!Auth.isId(userId)) {
      redirect(res, '/people?err=' + encodeURIComponent(t(lang, 'الشخص غير موجود', 'That person is not in this company')));
      return;
    }
    const member = await withConnection(db, () => db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?')
      .get(userId, companyId));
    if (!member) { redirect(res, '/people?err=' + encodeURIComponent(t(lang, 'الشخص غير موجود', 'That person is not in this company'))); return; }
    if (member.role === 'owner') {
      redirect(res, '/people?err=' + encodeURIComponent(t(lang, 'صلاحيات المالك لا تُقلَّص', "The owner's access is not reduced")));
      return;
    }
    // A role change that would leave the company with nobody able to administer it is refused.
    const nextRole = Perm.ROLES.includes(String(body.role)) ? String(body.role) : member.role;
    if (member.role !== 'owner' && nextRole !== 'owner') {
      const admins = await withConnection(db, () => db.prepare(`SELECT count(*) AS n FROM memberships
        WHERE company_id = ? AND role IN ('owner','manager') AND user_id <> ?`).get(companyId, userId));
      const others = Number(admins.n) || 0;
      const stillAdmin = nextRole === 'owner' || nextRole === 'manager';
      if (!others && !stillAdmin) {
        redirect(res, '/people?err=' + encodeURIComponent(t(lang,
          'هذا التغيير يترك الشركة بلا من يديرها. عيّن مديرًا آخر أولًا.',
          'That change would leave the company with nobody able to administer it. Give someone else that role first.')));
        return;
      }
    }
    const perms = {};
    for (const [code] of AREAS) {
      perms[code] = {};
      for (const a of ACTIONS) perms[code][a] = body[`p_${code}_${a}`] === '1';
    }
    await withConnection(db, () => Perm.setPerms(db, { userId, companyId, role: nextRole, perms }));
    await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
      VALUES (?, 'membership', ?, 'permissions', ?, ?, ?)`)
      .run(companyId, String(userId), String(session && session.user ? session.user.id : 0), new Date().toISOString(), JSON.stringify({ role: nextRole })));
    redirect(res, '/people?ok=' + encodeURIComponent(t(lang, 'تم حفظ الصلاحيات', 'Permissions saved')));
    return;
  }
  if (url.pathname === '/people/add' && req.method === 'POST') {
    const body = await readBody(req);
    // A plan sells seats. The check is here, where a person is added, not on a page as a promise.
    const seats = await canAddMember(db, companyId);
    if (!seats.ok) {
      redirect(res, '/people?err=' + encodeURIComponent(lang === 'en' ? seats.messageEn : seats.messageAr));
      return;
    }
    const person = await withConnection(db, () => Auth.findUserByEmail(db, String(body.email || '')));
    if (!person) {
      redirect(res, withDraft('/people?err=' + encodeURIComponent(t(lang,
        'لا يوجد حساب بهذا البريد. استخدم دعوة مستخدم جديد لإضافته لنفس الشركة.', 'No account with that email. Invite a new user to add them to this company.')) + errf('email'), body));
      return;
    }
    try {
      await withConnection(db, () => Auth.addMember(db, { userId: person.id, companyId, role: String(body.role || 'viewer') }));
      await N.notify(db, companyId, {
        kind: 'member',
        ref: `member:${person.id}`,
        titleAr: 'عضو جديد في الشركة',
        titleEn: 'A new member joined',
        bodyAr: String(person.email || ''),
        bodyEn: String(person.email || ''),
        href: '/people',
        userIds: await N.companyUserIds(db, companyId),
        actorId: session && session.user ? session.user.id : 0,
      });
    } catch {
      redirect(res, '/people?err=' + encodeURIComponent(t(lang, 'دور غير معروف', 'Unknown role')) + errf('role'));
      return;
    }
    redirect(res, '/people?ok=' + encodeURIComponent(t(lang, 'تمت الإضافة', 'Added')));
    return;
  }
  if (url.pathname === '/people/remove' && req.method === 'POST') {
    const body = await readBody(req);
    const userId = /^[0-9]+$/.test(String(body.user_id == null ? '' : body.user_id).trim()) ? Number(body.user_id) : null;
    if (session && userId === Number(session.user.id)) {
      redirect(res, '/people?err=' + encodeURIComponent(t(lang, 'لا يمكنك إزالة نفسك', 'You cannot remove yourself')));
      return;
    }
    // Same rule as the password reset: a value that is not an id names no member, and it is
    // refused here rather than bound into the DELETE, where Postgres would answer 22P02.
    if (!Auth.isId(userId)) {
      redirect(res, '/people?err=' + encodeURIComponent(t(lang, 'العضو ده مش في الشركة دي.', 'That person is not a member of this company.')));
      return;
    }
    try {
      await withConnection(db, () => Auth.removeMember(db, { userId, companyId }));
    } catch {
      redirect(res, '/people?err=' + encodeURIComponent(t(lang, 'لا يمكن إزالة آخر مالك للشركة', 'The last owner cannot be removed')));
      return;
    }
    redirect(res, '/people?ok=' + encodeURIComponent(t(lang, 'تمت الإزالة', 'Removed')));
    return;
  }

  // ---- backups: the schedule, the runs, one button, and a restore that asks first
  // What the server can see about the provider, for the person who has to know whether the deploy
  // picked up the variables. It never prints the token or the hook secret: only whether they are
  // there, which is the question a deploy raises and nothing more.
  if (url.pathname === '/api/whatsapp/status' && req.method === 'GET') {
    const cfg = waConfig();
    const sessionRow = await waGetSession(db, companyId);
    send(res, 200, JSON.stringify({
      provider: waProviderReady(cfg) ? 'waha' : 'none',
      configured: waProviderReady(cfg),
      url_set: Boolean(cfg.url),
      token_set: Boolean(cfg.token),
      hook_set: Boolean(cfg.hookUrl && cfg.hookSecret),
      session: sessionRow.session_name,
      state: sessionRow.state,
      phone: sessionRow.phone || null,
      // Why it is in that state. Without this the answer says "failed" and leaves the reader to guess.
      last_error: sessionRow.last_error || null,
    }));
    return;
  }

  if (url.pathname === '/settings/whatsapp' && req.method === 'GET') {
    const session = await waGetSession(db, companyId);
    const messages = await waListMessages(db, companyId, 10);
    page(res, ctx, t(lang, 'جلسة واتساب', 'WhatsApp session'),
      t(lang, 'كل شركة على تليفونها، والرسايل بتخرج من الجلسة دي بس',
        "Each company on its own phone, and messages leave from that session only"),
      whatsappBody({ lang, session, messages, configured: waProviderReady() }), flash);
    return;
  }
  // The waiting screen reads the row through this instead of reloading the page. A full reload every
  // few seconds cuts whatever the person is doing on the screen - the scroll, and anything half typed
  // in the test-message box below - and the code only has to appear in one place. One source of
  // truth: the same row the server renders.
  if (url.pathname === '/settings/whatsapp/state' && req.method === 'GET') {
    const session = await waGetSession(db, companyId);
    sendJson(res, 200, {
      state: session.state,
      has_qr: Boolean(session.qr_data_url),
      qr: session.qr_data_url || null,
      error: session.last_error || null,
      phone: session.phone || null,
    });
    return;
  }
  if (url.pathname === '/settings/whatsapp/start' && req.method === 'POST') {
    try {
      const out = await waStartSession(db, companyId);
      // The message is the state the provider answered, not the state the button hoped for. It used
      // to fall through to "the code is ready to scan" for every outcome that was not connected, so a
      // provider that refused the session (404 on 22 Dec) read as success on the screen.
      const msg = out.state === 'connected'
        ? t(lang, 'الجلسة متصلة', 'The session is connected')
        : out.code === 'provider_not_configured'
          ? t(lang, 'مفيش مزوّد واتساب متظبط على السيرفر', 'No WhatsApp provider is set up on this server')
          : out.state === 'waiting_scan'
            ? t(lang, 'بيجهّز الكود، هيظهر على الشاشة في ثواني', 'Preparing the code - it appears on this screen in a few seconds')
            : out.state === 'failed'
              ? t(lang, `المزوّد رفض إنشاء الجلسة (${out.code || 'failed'})`, `The provider refused the session (${out.code || 'failed'})`)
              : t(lang, `حالة الجلسة: ${out.state}`, `The session is ${out.state}`);
      // A refusal goes in the error flash, not the success one: the colour is part of the message.
      const failed = out.state === 'failed' || out.code === 'provider_not_configured';
      redirect(res, `/settings/whatsapp?${failed ? 'err' : 'ok'}=` + encodeURIComponent(msg));
    } catch (error) {
      redirect(res, '/settings/whatsapp?err=' + encodeURIComponent(error.messageAr || error.message || String(error)));
    }
    return;
  }
  if (url.pathname === '/settings/whatsapp/refresh' && req.method === 'POST') {
    try {
      const out = await waRefreshSession(db, companyId);
      // The four states have Arabic and English words; the internal name is not one of them.
      const label = waStateLabel[out.state] || waStateLabel.disconnected;
      redirect(res, '/settings/whatsapp?ok=' + encodeURIComponent(t(lang, label.ar, label.en)));
    } catch (error) {
      redirect(res, '/settings/whatsapp?err=' + encodeURIComponent(error.messageAr || error.message || String(error)));
    }
    return;
  }
  // One message, sent from this screen, so the channel can be proven without waiting for an
  // invoice: queue it, try it once, and say what the provider said. A send that cannot go out is
  // not a lie on the screen - it stays queued with its reason written down.
  if (url.pathname === '/settings/whatsapp/test' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const made = await waQueueMessage(db, companyId, {
        kind: 'test',
        phone: String(body.phone || ''),
        lang,
        actor: auditActor(ctx),
      });
      if (made.queued === false) {
        redirect(res, '/settings/whatsapp?err=' + encodeURIComponent(t(lang,
          'الرسالة دي اتبعتت لنفس الرقم في آخر 24 ساعة.', 'That number already got this message in the last 24 hours.')));
        return;
      }
      const out = await waProcessQueue(db, companyId);
      const msg = out.sent
        ? t(lang, 'اتبعتت رسالة التجربة. لو وصلت، القناة شغالة.', 'The test message went out. If it arrives, the channel works.')
        : out.waiting
          ? t(lang, 'الرسالة في الانتظار: الجلسة مش متصلة، فهي مش هتخرج لحد ما تتصل.', 'The message is waiting: the session is not connected, so nothing leaves until it is.')
          : t(lang, 'الرسالة اتحفظت بس مخرجتش. السبب مكتوب في الجدول تحت.', 'The message was saved but did not go out. The reason is in the table below.');
      redirect(res, '/settings/whatsapp?ok=' + encodeURIComponent(msg));
    } catch (error) {
      const known = error && error.code && String(error.code).startsWith('wa_');
      const msg = known
        ? (lang === 'en' ? (error.messageEn || error.message) : (error.messageAr || error.message))
        : t(lang, 'الرسالة مش اتبعتت', 'The message did not go out');
      redirect(res, '/settings/whatsapp?err=' + encodeURIComponent(String(msg)));
    }
    return;
  }
  if (url.pathname === '/settings/whatsapp/delete' && req.method === 'POST') {
    try {
      const out = await waDeleteSession(db, companyId);
      const msg = out.deleted
        ? t(lang, 'اتمسحت الجلسة من السيرفر.', 'The session was deleted from the server.')
        : t(lang, 'الجلسة اتمسحت محليًا، والسيرفر ما أكدش المسح.', 'The session was cleared here, but the server did not confirm the delete.');
      redirect(res, '/settings/whatsapp?ok=' + encodeURIComponent(msg));
    } catch (error) {
      redirect(res, '/settings/whatsapp?err=' + encodeURIComponent(String(error.messageAr || error.message || error)));
    }
    return;
  }
  if (url.pathname === '/settings/whatsapp/close' && req.method === 'POST') {
    await waCloseSession(db, companyId);
    redirect(res, '/settings/whatsapp?ok=' + encodeURIComponent(t(lang, 'تم فصل الجلسة', 'The session was disconnected')));
    return;
  }
  // Background delivery. The same work the inline route does, answered with a request id instead of
  // a wait: the caller polls /jobs/<id> until it is done or failed.
  if (url.pathname === '/periods/close-async' && req.method === 'POST') {
    const body = await readBody(req);
    const period = String(body.period || '');
    try {
      const made = await withConnection(db, () => J.submit(db, companyId, 'period_close',
        { period, actor: auditActor(ctx) }, { requestId: String(body.request_id || '') || null }));
      sendJson(res, 202, made);
    } catch (err) {
      sendJson(res, 400, { error: String((err && (err.message || err.code)) || 'bad request').slice(0, 200) });
    }
    return;
  }
  // The file a finished job produced. It comes before the status route because it is a different
  // answer to the same prefix, and a download that returned JSON would be a download that failed.
  const jobFile = url.pathname.match(/^\/jobs\/([^/]+)\/file$/);
  if (jobFile && req.method === 'GET') {
    const found = await withConnection(db, () => J.file(db, companyId, decodeURIComponent(jobFile[1])));
    if (!found) { sendJson(res, 404, { error: 'no file for that request' }); return; }
    res.writeHead(200, {
      'Content-Type': found.mime_type,
      'Content-Length': found.bytes.length,
      'Content-Disposition': `attachment; filename="${String(found.filename).replace(/[^\w.\-]/g, '_')}"`,
      'Cache-Control': 'no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(found.bytes);
    return;
  }
  if (url.pathname.startsWith('/jobs/') && req.method === 'GET') {
    const id = url.pathname.slice('/jobs/'.length);
    const found = await withConnection(db, () => J.status(db, companyId, id));
    if (!found) { sendJson(res, 404, { error: 'not found' }); return; }
    sendJson(res, 200, found);
    return;
  }
  if (url.pathname === '/jobs' && req.method === 'GET') {
    const request = String(url.searchParams.get('request') || '');
    const recent = await withConnection(db, () => J.list(db, companyId, { limit: 20 }));
    page(res, ctx, t(lang, 'الشغل اللي في الخلفية', 'Work in the background'),
      t(lang, 'الطلبات اللي بتاخد وقت، ونتيجتها لما تجهز', 'The requests that take a while, and their result when it is ready'),
      jobsBody({ lang, jobs: recent, request }), flash);
    return;
  }
  // Starting that work. A browser form gets the screen it can watch; a caller that asked for JSON
  // gets the request id and polls, which is what the API contract says.
  const bgExport = url.pathname.match(/^\/reports\/([a-z-]+)\/export-async$/);
  if (bgExport && req.method === 'POST') {
    const body = await readBody(req);
    const kind = bgExport[1];
    if (!isReport(kind)) { sendJson(res, 404, { error: 'unknown report' }); return; }
    const query = {};
    for (const [k, v] of Object.entries(body)) if (!['format', 'request_id', 'ui'].includes(k)) query[k] = String(v);
    const payload = { report: kind, format: String(body.format || 'xlsx'), query, lang };
    try {
      const made = await withConnection(db, () => J.submit(db, companyId, 'export_report', payload,
        { requestId: String(body.request_id || '') || null }));
      if (String(body.ui || '') === '1') { redirect(res, `/jobs?request=${encodeURIComponent(made.request_id)}`); return; }
      sendJson(res, 202, made);
    } catch (err) {
      sendJson(res, 400, { error: String((err && (err.message || err.code)) || 'bad request').slice(0, 200) });
    }
    return;
  }
  const bgReport = url.pathname.match(/^\/reports\/([a-z-]+)\/build-async$/);
  if (bgReport && req.method === 'POST') {
    const body = await readBody(req);
    const kind = bgReport[1];
    if (!isReport(kind)) { sendJson(res, 404, { error: 'unknown report' }); return; }
    const query = {};
    for (const [k, v] of Object.entries(body)) if (!['request_id', 'ui'].includes(k)) query[k] = String(v);
    try {
      const made = await withConnection(db, () => J.submit(db, companyId, 'report_big', { report: kind, query, lang },
        { requestId: String(body.request_id || '') || null }));
      if (String(body.ui || '') === '1') { redirect(res, `/jobs?request=${encodeURIComponent(made.request_id)}`); return; }
      sendJson(res, 202, made);
    } catch (err) {
      sendJson(res, 400, { error: String((err && (err.message || err.code)) || 'bad request').slice(0, 200) });
    }
    return;
  }
  const bgEta = url.pathname.match(/^\/documents\/(\d+)\/submit-async$/);
  if (bgEta && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const made = await withConnection(db, () => J.submit(db, companyId, 'eta_submit', { document_id: Number(bgEta[1]) },
        { requestId: String(body.request_id || '') || null }));
      if (String(body.ui || '') === '1') { redirect(res, `/jobs?request=${encodeURIComponent(made.request_id)}`); return; }
      sendJson(res, 202, made);
    } catch (err) {
      sendJson(res, 400, { error: String((err && (err.message || err.code)) || 'bad request').slice(0, 200) });
    }
    return;
  }
  if (url.pathname === '/settings/api-keys' && req.method === 'GET') {
    const keys = await withConnection(db, () => APIKEYS.list(db, companyId));
    page(res, ctx, t(lang, 'مفاتيح الأنظمة', 'API keys'),
      t(lang, 'مفتاح لكل نظام، وبيعمل اللي تختاره وبس', 'One key per system, doing exactly what you tick'),
      apiKeysBody({ lang, keys, areas: APIKEYS.KEY_AREAS, actions: APIKEYS.KEY_ACTIONS,
        ok: url.searchParams.get('ok') || '', err: url.searchParams.get('err') || '' }), flash);
    return;
  }
  if (url.pathname === '/settings/api-keys/create' && req.method === 'POST') {
    const body = await readBody(req);
    const scopes = Array.isArray(body.scopes) ? body.scopes : (body.scopes ? [body.scopes] : []);
    try {
      const made = await withConnection(db, () => APIKEYS.create(db, companyId, {
        name: body.name, scopes, createdBy: auditActor(ctx),
      }));
      // The secret is in this answer and nowhere else. Not a redirect: a URL ends up in a browser's
      // history and in a server's log, and this is the one time the secret exists outside the vault
      // the person is about to paste it into.
      const keys = await withConnection(db, () => APIKEYS.list(db, companyId));
      page(res, ctx, t(lang, 'مفاتيح الأنظمة', 'API keys'),
        t(lang, 'المفتاح اتكوّن', 'The key is made'),
        apiKeysBody({ lang, keys, areas: APIKEYS.KEY_AREAS, actions: APIKEYS.KEY_ACTIONS, created: made }), flash);
    } catch (err) {
      const why = err && (err.code === 'bad_scope' || err.code === 'no_scope' || err.code === 'no_name')
        ? (lang === 'en' ? err.en : err.ar)
        : String((err && err.message) || err).slice(0, 160);
      const keys = await withConnection(db, () => APIKEYS.list(db, companyId));
      page(res, ctx, t(lang, 'مفاتيح الأنظمة', 'API keys'), t(lang, 'المفتاح مااتعملش', 'The key was not made'),
        apiKeysBody({ lang, keys, areas: APIKEYS.KEY_AREAS, actions: APIKEYS.KEY_ACTIONS, err: why }), flash);
    }
    return;
  }
  if (url.pathname === '/settings/api-keys/revoke' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const done = await withConnection(db, () => APIKEYS.revoke(db, companyId, Number(body.id || 0)));
      redirect(res, '/settings/api-keys?ok=' + encodeURIComponent(done
        ? t(lang, 'المفتاح اتلغى. أي نظام بيستخدمه هيترفض من دلوقتي.', 'The key is revoked. Any system using it is refused from now on.')
        : t(lang, 'المفتاح ده ملغي أصلًا أو مش موجود.', 'That key is already revoked, or it does not exist.')));
    } catch (err) {
      redirect(res, '/settings/api-keys?err=' + encodeURIComponent(String((err && err.message) || err).slice(0, 160)));
    }
    return;
  }
  if (url.pathname === '/settings/memory' && req.method === 'GET') {
    // The file is written when it is read, so what a person opens is always built from what the
    // company is now, not from the day somebody last saved a note.
    let text = '';
    let failed = '';
    try {
      text = (await CM.writeCompanyMemory(db, companyId)).text;
    } catch (err) {
      failed = String(err && err.message ? err.message : err).slice(0, 160);
    }
    const notes = await L.getSetting(db, companyId, CM.NOTES_KEY, '');
    page(res, ctx, t(lang, 'ملف ذاكرة الشركة', 'The company memory file'),
      t(lang, 'ملف صغير مقروء: مين الشركة، والإعدادات المهمة، وملاحظاتك',
        'One small readable file: who the company is, the settings that matter, and your notes'),
      memoryBody({ lang, text, notes, failed, ok: url.searchParams.get('ok') || '', err: url.searchParams.get('err') || '' }), flash);
    return;
  }
  if (url.pathname === '/settings/memory' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      await CM.setMemoryNotes(db, companyId, body.notes || '');
      redirect(res, '/settings/memory?ok=' + encodeURIComponent(t(lang, 'الملاحظات اتحفظت والملف اتكتب من جديد.', 'The notes are saved and the file was rewritten.')));
    } catch (err) {
      const why = err && err.messageFor ? err.messageFor(lang) : String(err && err.message ? err.message : err).slice(0, 160);
      redirect(res, '/settings/memory?err=' + encodeURIComponent(why));
    }
    return;
  }
  if (url.pathname === '/settings/backup' && req.method === 'GET') {
    const config = backupConfig();
    const summary = await backupSummary(db, config);
    // The same call /api/health makes, so the age on the screen and the number a monitor alerts on
    // are one number.
    const alert = await backupAlert(db, { config }).catch(() => null);
    page(res, ctx, t(lang, 'النسخ الاحتياطي والاستعادة', 'Backup and restore'),
      t(lang, 'نسخة مشفرة كل يوم، واستعادة بضغطة', 'An encrypted copy every day, and a restore in one step'),
      backupBody({ lang, summary, alert, restoreError: url.searchParams.get('rerr') || '' }), flash);
    return;
  }
  if (url.pathname === '/settings/backup/run' && req.method === 'POST') {
    try {
      const made = await createBackup(db, { kind: 'manual' });
      redirect(res, '/settings/backup?ok=' + encodeURIComponent(t(lang,
        `تمت النسخة: ${made.rows} صفًا، ${(made.bytes / 1024).toFixed(1)} كيلوبايت`,
        `Backup written: ${made.rows} rows, ${(made.bytes / 1024).toFixed(1)} KB`)));
    } catch (error) {
      // A refusal Qayd names is shown in the person's language. Anything else carries its own
      // reason into the message and the log: "the backup could not be written" with nothing else
      // is a dead end for the person reading it and for whoever has to fix it.
      const known = error instanceof BackupError;
      const detail = String((error && (error.code || error.message)) || error).slice(0, 160);
      console.error(`backup: manual run failed: ${detail}\n${String((error && error.stack) || '').split('\n').slice(0, 6).join('\n')}`);
      const msg = known
        ? (lang === 'en' ? error.messageEn : error.messageAr)
        : t(lang, `تعذر إنشاء النسخة: ${detail}`, `The backup could not be written: ${detail}`);
      redirect(res, '/settings/backup?err=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/settings/backup/restore' && req.method === 'POST') {
    const body = await readBody(req);
    const word = lang === 'en' ? 'restore' : 'استعادة';
    if (String(body.confirm || '').trim().toLowerCase() !== word.toLowerCase()) {
      redirect(res, '/settings/backup?err=' + encodeURIComponent(t(lang,
        'لم تُستعد شيء: الكلمة المكتوبة للتأكيد غير مطابقة', 'Nothing was restored: the confirmation word did not match')));
      return;
    }
    try {
      const done = await restoreBackup(db, { id: Number(body.id), passphrase: String(body.passphrase || '') });
      redirect(res, '/settings/backup?ok=' + encodeURIComponent(t(lang,
        `تمت الاستعادة من ${done.restored}: ${done.rows} صفًا. نسخة الإنقاذ: ${done.rescue}`,
        `Restored from ${done.restored}: ${done.rows} rows. Rescue snapshot: ${done.rescue}`)));
    } catch (error) {
      const msg = error instanceof BackupError
        ? (lang === 'en' ? error.messageEn : error.messageAr)
        : t(lang, 'تعذرت الاستعادة', 'The restore did not run');
      redirect(res, '/settings/backup?rerr=' + encodeURIComponent(msg));
    }
    return;
  }
  if (url.pathname === '/settings/backup/download' && req.method === 'GET') {
    const config = backupConfig();
    // An id that is not an id is answered as "not there", the same answer a missing row gets,
    // and never reaches the driver where Postgres turns it into a 500.
    const rawId = String(url.searchParams.get('id') || '').trim();
    const row = /^[0-9]+$/.test(rawId)
      ? await db.prepare('SELECT file FROM backup_runs WHERE id = ? AND status = ?').get(Number(rawId), 'ok')
      : null;
    const file = row && row.file ? path.join(config.dir, row.file) : '';
    if (!file || !fs.existsSync(file)) {
      send(res, 404, t(lang, 'الملف غير موجود', 'That file is not there'));
      return;
    }
    const bytes = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': bytes.length,
      'Content-Disposition': `attachment; filename="${path.basename(file)}"`,
      'Cache-Control': 'no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(bytes);
    return;
  }

  // An archived company is read-only. The refusal is here, before any route runs, so it holds
  // whether the form was clicked in the browser or posted straight at the server. Restoring it is
  // the one write that is allowed, and that route decides who may do it.
  if (session && req.method !== 'GET' && url.pathname !== '/settings/company/unarchive' && await isArchived(db, companyId)) {
    redirect(res, '/settings?err=' + encodeURIComponent(t(lang,
      'الشركة مؤرشفة — الكتب للقراءة بس. ارجعها من الإعدادات قبل أي تعديل.',
      'This company is archived and read-only. Restore it from settings before changing anything.')));
    return;
  }

  if (url.pathname === '/settings' && req.method === 'GET') {
    {
        const etaCfg = await etaConfig(db, companyId);
        const token = await L.etaCallbackToken(db, companyId);
        // A customer's screen must never print a development host. The public address is stored
        // per company; when it is unset the request's own origin is the honest fallback, and the
        // page says so instead of pretending the two are the same thing.
        const publicUrl = String((await L.getSetting(db, companyId, 'public_url', '')) || '').trim().replace(/\/+$/, '');
        const origin = publicUrl || `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host || 'localhost'}`;
        const callback = {
          ping: `${origin}/eta/callback/${token}/ping`,
          notifications: `${origin}/eta/callback/${token}/notifications`,
        };
        const missing = await missingCredentials(etaCfg);
        page(res, ctx, t(lang, 'الإعدادات والتكامل', 'Settings and integration'),
          t(lang, 'بيانات الشركة، الفترات، والتكامل مع المصلحة', 'Company details, periods, and the authority integration'),
          D.settingsBody({ lang, theme, company, etaCfg: { ...etaCfg, enabled: await etaEnabled(db, companyId) }, periods: await L.listPeriods(db, companyId), callback, missing, publicUrl, archivedAt: await isArchived(db, companyId) ? (await L.getCompany(db, companyId)).archived_at : null, platform: platformOwner, values: draftValues(url) })
            + buildLine(lang, BOOTED_AT), flash);
    }
    return;
  }
  if (url.pathname === '/settings/company' && req.method === 'POST') {
    const body = await readBody(req);
    await L.updateCompany(db, companyId, body);
    // A document that could not be issued because the company's own details were incomplete
    // posts this form from the document itself, and expects to land back on that document
    // rather than in the settings screen.
    const back = Number(body.back);
    if (Number.isInteger(back) && back > 0) {
      redirect(res, `/invoices/${back}?ok=` + encodeURIComponent(t(lang, 'تم حفظ بيانات الشركة', 'The company details are saved')));
      return;
    }
    redirect(res, '/settings?ok=' + encodeURIComponent(t(lang, 'تم الحفظ', 'Saved')));
    return;
  }
  if (url.pathname === '/settings/company/archive' && req.method === 'POST') {
    if (role !== 'owner') {
      redirect(res, '/settings?err=' + encodeURIComponent(t(lang, 'أرشفة الشركة قرار المالك', 'Archiving a company is the owner\'s decision')));
      return;
    }
    const changed = await archiveCompany(db, companyId);
    if (changed) {
      await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
        VALUES (?, 'company', ?, 'archive', ?, ?, ?)`)
        .run(companyId, String(companyId), String(session && session.user ? session.user.id : 0), new Date().toISOString(), '{}'));
    }
    redirect(res, '/settings?ok=' + encodeURIComponent(t(lang, 'تم أرشفة الشركة', 'The company is archived')));
    return;
  }
  if (url.pathname === '/settings/company/unarchive' && req.method === 'POST') {
    if (role !== 'owner') {
      redirect(res, '/settings?err=' + encodeURIComponent(t(lang, 'إرجاع الشركة قرار المالك', 'Restoring a company is the owner\'s decision')));
      return;
    }
    await unarchiveCompany(db, companyId);
    redirect(res, '/settings?ok=' + encodeURIComponent(t(lang, 'رجعت الشركة', 'The company is back')));
    return;
  }
  if (url.pathname === '/settings/eta-switch' && req.method === 'POST') {
    const body = await readBody(req);
    const on = String(body.eta_enabled) === '1';
    await L.setSetting(db, companyId, 'eta_enabled', on ? '1' : '0');
    await withConnection(db, () => db.prepare(`INSERT INTO audit_log (company_id, entity, entity_id, action, actor, at, details)
      VALUES (?, 'company', ?, 'update', ?, ?, ?)`)
      .run(companyId, String(companyId), session && session.user ? session.user.id : 0, new Date().toISOString(),
           JSON.stringify({ eta_enabled: on })));
    redirect(res, '/settings?ok=' + encodeURIComponent(on
      ? t(lang, 'تم تشغيل الربط الإلكتروني', 'Electronic submission is on')
      : t(lang, 'تم إيقاف الربط الإلكتروني', 'Electronic submission is off')));
    return;
  }
  if (url.pathname === '/settings/public-url' && req.method === 'POST') {
    const body = await readBody(req);
    const raw = String(body.public_url || '').trim().replace(/\/+$/, '');
    if (raw && !/^https?:\/\/[^\s]+$/i.test(raw)) {
      redirect(res, '/settings?err=' + encodeURIComponent(t(lang, 'العنوان لازم يبدأ بـhttps:// أو http://', 'The address must start with https:// or http://')));
      return;
    }
    await L.setSetting(db, companyId, 'public_url', raw);
    redirect(res, '/settings?ok=' + encodeURIComponent(t(lang, 'تم حفظ العنوان العام', 'Public address saved')));
    return;
  }
  if (url.pathname === '/settings/eta' && req.method === 'POST') {
    const body = await readBody(req);
    for (const key of ['eta_env', 'eta_client_id', 'eta_client_secret', 'eta_signer_url']) {
      if (body[key] !== undefined) await L.setSetting(db, companyId, key, body[key]);
    }
    redirect(res, '/settings?ok=' + encodeURIComponent(t(lang, 'تم حفظ إعدادات التكامل', 'Integration settings saved')));
    return;
  }

  // ---- partners: the parties invoices are issued to and bought from
  // ---- notifications: the records the bell counts
  if (url.pathname === '/notifications' && req.method === 'GET') {
    const uid = session && session.user ? session.user.id : 0;
    await ensureDeadlines(companyId, uid);
    const rows = await N.listFor(db, companyId, uid, 100);
    const prefs = await N.prefsFor(db, companyId, uid);
    // Opening the list is reading it. The rows keep the state they had when the list was drawn,
    // and the badge clears for the next screen - a bell that still claims unread records after
    // the person has just looked at them is the bell being wrong, not the person.
    const newest = rows.length ? Math.max(...rows.map((r) => Number(r.id))) : null;
    await N.markAllRead(db, companyId, uid, newest);
    ctx.notif = 0;
    page(res, ctx, t(lang, 'التنبيهات', 'Notifications'),
      t(lang, 'ما حدث في شركتك، واحدًا واحدًا', 'What happened in your company, one record at a time'),
      C.notificationsBody({ lang, rows, prefs }), flash);
    return;
  }
  if (url.pathname === '/notifications/read' && req.method === 'POST') {
    const body = await readBody(req);
    // Marking read takes an id; anything else marks nothing. A no-op is the honest answer here,
    // and it is not a crash: the id went into the UPDATE as NaN and Postgres refused it.
    const noteId = Number(body.id);
    if (Auth.isId(noteId)) await N.markRead(db, companyId, session && session.user ? session.user.id : 0, noteId);
    redirect(res, '/notifications');
    return;
  }
  if (url.pathname === '/notifications/prefs' && req.method === 'POST') {
    const body = await readBody(req);
    const uid = session && session.user ? session.user.id : 0;
    try {
      await N.setPref(db, companyId, uid, String(body.kind || ''), String(body.enabled) === '1');
      redirect(res, '/notifications?ok=' + encodeURIComponent(t(lang, 'تم حفظ اختيارك', 'Your choice is saved')));
    } catch {
      redirect(res, '/notifications?err=' + encodeURIComponent(t(lang, 'لم يُحفظ الاختيار', 'That was not saved')));
    }
    return;
  }
  if (url.pathname === '/notifications/read-all' && req.method === 'POST') {
    await N.markAllRead(db, companyId, session && session.user ? session.user.id : 0);
    redirect(res, '/notifications');
    return;
  }

  // One customer's portal link, made on demand. The owner copies it from the address bar and
  // sends it however they like; nothing about it is stored.
  const portalLink = url.pathname.match(/^\/partners\/(\d+)\/portal$/);
  if (portalLink && req.method === 'GET') {
    const secret = process.env.QAYD_LINK_SECRET || '';
    if (!secret) {
      redirect(res, '/partners?err=' + encodeURIComponent(t(lang,
        'بوابة العميل تحتاج مفتاح الروابط QAYD_LINK_SECRET على السيرفر',
        'The customer portal needs QAYD_LINK_SECRET on the server')));
      return;
    }
    const days = Math.min(365, Math.max(1, Number(process.env.QAYD_LINK_DAYS || 30)));
    // The sender's theme rides in the link, so the customer opens the page in the colours the
    // company works in rather than a white page out of a dark session.
    const token = signPartnerLink(companyId, Number(portalLink[1]), Date.now() + days * 86400000, secret, theme);
    redirect(res, `/p/${companyId}/${portalLink[1]}/${token}`);
    return;
  }

  // One party's record: what they were billed, what they paid, what is open, and their tax
  // identity. The route list carried /partners/1 with nothing behind it, so the customer link on an
  // invoice answered 404 and the parties list had no link to a party at all.
  // The statement a customer is sent. Its own page, sized for A4, turned into a PDF by the
  // browser's print dialog - the same way the printed invoice is made.
  const partnerPrint = url.pathname.match(/^\/partners\/(\d+)\/print$/);
  if (partnerPrint && req.method === 'GET') {
    const partnerId = Number(partnerPrint[1]);
    const statement = await withConnection(db, () => partnerStatement(db, companyId, partnerId));
    if (!statement) {
      send(res, 404, t(lang, 'الطرف غير موجود', 'Party not found'));
      return;
    }
    const asOf = dayOrThrow(url.searchParams.get('as-of') || todayIso());
    send(res, 200, printPartnerStatementPage({ lang, statement, company, asOf }));
    return;
  }
  m = url.pathname.match(/^\/partners\/(\d+)$/);
  if (m && req.method === 'GET') {
    const partnerId = Number(m[1]);
    const statement = await withConnection(db, () => partnerStatement(db, companyId, partnerId));
    if (!statement) {
      notFoundPage(t(lang, 'الطرف غير موجود', 'Party not found'), t(lang, 'لا يوجد طرف بهذا الرقم في هذه الشركة.', 'No party with that number in this company.'), '/partners', t(lang, 'إلى العملاء والموردين', 'To customers and suppliers'));
      return;
    }
    const p = statement.partner;
    const title = lang === 'en' ? p.name_en || p.name_ar : p.name_ar;
    page(res, ctx, title,
      t(lang, 'حسابه كما تقرؤه الفواتير والسدادات', 'Their account as the invoices and payments read it'),
      partnerBody({ lang, partner: p, statement, portal: Boolean(process.env.QAYD_LINK_SECRET) }), flash);
    return;
  }
  if (url.pathname === '/partners' && req.method === 'GET') {
    // The tab decides which parties are listed, and the form's kind follows the tab, so a person
    // standing on the customers tab never sees a supplier in the list or adds one by accident.
    const asked = url.searchParams.get('kind');
    const kind = asked === 'all' ? 'all' : asked === 'supplier' ? 'supplier' : 'customer';
    const all = await L.listPartners(db, companyId);
    const counts = {
      customer: all.filter((p) => p.kind === 'customer').length,
      supplier: all.filter((p) => p.kind === 'supplier').length,
      all: all.length,
    };
    const listed = kind === 'all' ? all : all.filter((p) => p.kind === kind);
    page(res, ctx, t(lang, 'العملاء والموردون', 'Customers and suppliers'),
      t(lang, 'الأطراف التي تُصدر لها الفواتير وتشتري منها', 'The parties you invoice and buy from'),
      C.partnersBody({ lang, partners: listed, kind: kind === 'all' ? 'customer' : kind, active: kind, counts, portal: Boolean(process.env.QAYD_LINK_SECRET), values: draftValues(url) })
        + importPanel({ lang, entity: 'partners', title: 'partners', kind: kind === 'all' ? 'customer' : kind }), flash);
    return;
  }
  if (url.pathname === '/partners' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const partnerId = await L.createPartner(db, companyId, body, auditActor(ctx));
      const p = await withConnection(db, () => db.prepare('SELECT name_ar, kind FROM partners WHERE id = ?').get(partnerId));
      await N.notify(db, companyId, {
        kind: 'partner',
        ref: `partner:${partnerId}`,
        titleAr: p && p.kind === 'supplier' ? 'مورد جديد' : 'عميل جديد',
        titleEn: p && p.kind === 'supplier' ? 'New supplier' : 'New customer',
        bodyAr: String((p && p.name_ar) || ''),
        bodyEn: String((p && p.name_ar) || ''),
        href: '/partners',
        userIds: await N.companyUserIds(db, companyId),
        actorId: session && session.user ? session.user.id : 0,
      });
      redirect(res, '/partners?ok=' + encodeURIComponent(t(lang, 'تمت إضافة الطرف', 'Party added')));
    } catch (err) {
      const known = err && REASONS[err.message] ? REASONS[err.message] : null;
      redirect(res, withDraft('/partners?err=' + encodeURIComponent(known
        ? (lang === 'en' ? known.en : known.ar)
        : t(lang, 'لم يُضف الطرف. راجع البيانات.', 'The party was not added. Check the details.'))
        + errf(fieldForError(err && err.code)), body));
    }
    return;
  }

  // ---- search: the bar's field, answered from the documents, the parties and the entries
  if (url.pathname === '/search' && req.method === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim();
    const found = q ? await L.search(db, companyId, q) : { docs: [], partners: [], entries: [] };
    page(res, ctx, t(lang, 'البحث', 'Search'), q ? t(lang, `عن «${q}»`, `for “${q}”`) : null,
      C.searchBody({ lang, q, ...found }), flash);
    return;
  }

  // The end of the router: an address the product has no page for.
  send(res, 404, refusalPage({
    lang,
    title: t(lang, 'الصفحة غير موجودة', 'This page does not exist'),
    body: t(lang, 'الرابط الذي فتحته لا يطابق أي شاشة في قيد. يمكن أن يكون قديمًا أو مكتوبًا بخطأ.', 'The link you opened matches no screen in Qayd. It may be old or mistyped.'),
    href: '/',
    cta: t(lang, 'إلى لوحة التحكم', 'To the dashboard'),
    theme,
  }));
}

// The whole request pipeline, without binding a port: Vercel calls this per request and
// a self-hosted run hands it to http.createServer.
export function createRequestHandler() {
  return (req, res) => {
  // handle() writes the response while the request transaction is still open, so a
  // client that reads immediately after a redirect can be a few milliseconds ahead of
  // the commit and see the previous state. Buffer the response and flush it after
  // withConnection() has committed. On SQLite the commit is synchronous, so this is a
  // no-op there; on Postgres it is the difference between a green test and a flake.
  const out = { status: 200, headers: {}, body: '', ended: false };
  const realWriteHead = res.writeHead.bind(res);
  const realEnd = res.end.bind(res);
  res.writeHead = (status, headers = {}) => { out.status = status; Object.assign(out.headers, headers); return res; };
  res.setHeader = (k, v) => { out.headers[k] = v; return res; };
  res.end = (body) => { out.body = body == null ? '' : body; out.ended = true; return res; };
  let flushed = false;
  const flush = () => {
    if (flushed || !out.ended) return;
    flushed = true;
    // The policy is written here, where the body is known: every inline script this page carries is
    // named by its hash, so the page can run exactly the scripts it shipped with. It is still
    // Report-Only - see src/csp.js - so this cannot break a screen; it makes the policy complete
    // enough to enforce by changing one header name.
    if (String(out.headers['Content-Type'] || '').startsWith('text/html')) {
      out.headers['Content-Security-Policy'] = cspFor(out.body);
    }
    realWriteHead(out.status, out.headers);
    realEnd(out.body);
  };
  // Every response leaves with these, whatever route answered it.
  for (const [name, value] of Object.entries(securityHeaders(req))) res.setHeader(name, value);
  // A preflight is a question, not a request. Answering it with a 500 told a browser the route was
  // broken; 204 with the methods this server takes is the answer.
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { Allow: 'GET, HEAD, POST', 'Content-Length': '0' });
    res.end('');
    flush();
    return;
  }
  Promise.resolve()
    .then(() => withConnection(db, () => handle(req, res)))
    .then(flush)
    .catch((error) => {
      const lang = (parseCookies(req.headers.cookie).qayd_lang === 'en') ? 'en' : 'ar';
      if (error instanceof DomainError) {
        // A caller that asked for JSON gets the status the error carries. A browser form gets a
        // redirect back with the sentence, because a person needs the page, not a status code - but
        // the status is what a test, a script or the POS reads, and answering every refusal with 302
        // to a success page told them the payment had gone through when it had not.
        if (/application\/json/.test(String(req.headers.accept || ''))) {
          send(res, error.status || 400, JSON.stringify({
            error: error.code || 'error', message: error.messageFor('en'), message_ar: error.messageFor('ar'),
          }), 'application/json; charset=utf-8');
          return;
        }
        const pathOnly = String(req.url || '').split('?')[0];
        // A route whose page is not a fixed path names its own way back: a refused collection belongs
        // on the invoice it was about, not on the dashboard with the reason a screen away from it.
        const payBack = pathOnly.match(/^\/documents\/(\d+)\/pay$/);
        const back = backTo(req, payBack ? `/invoices/${payBack[1]}` : (FORM_BACK[pathOnly] || '/'));
        const sep = back.includes('?') ? '&' : '?';
        const owner = fieldForError(error.code);
        // What was typed comes back with the sentence. The redirect carries a one-time key, not the
        // values: an invoice is twenty lines and a URL that long is refused by proxies.
        const draftKey = draftable(back) ? putDraft(req.__form) : '';
        redirect(res, `${back}${sep}err=${encodeURIComponent(error.messageFor(lang))}${owner ? `&errf=${owner}` : ''}${draftKey ? `&draft=${draftKey}` : ''}`);
        return;
      }
      if (String(error && error.message || '').startsWith('TENANT_VIOLATION')) {
        send(res, 403, 'tenant violation blocked by the database');
        return;
      }
      // The details go to the log, not to the page. A person cannot act on "value
      // 100000000000000000000 is out of range for type bigint", and a stranger who can make a route
      // fail learns the shape of the database from it. What the page carries instead is a reference
      // that names the log line, so a report of "it broke" can be found without guessing.
      const ref = `err-${randomUUID().slice(0, 8)}`;
      console.error(`[500 ${ref}] ${String((error && error.stack) || error)}`);
      send(res, 500, esc(lang === 'en'
        ? `That request could not be completed. Reference ${ref} — quote it if you report this.`
        : `الطلب ده ما اكتملش. رقم المرجع ${ref} — اذكره لو بلّغت عن المشكلة.`));
    })
    .finally(flush);
  };
}

// Before a single request: on Postgres the schema file is applied (every statement in it is
// IF NOT EXISTS, so a second boot is a no-op) and then checked. A failed migration stops the
// boot with the reason in the log; a missing object is recorded and answered by /api/health.
let SCHEMA_DRIFT = [];
// A check that could not run is not drift. Keeping them apart is what stops a dropped connection from
// reporting blocking: work on a schema that is fine, which is how a database blip becomes a restart
// loop when the monitor reacts to a 500.
let DRIFT_UNCHECKED = [];
// A function whose body in the database is not the one the files describe. Reported, not blocking: it
// is a fix to make, not an outage, and closing writing over it would stop the product for a comment.
let FUNCTION_STALE = [];
// Append-only tables the application role can still UPDATE. Reported in the health answer and never
// in `reasons`: the revoke is a scheduled step, not an outage, and a red site between the deploy and
// that step would be a false alarm on somebody's phone at two in the morning.
let APPEND_ONLY_OPEN = [];
const COLUMN_EXTRA = [];
// How many views the drift check actually compared. A view check that compared nothing would look
// exactly like a view check that passed, so the count is answered by /api/health and read by the
// live proof.
let VIEWS_CHECKED = 0;
// The drift is computed here, and again whenever /api/health asks: an answer built once at boot went
// stale the moment a migration fixed the database, and production spent an evening reporting
// blocking: work - with a checked_at from the boot - about a database that was already correct.
async function computeSchemaDrift({ atBoot = false } = {}) {
  if (db.driver !== 'postgres' || process.env.QAYD_SKIP_BOOT_MIGRATE === '1') return;
  SCHEMA_DRIFT = [];
  DRIFT_UNCHECKED = [];
  FUNCTION_STALE = [];
  APPEND_ONLY_OPEN = [];
  COLUMN_EXTRA.length = 0;
  VIEWS_CHECKED = 0;
  const { checkDrift } = await import('./schema-boot.js');
  const url = databaseUrlFor(process.env);
  // The schema file and the numbered migrations already ran, before the isolation assert; their
  // warnings land here so /api/health can answer them.
  for (const w of SCHEMA_WARNINGS) SCHEMA_DRIFT.push(w);
  // The columns, not just the names: the two lists that decide how a write is spoken to
  // Postgres (ID_TABLES) and what the role may write (the grants) are checked here too, because
  // both fail as a plain 500 on one page and nowhere else.
  try {
    const { idTableGaps, writeGrants, guardedWrites, updateStillGranted, grantGaps, READ_ONLY_FOR_APP } = await import('./schema-boot.js');
    const { default: pg } = await import('pg');
    const client = new pg.Client({ connectionString: url, application_name: 'qayd-column-drift', connectionTimeoutMillis: 8000, statement_timeout: 15000 });
    await client.connect();
    try {
      const q = async (sql) => (await client.query(sql)).rows;
      // Base tables only: information_schema.columns also lists every view's columns, and a view
      // is not something a new row's id comes back from. The first boot of this check named 40
      // v_* views as broken because of exactly that.
      const present = await q(`SELECT c.relname AS name, a.attname AS col
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
         WHERE n.nspname = 'public' AND c.relkind IN ('r','p')`);
      const columns = {};
      for (const r of present) { (columns[r.name] ||= new Set()).add(String(r.col)); }
      const gaps = idTableGaps(columns, ID_TABLES);
      if (gaps.length) {
        SCHEMA_DRIFT.push(...gaps.map((g) => `id_tables: ${g}`));
        console.error(`schema: ${gaps.length} id-column mismatch(es): ${gaps.join('; ')}`);
      } else {
        console.log('schema: ID_TABLES agrees with the columns');
      }
      // Columns, not just tables: production had a payroll_runs table with no
      // employer_insurance_cents, which the file defines and CREATE TABLE IF NOT EXISTS can never
      // add to a table that already exists. A missing column fails the check; a column the database
      // has and the file does not is reported and does not fail, because an old column left behind
      // breaks nothing.
      const { tableColumns: readColumns } = await import('./schema-boot.js');
      const expectedCols = readColumns();
      const colMissing = [];
      const colExtra = [];
      for (const [t, cols] of Object.entries(expectedCols)) {
        const have = columns[t];
        if (!have) continue; // a missing table is already reported by the drift check
        for (const c of cols) if (!have.has(c)) colMissing.push(`${t}.${c}`);
      }
      // An extra column is reported and never fails, on purpose: a database that has one the file
      // does not is not broken by it, and every database that predates a column's retirement (the
      // payment token, 21 Dec) would otherwise be permanently red for a column nothing reads.
      // That leniency stops being safe the moment code reads a column that only some databases
      // have. If that ever happens, this loop is where the check turns strict: compare the columns
      // the queries actually name, not the ones the file declares, and fail on the difference.
      for (const [t, have] of Object.entries(columns)) {
        const want = expectedCols[t];
        if (!want) { colExtra.push(`${t} (table not in the schema file)`); continue; }
        for (const c of have) if (!want.has(c)) colExtra.push(`${t}.${c}`);
      }
      COLUMN_EXTRA.length = 0;
      COLUMN_EXTRA.push(...colExtra);
      if (colMissing.length) {
        SCHEMA_DRIFT.push(...colMissing.map((c) => `columns: ${c}`));
        console.error(`schema: ${colMissing.length} column(s) the schema file defines are missing: ${colMissing.join(', ')}`);
      } else {
        console.log('schema: every column in the file exists');
      }
      if (colExtra.length) console.log(`schema: ${colExtra.length} column(s) in the database are not in the file: ${colExtra.join(', ')}`);
      // Views, not only tables. A view keeps the column list it was born with, so a column added to
      // a table after its view was created is invisible through the view and the page that reads it
      // answers 500, while every check above stayed green: that is exactly what production did for
      // three minutes on v_documents. Its own try, so a failure here cannot take the column and
      // grant checks down with it.
      try {
        const { viewColumns, viewColumnGaps } = await import('./schema-boot.js');
        const views = await viewColumns(q);
        VIEWS_CHECKED = views.length;
        const viewGaps = viewColumnGaps(views, columns);
        if (viewGaps.length) {
          SCHEMA_DRIFT.push(...viewGaps.map((g) => `views: ${g}`));
          console.error(`schema: ${viewGaps.length} view(s) older than the table they mirror: ${viewGaps.join('; ')}`);
        } else {
          console.log(`schema: ${views.length} view(s) carry every column of their table`);
        }
      } catch (err) {
        const why = String(err && err.message ? err.message : err).slice(0, 200);
        DRIFT_UNCHECKED.push(`views: the view check could not run: ${why}`);
        console.error(`schema: the view check itself failed: ${why}`);
      }
      // Function bodies: a name in the catalog is not the function the files describe. This is reported
      // and does not close writing - a body that is behind is a fix to make, not an outage.
      try {
        const { functionDefinitions, functionBodyGaps } = await import('./schema-boot.js');
        const fsMod = await import('node:fs');
        const dir = new URL('./../migrations/', import.meta.url);
        const definitions = [];
        for (const f of fsMod.readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
          definitions.push(...functionDefinitions(fsMod.readFileSync(new URL(f, dir), 'utf8')));
        }
        const rows = await q(`SELECT p.proname AS name, pg_get_functiondef(p.oid) AS def
                                FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                               WHERE n.nspname = 'public'`);
        const gaps = functionBodyGaps(definitions, rows);
        if (gaps.length) {
          FUNCTION_STALE.push(...gaps);
          console.error(`schema: ${gaps.length} function body(ies) differ from the migration files: ${gaps.join('; ')}`);
        }
      } catch (err) {
        const why = String((err && err.message) || err).slice(0, 200);
        DRIFT_UNCHECKED.push(`functions: the function body check could not run: ${why}`);
      }
      // A missing privilege on a table whose own trigger refuses that write is not a gap: the storage
      // layer is the fence, and both states are the same database. Read from the engine, so a change
      // that lands one deploy before the code that knows about it cannot turn this answer red.
      const guarded = await guardedWrites(q);
      const grantRows = await writeGrants(q);
      // Not blocking: the answer says the revoke is still to do, and the site keeps serving. It goes
      // red only if a table the product writes loses a privilege it needs.
      const stillOpen = updateStillGranted(grantRows);
      if (stillOpen.length) {
        APPEND_ONLY_OPEN.push(...stillOpen);
        console.warn(`schema: ${stillOpen.join('; ')}`);
      }
      const grants = grantGaps(grantRows, { readOnly: READ_ONLY_FOR_APP, guarded });
      if (grants.length) {
        SCHEMA_DRIFT.push(...grants.map((g) => `grants: ${g}`));
        console.error(`schema: ${grants.length} table(s) the connected role cannot write: ${grants.join('; ')}`);
      } else {
        console.log('schema: the connected role can write every table');
      }
    } finally {
      await client.end();
    }
  } catch (err) {
    const why = String(err && err.message ? err.message : err).slice(0, 200);
    DRIFT_UNCHECKED.push(`id_tables: the column/grant check could not run: ${why}`);
    console.error(`schema: the column/grant check itself failed: ${why}`);
  }
  try {
    const { missing } = await checkDrift(url);
    if (atBoot && !SCHEMA_FILE_APPLIED && missing.length) {
      console.error(`schema: the migration failed and ${missing.length} object(s) are missing, so the server will not start: ${missing.join(', ')}`);
      process.exit(1);
    }
    if (missing.length) {
      SCHEMA_DRIFT.push(...missing.map((m) => `missing_object: ${m}`));
      console.error(`schema: ${missing.length} object(s) the code expects are missing: ${missing.join(', ')}`);
    } else {
      console.log('schema: no drift');
    }
  } catch (err) {
    // A check that could not run is not a check that passed. It used to log and leave the health
    // answer green, so a production database missing a table and a function reported "no drift"
    // while two pages answered 500. The failure is now the drift.
    const why = String(err && err.message ? err.message : err).slice(0, 200);
    DRIFT_UNCHECKED.push(`missing_object: the drift check could not run: ${why}`);
    console.error(`schema: the drift check itself failed: ${why}`);
  }
}

await computeSchemaDrift({ atBoot: true });

// A health answer is about now. The check is cheap - one connection, a few catalog queries - but it
// is not free, so an answer inside the same two seconds reuses the last one.
let DRIFT_AT = 0;
let DRIFT_INFLIGHT = null;
async function refreshDrift() {
  if (Date.now() - DRIFT_AT < 2000) return;
  // One run at a time. Two health requests in the same second used to start two checks, each opening
  // its own connection and sweeping the catalog: an unauthenticated request could ask for that.
  if (DRIFT_INFLIGHT) { await DRIFT_INFLIGHT; return; }
  DRIFT_INFLIGHT = computeSchemaDrift().finally(() => { DRIFT_INFLIGHT = null; DRIFT_AT = Date.now(); });
  await DRIFT_INFLIGHT;
}

const handler = createRequestHandler();
const server = process.env.VERCEL ? null : http.createServer(handler);
// A serverless host has no process to keep; the schedule lives where the process does.
if (server && process.env.QAYD_BACKUP_SCHEDULE !== 'off') startBackupScheduler(db);
// The background queue. Started with the server and drained on a short timer; a test that wants a
// job to run calls runNext itself, so this loop is not in the way.
if (server && process.env.QAYD_JOBS_WORKER !== 'off') J.startJobWorker(db);
// The watchdog runs even when the schedule is off and when no key is configured: a run that never
// finished is a row nobody can see, and the point is that it stops being 'running' on its own.
if (server && process.env.QAYD_BACKUP_WATCHDOG !== 'off') startBackupWatchdog(db);
if (server) {
  server.listen(PORT, HOST, () => {
    console.log(`Qayd on http://localhost:${PORT}  (db: ${DB_FILE})`);
  });
}

export { server, db, handler };
// Vercel's Node builder also accepts a module default export as the request entry.
export default handler;
