import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const text = fs.readFileSync(path.join(root, 'backend/plans/plan-part06.txt'), 'utf8');
if (!text.includes('PART 06/15') || !text.includes('END OF PART 06/15')) throw Error('The supplied plan is not Part 06/15');
const part = text.slice(text.indexOf('PART 06/15'), text.indexOf('END OF PART 06/15'));
const lines = part.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z0-9 &()/,\-]+$/.test(line) && !line.includes('PART 06/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const number = Number(match[1]);
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z0-9 &()/,\-]+$/.test(lines[j].trim()); j++) {
    if (lines[j].trim()) continuation.push(lines[j].trim());
  }
  entries.push({id: `CM-P06-${String(number).padStart(3, '0')}`, part: 6, step: number, section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 194 || entries.some((entry, index) => entry.step !== index + 865)) throw Error('Part 06 must contain exactly 194 sequential requirements (865-1058)');
const checklist = path.join(root, 'backend/tests/checklist');
const original = JSON.parse(fs.readFileSync(path.join(checklist, 'master-checklist.json'), 'utf8'));
const existingIds = new Set(original.map(row => row.ID));
for (const partNumber of ['01', '02', '03', '04', '05']) {
  const rows = JSON.parse(fs.readFileSync(path.join(checklist, `part${partNumber}-requirements.json`), 'utf8'));
  for (const row of rows) existingIds.add(row.id);
}
if (entries.some(entry => existingIds.has(entry.id))) throw Error('Part 06 IDs conflict with an existing checklist row');
fs.writeFileSync(path.join(checklist, 'part06-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'backend/docs/PART06_TRACEABILITY.md'), [
  '# Part 06 requirement traceability', '', `Original checklist: ${original.length} rows, unmodified.`,
  'Parts 01-05 requirements: unmodified.',
  `Additional Part 06 requirements: ${entries.length} (steps 865-1058), all NOT_RUN.`,
  'The cumulative checklist report includes the 72,095 unmodified original rows and all 1,058 additional Part 01-06 rows (73,153 total). `tests/checklist/part06-requirements.json` is the complete Part 06 source; `npm run checklist:report` validates unique IDs and evidence-gated statuses across all parts.',
  '', '| Requirement range | Implementation reference | Synthetic checks |', '| --- | --- | --- |',
  '| 865-887 | `src/permissions/policy.ts`, `src/permissions/service.ts`, `src/permissions/routes.ts`, `frontend/src/pages/App.tsx`, `frontend/src/store.ts` | Office permission/navigation tests and direct-route authorization |',
  '| 888-913 | `src/domain/profileSections.ts`, `src/part02/views.ts`, `frontend/src/pages/Part02.tsx` | Office profile-section builder and UI |',
  '| 914-950 | `src/domain/bookIssues.ts`, `src/part03/views.ts`, `src/part03/routes.ts`, `frontend/src/pages/Part03.tsx` | Admin-only Office physical book issue/return policy and no field-bill return for Office |',
   '| 951-1021 | `src/domain/nonFieldBills.ts`, `src/part06/routes.ts`, `src/part04/routes.ts`, `src/migration/transform.ts`, `frontend/src/pages/Part04.tsx` | Selected Non-Field Bill, draft and return flows exercised in the isolated Mongo smoke; partial-collection parity remains unverified |',
   '| 1022-1058 | `src/domain/search.ts`, `src/part02/routes.ts`, `src/migration/transform.ts`, `frontend/src/pages/Part02.tsx` | Basic search modes and authorized-owner visibility; pagination and full search parity remain unverified |',
  '', 'These references locate implementation and automated checks; they are **not** executed Master Checklist evidence or legacy-runtime parity.',
  'The supplied backend/plans/plan-part06.txt contains Part 06/15 only; Parts 07-15 are still missing.',
  'Never mark requirements PASS based on source inspection, implementation or tests.', '',
].join('\n'));
console.log(JSON.stringify({originalChecklist: original.length, part06: entries.length, newPasses: 0, remainingParts: 9}));
