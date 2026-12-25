# Legacy analysis — initial source inventory

- Authoritative implementation: `legacy/CM_Centre_R48_Export_Corrections.html` (unchanged contents).
- Master acceptance source: `legacy/CM_Centre_FINAL_Verified_72095_Checklist.html` (unchanged contents).
- The application embeds 34 ordered JavaScript entries (33 original modules plus session.js); some entries are empty. Three independent inline scripts were inventoried separately.
- `FUNCTION_INVENTORY.json` contains **1,261 AST function entries** (named declarations plus function/arrow expressions assigned to variables or properties), 89 script-level variable declarations, 43 storage calls, and 241 event-listener registrations. Anonymous callbacks, assignment overrides, and dynamically constructed scripts still require review. Repeated names in unrelated nested scopes do not establish effective overrides; the script-level scan found none, but the main application runs inside function scopes.
- The 20 names in `FEATURE_INVENTORY.json` are **logical TAB_CONFIG entries, not top-level navigation or a complete feature count**. A Chrome baseline found eight rendered navigation categories: Overview, Contacts, Inventory, Transactions, Accounts, Management, Resources, Search. Generated nested views and export controls still need a complete feature inventory.
- The app stores state in a prefixed `cmStorage` wrapper with compression, quota errors, and stale-tab detection. Its isolated test configuration disables `fetch`, supplies a test admin, and has a disabled IndexedDB outbox preview. It is not evidence of a working production server or sync protocol.
- The legacy source has comments describing intended features and an explicit note that not all of its earlier 312 requirements are implemented. Treat runtime-observed behaviour as authoritative where comments differ.
- R47 toolbar normalization mutates generated controls after rendering; export parity must include those effective controls and the R48 corrections, not only earlier templates.
- CSS in `../frontend/src/styles/legacy.css` was extracted in source order. `docs/baseline/legacy/capture.json` now records an isolated offline Chrome 159 capture for the eight top-level categories at 1366×768 and a frozen clock, including screenshots, DOM fragments, selected computed styles, and storage-key lengths. This is **baseline capture only**, not migrated parity or checklist PASS.

## Outstanding baseline

Nested views, complete procedures, persisted-state fixtures, role variations, storage recovery, every export format, ledger reconciliation, and keyboard/mobile behavior remain unverified. No source-located checklist row has been promoted to a runtime pass.
