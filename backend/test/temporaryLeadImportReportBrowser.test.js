const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('../../frontend/node_modules/esbuild');

test('bulk upload report shows every saved/skipped row, filters, search, correct source rows and keyboard close', async () => {
  const bundle = await esbuild.build({
    stdin: { resolveDir: path.resolve(__dirname, '../../frontend'), loader: 'jsx', contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import Report, {buildTemporaryLeadImportReport} from './src/components/leads/TemporaryLeadImportReport';
      const root = createRoot(document.getElementById('root'));
      window.openReport = (allSkipped = false) => {
        const source = Array.from({length:105}, (_,i)=>({__rowNum__:i < 3 ? i+1 : i+2}));
        const skipped = Array.from({length:allSkipped?105:104},(_,i)=>({row:i+2,companyName:'Company '+(i+1),error:'Phone number already exists in ATPL-TEMP-'+(i+1),duplicate:{code:'ATPL-TEMP-'+(i+1),company:'Existing company '+(i+1),source:'temporary'}}));
        const report=buildTemporaryLeadImportReport({skipped,inserted:allSkipped?[]:[{row:106,companyName:'New company',tempLeadCode:'ATPL-TEMP-9999'}]},source,'Cold leads.xlsx');
        window.report=report;
        root.render(<Report key={String(allSkipped)} report={report} onClose={()=>{root.render(null);window.reportClosed=true}}/>);
      };
    ` }, bundle: true, write: false, outdir: 'fixture', format: 'iife'
  });
  const { default: puppeteer } = await import('puppeteer');
  const browser = await puppeteer.launch({ headless: true, ...(process.env.QUOTATION_CHROME_PATH ? { executablePath: process.env.QUOTATION_CHROME_PATH } : {}), args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({ width: 1440, height: 1000 });
    await page.setContent('<style>body{font-family:Arial}*{box-sizing:border-box}</style><button id="trigger">View all</button><div id="root"></div>');
    await page.addStyleTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.css')).text });
    await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js')).text });
    await page.focus('#trigger'); await page.evaluate(() => window.openReport());
    await page.waitForSelector('.tl-import-report[open]');
    assert.equal(await page.$$eval('tbody tr', rows => rows.length), 105);
    assert.deepEqual(await page.evaluate(() => [window.report.total, window.report.saved, window.report.notSaved, window.report.rows.at(-1).row]), [105, 1, 104, 107]);
    await page.click('button[data-tone="saved"]');
    assert.equal(await page.$$eval('tbody tr', rows => rows.length), 1);
    assert.ok(await page.$eval('tbody', el => el.textContent.includes('ATPL-TEMP-9999')));
    await page.select('select', 'not_saved');
    assert.equal(await page.$$eval('tbody tr', rows => rows.length), 104);
    await page.type('input', 'Company 104');
    assert.equal(await page.$$eval('tbody tr', rows => rows.length), 1);
    assert.ok(await page.$eval('tbody', el => el.textContent.includes('Phone number already exists in ATPL-TEMP-104')));
    await page.$eval('input', el => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, 'missing company'); el.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.ok(await page.$eval('tbody', el => el.textContent.includes('No results match')));
    await page.keyboard.press('Escape'); await page.waitForFunction(() => window.reportClosed);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'trigger');
    await page.evaluate(() => window.openReport(true)); await page.waitForSelector('.tl-import-report[open]');
    assert.deepEqual(await page.evaluate(() => [window.report.total, window.report.saved, window.report.notSaved]), [105, 0, 105]);
    const output = path.resolve(__dirname, '../../outputs'); fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'temporary-lead-import-report-desktop.png'), fullPage: true });
    await page.setViewport({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(output, 'temporary-lead-import-report-mobile.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.click('footer button'); await page.waitForFunction(() => !document.querySelector('dialog'));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

