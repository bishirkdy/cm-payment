# Part 06 requirement traceability

Original checklist: 72095 rows, unmodified.
Parts 01-05 requirements: unmodified.
Additional Part 06 requirements: 194 (steps 865-1058), all NOT_RUN.
The cumulative checklist report includes the 72,095 unmodified original rows and all 1,058 additional Part 01-06 rows (73,153 total). `tests/checklist/part06-requirements.json` is the complete Part 06 source; `npm run checklist:report` validates unique IDs and evidence-gated statuses across all parts.

| Requirement range | Implementation reference | Synthetic checks |
| --- | --- | --- |
| 865-887 | `src/permissions/policy.ts`, `src/permissions/service.ts`, `src/permissions/routes.ts`, `frontend/src/pages/App.tsx`, `frontend/src/store.ts` | Office permission/navigation tests and direct-route authorization |
| 888-913 | `src/domain/profileSections.ts`, `src/part02/views.ts`, `frontend/src/pages/Part02.tsx` | Office profile-section builder and UI |
| 914-950 | `src/domain/bookIssues.ts`, `src/part03/views.ts`, `src/part03/routes.ts`, `frontend/src/pages/Part03.tsx` | Admin-only Office physical book issue/return policy and no field-bill return for Office |
| 951-1021 | `src/domain/nonFieldBills.ts`, `src/part06/routes.ts`, `src/part04/routes.ts`, `src/migration/transform.ts`, `frontend/src/pages/Part04.tsx` | Selected Non-Field Bill, draft and return flows exercised in the isolated Mongo smoke; partial-collection parity remains unverified |
| 1022-1058 | `src/domain/search.ts`, `src/part02/routes.ts`, `src/migration/transform.ts`, `frontend/src/pages/Part02.tsx` | Basic search modes and authorized-owner visibility; pagination and full search parity remain unverified |

These references locate implementation and automated checks; they are **not** executed Master Checklist evidence or legacy-runtime parity.
The supplied backend/plans/plan-part06.txt contains Part 06/15 only; Parts 07-15 are still missing.
Never mark requirements PASS based on source inspection, implementation or tests.
