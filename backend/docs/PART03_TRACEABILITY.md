# Part 03 requirement traceability

Original checklist: 72095 rows, unmodified.
Part 01 and Part 02 requirements: unmodified.
Additional Part 03 requirements: 180 (steps 246-425), all NOT_RUN.
The supplied backend/plans/plan-part03.txt contains Part 03/15 only; later parts are tracked in separate plan files.
Never mark requirements PASS based on source inspection or a plan.
## Implementation evidence (not requirement execution)

- Backend: `src/domain/bookIssues.ts`, `src/part03/views.ts`, `src/part03/routes.ts`, models in `src/models.ts`, permission in `src/permissions/policy.ts`.
- Frontend: `src/pages/Part03.tsx` (Book Issue tab) and `PeriodEditor` in `Part02.tsx`.
- Automated checks run 2026-12-24: backend `typecheck`, `build`, `9 files / 36 tests`; frontend `typecheck`, `build`, `3 files / 10 tests`; isolated native-Mongo `npm run migration:test:local` with synthetic Part 03 flows (original source unchanged).
- Decisions: Boxes excluded from complete-return checks; final deadline day is timely; Urgent Issue is admin-authorized, one authorization per profile per day consumed only on success.
- Known gaps: Debt restriction, Permission Letter and month-end Book return legacy rules were not found and are gated; Allowance/Category deductions and consequences depend on Part 04; separate Bill-date edit recalculation is not implemented.
- Requirement execution status remains `NOT_RUN` for all 180 Part 03 rows; no real-database write or cutover has occurred.
