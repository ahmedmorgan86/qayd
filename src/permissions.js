// Permissions. A role gives a person a starting set; the owner can then change any single
// switch for that person without touching the others. Nothing here is a UI concern: the
// server asks this module before a route acts, so a permission a person does not have is
// refused whether it was clicked or called directly.
//
// The owner always has everything and cannot be reduced: a company that can be locked out
// of its own books is worse than one with too many administrators.
import { isTrue } from './db.js';

export const ACTIONS = ['view', 'create', 'edit', 'delete'];

// Every area of the app that a person can be given or refused.
export const AREAS = [
  ['invoices', 'فواتير البيع والشراء', 'Sales and purchase invoices'],
  ['pos', 'نقطة البيع', 'Point of sale'],
  ['stock', 'المخزون والأصناف', 'Stock and items'],
  ['partners', 'العملاء والموردون', 'Customers and suppliers'],
  ['accounts', 'دليل الحسابات والقيود', 'Chart of accounts and entries'],
  ['reports', 'التقارير', 'Reports'],
  ['payroll', 'المرتبات', 'Payroll'],
  ['settings', 'الإعدادات', 'Settings'],
  ['people', 'الأشخاص والصلاحيات', 'People and permissions'],
  ['cash', 'الخزينة والورديات', 'Cash drawer and shifts'],
];

export const AREA_CODES = AREAS.map((a) => a[0]);

export const ROLES = ['owner', 'manager', 'accountant', 'cashier', 'storekeeper', 'viewer'];

export const ROLE_LABEL = {
  owner: ['مالك', 'Owner'],
  manager: ['مدير', 'Manager'],
  accountant: ['محاسب', 'Accountant'],
  cashier: ['كاشير', 'Cashier'],
  storekeeper: ['أمين مخزن', 'Storekeeper'],
  viewer: ['مشاهد', 'Viewer'],
};

const ALL = { view: true, create: true, edit: true, delete: true };
const READ = { view: true, create: false, edit: false, delete: false };
const NONE = { view: false, create: false, edit: false, delete: false };

// What a role starts with. The owner can override any of it person by person.
const ROLE_DEFAULTS = {
  owner: () => Object.fromEntries(AREA_CODES.map((a) => [a, { ...ALL }])),
  manager: () => Object.fromEntries(AREA_CODES.map((a) => [a,
    a === 'people' ? { ...NONE } : { ...ALL },
  ])),
  // An accountant keeps the books. Managing who is in the company is not that, so people is
  // closed to them entirely; settings is open to read and closed to write, because the chart and
  // the tax setup have to be visible to the person posting entries and must not be changed by them.
  accountant: () => Object.fromEntries(AREA_CODES.map((a) => [a,
    a === 'people' ? { ...NONE }
      : ['settings', 'payroll'].includes(a) ? { ...READ } : { ...ALL },
  ])),
  cashier: () => Object.fromEntries(AREA_CODES.map((a) => [a,
    ['pos', 'invoices'].includes(a) ? { view: true, create: true, edit: false, delete: false }
      // The drawer is the cashier's own job: opening a shift is a create, closing it an edit.
      // Without this the one person who counts the money cannot say what they counted.
      : a === 'cash' ? { view: true, create: true, edit: true, delete: false }
        : a === 'partners' ? { view: true, create: true, edit: false, delete: false }
          : a === 'stock' ? { ...READ } : { ...NONE },
  ])),
  storekeeper: () => Object.fromEntries(AREA_CODES.map((a) => [a,
    a === 'stock' ? { ...ALL } : a === 'reports' ? { ...READ } : { ...NONE },
  ])),
  viewer: () => Object.fromEntries(AREA_CODES.map((a) => [a, { ...READ }])),
};

export function defaultPerms(role) {
  const make = ROLE_DEFAULTS[role] || ROLE_DEFAULTS.viewer;
  return make();
}

// Merge a stored override over the role defaults, ignoring anything unrecognised so an old
// stored blob can never invent an area or an action.
export function resolvePerms(role, stored) {
  const base = defaultPerms(role);
  if (role === 'owner') return base;
  let parsed = stored;
  if (typeof stored === 'string') {
    try { parsed = JSON.parse(stored); } catch { parsed = null; }
  }
  if (!parsed || typeof parsed !== 'object') return base;
  for (const area of AREA_CODES) {
    const given = parsed[area];
    if (!given || typeof given !== 'object') continue;
    for (const action of ACTIONS) {
      if (given[action] === true || given[action] === false) base[area][action] = given[action];
    }
  }
  return base;
}

export function can(perms, area, action) {
  if (!perms || !perms[area]) return false;
  return perms[area][action] === true;
}

// A person's permissions, straight from their membership row.
export async function permsFor(db, userId, companyId) {
  const row = await db.prepare('SELECT role, perms FROM memberships WHERE user_id = ? AND company_id = ?')
    .get(userId, companyId);
  if (!row) return null;
  return { role: row.role, perms: resolvePerms(row.role, row.perms) };
}

// Store a person's switches. The owner's row is never stored as anything but full access.
export async function setPerms(db, { userId, companyId, role, perms }) {
  const nextRole = ROLES.includes(role) ? role : 'viewer';
  const resolved = resolvePerms(nextRole, perms);
  await db.prepare('UPDATE memberships SET role = ?, perms = ? WHERE user_id = ? AND company_id = ?')
    .run(nextRole, nextRole === 'owner' ? null : JSON.stringify(resolved), userId, companyId);
  return { role: nextRole, perms: resolved };
}

// The plain sentence the owner reads next to a person, in their language.
export function summarise(perms, role, lang) {
  const ar = lang !== 'en';
  const parts = [];
  for (const [code, nameAr, nameEn] of AREAS) {
    const p = perms[code] || {};
    const on = ACTIONS.filter((a) => p[a]);
    if (!on.length) continue;
    const label = ar ? nameAr : nameEn;
    if (on.length === 4) {
      parts.push(ar ? `${label}: كامل` : `${label}: full`);
    } else if (on.length === 1 && on[0] === 'view') {
      parts.push(ar ? `${label}: عرض فقط` : `${label}: view only`);
    } else {
      const words = on.map((a) => (ar
        ? { view: 'عرض', create: 'إضافة', edit: 'تعديل', delete: 'حذف' }[a]
        : a)).join('، ');
      parts.push(`${label}: ${words}`);
    }
  }
  if (!parts.length) return ar ? 'لا يرى شيئًا' : 'No access';
  return parts.join(' · ');
}

// A route's area and the action it needs. Longest prefix wins, so /pos/sale is matched
// before /pos. A path not listed is an ordinary read and needs only a session.
const ROUTE_RULES = [
  ['/people', 'people'],
  ['/password', 'people'],
  ['/security', 'people'],
  ['/two-factor', 'people'],
  ['/platform', 'people'],
  ['/audit', 'people'],
  ['/settings', 'settings'],
  // A second set of books is a company-level act: whoever runs the company may make another.
  ['/companies', 'settings'],
  ['/payroll', 'payroll'],
  ['/pos', 'pos'],
  ['/shift', 'cash'],
  // The subscription screen is a company-level setting: whoever may change the company's
  // settings may record what it paid.
  ['/billing', 'settings'],
  ['/invoices', 'invoices'],
  ['/purchases', 'invoices'],
  // Buying starts before the bill: an order and a receipt are the invoices area's own work, and a
  // path that matches no rule is refused, so leaving this out answered 403 on the screen.
  ['/purchase-orders', 'invoices'],
  // Posting a receipt is the same area's write: the path had no rule, and a path with no area is
  // allowed, so a viewer could have posted one.
  ['/goods-receipts', 'invoices'],
  // A write on a document is an invoice-area write. These paths used to match no rule, so a
  // viewer with read-only access could issue a document or record a payment on it.
  ['/documents', 'invoices'],
  ['/items', 'stock'],
  ['/inventory', 'stock'],
  ['/partners', 'partners'],
  ['/accounts', 'accounts'],
  ['/entries', 'accounts'],
  ['/cost-centers', 'accounts'],
  ['/periods', 'accounts'],
  ['/reports', 'reports'],
  // The queue screen and the file it hands over belong to reports: what starts work there today is a
  // report export, and the file is the report. A path with no rule is refused, which is how the first
  // request for /jobs answered 403 in its own test.
  ['/jobs', 'reports'],
  // These screens were built after the matrix and never added here, so a viewer reached them: a path
  // with no area was allowed, which made every unlisted screen open to every role. Each has an area
  // now, and an area nobody listed is a denial.
  ['/manufacturing', 'stock'],
  ['/stocktake', 'stock'],
  ['/fifo', 'stock'],
  ['/assets', 'accounts'],
  ['/projects', 'accounts'],
  ['/recurring', 'accounts'],
  ['/approvals', 'invoices'],
  ['/banks', 'cash'],
  ['/currencies', 'settings'],
  ['/import', 'settings'],
  ['/export', 'reports'],
];

// Paths that need a session and nothing more: the door, the dashboard, the static files, the health
// answer. Everything else has to belong to an area, and a path that matches neither is refused. An
// allowlist that fails closed is the only version of this that stays true when the tenth screen is
// built; the fifteen prefixes that used to allow everything else is how a viewer created a bank
// account, a currency and a fixed asset on 21 Dec.
const SESSION_ONLY = ['/account', '/signin', '/signout', '/signup', '/lang', '/theme', '/notifications', '/assistant',
  '/help', '/about', '/switch', '/api', '/static', '/fonts'];

export function areaFor(rawPathname) {
  // An export carries the area of the screen it exports: /audit.csv belongs to /audit, and a path
  // that differs only by its extension must not fall through to "no area".
  const pathname = String(rawPathname || '').replace(/\.(csv|xlsx|pdf|json)$/i, '');
  let best = null;
  for (const [prefix, area] of ROUTE_RULES) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) {
      if (!best || prefix.length > best[0].length) best = [prefix, area];
    }
  }
  return best ? best[1] : null;
}

// What a write on this path needs. Creating a document is create; changing or removing one
// is edit/delete; a path ending in /delete or /remove is a delete.
export function actionFor(method, pathname) {
  if (method === 'GET' || method === 'HEAD') return 'view';
  if (/\/(delete|remove)$/.test(pathname)) return 'delete';
  if (/\/(edit|update|close|reopen)$/.test(pathname)) return 'edit';
  return 'create';
}

// The decision the server makes before a route runs.
export function check(perms, pathname, method) {
  const area = areaFor(pathname);
  const action = actionFor(method, pathname);
  if (!area) {
    const open = pathname === '/' || SESSION_ONLY.some((p) => pathname === p || pathname.startsWith(`${p}/`));
    return { allowed: open, area: null, action };
  }
  return { allowed: can(perms, area, action), area, action };
}

export const _internals = { ROLE_DEFAULTS, ROUTE_RULES, isTrue };
