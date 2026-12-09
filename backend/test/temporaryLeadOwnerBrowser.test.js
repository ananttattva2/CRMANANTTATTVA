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


test('cold lead duplicate opens the correct directory and formatted phone validation works in Chromium', async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/LeadGeneration.jsx'), 'utf8');
  const workspace = source.slice(source.indexOf('function TemporaryLeadsWorkspace('), source.indexOf('function TemporaryLeadFollowUpTracker('));
  const icons = source.split('\n').find(line => line.includes("from 'lucide-react'"));
  const bundle = await esbuild.build({ stdin: {resolveDir:path.resolve(__dirname,'../../frontend'),loader:'jsx',contents:`
    import React,{useState,useEffect,useMemo,useRef} from 'react';import{createRoot}from'react-dom/client';${icons}
    const API_ENDPOINTS={leads:{temporaryLeads:'/temporary'}};
    const Field=({label,children})=><label>{label}{children}</label>;
    const LeadRevenuePanel=()=>null;
    const api={get:async(url,{params})=>{(window.requests||=[]).push(params);return {data:{temporaryLeads:[],pagination:{pages:1,total:0},counts:{total:0,draft:0,converted:0}}}},post:async()=>{window.creates=(window.creates||0)+1;throw {response:{data:{error:'Fixture company already exists.',duplicate:window.coldDuplicate?{source:'temporary',code:'ATPL-TEMP-0007'}:{source:'permanent',code:'ATPL-LEAD-0658'}}}}}};
    ${workspace}
    createRoot(document.getElementById('root')).render(<TemporaryLeadsWorkspace embedded onFindHotLead={code=>window.hotSearch=code}/>);
  `},bundle:true,write:false,format:'iife'});
  const{default:puppeteer}=await import('puppeteer');
  const browser=await puppeteer.launch({headless:true,...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{}),args:process.platform==='linux'?['--no-sandbox']:[]});
  try {
    const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'&&/pattern|regular expression/i.test(m.text()))errors.push(m.text())});
    await page.setContent('<div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.type('input[placeholder="Enter company name"]','Fixture company');
    await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Submit Cold Lead')).click());
    await page.waitForSelector('input[placeholder="Contact person"]');
    await page.type('input[placeholder="Contact person"]','Fixture person');
    await page.type('input[placeholder="e.g. Manufacturing"]','Manufacturing');
    const phone='input[placeholder="10 to 15 digits"]';
    await page.type(phone,'12 34 56 78 9');
    await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Save Temporary Lead').click());
    await page.waitForFunction(()=>document.body.textContent.includes('Phone number must contain 10 to 15 digits.'));
    assert.equal(await page.evaluate(()=>window.creates||0),0);
    await page.click(phone,{clickCount:3});await page.type(phone,'+91 (98765) 43210');
    assert.equal(await page.$eval(phone,input=>new RegExp('^(?:'+input.pattern+')$','v').test(input.value)),true);
    await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Save Temporary Lead').click());
    await page.waitForFunction(()=>document.body.textContent.includes('The matching record already exists in Hot Leads'));
    assert.equal(await page.evaluate(()=>window.creates),1);
    await page.evaluate(()=>[...document.querySelectorAll('form [role="alert"] button')].find(b=>b.textContent==='Search Hot Leads').click());
    assert.equal(await page.evaluate(()=>window.hotSearch),'ATPL-LEAD-0658');
    await page.evaluate(()=>window.coldDuplicate=true);
    await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Save Temporary Lead').click());
    await page.waitForFunction(()=>document.body.textContent.includes('This record already exists in Cold Leads.'));
    await page.evaluate(()=>[...document.querySelectorAll('form [role="alert"] button')].find(b=>b.textContent==='Find existing Cold Lead').click());
    await page.waitForFunction(()=>window.requests.at(-1).search==='ATPL-TEMP-0007');
    assert.equal(await page.$('input[placeholder="Contact person"]'),null);
    const search='input[placeholder="Search ID, company, person, email or phone..."]';
    await page.click(search,{clickCount:3});await page.type(search,'ATPL-LEAD-0658');
    await page.waitForFunction(()=>document.body.textContent.includes('is a Hot Lead ID.'));
    await page.evaluate(()=>{window.hotSearch=null;[...document.querySelectorAll('button')].find(b=>b.textContent==='Search Hot Leads').click()});
    assert.equal(await page.evaluate(()=>window.hotSearch),'ATPL-LEAD-0658');
    assert.equal(await page.evaluate(()=>window.creates),2);
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
});
