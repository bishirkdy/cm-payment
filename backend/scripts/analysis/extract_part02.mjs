import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const source = path.join(root, 'backend/plans/plan-part02.txt');
const text = fs.readFileSync(source, 'utf8');
if (!text.includes('PART 02/15') || !text.includes('END OF PART 02/15')) throw Error('The supplied plan is not Part 02/15');
const part = text.slice(text.indexOf('PART 02/15'), text.indexOf('END OF PART 02/15'));
const lines = part.split(/\r?\n/);
const entries = [];
let section = 'General implementation';
for (let i = 0; i < lines.length; i++) {
  const line = lines[i].trim();
  if (/^[A-Z][A-Z\s-]+$/.test(line) && !line.includes('PART 02/15')) {section = line; continue;}
  const match = line.match(/^(\d+)\.\s+(.+)$/);
  if (!match) continue;
  const number = Number(match[1]);
  const continuation = [];
  for (let j = i + 1; j < lines.length && !/^\d+\.\s/.test(lines[j].trim()) && !/^[A-Z][A-Z\s-]+$/.test(lines[j].trim()); j++) {
    if (lines[j].trim()) continuation.push(lines[j].trim());
  }
  entries.push({id: `CM-P02-${String(number).padStart(3, '0')}`, part: 2, step: number, section,
    requirement: [match[2], ...continuation].join('\n'), verificationStatus: 'NOT_RUN', evidence: null});
}
if (entries.length !== 140 || entries.some((entry, index) => entry.step !== index + 106)) throw Error('Part 02 must contain exactly the original 140 sequential requirements (106–245)');
const original = JSON.parse(fs.readFileSync(path.join(root, 'backend/tests/checklist/master-checklist.json'), 'utf8'));
const existingIds = new Set(original.map(row => row.ID));
const part01 = JSON.parse(fs.readFileSync(path.join(root, 'backend/tests/checklist/part01-requirements.json'), 'utf8'));
for (const entry of part01) existingIds.add(entry.id);
if (entries.some(entry => existingIds.has(entry.id))) throw Error('Part 02 IDs conflict with existing checklist or Part 01 IDs');
fs.writeFileSync(path.join(root, 'backend/tests/checklist/part02-requirements.json'), JSON.stringify(entries, null, 2) + '\n');
const docPath = path.join(root, 'backend/docs/PART02_TRACEABILITY.md');
const previous = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf8') : '';
const appendix = previous.includes('## Implementation evidence (not requirement execution)')
  ? previous.slice(previous.indexOf('## Implementation evidence (not requirement execution)')) : '';
fs.writeFileSync(docPath, [
  '# Part 02 requirement traceability', '', `Original checklist: ${original.length} rows, unmodified.`,
  `Part 01 requirements: ${part01.length} rows, unmodified.`,
  `Additional Part 02 requirements: ${entries.length} (steps 106–245), all NOT_RUN.`,
   'The supplied backend/plans/plan-part02.txt contains Part 02/15 only; later parts are tracked in separate plan files.',
  'Never mark requirements PASS based on source inspection or a plan.', '',
].join('\n') + appendix);
console.log(JSON.stringify({originalChecklist: original.length, part01: part01.length, part02: entries.length, newPasses: 0, remainingParts: 13}));
