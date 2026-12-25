# Part 05 requirement traceability

Original checklist: 72095 rows, unmodified.
Parts 01–04 requirements: unmodified.
Additional Part 05 requirements: 240 (steps 625-864), all NOT_RUN.
The cumulative checklist report includes the 72,095 unmodified original rows and all 864 additional Part 01–05 rows (72,959 total). `tests/checklist/part05-requirements.json` is the complete Part 05 source; `npm run checklist:report` validates unique IDs and evidence-gated statuses across all parts.

| Requirement range | Implementation reference | Synthetic checks |
| --- | --- | --- |
| 625–647 | `src/permissions/policy.ts`, `src/permissions/service.ts`, `src/domain/profileSections.ts`, `frontend/src/pages/Part05.tsx` | permission matrix and Profile Boxes UI |
| 648–707 | `src/domain/boxInventory.ts`, `src/part05/routes.ts`, `src/models.ts` | unit transitions, Admin stock, purchase order edit/cancel/receipt and replay |
| 708–764 | `src/part05/views.ts`, `src/part05/routes.ts` | Customer identity/search, custody, cross-Profile Return/Reissue |
| 765–837 | `src/part02/views.ts`, `src/part05/views.ts`, `src/part05/routes.ts`, `frontend/src/pages/Part05.tsx` | Collection, Collected by Others, history, issued stock, scoped exports |
| 838–864 | `src/migration/part05.ts`, `src/domain/boxInventory.ts`, `scripts/migration/local-archive-smoke.mjs` | Book independence, stock/condition/Lost invariants, fresh start and permission checks |

These references locate implementation and automated checks; they are **not** executed Master Checklist evidence or legacy-runtime parity.
The supplied backend/plans/plan-part05.txt contains Part 05/15 only; Parts 06–15 are still missing.
Never mark requirements PASS based on source inspection, implementation or tests.
