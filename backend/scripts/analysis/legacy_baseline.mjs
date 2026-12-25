// Isolated read-only navigation baseline. Never attaches to a production site.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';

const root = path.resolve(import.meta.dirname, '../..');
const source = path.join(root, 'legacy', 'CM_Centre_R48_Export_Corrections.html');
const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
if (!fs.existsSync(chrome)) throw Error(`Chrome not available at ${chrome}`);
const output = path.join(root, 'docs', 'baseline', 'legacy');
fs.mkdirSync(output, {recursive: true});
const browser = await chromium.launch({executablePath: chrome, headless: true});
try {
  const context = await browser.newContext({viewport: {width: 1366, height: 768}, locale: 'en-IN', timezoneId: 'Asia/Kolkata', offline: true, serviceWorkers: 'block'});
  const page = await context.newPage();
  await page.clock.install({time: new Date('2026-12-24T00:00:00.000Z')});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {if (message.type() === 'error') errors.push(message.text());});
  await page.goto(pathToFileURL(source).href, {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => document.querySelectorAll('#tabsBar .tab-btn').length > 0, {timeout: 30000});
  const tabs = await page.locator('#tabsBar .tab-btn').allTextContents();
  const screens = [];
  for (const name of tabs) {
    try {
      await page.getByRole('button', {name: name.trim(), exact: true}).first().click({timeout: 10000});
      await page.waitForTimeout(150);
      const safe = name.trim().replace(/[^a-z0-9]+/gi, '-').toLowerCase();
      await page.screenshot({path: path.join(output, `${screens.length + 1}-${safe}.png`), fullPage: true, timeout: 15000});
      const dom = await page.locator('#appRoot').innerHTML();
      fs.writeFileSync(path.join(output, `${screens.length + 1}-${safe}.html`), dom);
      const details = await page.evaluate(() => ({
        styles: Object.fromEntries(['.app-header', '.header-title', '.nav-wrap', '.tab-btn.active', '.main-container', '.ov-card'].map(selector => {
          const element = document.querySelector(selector);
          if (!element) return [selector, null];
          const style = getComputedStyle(element);
          return [selector, {color: style.color, backgroundColor: style.backgroundColor, fontFamily: style.fontFamily, fontSize: style.fontSize, padding: style.padding, border: style.border, display: style.display, width: style.width}];
        })),
        storage: Object.keys(localStorage).sort().map(key => ({key, characters: (localStorage.getItem(key) ?? '').length})),
      }));
      screens.push({name: name.trim(), heading: await page.locator('#appRoot h1, #appRoot h2, #appRoot h3').allTextContents(), textLength: (await page.locator('#appRoot').innerText()).length, screenshot: `${screens.length + 1}-${safe}.png`, dom: `${screens.length + 1}-${safe}.html`, ...details, status: 'CAPTURED_UNVERIFIED'});
    } catch (error) {
      screens.push({name: name.trim(), status: 'BLOCKED', reason: String(error)});
    }
  }
  const report = {source: path.basename(source), environment: {offline: true, viewport: '1366x768', locale: 'en-IN', timeZone: 'Asia/Kolkata', frozenAt: '2026-12-24T00:00:00.000Z', browser: browser.version(), isolatedContext: true}, tabs, screens, errors, verification: 'BASELINE_ONLY_NOT_MIGRATION_PASS'};
  fs.writeFileSync(path.join(output, 'capture.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({tabs: tabs.length, captured: screens.filter(s => s.status === 'CAPTURED_UNVERIFIED').length, blocked: screens.filter(s => s.status === 'BLOCKED').length, errors: errors.length}));
} finally {await browser.close();}
