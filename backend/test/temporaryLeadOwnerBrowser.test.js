const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('../../frontend/node_modules/esbuild');

test('cold lead user filter sends owner with other filters and resets pagination', async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/LeadGeneration.jsx'), 'utf8');
  const workspace = source.slice(source.indexOf('function TemporaryLeadsWorkspace('), source.indexOf('function TemporaryLeadFollowUpTracker('));
  const icons = source.split('\n').find(line => line.includes("from 'lucide-react'"));
  const bundle = await esbuild.build({ stdin: { resolveDir: path.resolve(__dirname, '../../frontend'), loader: 'jsx', contents: `
    import React,{useState,useEffect,useMemo,useRef} from 'react'; import {createRoot} from 'react-dom/client'; ${icons}
    const API_ENDPOINTS={leads:{temporaryLeads:'/temporary'}};
    const api={get:async(url,{params})=>{(window.requests||=[]).push(params);return {data:{temporaryLeads:[],pagination:{pages:3,total:25},counts:{total:params.allocationOwner?12:25,draft:0,converted:0}}}}};
    ${workspace}
    createRoot(document.getElementById('root')).render(<TemporaryLeadsWorkspace embedded staff={[{_id:'111111111111111111111111',name:'First user'},{_id:'222222222222222222222222',name:'Second user'}]}/>);
  ` }, bundle: true, write: false, format: 'iife' });
  const { default: puppeteer } = await import('puppeteer');
  const browser = await puppeteer.launch({ headless: true, ...(process.env.QUOTATION_CHROME_PATH ? { executablePath: process.env.QUOTATION_CHROME_PATH } : {}), args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<div id="root"></div>'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => window.requests?.length);
    const select = 'select[aria-label="Filter cold leads by user"]';
    await page.select(select, '222222222222222222222222');
    await page.waitForFunction(() => window.requests.at(-1).allocationOwner === '222222222222222222222222');
    assert.ok(await page.evaluate(() => document.body.textContent.includes('12')));
    await page.select('select:not([aria-label])', 'DRAFT');
    await page.waitForFunction(() => window.requests.at(-1).status === 'DRAFT');
    assert.equal(await page.evaluate(() => window.requests.at(-1).allocationOwner), '222222222222222222222222');
    await page.click('footer button:last-child'); await page.waitForFunction(() => window.requests.at(-1).page === 2);
    await page.select(select, 'unassigned');
    await page.waitForFunction(() => window.requests.at(-1).allocationOwner === 'unassigned' && window.requests.at(-1).page === 1);
    await page.select(select, ''); await page.waitForFunction(() => !window.requests.at(-1).allocationOwner);
    assert.equal(await page.evaluate(() => window.requests.at(-1).status), 'DRAFT');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
