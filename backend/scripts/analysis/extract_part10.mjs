import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'plan8 - 10.txt'), 'utf8').replace(/\r\n/g, '\n');
const title = 'PART 10/15';
if (!source.includes(title) || !source.includes('END OF PART 10/15')) throw Error('Expected the complete supplied Part 10/15');
const dest = path.join(root, 'backend/plans/plan-part10.txt');
const sectionText = source.slice(source.indexOf(title), source.indexOf('END OF PART 10/15'));
const expected = sectionText + 'END OF PART 10/15\n';
const existing = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
if (existing && existing !== expected) throw Error('Part 10 plan copy differs from the supplied source');
if (!existing) fs.writeFileSync(dest, expected);
const lines = sectionText.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z0-9 &()\/,\-]+$/.test(line) && !line.includes('PART 10/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z0-9 &()\/,\-]+$/.test(lines[j].trim()); j++)
    if (lines[j].trim()) continuation.push(lines[j].trim());
  entries.push({id: `CM-P010-${match[1]}`, part: 10, step: Number(match[1]), section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 270 || entries.some((entry, index) => entry.step !== index + 1768)) throw Error('Part 10 must contain 270 sequential requirements (1768-2037)');
const checklist = path.join(root, 'backend/tests/checklist');
const original = JSON.parse(fs.readFileSync(path.join(checklist, 'master-checklist.json'), 'utf8'));
const ids = new Set(original.map(row => row.ID));
for (let partNumber = 1; partNumber <= 9; partNumber++) {
  const p = path.join(checklist, `part${String(partNumber).padStart(2, '0')}-requirements.json`);
  for (const row of JSON.parse(fs.readFileSync(p, 'utf8'))) ids.add(row.id);
}
if (entries.some(entry => ids.has(entry.id))) throw Error('Part 10 conflicts with existing checklist IDs');
fs.writeFileSync(path.join(checklist, 'part10-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'backend/docs/PART10_TRACEABILITY.md'), [
  '# Part 10 traceability', '', 'Source: `plan8 - 10.txt` (Part 10 copied to `backend/plans/plan-part10.txt`).',
  `Added 270 requirements (1768-2037); all remain NOT_RUN until evidenced acceptance.`,
  '', '| Requirements | Implementation | Verification status |', '| --- | --- | --- |',
  '| 1768-1815 | `src/permissions/policy.ts`, `frontend/src/pages/App.tsx` | NOT_RUN |',
  '| 1816-1867 | `src/part05/routes.ts`, `src/part07/routes.ts` | NOT_RUN |',
  '| 1868-1956 | `src/part03/routes.ts`, `src/domain/bookIssue.ts`, `src/models.ts` | NOT_RUN |',
  '| 1957-2000 | `src/part03/routes.ts`, `src/part06/routes.ts`, `src/migration/` | NOT_RUN |',
  '| 2001-2037 | `src/part04/routes.ts`, `scripts/migration/local-archive-smoke.mjs`, docs | NOT_RUN |',
  '', 'Source references and synthetic tests do not prove legacy parity. Parts 11-15 remain unavailable.', '',
].join('\n'));
console.log(JSON.stringify({part10: entries.length, start: entries[0].step, end: entries.at(-1).step, newPasses: 0}));
