import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'plan7.txt'), 'utf8');
if (!source.includes('PART 07/15') || !source.includes('END OF PART 07/15')) throw Error('Expected the complete supplied Part 07/15');
const dest = path.join(root, 'backend/plans/plan-part07.txt');
if (fs.existsSync(dest) && fs.readFileSync(dest, 'utf8') !== source) throw Error('Part 07 plan copy differs from the supplied source');
if (!fs.existsSync(dest)) fs.writeFileSync(dest, source);
const part = source.slice(source.indexOf('PART 07/15'), source.indexOf('END OF PART 07/15'));
const lines = part.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z0-9 &()/,\-]+$/.test(line) && !line.includes('PART 07/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z0-9 &()/,\-]+$/.test(lines[j].trim()); j++)
    if (lines[j].trim()) continuation.push(lines[j].trim());
  entries.push({id: `CM-P07-${match[1]}`, part: 7, step: Number(match[1]), section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 229 || entries.some((entry, index) => entry.step !== index + 1059)) throw Error('Part 07 must contain 229 sequential requirements (1059–1287)');
const checklist = path.join(root, 'backend/tests/checklist');
const original = JSON.parse(fs.readFileSync(path.join(checklist, 'master-checklist.json'), 'utf8'));
const ids = new Set(original.map(row => row.ID));
for (let partNumber = 1; partNumber <= 6; partNumber++)
  for (const row of JSON.parse(fs.readFileSync(path.join(checklist, `part${String(partNumber).padStart(2, '0')}-requirements.json`), 'utf8'))) ids.add(row.id);
if (entries.some(entry => ids.has(entry.id))) throw Error('Part 07 conflicts with existing checklist IDs');
fs.writeFileSync(path.join(checklist, 'part07-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'backend/docs/PART07_TRACEABILITY.md'), [
  '# Part 07 traceability', '', 'Source: `plan7.txt` (copied verbatim to `backend/plans/plan-part07.txt`).',
  `Added ${entries.length} requirements (1059–1287); all remain NOT_RUN until evidenced acceptance. Cumulative rows: ${original.length + 1058 + entries.length}.`,
  '', '| Requirements | Implementation | Verification status |', '| --- | --- | --- |',
  '| 1059–1104 | `src/part07/routes.ts`, `src/domain/digitalReceipts.ts`, `frontend/src/pages/Part07.tsx` | NOT_RUN |',
  '| 1105–1150 | `src/models.ts`, `src/part07/routes.ts`, `src/migration/part07.ts` | NOT_RUN |',
  '| 1151–1212 | `src/part07/routes.ts`, `frontend/src/pages/Part07.tsx` | NOT_RUN |',
  '| 1213–1244 | `src/part07/routes.ts`, `frontend/src/pages/Part07.tsx`; detailed Handover Done deferred to Part 09 | NOT_RUN |',
  '| 1245–1287 | `src/permissions/policy.ts`, `src/migration/part07.ts`, `scripts/migration/local-archive-smoke.mjs` | NOT_RUN |',
  '', 'Source references and synthetic tests do not prove legacy parity. Parts 08–15 remain unavailable.', '',
].join('\n'));
console.log(JSON.stringify({part07: entries.length, cumulative: original.length + 1058 + entries.length, newPasses: 0}));
