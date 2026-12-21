# قيد — Qayd

نظام محاسبة وفوترة إلكترونية مصري، من الصفر، متعدد الشركات من أول جدول.
Accounting and e-invoicing core for Egypt. Multi-tenant from the first table.

The stack and the reasons behind it, binding for anyone working in this repository: [docs/STACK.md](docs/STACK.md).

Qayd is multi-tenant in the database, so a test that reads one company in a clean context does not
prove that a screen which walks over several companies reads the right one for each. The rules for
testing that, and the defect that shipped when they were not followed: [docs/multi-tenant-testing.md](docs/multi-tenant-testing.md).

## التشغيل / Run

```bash
node --version        # needs Node 22.5 or newer (uses the built-in SQLite driver)
npm ci
node src/server.js    # http://localhost:4173
```

The local demo uses SQLite and needs no separate database server. The database file defaults to
`data/qayd.db`. To start a clean demo, set `QAYD_DB` to a new file path.

The service runs on PostgreSQL instead. Point `DATABASE_URL` at a database with the schema
loaded and the same code runs on Postgres, no flag and no second build:

```bash
npm ci
psql "$DATABASE_URL" -f src/db/schema.pg.sql             # as the owner
psql "$DATABASE_URL" -f src/db/roles.pg.sql              # the app role
DATABASE_URL=postgres://qayd_app@127.0.0.1:5432/qayd node src/server.js
```

```bash
npm test
scripts/pg-local.sh     # the same suite against a real Postgres on 5433
```

## ما هو موجود / What runs

| Screen | What it does |
| --- | --- |
| لوحة التحكم | month sales, output/input VAT, net due, compliance state |
| دليل الحسابات | 25-account Egyptian chart, add accounts |
| القيود اليومية | manual double entry, posted only when balanced |
| فواتير البيع / الشراء | draft, then issue (number + journal entry), ETA payload, submit seam |
| إشعار دائن | credit note against an issued invoice, cannot exceed it |
| الإقرار الضريبي | VAT summary per period, reconciled to the ledger, unsubmitted list, period close |
| ميزان المراجعة | trial balance at any date |
| الإعدادات والتكامل | company profile (RIN, activity code, address), ETA credentials, period reopen |
| الدخول والأشخاص | sign-in, company signup, invitations and owner, accountant and viewer roles |
| عمليات وتقارير | branch stock, point of sale, payroll, income statement and balance sheet |

Arabic first, English on the toggle, both directions, phone and desktop.

## القواعد المفروضة في قاعدة البيانات، لا في الشاشة

- **قيود مزدوجة**: كل قيد يُرفض إن لم يتساوَ المدين والدائن، وكل سطر مدين أو دائن لا الاثنان.
- **عدم قابلية التعديل**: مُشغِّلات (triggers) في SQLite ترفض أي تعديل أو حذف لقيد مُرحَّل أو مستند صادر. التصحيح بقيد عكسي أو إشعار دائن.
- **الترقيم على السيرفر**: `number_sequences` داخل نفس المعاملة التي تُصدر المستند؛ أي رقم يأتي من النموذج يُهمَل. الأرقام متسلسلة بلا فجوات لكل شركة ولكل نوع مستند ولكل سنة.
- **عزل الشركات**: كل جدول أعمال يحمل `company_id`، وكل مفتاح فريد ومفتاح خارجي يشمل الشركة، والقراءات كلها تمر على `v_*` وهي عروض مفلترة على الشركة النشطة، والكتابة محمية بمُشغِّلات ترفض صفًا لشركة أخرى. هذا مكافئ RLS على SQLite.
- **الضريبة**: تُحسب سطرًا سطرًا على السيرفر بأعداد صحيحة (قروش)، بتقريب نصف لأعلى، ثم تُجمَّع لكل نوع ضريبة.
- **الفترات المقفلة**: لا ترحيل في فترة أقفلت، ولا إقفال وفيه مسودات.
- **الإقرار يطابق الدفاتر**: الإقرار يُحسب من المستندات، ثم يُقارن برصيد حسابي 2200 و1400 في نفس الفترة، والفرق يظهر على الشاشة.

## الفاتورة الإلكترونية / ETA

تم التحقق من الشروط من مصادر المصلحة الرسمية في 16 ديسمبر 2026:

- بنية المستند Invoice v1.0 وكل حقولها: <https://sdk.invoicing.eta.gov.eg/documents/invoice-v1-0/>
- أنواع الضرائب T1..T20 وأنواعها الفرعية (V003 معفاة، V009 سلع عامة): <https://sdk.invoicing.eta.gov.eg/codes/tax-types/>
- الإرسال: `POST /api/v1.0/documentsubmissions/` ويرد 202 مع `submissionUUID` و`acceptedDocuments[uuid, longId, internalId]`: <https://sdk.invoicing.eta.gov.eg/einvoicingapi/01-submit-documents/>
- التوقيع: تسلسل قانوني ثم SHA-256 ثم CAdES-BES بشهادة ختم تحمل رقم التسجيل الضريبي، والمصلحة تتحقق أن الموقّع ممثل قانوني نشط في تاريخ الإصدار: <https://sdk.invoicing.eta.gov.eg/signature-creation/>

المبني هنا: الحمولة كاملة بالحقول المطلوبة، وحالة الإرسال، ومحاولات الإرسال محفوظة بنص الرد.

**الخط الواصل (seam)**: التوقيع. الشهادة على توكن العميل، فالموقع يعمل في شبكة العميل. يحتاج الإرسال إلى:

1. `Client ID` من بوابة المصلحة
2. `Client Secret`
3. عنوان وكيل التوقيع الذي يحمل الختم الإلكتروني (يرجع المستند موقّعًا)

بدونها يُسجَّل الإرسال كـ `pending_credentials` ويُسمّى الناقص على الشاشة، ولا يُرسل شيء ناقص.

## غير مبني بعد

- الأصول الثابتة والإهلاك، تعدد العملات
- الإيصال الإلكتروني (B2C)
- التحصيل الآلي للاشتراكات
- الإشعار الدائن لا يُرسل للمصلحة بعد: يحتاج uuid الفاتورة الأصلية من رد المصلحة


## الخط / Font

Cairo everywhere: headings, body, tables, buttons, numbers and the ETA payload panel, in both languages.
It is self-hosted, not linked from a CDN, so the app runs with no internet:

- `public/fonts/cairo-arabic.woff2` (30 KB), `cairo-latin.woff2` (33 KB), `cairo-latin-ext.woff2` (16 KB)
- one variable font, weight 100-900, so 400/600/700 come from the same file
- each file declares its `unicode-range`, so the browser downloads only the subset it needs
- fallback stack behind it: `"Segoe UI", Tahoma, "Noto Naskh Arabic", system-ui, sans-serif`
- digits stay Western (`12,312.00`), never Arabic-Indic
- licence: SIL Open Font License, in `public/fonts/OFL.txt`


## الاتجاهات البصرية / Visual directions

Three visual directions ship in the same build, switched at runtime with no change to
the data: every screen, number and status is identical in all three.

| theme | direction |
| --- | --- |
| `neutral` | near-white page, white surfaces with a soft shadow, one blue accent used sparingly, line icons in the sidebar, tabular figures |
| `dark` | charcoal console, surfaces lift by lightness instead of shadow, green only for the primary action and positive figures |
| `editorial` | hairline rules instead of cards, high-contrast type doing the work, numbers set large, strict grid |

Switch by clicking فاتح / داكن / تحريري (Light / Dark / Editorial) in the sidebar, or with
`?theme=neutral|dark|editorial` on any URL. The choice is remembered in the `qayd_theme`
cookie. All three share one token set in `src/ui.js`: palette, surface treatment, radius,
type scale and density are variables, the markup is the same.

Cairo, RTL and LTR, and the stacked phone invoice lines work the same in every theme.


## Postgres / multi-tenant service

The SQLite file is the local demo. The service path is PostgreSQL, and its schema is in
`src/db/schema.pg.sql`.

Isolation is row level security, not application filtering: every business table carries
`company_id`, has RLS enabled **and forced**, and carries one policy comparing
`company_id` to `nullif(current_setting('qayd.company_id', true), '')::bigint`. Each
transaction declares its tenant with `SET LOCAL qayd.company_id = <id>`. With no tenant
declared the setting is NULL, the comparison is never true, so reads return nothing and
writes are refused: it fails closed.

The ledger rules are triggers, not application code: a deferred constraint trigger refuses
a journal entry whose debits and credits do not agree, and triggers refuse any change or
delete of a posted entry, its lines, or an issued document.

The application must connect as a plain role, never as the table owner or a superuser: a
superuser bypasses RLS, so a test run as one proves nothing. Migrations run as the owner,
then `qayd_app` gets `SELECT/INSERT/UPDATE/DELETE` and sequence usage.

    psql "$DATABASE_URL" -f src/db/schema.pg.sql      # as the owner
    psql "$DATABASE_URL" -f src/db/roles.pg.sql       # the app role, grants only
    psql "$DATABASE_URL" -f src/db/check.pg.sql       # proves isolation and immutability

`check.pg.sql` creates the `qayd_app` role, switches to it, and asserts: no tenant sees
nothing and writes nothing, one tenant cannot read or write another's rows, an unbalanced
entry is refused, a posted entry cannot be changed or deleted, an issued document is
frozen. It rolls back, so it is safe to run on a live database.

Status: the whole application runs on both engines from one codebase. The data layer is
async and picks the driver from `DATABASE_URL`, and the full suite (20 end-to-end tests,
2 spacing checks, 10 design-token checks) passes on SQLite and on PostgreSQL 19. The
end-to-end tests on Postgres connect as `qayd_app`, the plain role, so row level security
is exercised rather than bypassed.

Two things the port fixed, because Postgres showed them and SQLite had hidden them:

- A view is executed with its owner's rights by default, so every read through a plain
  `v_*` view saw every tenant's rows while the policies sat underneath doing nothing. The
  views are now created `WITH (security_invoker = true)`.
- A `BEFORE` trigger that returns NULL silently cancels the statement instead of failing
  it, so every update to a draft document was being dropped on the floor. The
  immutable-document trigger now returns the row it was given.

`src/db/check.pg.sql` proves the database-level promises against a running server and
prints `all database-level checks held`.


## النشر / Deployment

Two ways to run it, both from this one codebase. Both are exercised: the Vercel + Neon path
below is running at https://qayd-five.vercel.app (behind Vercel Authentication and the app
password described at the end of this section), and the compose path has been run locally.

### 1. Vercel for the app, Neon for the database (the path Ahmed chose)

The app is server-rendered HTML with no client-side router, so it deploys as a single Node
function: `api/index.js` exports the same handler a self-hosted run hands to
`http.createServer`, and `vercel.json` rewrites every path to it. The fonts in `public/` are
served as static files, ahead of the rewrite.

Environment variables, all of them:

| Name | What it is |
| --- | --- |
| `DATABASE_URL` | The Postgres URL. Use Neon's pooled connection string (the host with `-pooler` in it) for the app. Add `?sslmode=require`. |
| `QAYD_SEED` | Optional. `1` writes the two demo companies on boot. Leave it unset for a real company: a hosted database is somebody's books, not a demo. |
| `QAYD_PG_POOL` | Optional. Connections per function instance. Defaults to 3 on Vercel, 10 elsewhere. |
| `QAYD_DB` | Local demo only. Path to the SQLite file. Not used when `DATABASE_URL` is set. |
| `PORT`, `HOST` | Self-hosted only. Vercel supplies its own. |

`VERCEL` is set by the platform and only means "do not bind a port".

Order of operations:

1. Create the Neon project, then copy two connection strings from the dashboard: the
   direct one (no `-pooler`) for migrations, and the pooled one for the app.
2. Run the migration against the direct URL, as the project owner:
   `DATABASE_URL='postgres://direct-url?sslmode=require' node scripts/migrate.mjs`
   It applies `schema.pg.sql`, tries to create the `qayd_app` role, then checks that every
   tenant table has RLS enabled and forced and every view is `security_invoker`. If that
   check fails it exits non-zero and the app must not be started against that database.
3. Optional, for a first look: `DATABASE_URL='postgres://pooled-url?sslmode=require' node scripts/seed.mjs`
   writes the demo companies. Skip it for real books.
4. Import the repository into Vercel, set `DATABASE_URL` to the pooled URL, deploy.
5. Open the deployment and check the dashboard renders. The function logs one line at cold
   start: `isolation: 13 tenant tables forced, role qayd_app`. If the role is `qayd_app` you
   have the separate app role; if it is the project owner, isolation still holds because
   every tenant table is `FORCE ROW LEVEL SECURITY`, which applies to the owner too.

What changes in the app for Vercel: nothing beyond `api/index.js`, `vercel.json`, and the
tenant being set per transaction instead of per session (that is what makes a pooled
connection safe: the next request cannot inherit the previous tenant).

If the app role cannot be created, because the provider will not let the project role
create roles, the migration says so and continues. The app then connects as the owner.
That is safe here, but it means the app's credentials can also change the schema, so a
separate role is still the better end state.

### كلمة مرور التطبيق / The app password

Until the product has accounts of its own, one password stands in front of everything. It
is checked on the server, before any page, form or route is served. The cookie it sets is
`httpOnly`, `Secure`, `SameSite=Lax`, lasts 30 days, and its value is an HMAC of the stored
hash, so changing the password invalidates every session already handed out.

The password itself is never in the repository or in the environment: the database holds a
scrypt hash in the single row of `app_access`.

Set or change it, no redeploy needed:

```
DATABASE_URL='postgres://direct-url?sslmode=require' \
  QAYD_GATE_PASSWORD_FILE=/path/to/file node scripts/set-gate-password.mjs
```

The running app reads that row per request, so the next request uses the new password and
every old session stops working. If the row is missing the gate stays off rather than
locking the app out, which is what lets a fresh database come up before anybody sets a
password.

Vercel's own password protection is a Pro feature, so it is not used. Vercel Authentication
is on for every deployment as well: two locks in front of a URL that has no login yet. The
function is pinned to `fra1`, beside the Neon database in Frankfurt.

### 2. Docker Compose, for a customer who wants it on their own machine

`docker-compose.yml` describes the whole stack: Postgres, the app, and a nightly `pg_dump`.
The app container connects as `qayd_app`, not the owner, and the database port is not
published, so nothing outside the compose network can reach it.

**This file has not been executed anywhere, not even once.** It is written against the same
schema and environment the tests use, but treat it as a draft: run it, read the logs, fix
what breaks, and only then believe it.

    cp .env.example .env        # set POSTGRES_PASSWORD
    docker compose up --build   # then open http://localhost:4173

The schema is mounted into `/docker-entrypoint-initdb.d`, so it is applied once, when the
data volume is empty. Changing `schema.pg.sql` later does not re-run it on an existing
volume; apply the change with `psql` as the owner, or run `scripts/migrate.mjs` against it.

### What is proven, and what is not

Proven locally: 36 tests pass on SQLite and on PostgreSQL 19; the same suite passes again
over TLS with full certificate verification (`scripts/pg-local.sh` with `QAYD_PG_TLS=1`),
and a wrong CA is refused; `scripts/migrate.mjs` creates a database from nothing and its
own check reports 14 tables, 13 with forced RLS, 13 `security_invoker` views;
`scripts/seed.mjs` then writes the demo companies as the app role; and
`scripts/vercel-smoke.mjs` drives `api/index.js` with `VERCEL=1` and gets a 200 without any
port being bound.

Not proven: a real Neon database, a real Vercel build, cold-start behaviour, function
duration under a slow query, and the pooled URL specifically (there is no PgBouncer in this
environment, so the pooling claim rests on the tenant being transaction-scoped, which is
tested). Nothing has been deployed, no repository has been created, and no account has been
touched.

## الأداء / Performance

Measured, not guessed. `scripts/perf.mjs` seeds a company with 3,000 invoices (6,000 lines,
3,000 posted entries, 9,012 journal lines), counts the queries and rows each hot path runs,
times them, and prints the query plans:

    QAYD_DB=/tmp/perf.db node scripts/perf.mjs seed 3000
    QAYD_DB=/tmp/perf.db node scripts/perf.mjs measure

What it found, and what changed:

| path | before | after |
| --- | --- | --- |
| dashboard | 90.4 ms, 3,013 queries | 18.7 ms, 11 queries |
| VAT report | 84.6 ms, 3,006 queries | 9.3 ms, 4 queries |
| invoices list page | 1,081,577 bytes | 41,231 bytes |
| VAT page | 648,985 bytes | 31,309 bytes |

- The VAT report ran one query per document to read its lines; it is now one grouped query
  for the period, and the two ledger-reconciliation lookups are one query.
- The dashboard asked for every document to show six: `listDocuments` takes a limit now.
- Both list pages are paginated at 50 rows with a pager; the VAT page caps its unsubmitted
  list at 25 and says so.
- Added indexes `ix_doc_company_issued`, `ix_jlines_company_account_entry`,
  `ix_entries_company_date`; the document list no longer sorts in a temporary B-tree.

Not done yet, on purpose: in-process caching of company settings, tax codes and items. It
matters once the data layer is Postgres and every read is a network hop, so it belongs with
that pass rather than on SQLite where a read is microseconds.

## بنية الكود

```
src/db.js       المخطط + عزل الشركات + المُشغِّلات + البذرة
src/ledger.js   القيود، المستندات، الترقيم، الإقفال، التقارير
src/eta.js      حمولة المصلحة والإرسال
src/server.js   HTTP، التوجيه، الجلسة
src/ui.js       التخطيط والأنماط
src/pages-*.js  الشاشات
test/app.test.js
```
