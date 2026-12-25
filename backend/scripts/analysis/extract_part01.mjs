import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const source = path.join(root, 'backend/plans/plan-part01.txt');
const text = fs.readFileSync(source, 'utf8');
if (!text.includes('PART 01/15') || !text.includes('END OF PART 01/15')) throw Error('The supplied plan is not Part 01/15');
const part = text.slice(text.indexOf('PART 01/15'), text.indexOf('END OF PART 01/15'));
const lines = part.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z\s-]+$/.test(line) && !line.includes('PART 01/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const number = Number(match[1]);
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z\s-]+$/.test(lines[j].trim()); j++) {
    if (lines[j].trim()) continuation.push(lines[j].trim());
  }
  entries.push({id: `CM-P01-${String(number).padStart(3, '0')}`, part: 1, step: number, section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 105 || entries.some((entry, index) => entry.step !== index + 1)) throw Error('Part 01 must contain exactly the original 105 sequential requirements');
const original = JSON.parse(fs.readFileSync(path.join(root, 'backend/tests/checklist/master-checklist.json'), 'utf8'));
const existingIds = new Set(original.map(row => row.ID));
if (entries.some(entry => existingIds.has(entry.id))) throw Error('Part 01 IDs conflict with the 72,095 original checklist IDs');
fs.writeFileSync(path.join(root, 'backend/tests/checklist/part01-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'backend/docs/PART01_TRACEABILITY.md'), [
  '# Part 01 requirement traceability', '', `Original checklist: ${original.length} rows, unmodified.`,
  `Additional Part 01 requirements: ${entries.length}, all NOT_RUN.`,
   'The supplied plan (backend/plans/plan-part01.txt) contains Part 01/15 only; later parts are tracked in separate plan files.',
  'Never mark requirements PASS based on source inspection or a plan.', '',
].join('\n'));
console.log(JSON.stringify({originalChecklist: original.length, part01: entries.length, newPasses: 0, remainingParts: 14}));
