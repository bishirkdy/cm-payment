import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '../..');
const html = fs.readFileSync(path.join(root, 'legacy', 'CM_Centre_R48_Export_Corrections.html'), 'utf8');
const marker = 'const embedded = ';
const start = html.indexOf(marker);
if (start < 0 || html.indexOf(marker, start + 1) >= 0) throw Error('Embedded scripts not uniquely located');
// The embedded object is JSON. Find its closing brace by parsing string/escape state,
// never by a greedy regex (script bodies themselves contain braces and strings).
let inString = false, escaped = false, depth = 0, end = -1;
for (let i = start + marker.length; i < html.length; i++) {
  const ch = html[i];
  if (inString) {
    if (escaped) escaped = false;
    else if (ch === '\\') escaped = true;
    else if (ch === '"') inString = false;
  } else if (ch === '"') inString = true;
  else if (ch === '{') depth++;
  else if (ch === '}' && --depth === 0) { end = i + 1; break; }
}
if (end < 0) throw Error('Unterminated embedded scripts');
const embedded = JSON.parse(html.slice(start + marker.length, end));
const sources = Object.entries(embedded).map(([name, contents]) => ({name, contents}));
const standalone = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map((m, index) => ({name: `inline-${index + 1}`, contents: m[1]}))
  .filter(({contents}) => !contents.includes(marker));
const all = [...sources, ...standalone];
const functions = [], globals = [], storage = [], events = [];
for (const {name, contents} of all) {
  const source = ts.createSourceFile(name, contents, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  function scopeOf(node) {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (ts.isFunctionLike(parent)) return `nested:${source.getLineAndCharacterOfPosition(parent.getStart(source)).line + 1}`;
    }
    return 'script';
  }
  function visit(node) {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    if (ts.isFunctionDeclaration(node) && node.name) functions.push({name: node.name.text, source: name, line, scope: scopeOf(node), kind: 'declaration'});
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      if (ts.isVariableStatement(node.parent?.parent) && ts.isSourceFile(node.parent.parent.parent)) globals.push({name: node.name.text, source: name, line});
      if (node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) functions.push({name: node.name.text, source: name, line, scope: scopeOf(node), kind: 'variable-function'});
    }
    if (ts.isPropertyAssignment(node) && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) functions.push({name: node.name.getText(source), source: name, line, scope: scopeOf(node), kind: 'property-function'});
    if (ts.isCallExpression(node)) {
      const expression = node.expression.getText(source);
      if (/^(?:cmStorage|localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)$/.test(expression)) storage.push({operation: expression, key: node.arguments[0]?.getText(source) ?? null, source: name, line});
      if (expression.endsWith('.addEventListener')) events.push({target: expression.slice(0, -17), event: node.arguments[0]?.getText(source) ?? null, source: name, line});
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
const byName = Map.groupBy(functions, entry => entry.name);
const repeatedNames = Object.fromEntries([...byName].filter(([, entries]) => entries.length > 1));
const scriptLevelByName = Map.groupBy(functions.filter(entry => entry.scope === 'script'), entry => entry.name);
const scriptLevelRepeatedNames = Object.fromEntries([...scriptLevelByName].filter(([, entries]) => entries.length > 1));
const tabBlock = embedded['/js/original-02.js'].split('const TAB_CONFIG = ')[1]?.split('];')[0] ?? '';
const tabs = [...tabBlock.matchAll(/\bname:\s*"([^"]+)"/g)].map(match => match[1]);
const output = path.join(root, 'docs'); fs.mkdirSync(output, {recursive: true});
const inventory = {source: 'CM_Centre_R48_Export_Corrections.html', extraction: 'TypeScript AST of embedded and inline JS',
  embeddedScripts: sources.map(({name, contents}) => ({name, characters: contents.length})),
  inlineScripts: standalone.map(({name, contents}) => ({name, characters: contents.length})),
  functions, repeatedNames, scriptLevelRepeatedNames, globals, storageOperations: storage, eventListeners: events};
fs.writeFileSync(path.join(output, 'FUNCTION_INVENTORY.json'), JSON.stringify(inventory, null, 2));
fs.writeFileSync(path.join(output, 'FEATURE_INVENTORY.json'), JSON.stringify({mainTabs: tabs, verificationStatus: 'NOT_RUN', source: inventory.source}, null, 2));
console.log(JSON.stringify({embeddedScripts: sources.length, inlineScripts: standalone.length, functionEntries: functions.length, scriptLevelRepeatedNames: Object.keys(scriptLevelRepeatedNames).length, globals: globals.length, storageOperations: storage.length, eventListeners: events.length, mainTabs: tabs}));
