# Qayd redesign — Phase 1 audit

Written before any visual work, from the repository as it stands at commit `21ed09f`, not from
memory. Every number here was read out of the files named beside it.

## 1. Stack, as it actually is

- **Runtime**: Node 22, zero framework. `src/server.js` (1742 lines) is a hand-written
  `http.createServer` router: no Express, no bundler, no build step.
- **Rendering**: server-rendered HTML from template functions in `src/pages-*.js`. There is no
  client framework and almost no client JavaScript; the app works with scripting off, which the
  UI gate checks on every run.
- **Dependencies**: two, both runtime libraries, no UI packages — `pg` (Postgres) and
  `qrcode-generator` (the ETA QR). Everything else is the Node standard library.
- **Databases**: Postgres for the service, SQLite for the local demo (`src/db.js`, 887 lines,
  one connection layer over both).
- **Styles**: one stylesheet, `src/ui.js` (2139 lines including markup helpers), driven by a
  token block in `:root` and two themes, `console` and `console-light`.
- **Tests**: 23 test files under `test/`, 216 tests, 215 passing and 1 skipped at this commit.
  Plus `scripts/gate-ui.mjs`, a real-Chrome walk of every page at 390 and 1280 in Arabic and
  English across both themes: 218 checks.
- **Type**: Cairo, self-hosted as woff2 in `public/fonts/`, served by `serveFont` with an
  immutable cache header. No CDN anywhere in the product.

## 2. Routes

Public, no session:

| Route | What it is |
|---|---|
| `/landing`, `/` (signed out) | the marketing page |
| `/pricing`, `/plans` | the plan cards |
| `/signin`, `/signup` | the two ways in |
| `/invite/:token` | an invitation link, works without an account |
| `/lang/ar`, `/lang/en`, `/switch` | language and theme switching |
| `/api/version`, `/robots.txt`, `/manifest.webmanifest`, `/favicon.ico` | machine endpoints |

Authenticated pages (all walked by the gate):

`/` dashboard · `/accounts` · `/entries`, `/entries/new`, `/entries/:id` · `/invoices`,
`/invoices/new`, `/invoices/:id`, `/invoices/:id/print`, `/invoices/:id/credit` ·
`/purchases`, `/purchases/new` · `/documents/:id/issue`, `/documents/:id/submit` ·
`/partners`, `/partners/:id` · `/reports/{vat,trial-balance,income,balance-sheet,cost-centers,account/:code}` ·
`/pos` · `/payroll` · `/inventory`, `/items`, `/items/:id` · `/cost-centers` ·
`/people`, `/people/add` · `/notifications` · `/settings`, `/settings/company`, `/settings/eta` ·
`/platform`, `/platform/new`.

Route coverage is enforced by the gate itself: `checkRouteCoverage()` reads every
`url.pathname === '...'` literal out of `src/server.js` and fails the walk if one is missing from
`ROUTES` or from the explicit action-route skip list. A new page cannot quietly stay out.

## 3. Data model

31 tables in `src/db.js`. Multi-tenant from the first table: `companies` is the tenant, every
business table carries `company_id`, and isolation is enforced in the database through a tenant
policy plus a `SECURITY DEFINER` lookup for the one thing that must be read before the company is
known (an invitation token).

- identity: `companies`, `users`, `memberships`, `sessions`, `invitations`
- books: `accounts`, `journal_entries`, `journal_lines`, `number_sequences`, `periods`, `audit_log`
- documents: `documents`, `document_lines`, `payments`, `partners`, `tax_codes`
- stock: `items`, `units`, `branches`, `stock_movements`
- people: `employees`, `payroll_runs`, `payroll_lines`
- ETA: `eta_submissions`, `eta_notifications`, `eta_callbacks`
- app: `company_settings`, `cost_centers`, `notifications`, `app_state`, `tenant_ctx`

Ledger rules live in `src/ledger.js` (1277 lines): double entry, a posted entry is immutable,
numbers are allocated on the server, and every report reads posted entries only.

## 4. What the current screens are, and what is wrong with them

The audit is about the interface, so this is the list the redesign has to answer.

**Structure and navigation**

1. There is no application shell. Every page builds its own header out of `layout()` in
   `src/ui.js`; the navigation is one flat list of eleven links with no groups, so the till, the
   payroll and the chart of accounts sit at the same level as the settings.
2. There is no breadcrumb, no global search, no command palette and no quick-create. The way to
   a new invoice is to find the invoices page first.
3. The mobile navigation is a bottom bar, not a drawer, and it holds the same flat list.
4. Two themes exist (`console` dark, `console-light`), chosen per browser, but the light theme
   was added later and shares components with the dark one rather than being designed with it.

**Type and space**

5. One size for everything: the token block sets `--fs-sm`, `--fs-base`, `--fs-xs` and `--fs-2xs`
   all to 14px. Reading is fine, but a page title, a card title and a table cell differ only in
   weight, so screens have no visual hierarchy to scan.
6. Two weights only (400 and 700). No 500/600 for a label, which is why labels and values look
   equally loud.
7. Spacing is an 8px scale with three steps (8/16/24) and nothing between, enforced by
   `test/spacing.test.js`. It is disciplined but coarse: 4px refinements are not available, and
   the redesign's 4/8 system needs the scale widened.

**Components**

8. There is no component library in the sense the brief means. Buttons, badges, cards, tables,
   empty states and skeletons exist as CSS classes in `src/ui.js`, but there are no modal,
   drawer, dropdown, tab, tooltip, toast or date-picker primitives at all: the app uses native
   `<details>`, `<select>` and `<dialog>`-free flows.
9. Tables are hand-written per screen (`pages-docs.js`, `pages-inventory.js`, `pages-core.js`)
   with no shared sort, filter or pagination. Pagination does not exist anywhere: lists print
   everything they find.
10. There is one empty state helper (`emptyState()`), and no error state or loading state on any
    screen. Every page is a full server render, so a slow query shows the browser's blank tab.

**Accessibility and direction**

11. Focus rings exist (`--sh-ring`, `:focus-visible`), and the gate measures contrast on every
    text node, but there is no skip link to the main region, and no landmark structure beyond
    `<main>`.
12. Arabic and English are both real (`src/i18n.js`, `L(lang, ar, en)` everywhere), and the
    layout uses logical properties in the newer rules. Older rules still use physical
    `left`/`right`, which is how the mono-figure defect shipped.
13. Icons are inline SVG with a per-page set, not one icon family; sizes vary between 14 and 22px.
14. The public pages carry their own stylesheet inline in `src/pages-landing.js`, separate from
    the app's, with the app's `CSS` also injected — two systems in one document.

**Public site**

15. The landing page is a plain document: hero, six cards, three steps, three price cards. It is
    honest and fast, but it has no product visual, no iconography, no dark section and no
    language switcher in the header.
16. The pricing page and the sign-in pages use the app's console theme, so a stranger's first
    impression of the product is a dark admin screen.

## 5. Constraints the redesign must not break

From the brief, and already enforced in this repository:

- double-entry rules and posted-entry immutability (`src/ledger.js`, `test/app.test.js`)
- tax and payroll arithmetic (`src/payroll.js`, `test/payroll.test.js`)
- tenant isolation in the database (`assertIsolation`, `test/permissions.test.js`)
- auth and role checks (`src/auth.js`, `src/permissions.js`, `test/auth*.test.js`)
- the ETA switch: off means everything works with nothing waiting on the authority
  (`test/eta-switch.test.js`)
- no model, no generated figures (`test/no-model.test.js`)
- plans truthfulness: a feature the product cannot do sits in `comingAr/comingEn`
  (`test/plans.test.js`)
- no emoji in source, no CDN, self-hosted fonts (`test/mobile.test.js`)

## 6. Plan, in the brief's phase order

| Phase | Scope | State |
|---|---|---|
| 1 | this audit | done |
| 2 | tokens, type, brand mark | done with phase 4, because the landing is what proves them |
| 3 | component library | primitives done and tested (q- namespace, --c- tokens); more arrive with each screen |
| 4 | public site and auth pages | landing and pricing rebuilt on the public system; sign-in and sign-up wait on the brand-lockup decision |
| 5 | app shell | next. Prerequisite landed: esc and money moved to src/html.js, so the shell does not need ui.js |
| 6 | dashboard on real data | not started |
| 7 | internal modules | not started: journal list, entry form, entry detail and the account ledger are on the library, the rest are still on ui.js |
| 8 | localisation and dark mode | Arabic and English everywhere; dark mode for the public site not built |
| 9 | responsive and accessibility pass | continuous: the gate checks every page at 390, 768 and 1280 in both languages and both themes |
| 10 | performance, security, regression | continuous: 251 tests and a 226-page gate on every change |

### Where ui.js stands

ui.js is 2145 lines: 1261 CSS, 885 JavaScript, 24 exports. The shell is layout(), 212
lines, and it needs four of those exports (esc, CSS, HEAD_ICONS, THEMES) plus three internal
helpers (L, dir, icon). About 110 of the CSS lines are shell chrome.

The screens that have not been rebuilt still import esc and money from ui.js, which now
re-exports them from src/html.js. Nothing in those six modules had to change. As each one is
rebuilt it imports html.js directly and drops its ui.js import; when the last one goes, ui.js
is a stylesheet with nothing importing it and is deleted in one commit.

## 7. What Phase 2 and 4 changed

- `src/public-ui.js` (new): the public design system — the brief's palette as tokens, a 4/8
  spacing scale, a radius scale, a type scale, IBM Plex Sans Arabic and Inter self-hosted, the
  brand mark as a geometric ledger sprite, and the component classes the public pages share.
- `public/fonts/`: IBM Plex Sans Arabic 400/500/600/700 (Arabic and Latin subsets) and Inter
  (Latin and Latin Extended), 470KB total, served by the same `serveFont` with an immutable cache
  header. No font CDN is referenced.
- `src/pages-landing.js`: rebuilt to the owner's prototype — sticky-style header with a language
  switcher, centred hero, product preview labelled as illustrative, six feature cards with one
  icon family, a dark three-step band, three price cards from `PLANS`, a closing band and a
  footer with real links only.
- `test/landing.test.js`: the motion test now asserts the stronger property (nothing is hidden
  behind a script at all), and the English marker follows the new copy.

## 8. Known limits of this phase

- The public site is light-only. Dark mode for it is Phase 8, with the app's.
- Pricing, sign-in and sign-up still use the app's console theme.
- The app shell, dashboard and internal modules are untouched: the redesign has reached the
  public site only.
- The prototype's hero figure strip is kept as a two-figure line under the hero; the prototype
  has no such line, and the two figures are true ones the previous page already carried.
