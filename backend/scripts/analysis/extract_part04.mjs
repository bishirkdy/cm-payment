import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const source = path.join(root, 'backend/plans/plan-part04.txt');
const text = fs.readFileSync(source, 'utf8');
if (!text.includes('PART 04/15') || !text.includes('END OF PART 04/15')) throw Error('The supplied plan is not Part 04/15');
const part = text.slice(text.indexOf('PART 04/15'), text.indexOf('END OF PART 04/15'));
const lines = part.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z0-9 &/-]+$/.test(line) && !line.includes('PART 04/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const number = Number(match[1]);
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z0-9 &/-]+$/.test(lines[j].trim()); j++) {
    if (lines[j].trim()) continuation.push(lines[j].trim());
  }
  entries.push({id: `CM-P04-${String(number).padStart(3, '0')}`, part: 4, step: number, section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 199 || entries.some((entry, index) => entry.step !== index + 426)) throw Error('Part 04 must contain exactly the original 199 sequential requirements (426-624)');
const original = JSON.parse(fs.readFileSync(path.join(root, 'backend/tests/checklist/master-checklist.json'), 'utf8'));
const existingIds = new Set(original.map(row => row.ID));
for (const file of ['part01-requirements.json', 'part02-requirements.json', 'part03-requirements.json']) {
  const rows = JSON.parse(fs.readFileSync(path.join(root, 'backend/tests/checklist', file), 'utf8'));
  for (const entry of rows) existingIds.add(entry.id);
}
if (entries.some(entry => existingIds.has(entry.id))) throw Error('Part 04 IDs conflict with existing checklist or earlier Part IDs');
fs.writeFileSync(path.join(root, 'backend/tests/checklist/part04-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'backend/docs/PART04_TRACEABILITY.md'), [
  '# Part 04 requirement traceability', '', `Original checklist: ${original.length} rows, unmodified.`,
  'Part 01, Part 02 and Part 03 requirements: unmodified.',
  `Additional Part 04 requirements: ${entries.length} (steps 426-624), all NOT_RUN.`,
   'The supplied backend/plans/plan-part04.txt contains Part 04/15 only; later parts are tracked in separate plan files.',
  'Never mark requirements PASS based on source inspection or a plan.', '',
].join('\n'));
console.log(JSON.stringify({originalChecklist: original.length, part04: entries.length, newPasses: 0, remainingParts: 11}));
