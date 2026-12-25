# CM Centre migration

This is an **incomplete** MERN migration of CM Memorial Centre Madavoor. The existing HTML application, master checklist and original plan are preserved in `backend/legacy/`. The supplied master-plan parts live in `backend/plans/` (currently Part 01/15 through Part 06/15; Parts 07–15 are missing). Do not use this implementation for live accounts until functional, financial, visual and checklist parity have been verified. See `backend/docs/PRODUCTION_READINESS.md` before planning a deployment.

## Layout

```text
backend/   Express API, local MongoDB tools, legacy source, master-plan parts, audit scripts and reports
frontend/  React application and original extracted CSS
README.md  Setup and project status
```

`backend/` and `frontend/` have **separate** `package.json` and lockfiles. Install and run them independently; there is no root package or root `node_modules`.

## Run locally (no containers)

Requirements: Node.js 24+, npm, Python 3, and MongoDB Community Server with `mongod` on your `PATH`. From this directory:

1. Install dependencies: `npm --prefix backend ci` and `npm --prefix frontend ci`.
2. For **isolated development only**, copy `backend/.env.example` to `backend/.env` and review its local settings. If you already have an `.env` pointing to your real legacy database, keep it: follow the migration guide below instead of replacing it. Do not commit `.env`.
3. For isolated development, in **terminal 1** run `npm --prefix backend run db:local` and leave it running. This starts a loopback-only single-node replica set on port 27017, storing data in ignored `backend/.local/mongo/`. If necessary, set `MONGOD_PATH` to the executable's full path. **Do not start this database or run bootstrap against your real legacy source.**
4. On a new, empty **local development database only**, set `ADMIN_USERNAME` and a unique `ADMIN_PASSWORD` (12+ characters) in your terminal, then run `npm --prefix backend run bootstrap:admin` once. For migrated data, use the existing email and password instead; do not bootstrap another admin.
5. In **terminal 2**, run `npm --prefix backend run dev`.
6. In **terminal 3**, run `npm --prefix frontend run dev` and open `http://localhost:5173`.

To verify native MongoDB transaction support without leaving it running: `npm --prefix backend run db:local -- --smoke`.

## Checks and audit

```text
npm --prefix backend run checklist:extract
npm --prefix backend run plan:extract
npm --prefix backend run checklist:report
npm --prefix backend run inventory:extract
npm --prefix backend run baseline:legacy
npm --prefix backend run styles:extract
npm --prefix backend run typecheck
npm --prefix backend run test
npm --prefix backend run build
npm --prefix backend run migration:test:local
npm --prefix frontend run typecheck
npm --prefix frontend run test
npm --prefix frontend run build
```

Checklist extraction preserves all **72,095** original rows in `backend/tests/checklist/master-checklist.json`. Migration results are kept separately; every row currently defaults to `NOT_RUN`. The browser baseline and project progress are under `backend/docs/`.

If `backend/.env` points to your existing database named `test`, that database contains real data but uses an older user and record schema. You can sign in with **either the existing active email account or the original active legacy username account and its own password**. By default, the original eight top-level navigation sections are available in read-only mode. Source-backed record views cover Profiles, People, Books, Box, Press Orders, Books Issue, Bill/Payment history, Handover, Status, Resources and location/book/leaf search. These show selected **stored fields**, not the full original workflows or recalculated financial totals. Sessions stay in server memory and expire after eight hours or when the backend restarts. Persistent writes are blocked by default (HTTP 409 `LEGACY_READ_ONLY`); setting `LEGACY_READ_ONLY=false` explicitly enables the currently implemented writes on this original database, but does not establish business-rule completeness or migration parity. Run `npm --prefix backend run migration:dry-run` for the **read-only** migration report. Follow `backend/docs/DATA_MIGRATION_GUIDE.md` for the backup, copy, verification, and full cutover. Never run tests against the source database.

The native integration check `npm --prefix backend run migration:test:local` uses a separate temporary MongoDB process with synthetic data. It does not read `.env` or access the source database.

For Department-based staff onboarding, an Admin can open **Administration → Create Staff Account & Link Profile**: enter a new username and password (12+ characters), assign one or more configured Departments, and link an existing mapped personal Profile or create a new one. The API stores only a bcrypt password hash and records user creation in Administrative History. Configure **User Access Permissions** for the new account and **Department Applicability** separately; membership alone does not grant access. A staff account with one Department opens it automatically on login; one with multiple Departments selects one after login. Existing legacy username accounts remain unchanged. This flow is available only while persistent writes are enabled; do not use the real legacy database as a test fixture.

The new master-plan Part 01/15 (Department configuration and access permissions) is implemented as a foundation for migrated data: Admin creates/renames Departments explicitly, assigns users, configures per-Department Access, Applicability and Templates, and sees Admin history. Historical unmapped Department labels are listed for Admin review rather than merged or auto-created. All 105 Part 01 requirements remain `NOT_RUN` until executed evidence exists. See `backend/docs/PART01_TRACEABILITY.md`.

Part 02/15 (Field Executive and PRO access, SLR, Profile sections, Calendar and Attendance) is implemented for migrated data: restricted own-Profile reading, Department-restricted sections, Calendar, Attendance and exports, Box History and Collection views (with mutations supplied in Part 05), SLR agreements/payments with integer paise, idempotency and transactions, and Admin exact-label Department mapping. All 140 Part 02 requirements remain `NOT_RUN` until executed evidence exists. See `backend/docs/PART02_TRACEABILITY.md`.

Part 03/15 (Book Issue, Return, Urgent Issue and Period rules) is implemented for migrated data: Period 1/2 configuration with history, 40/70-day deadlines stored per issue, immutable issue snapshots, outstanding-book blocking, pending/completed returns with stock restoration only on completion, overdue/timely status, and admin-only once-per-profile-per-day Urgent Issue authorization. All 180 Part 03 requirements remain `NOT_RUN` until executed evidence exists. See `backend/docs/PART03_TRACEABILITY.md`.

Part 04/15 (Commission, Allowance, Category, Debt and Permission Letter rules) is implemented for migrated data. The permission-aware **Bills → Field / Field Executive** panel provides Profile finance settings, versioned Category thresholds, Bill calculation/draft/completion and Admin Bill Date revision, item-level overdue and deduction details, linked Permission Letter attachments and Done confirmation, Category history and finance reports. General/Special Commission and Allowance settings also appear under Profile → Salary Information. Migration analyze/execute/verify includes Part 04 salary settings, completed Field Bill snapshots and Category history. The isolated native-Mongo smoke exercises these flows with synthetic data, including completion replay, attachment validation, and the one-use Permission Letter Book Issue exception (with failed-Issue rollback). All 199 Part 04 requirements remain `NOT_RUN` until executed checklist evidence exists. See `backend/docs/PART04_TRACEABILITY.md` and `backend/docs/BUSINESS_RULES.md`.

Part 05/15 (Boxes, Customers and Collections) is implemented as a **unit-level migrated-data slice**. Inventory → Boxes and Profile → Boxes provide authorized Order/Status/History, administrative Profile Issue/Return, Customer Box Issue/Return, Add Collection, Issued Boxes, Box History, Customers, Collection Tracking and Collected by Others. Physical Boxes have one current location and condition; transactions guard custody, duplicate operations and Customer ownership. Admin receives pending Orders into stock, issues Boxes to Profiles and receives Profile Returns (including Lost reason/closure). Authorized Users can issue to Customers, receive cross-Profile Customer Returns and collect for Customers owned by other Profiles without changing ownership. Exports respect view permissions and filters; Management viewing does not grant Box operations, and Cashier is excluded. Source `boxManagement` types/orders/units and aggregate conversion are normalized on migration. The isolated native-Mongo smoke exercises order, stock, custody, Lost, cross-Profile, collection and permission flows. All 240 Part 05 rows remain `NOT_RUN`; see `backend/docs/PART05_TRACEABILITY.md` and `backend/docs/BUSINESS_RULES.md`.

Part 06/15 adds Office permissions and Profile sections, Admin-only Office Book Issue and Non-Field Bill workflows, scoped Search, and a Digital Payment navigation placeholder. The isolated native-Mongo smoke exercises Non-Field Bill draft updates, duplicate requests, stock returns, permissions and rollback. These checks do not establish full Part 06 or legacy parity; Digital Payment returns `409 PART07_REQUIRED`. All 194 Part 06 rows remain `NOT_RUN`; see `backend/docs/PART06_TRACEABILITY.md`.

The migration remains **incomplete**: many original creation/editing workflows, ledgers, receipt documents, reports, exports, offline sync and visual parity remain outstanding. The supplied writable slices are for isolated development/migrated data only, not the original database. Ordinary payment receive remains blocked (`409 BUSINESS_RULE_UNCONFIGURED`) pending missing rules. See `backend/docs/IMPLEMENTATION_PROGRESS.md` and `backend/docs/PRODUCTION_READINESS.md`.
