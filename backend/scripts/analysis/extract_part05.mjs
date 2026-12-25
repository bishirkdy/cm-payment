import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const text = fs.readFileSync(path.join(root, 'backend/plans/plan-part05.txt'), 'utf8');
if (!text.includes('PART 05/15') || !text.includes('END OF PART 05/15')) throw Error('The supplied plan is not Part 05/15');
const part = text.slice(text.indexOf('PART 05/15'), text.indexOf('END OF PART 05/15'));
const lines = part.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z0-9 &/-]+$/.test(line) && !line.includes('PART 05/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const number = Number(match[1]);
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z0-9 &/-]+$/.test(lines[j].trim()); j++) {
    if (lines[j].trim()) continuation.push(lines[j].trim());
  }
  entries.push({id: `CM-P05-${String(number).padStart(3, '0')}`, part: 5, step: number, section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 240 || entries.some((entry, index) => entry.step !== index + 625)) throw Error('Part 05 must contain exactly 240 sequential requirements (625-864)');
const checklist = path.join(root, 'backend/tests/checklist');
const original = JSON.parse(fs.readFileSync(path.join(checklist, 'master-checklist.json'), 'utf8'));
const existingIds = new Set(original.map(row => row.ID));
for (const partNumber of ['01', '02', '03', '04']) {
  const rows = JSON.parse(fs.readFileSync(path.join(checklist, `part${partNumber}-requirements.json`), 'utf8'));
  for (const row of rows) existingIds.add(row.id);
}
if (entries.some(entry => existingIds.has(entry.id))) throw Error('Part 05 IDs conflict with an existing checklist row');
fs.writeFileSync(path.join(checklist, 'part05-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'backend/docs/PART05_TRACEABILITY.md'), [
  '# Part 05 requirement traceability', '', `Original checklist: ${original.length} rows, unmodified.`,
  'Parts 01–04 requirements: unmodified.',
  `Additional Part 05 requirements: ${entries.length} (steps 625-864), all NOT_RUN.`,
  'The cumulative checklist report includes the 72,095 unmodified original rows and all 864 additional Part 01–05 rows (72,959 total). `tests/checklist/part05-requirements.json` is the complete Part 05 source; `npm run checklist:report` validates unique IDs and evidence-gated statuses across all parts.',
  '', '| Requirement range | Implementation reference | Synthetic checks |', '| --- | --- | --- |',
  '| 625–647 | `src/permissions/policy.ts`, `src/permissions/service.ts`, `src/domain/profileSections.ts`, `frontend/src/pages/Part05.tsx` | permission matrix and Profile Boxes UI |',
  '| 648–707 | `src/domain/boxInventory.ts`, `src/part05/routes.ts`, `src/models.ts` | unit transitions, Admin stock, purchase order edit/cancel/receipt and replay |',
  '| 708–764 | `src/part05/views.ts`, `src/part05/routes.ts` | Customer identity/search, custody, cross-Profile Return/Reissue |',
  '| 765–837 | `src/part02/views.ts`, `src/part05/views.ts`, `src/part05/routes.ts`, `frontend/src/pages/Part05.tsx` | Collection, Collected by Others, history, issued stock, scoped exports |',
  '| 838–864 | `src/migration/part05.ts`, `src/domain/boxInventory.ts`, `scripts/migration/local-archive-smoke.mjs` | Book independence, stock/condition/Lost invariants, fresh start and permission checks |',
  '', 'These references locate implementation and automated checks; they are **not** executed Master Checklist evidence or legacy-runtime parity.',
  'The supplied backend/plans/plan-part05.txt contains Part 05/15 only; Parts 06–15 are still missing.',
  'Never mark requirements PASS based on source inspection, implementation or tests.', '',
].join('\n'));
console.log(JSON.stringify({originalChecklist: original.length, part05: entries.length, newPasses: 0, remainingParts: 10}));
