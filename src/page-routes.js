// The pages a signed-in person can open, in one place: the visual gate walks them and the
// inline-script test parses what they carry. A page added to the server but not here is caught by
// the gate's own coverage check.
import { ACCOUNTS } from './accounts.js';

export const PAGE_ROUTES = [
  '/', '/landing', '/accounts', '/cost-centers', '/assets', '/approvals', '/entries', '/entries/new', '/entries/1',
  '/invoices', '/invoices/new', '/invoices/1',
  '/purchases', '/purchases/new', '/purchases/1/credit', '/documents/1',
  '/purchase-orders', '/purchase-orders/new', '/purchase-orders/1', '/purchase-orders/1/receipts/new',
  '/people', '/people/add', '/partners/1', '/audit',
  '/reports/balance-sheet', '/reports/cost-centers', '/reports/income',
  '/reports/trial-balance', '/reports/vat', '/reports/aging', '/reports/cash-flow', '/reports/ledger', '/reports/eta', '/reports/vat-year', `/reports/account/${ACCOUNTS.sales}`,
  '/banks', '/stocktake', '/recurring', '/fifo', '/currencies', '/manufacturing', '/projects', '/partners', '/search?q=INV', '/settings', '/settings/backup', '/settings/whatsapp', '/settings/memory', '/settings/api-keys',
  '/platform', '/platform/new', '/signin', '/signup',
  // The screens that arrived with the till, payroll, stock and the notification centre were
  // built after this list was written, so the gate walked past them for weeks.
  '/companies/new', '/assistant', '/shift', '/billing', '/account/sessions', '/pos', '/payroll', '/inventory', '/items', '/items/1', '/notifications', '/pricing', '/plans',
  // The queue screen: what was asked for in the background, how far it got, and the file.
  '/jobs',
];

// The documents search in the top bar belongs to the list screens and to the dashboard: it looks
// for an invoice, a purchase, a customer, an item or an account. The dashboard was the one screen
// that needed it most and did not have it - the first thing a person opens, with no way to jump to
// a record from it (search-box pass, 25 Dec 2026). A form, a report, settings or the audit trail
// has nothing for it to search, so this set is the single place that decides where it appears.
export const LIST_ROUTES = new Set(['/', '/invoices', '/purchases', '/partners', '/items']);
// The root path is the one path the trailing-slash strip used to turn into nothing, which is why
// the dashboard could sit in the list above and still never draw the field: '/' became '' and ''
// is in no set. Normalised back to '/', the set means what it reads as.
export const showsSearch = (active) => LIST_ROUTES.has(String(active || '').replace(/\/+$/, '') || '/');

// Routes that answer with a redirect or a file: there is no page to measure or parse.
export const NOT_PAGES = new Set(['/lang/ar', '/lang/en', '/signout', '/switch', '/manifest.webmanifest',
  '/__frame', '/people/remove', '/periods/close', '/periods/reopen', '/platform/enter',
  // The background form of a period close answers JSON with a request id; there is no page to
  // measure, and its proof is a request and a poll, not a screenshot.
  '/periods/close-async',
  // The other three background starts answer JSON or a redirect to the queue screen.
  '/reports/vat/export-async', '/reports/vat/build-async', '/documents/1/submit-async',
  // The circle's question route answers JSON for the panel that sits on every page. There is no
  // page to measure; the panel itself is measured as part of every screen it appears on.
  '/assistant/ask',
  // Making and revoking a key answers with a page or a redirect, and the page it answers with is
  // the one above; these two are the buttons.
  '/settings/api-keys/create', '/settings/api-keys/revoke',
  '/invoices/credit', '/purchases/credit', '/purchase-orders/1/receipts', '/invoices/1/link-order', '/goods-receipts/1/post', '/platform/subscribe', '/platform/company/delete',
  '/assets/depreciation', '/assets/orphans', '/documents/1/pay', '/partners/1/print', '/reports/vat-year/print', '/banks/reconcile', '/banks/tick', '/recurring/post', '/fifo/method', '/fifo/carry', '/stocktake', '/approvals/rules', '/approvals/decide', '/pos/sell', '/shift/open', '/shift/close', '/account/sessions/revoke', '/account/sessions/revoke-others', '/billing/claim', '/platform/claim', '/payroll/employee', '/payroll/run', '/payroll/insurance', '/inventory/branch', '/inventory/move', '/currencies/rate', '/manufacturing/bom', '/manufacturing/complete', '/projects/close',
  // The second step of a sign-in is a POST that answers with a page; it is not a route a signed-in
  // crawl can open, because it needs a pending row from a password that was just accepted.
  // The two-factor screen needs a session: a stranger at the door is sent to sign in, so there is no
  // page for the signed-out walk to measure. Its visual check is the screenshot set sent to the owner.
  '/account/two-factor', '/account/password',
  '/signin/code', '/account/two-factor/start', '/account/two-factor/confirm', '/account/two-factor/codes', '/account/two-factor/off',
  '/people/invite', '/people/perm', '/people/password', '/settings/company', '/settings/company/archive', '/settings/company/unarchive', '/settings/eta', '/settings/public-url', '/settings/eta-switch',
  '/notifications/prefs', '/notifications/read', '/notifications/read-all',
  // The WhatsApp screen's own actions: linking, refreshing, disconnecting and the one test message
  // all answer with a redirect, so there is no page for the walk to measure.
  '/settings/whatsapp/start', '/settings/whatsapp/refresh', '/settings/whatsapp/close', '/settings/whatsapp/test',
  '/settings/whatsapp/delete', '/settings/whatsapp/state',
  // The platform owner's WhatsApp diagnostic answers JSON, not a page.
  '/platform/whatsapp-probe',
  // The search suggestions answer JSON for the box in the top bar. The box itself is measured on
  // every screen that carries it; this route has no page to open.
  '/api/search/suggest',
  // The backup screen's own actions: a run, a restore and a file download answer with a redirect
  // or a file, so there is no page to measure.
  '/settings/backup/run', '/settings/backup/restore', '/settings/backup/download',
  // A transfer posts its entry and answers with a redirect back to the banks screen.
  '/banks/transfer',
  '/settings/whatsapp/start', '/settings/whatsapp/refresh', '/settings/whatsapp/close',
  // The audit trail leaves as a file, so the gate has no page to measure there.
  '/audit.csv',
  '/api/version', '/api/health', '/csp-report', '/robots.txt', '/favicon.ico',
  // JSON, not pages: the provider posts to one and the other answers a question about the
  // configuration. There is nothing on them for a browser walk to measure.
  '/api/whatsapp/webhook', '/api/whatsapp/status',
  // The development harness: the component library, the shell on its own, and the design lab.
  // They answer only with QAYD_DEV_HARNESS=1, and they are screens for looking at the design, not
  // product pages a person reaches.
  '/__components', '/__shell', '/__design']);
