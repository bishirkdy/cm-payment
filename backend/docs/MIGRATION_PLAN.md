# Migration execution plan

1. Finish source analysis: scope-aware effective-function graph, all screens and generated HTML, CSS cascade, state defaults and mutations, storage formats, role checks, reports, exports, and source references for each feature.
2. Run isolated legacy Playwright baseline on fixed fixtures, browser versions, viewports, locale and time zone. Record failures and blocked server procedures without changing original files.
3. Complete checklist mapping for **all 72,095 rows**; map test families only when individual assertions are covered and each ID has evidence. Preserve original status separately from migration status.
4. Complete multiuser schema, authenticated resource authorization, profile sub-data, ledger records and atomic payment workflows. Verify exact calculations and rollback with a real replica set.
5. Implement the eight top-level navigation categories, all 20 logical TAB_CONFIG views and their nested workflows with React using legacy CSS and effective HTML as references; run visual/keyboard parity on every slice.
6. Import authorized legacy exports or prefixed browser snapshots with dry-run, idempotency, duplicate detection and financial reconciliation; no silent legacy data migration on login.
7. Complete receipts, every CSV/Excel/PDF layout, print, share, mobile, data recovery and (where confirmed) durable offline sync.
8. Run integration, parity, visual, security and performance checks, backup/restore and deployment validation. Publish execution-derived reports. Never claim acceptance until mandatory tests actually pass.

Use a locally installed MongoDB replica set for transaction integration. Container deployment is not part of this project.
