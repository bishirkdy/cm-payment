import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'plan11 - 15.txt'), 'utf8').replace(/\r\n/g, '\n');
const title = 'PART 12/15';
if (!source.includes(title) || !source.includes('END OF PART 12/15')) throw Error('Expected the complete supplied Part 12/15');
const dest = path.join(root, 'backend/plans/plan-part12.txt');
const sectionText = source.slice(source.indexOf(title), source.indexOf('END OF PART 12/15'));
const expected = sectionText + 'END OF PART 12/15\n';
const existing = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
if (existing && existing !== expected) throw Error('Part 12 plan copy differs from the supplied source');
if (!existing) fs.writeFileSync(dest, expected);
const lines = sectionText.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z0-9 &'"()\/,\-]+$/.test(line) && !line.includes('PART 12/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z0-9 &'"()\/,\-]+$/.test(lines[j].trim()); j++)
    if (lines[j].trim()) continuation.push(lines[j].trim());
  entries.push({id: `CM-P12-${match[1]}`, part: 12, step: Number(match[1]), section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 209 || entries.some((entry, index) => entry.step !== index + 2318)) throw Error('Part 12 must contain 209 sequential requirements (2318-2526), got ' + entries.length + ' from ' + entries[0]?.step + ' to ' + entries.at(-1)?.step);
const checklist = path.join(root, 'backend/tests/checklist');
const original = JSON.parse(fs.readFileSync(path.join(checklist, 'master-checklist.json'), 'utf8'));
const ids = new Set(original.map(row => row.ID));
for (let partNumber = 1; partNumber <= 11; partNumber++) {
  const p = path.join(checklist, `part${String(partNumber).padStart(2, '0')}-requirements.json`);
  for (const row of JSON.parse(fs.readFileSync(p, 'utf8'))) ids.add(row.id);
}
if (entries.some(entry => ids.has(entry.id))) throw Error('Part 12 conflicts with existing checklist IDs');
fs.writeFileSync(path.join(checklist, 'part12-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'backend/docs/PART12_TRACEABILITY.md'), [
  '# Part 12 traceability', '', 'Source: `plan11 - 15.txt` (Part 12 copied to `backend/plans/plan-part12.txt`).',
  `Added 209 requirements (2318-2526); all remain NOT_RUN until evidenced acceptance.`,
  '', '| Requirements | Implementation | Verification status |', '| --- | --- | --- |',
  '| 2318-2378 | `frontend/src/pages/Part03.tsx` (Proceed/Parcel flows) | NOT_RUN |',
  '| 2379-2450 | `frontend/src/pages/Part03.tsx`, `backend/src/part03/routes.ts` | NOT_RUN |',
  '| 2451-2490 | `frontend/src/pages/Part03.tsx` | NOT_RUN |',
  '| 2491-2526 | `frontend/src/pages/Part03.tsx`, manual/browser evidence required | NOT_RUN |',
  '', 'Source references and synthetic tests do not prove legacy parity.', '',
].join('\n'));
console.log(JSON.stringify({part12: entries.length, start: entries[0].step, end: entries.at(-1).step, newPasses: 0}));
