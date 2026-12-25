import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'plan8 - 10.txt'), 'utf8').replace(/\r\n/g, '\n');
const title = 'PART 08/15';
if (!source.includes(title) || !source.includes('END OF PART 08/15')) throw Error('Expected the complete supplied Part 08/15');
const dest = path.join(root, 'backend/plans/plan-part08.txt');
const sectionText = source.slice(source.indexOf(title), source.indexOf('END OF PART 08/15'));
const expected = sectionText + 'END OF PART 08/15\n';
const existing = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
if (existing && existing !== expected) throw Error('Part 08 plan copy differs from the supplied source');
if (!existing) fs.writeFileSync(dest, expected);
const lines = sectionText.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z0-9 &()\/,\-]+$/.test(line) && !line.includes('PART 08/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z0-9 &()\/,\-]+$/.test(lines[j].trim()); j++)
    if (lines[j].trim()) continuation.push(lines[j].trim());
  entries.push({id: `CM-P08-${match[1]}`, part: 8, step: Number(match[1]), section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 267 || entries.some((entry, index) => entry.step !== index + 1288)) throw Error('Part 08 must contain 267 sequential requirements (1288-1554)');
const checklist = path.join(root, 'backend/tests/checklist');
const original = JSON.parse(fs.readFileSync(path.join(checklist, 'master-checklist.json'), 'utf8'));
const ids = new Set(original.map(row => row.ID));
for (let partNumber = 1; partNumber <= 7; partNumber++) {
  const p = path.join(checklist, `part${String(partNumber).padStart(2, '0')}-requirements.json`);
  for (const row of JSON.parse(fs.readFileSync(p, 'utf8'))) ids.add(row.id);
}
if (entries.some(entry => ids.has(entry.id))) throw Error('Part 08 conflicts with existing checklist IDs');
fs.writeFileSync(path.join(checklist, 'part08-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'backend/docs/PART08_TRACEABILITY.md'), [
  '# Part 08 traceability', '', 'Source: `plan8 - 10.txt` (Part 08 copied to `backend/plans/plan-part08.txt`).',
  `Added 267 requirements (1288-1554); all remain NOT_RUN until evidenced acceptance.`,
  '', '| Requirements | Implementation | Verification status |', '| --- | --- | --- |',
  '| 1288-1312 | `src/permissions/policy.ts`, `frontend/src/pages/App.tsx` | NOT_RUN |',
  '| 1313-1355 | `src/part01/routes.ts`, `src/part02/routes.ts`, `src/permissions/policy.ts` | NOT_RUN |',
  '| 1356-1408 | `src/part05/routes.ts`, `src/part07/routes.ts`, `src/part06/routes.ts` | NOT_RUN |',
  '| 1409-1493 | `src/part03/routes.ts`, `src/part04/routes.ts`, `src/part05/routes.ts`, `src/part07/routes.ts` | NOT_RUN |',
  '| 1494-1554 | `scripts/migration/local-archive-smoke.mjs`, docs | NOT_RUN |',
  '', 'Source references and synthetic tests do not prove legacy parity. Parts 11-15 remain unavailable.', '',
].join('\n'));
console.log(JSON.stringify({part8: entries.length, start: entries[0].step, end: entries.at(-1).step, newPasses: 0}));
