// The pages a signed-in person can open, in one place: the visual gate walks them and the
// inline-script test parses what they carry. A page added to the server but not here is caught by
// the gate's own coverage check.
import { ACCOUNTS } from './accounts.js';

export const PAGE_ROUTES = [
  '/', '/landing', '/accounts', '/cost-centers', '/entries', '/entries/new', '/entries/1',
  '/invoices', '/invoices/new', '/invoices/1',
  '/purchases', '/purchases/new', '/documents/1',
  '/people', '/people/add', '/partners/1', '/audit',
  '/reports/balance-sheet', '/reports/cost-centers', '/reports/income',
  '/reports/trial-balance', '/reports/vat', `/reports/account/${ACCOUNTS.sales}`,
  '/partners', '/search?q=INV', '/settings', '/settings/backup',
  '/platform', '/platform/new', '/signin', '/signup',
  // The screens that arrived with the till, payroll, stock and the notification centre were
  // built after this list was written, so the gate walked past them for weeks.
  '/pos', '/payroll', '/inventory', '/items', '/items/1', '/notifications', '/pricing', '/plans',
];

// Routes that answer with a redirect or a file: there is no page to measure or parse.
export const NOT_PAGES = new Set(['/lang/ar', '/lang/en', '/signout', '/switch', '/manifest.webmanifest',
  '/__frame', '/people/remove', '/periods/close', '/periods/reopen', '/platform/enter',
  '/invoices/credit',
  '/pos/sell', '/payroll/employee', '/payroll/run', '/inventory/branch', '/inventory/move',
  '/people/invite', '/people/perm', '/settings/company', '/settings/eta', '/settings/public-url', '/settings/eta-switch',
  '/notifications/read', '/notifications/read-all',
  // The backup screen's own actions: a run, a restore and a file download answer with a redirect
  // or a file, so there is no page to measure.
  '/settings/backup/run', '/settings/backup/restore', '/settings/backup/download',
  // The audit trail leaves as a file, so the gate has no page to measure there.
  '/audit.csv',
  '/api/version', '/robots.txt', '/favicon.ico',
  '/__components', '/__shell']);
