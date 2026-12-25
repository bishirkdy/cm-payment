// Read-only source inspection for a single embedded legacy JavaScript module.
import fs from 'node:fs';
import path from 'node:path';

const [moduleName, firstText = '1', countText = '80'] = process.argv.slice(2);
if (!/^original-\d{2}\.js$/.test(moduleName ?? '')) throw Error('Specify original-NN.js');
const first = Number(firstText), count = Number(countText);
if (!Number.isSafeInteger(first) || first < 1 || !Number.isSafeInteger(count) || count < 1 || count > 200) throw Error('Choose a start line and 1–200 lines');
const root = path.resolve(import.meta.dirname, '../..');
const html = fs.readFileSync(path.join(root, 'legacy/CM_Centre_R48_Export_Corrections.html'), 'utf8');
const marker = 'const embedded = ';
const start = html.indexOf(marker);
if (start < 0) throw Error('Embedded scripts not found');
let inString = false, escaped = false, depth = 0, end = -1;
for (let i = start + marker.length; i < html.length; i++) {
  const ch = html[i];
  if (inString) {
    if (escaped) escaped = false;
    else if (ch === '\\') escaped = true;
    else if (ch === '"') inString = false;
  } else if (ch === '"') inString = true;
  else if (ch === '{') depth++;
  else if (ch === '}' && --depth === 0) {end = i + 1; break;}
}
if (end < 0) throw Error('Embedded scripts are malformed');
const contents = JSON.parse(html.slice(start + marker.length, end))[`/js/${moduleName}`];
if (typeof contents !== 'string') throw Error('Requested module was not found');
console.log(contents.split(/\r?\n/).slice(first - 1, first - 1 + count).map((line, index) => `${first + index}: ${line}`).join('\n'));
