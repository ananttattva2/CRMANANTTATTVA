const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('../../frontend/node_modules/esbuild');
test('Quotations supports credit requests, service status tabs, and an in-dashboard open quotation list',async()=>{
 const bundle=await esbuild.build({stdin:{resolveDir:path.resolve(__dirname,'../../frontend'),loader:'jsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,useLocation,useNavigate} from 'react-router-dom';import Quotations from './src/pages/Quotations.jsx';import LeadPipeline from './src/pages/LeadPipeline.jsx';
 localStorage.setItem('user',JSON.stringify({_id:'staff',name:'Test user',email:'staff@example.test',role:'admin'}));
 function App(){const location=useLocation();const navigate=useNavigate();return <><output id="route">{location.pathname}</output><button id="fixture-dashboard" onClick={()=>{window.dashboardMode=true;navigate('/summary-dashboard')}}>Dashboard fixture</button>{location.pathname==='/summary-dashboard'?<LeadPipeline/>:<Quotations/>}</>}
 createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/sales/quotations']}><App/></MemoryRouter>);
 `},bundle:true,write:false,format:'iife',platform:'browser',define:{'import.meta.env':'{}'},loader:{'.css':'text'},plugins:[{name:'mocks',setup(build){
 build.onResolve({filter:/services\/api$/},()=>({path:'api',namespace:'fixture'}));
 build.onResolve({filter:/DashboardShell$/},()=>({path:'shell',namespace:'fixture'}));
 build.onResolve({filter:/useCrmRefresh$/},()=>({path:'refresh',namespace:'fixture'}));
 build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='shell'?'export default function Shell({children}){return children;}':args.path==='refresh'?'export default function useCrmRefresh(){};':`
 export const readApiError=async(error,fallback)=>fallback;export const getStoredToken=()=>'';export const clearStoredSession=()=>{};
 const quote={_id:'507f1f77bcf86cd799439011',_listOnly:true,quotationNumber:'AT/26-27/526',companyName:'TEST',leadDetails:{companyName:'TEST',contactPerson:'Test Contact'},status:'rejected',quotationDate:'2026-11-20',createdAt:'2026-11-20',items:[{businessCategory:'EPR Credit',servicesOffered:'Category 2 – Recycling',basicAmount:2.4}]};
 quote.items.push(...['Open service', 'Closed service A', 'Closed service B', 'Closed service C'].map(servicesOffered=>({servicesOffered,basicAmount:100})));
 quote.itemClosureStates=['open','open','closed','closed','closed'];
 quote.linkedLeadId='hot-1';
 const closedQuote={...quote,_id:'closed',itemClosureStates:quote.items.map(()=> 'closed')};
 const otherQuote={...quote,_id:'other',linkedLeadId:'hot-2',companyName:'Other company'};
 const unlinkedQuote={...quote,_id:'unlinked',linkedLeadId:null,companyName:'Unlinked company'};
 const extraQuotes=Array.from({length:4},(_,index)=>({...unlinkedQuote,_id:'extra-'+index,companyName:'Extra client '+index}));
 const leads=[
   {id:'hot-1',kind:'hot',state:'closed',company:'TEST',code:'LEAD-1',owner:'Sales One',createdAt:'2026-11-20',revenuePaise:75000,poAmountPaise:120000,serviceInterests:['EPR - Plastic Waste','Annual Return Filing']},
   {id:'hot-2',kind:'hot',state:'open',company:'Other company',code:'LEAD-2',owner:'Sales Two',createdAt:'2026-11-20',revenuePaise:350000},
   ...Array.from({length:4},(_,index)=>({id:'closed-'+index,kind:'hot',state:'closed',company:'Closed client '+index,code:'CLOSED-'+index,owner:'Sales One',createdAt:'2026-11-20',revenuePaise:0}))
 ];
 export default {get:async (url, options)=>{
 if(url==='/auth/me')return {data:{user:{_id:'staff',role:'admin',email:'staff@example.test'}}};
 if(url==='/leads/summary-dashboard')return {data:{rows:leads}};
 if(url==='/leads/summary-dashboard/hot/hot-1/services')return {data:{
   clientDetails:{contactPerson:'Contact fixture',address:'Example address'},
   services:[{id:'service-1',offering:'Annual Return Filing',category:'EPR - Plastic Waste',year:'2026-27',manager:'Manager fixture',closed:true,quotations:[{number:'AT/26-27/526',amountPaise:10000}]}]
 }};
 if(url==='/quotations' && options?.params?.leadId) return new Promise((resolve,reject)=>{
   (window.pipelineQuoteRequests ||= []).push({
     leadId: options.params.leadId, signal: options.signal,
     resolve: () => resolve({data:{quotations:[quote]}}),
     reject: () => reject(new Error('offline'))
   });
 });
 if(url==='/quotations')return {data:{quotations:window.dashboardMode?[quote,closedQuote,otherQuote,unlinkedQuote,...extraQuotes]:[quote]}};
 if(url==='/quotations/'+quote._id+'/email-history')return {data:{history:[{_id:'email-1',subject:'Archived quotation email',status:'accepted',to:'client@example.test'}]}};
 if(url==='/quotations/'+quote._id){window.detailsCalls=(window.detailsCalls||0)+1;return new Promise((resolve,reject)=>{window.resolveCreditDetails=()=>resolve({data:{quotation:{...quote,_listOnly:false}}});window.rejectCreditDetails=()=>reject(new Error('offline'));});}
 return {data:{}};
 },post:async(url,body)=>{window.creditSubmission={url,body};return {data:{}}}};
 `}));}}]});
 const{default:puppeteer}=await import('puppeteer');const browser=await puppeteer.launch({headless:true,...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{}),args:process.platform==='linux'?['--no-sandbox']:[]});
 try{const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));await page.setRequestInterception(true);page.on('request',request=>request.respond({status:200,contentType:'text/html',body:'<div id="root"></div>'}));await page.goto('http://quotations.test');await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.waitForFunction(()=>document.body.innerText.includes('Click to view 1 quotation'));await page.evaluate(()=>[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Click to view 1 quotation')).click());
 await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent==='Request for Credit Change'));await page.evaluate(()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='Request for Credit Change').click());
 await page.waitForSelector('[role=dialog]');assert.ok(await page.$eval('[role=dialog]',el=>el.innerText.includes('Loading EPR Credit quotation items')));assert.equal(await page.$eval('#route',el=>el.textContent),'/sales/quotations');
 await page.evaluate(()=>window.rejectCreditDetails());await page.waitForSelector('[role=dialog] [role=alert]');await page.evaluate(()=>[...document.querySelectorAll('[role=dialog] button')].find(button=>button.textContent==='Retry').click());await page.waitForFunction(()=>window.detailsCalls===2);await page.evaluate(()=>window.resolveCreditDetails());
 await page.waitForSelector('input[aria-label="Requested amount for item 1"]');assert.equal(await page.$eval('#route',el=>el.textContent),'/sales/quotations');
 await page.$eval('input[aria-label="Requested amount for item 1"]',element=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,'1.80');element.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.evaluate(()=>[...document.querySelectorAll('[role=dialog] button')].find(button=>button.textContent==='Submit Credit Request').click());await page.waitForFunction(()=>window.creditSubmission?.body.changes[0].requestedAmount==='1.80');assert.equal(await page.$eval('#route',el=>el.textContent),'/sales/quotations');await page.waitForFunction(()=>!document.querySelector('[role=dialog]'));assert.equal(await page.evaluate(()=>document.body.style.overflow),'');assert.deepEqual(errors,[]);
 const tabs = '[aria-label="Quotation list view"] button';
 await page.waitForFunction(selector => {
   const buttons = [...document.querySelectorAll(selector)];
   return buttons.length === 4 && buttons.every(button => button.querySelector('[aria-hidden="true"]')?.textContent === '1');
 }, {}, tabs);
 const ratio = await page.$eval('tbody [title="3 closed / 2 open services"]', el =>
   [...el.querySelectorAll('[aria-hidden="true"]')].map(span => [span.textContent, span.className]));
 assert.deepEqual(ratio, [['3', 'text-emerald-700'], ['/', 'text-slate-400'], ['2', 'text-red-600']]);
 for (const [tab, expected, excluded, status] of [
   ['Open Quotations', 'Open service', 'Closed service A', 'open'],
   ['Closed Quotations', 'Closed service A', 'Open service', 'closed']
 ]) {
   await page.evaluate(label => [...document.querySelectorAll('button')].find(button => button.textContent.trim().startsWith(label)).click(), tab);
   await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.includes('Click to view 1 quotation')).click());
   await page.waitForFunction(text => document.querySelector('table table')?.textContent.includes(text), {}, expected);
   const [text, serviceStatus] = await page.$eval('table table', table => [table.textContent, table.tBodies[0].rows[0].cells[[...table.tHead.rows[0].cells].findIndex(cell => cell.textContent === 'Service Status')].textContent.trim()]);
   assert.ok(!text.includes(excluded));
   assert.equal(serviceStatus, status);
 }
 const headings = await page.$$eval('table table thead th', cells => cells.map(cell => cell.textContent));
 assert.equal(headings[headings.indexOf('Service Status') + 1], 'Email History');
 await page.$eval('table table', table => table.tBodies[0].rows[0].cells[[...table.tHead.rows[0].cells].findIndex(cell => cell.textContent === 'Email History')].querySelector('button').click());
 await page.waitForFunction(() => window.detailsCalls === 3);
 await page.evaluate(() => window.resolveCreditDetails());
 await page.waitForFunction(() => document.querySelector('[aria-label="Email History"]')?.textContent.includes('Archived quotation email'));
 await page.click('aside button[title="Close"]');
 await page.click('#fixture-dashboard');
 await page.waitForFunction(() => document.querySelector('.sales-priority-open-row button:last-child strong')?.textContent === '7');
 const report = await page.$eval('.sales-lead-report', table => ({
   groups: [...table.tHead.rows[0].cells].map(cell => [cell.textContent, cell.colSpan]),
   columns: [...table.tHead.rows[1].cells].map(cell => cell.textContent),
   closedRevenue: table.querySelector('tfoot [data-field="closedExpectedRevenuePaise"]').textContent,
   hotRevenue: table.querySelector('tfoot [data-field="hotOpenExpectedRevenuePaise"]').textContent,
   aboveTraffic: Boolean(table.compareDocumentPosition(document.querySelector('.sales-traffic-strip')) & Node.DOCUMENT_POSITION_FOLLOWING)
 }));
 assert.deepEqual(report.groups, [['Sales representative', 1], ['Overall Leads', 4], ['Open Leads', 6]]);
 assert.equal(report.columns.length, 10);
 assert.doesNotMatch(report.columns.join(' '), /Major Service Interest/i);
 assert.match(report.closedRevenue, /750\.00/);
 assert.match(report.hotRevenue, /3,500\.00/);
 assert.ok(report.aboveTraffic);
 await page.locator('.sales-lead-report button[aria-label^="Sales Two hot open leads:"]').click();
 const reportDrilldown = 'dialog.pipeline-lead-details[open]';
 await page.waitForSelector(reportDrilldown);
 assert.match(await page.$eval(reportDrilldown, el => el.textContent), /LEAD-2/);
 assert.doesNotMatch(await page.$eval(reportDrilldown, el => el.textContent), /LEAD-1/);
 await page.locator('[aria-label="Close lead list"]').click();
 await page.waitForSelector(reportDrilldown, { hidden: true });
 await page.locator('.sales-priority-open-row button:last-child').click();
 const popup = 'dialog[open][aria-labelledby="dashboard-open-quotations-title"]';
 await page.waitForSelector(popup);
 await page.addStyleTag({ content: fs.readFileSync(path.resolve(__dirname, '../../frontend/src/styles/lead-pipeline.css'), 'utf8') });
 assert.equal(await page.$eval(popup, el => getComputedStyle(el).animationName), 'dashboard-quote-enter');
 await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
 assert.equal(await page.$eval(popup, el => getComputedStyle(el).animationName), 'none');
 for (const width of [1440, 390]) {
   await page.setViewport({ width, height: 900 });
   const bounds = await page.$eval(popup, el => {
     const { x, width } = el.getBoundingClientRect();
     return { x, width };
   });
   assert.ok(bounds.x > 0 && bounds.width <= Math.min(960, width - 16), JSON.stringify(bounds));
   assert.ok(Math.abs(bounds.x * 2 + bounds.width - width) < 2, JSON.stringify(bounds));
 }
 await page.setViewport({ width: 1440, height: 900 });
 await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
 assert.match(await page.$eval(popup, el => el.textContent), /7 open quotations.*Unlinked company/);
 assert.equal(await page.$$eval(`${popup} .dashboard-quotation-company`, rows => rows.length), 5);
 await page.locator('[aria-label="Next client page"]').click();
 assert.equal(await page.$$eval(`${popup} .dashboard-quotation-company`, rows => rows.length), 2);
 await page.locator('[aria-label="Previous client page"]').click();
 assert.equal(await page.$$eval(`${popup} .dashboard-quotation-company`, rows => rows.length), 5);
 await page.locator('[aria-label="Close open quotations"]').click();
 await page.waitForSelector(popup, { hidden: true });
 await page.type('input[aria-label="Search pipeline"]', 'LEAD-1');
 await page.waitForFunction(() => document.querySelector('.sales-priority-open-row button:last-child strong')?.textContent === '1');
 await page.locator('.sales-priority-open-row button:last-child').click();
 await page.waitForSelector(popup);
 assert.equal(await page.$eval('#route', el => el.textContent), '/summary-dashboard');
 assert.match(await page.$eval(popup, el => el.textContent), /1 open quotation.*TEST/);
 assert.doesNotMatch(await page.$eval(popup, el => el.textContent), /Other company|Unlinked company/i);
 await page.locator(`${popup} button[aria-expanded="false"]`).click();
 await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes('Open service'), {}, popup);
 assert.doesNotMatch(await page.$eval(popup, el => el.textContent), /Closed service A/);
 await page.locator(`${popup} li button`).click();
 await page.waitForFunction(() => window.detailsCalls === 4);
 await page.evaluate(() => window.resolveCreditDetails());
 await page.waitForSelector(`${popup} iframe[title="Full quotation document"]`);
 assert.equal(await page.$eval('#dashboard-open-quotations-title', el => el.textContent), 'AT/26-27/526');
 assert.equal(await page.$eval('#route', el => el.textContent), '/summary-dashboard');
 await page.locator('[aria-label="Back to open quotations"]').click();
 await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'View quotation AT/26-27/526');
 await page.locator(`${popup} button[aria-expanded="true"]`).click();
 await page.waitForSelector(`${popup} .dashboard-quotation-disclosure`, { hidden: true });
 await page.type('input[aria-label="Search open quotations"]', 'no results for this search');
 await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes('No open quotations found.'), {}, popup);
 await page.locator('[aria-label="Clear quotation search"]').click();
 await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Search open quotations');
 await page.locator('[aria-label="Close open quotations"]').click();
 await page.waitForSelector(popup, { hidden: true });
 await page.focus('input[aria-label="Search pipeline"]');
 await page.keyboard.press('Home');
 await page.keyboard.down('Shift');
 await page.keyboard.press('End');
 await page.keyboard.up('Shift');
 await page.keyboard.press('Backspace');
 await page.waitForFunction(() => document.querySelector('.sales-priority-open-row button:last-child strong')?.textContent === '7');
 await page.locator('[aria-label="Hot closed leads and PO value"] button:first-child').click();
 const leadPopup = 'dialog.pipeline-lead-details[open]';
 const toggle = `${leadPopup} .pipeline-details-quote-toggle`;
 const details = `${leadPopup} .pipeline-details-quotes`;
 await page.waitForSelector(leadPopup);
 const bounds = await page.$eval(leadPopup, el => ({ width: el.offsetWidth, height: el.offsetHeight }));
 assert.ok(bounds.width <= 1160 && bounds.height < 690, JSON.stringify(bounds));
 assert.equal(await page.$$eval(`${leadPopup} .pipeline-details-lead-row`, rows => rows.length), 4);
 await page.locator(`${leadPopup} nav button:last-child`).click();
 assert.equal(await page.$$eval(`${leadPopup} .pipeline-details-lead-row`, rows => rows.length), 1);
 await page.locator(`${leadPopup} nav button:first-child`).click();
 assert.equal(await page.$$eval(`${leadPopup} .pipeline-details-lead-row`, rows => rows.length), 4);
 await page.locator('input[aria-label="Search leads in this dialog"]').fill('LEAD-1');
 await page.waitForFunction(selector => document.querySelector(`${selector} .pipeline-details-lead-row`)?.textContent.includes('LEAD-1'), {}, leadPopup);
 await page.locator(toggle).click();
 await page.waitForFunction(() => window.pipelineQuoteRequests?.length === 1);
 assert.match(await page.$eval(details, el => el.textContent), /Loading quotations/);
 await page.locator(toggle).click();
 await page.waitForSelector(details, { hidden: true });
 await page.evaluate(() => window.pipelineQuoteRequests[0].resolve());
 assert.deepEqual(await page.evaluate(() => window.pipelineQuoteRequests.map(request => [request.leadId, request.signal.aborted])), [['hot-1', true]]);
 await page.locator(toggle).click();
 await page.waitForFunction(() => window.pipelineQuoteRequests.length === 2);
 assert.match(await page.$eval(details, el => el.textContent), /Loading quotations/);
 await page.evaluate(() => window.pipelineQuoteRequests[1].reject());
 await page.waitForSelector(`${details} [role="alert"]`);
 await page.locator(`${details} [role="alert"] button`).click();
 await page.waitForFunction(() => window.pipelineQuoteRequests.length === 3);
 await page.evaluate(() => window.pipelineQuoteRequests[2].resolve());
 await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes('AT/26-27/526'), {}, details);
 await page.locator(toggle).click();
 await page.waitForSelector(details, { hidden: true });
 assert.equal(await page.evaluate(() => window.pipelineQuoteRequests.length), 3);
 await page.setViewport({ width: 390, height: 844 });
 const mobile = await page.$eval(leadPopup, el => {
   const body = el.querySelector('.pipeline-dialog-body');
   return { width: el.offsetWidth, scrollWidth: body.scrollWidth, bodyWidth: body.clientWidth };
 });
 assert.ok(mobile.width <= 374 && mobile.scrollWidth <= mobile.bodyWidth + 1, JSON.stringify(mobile));
 await page.locator(`${leadPopup} .pipeline-company-button`).click();
 const clientPopup = 'dialog.pipeline-client-details[open]';
 await page.waitForSelector(`${clientPopup} .pipeline-client-service-row`);
 assert.match(await page.$eval(clientPopup, el => el.textContent), /Contact fixture.*1 closed.*Annual Return Filing.*Manager fixture/);
 await page.locator(`${clientPopup} .pipeline-client-quote-toggle`).click();
 await page.waitForSelector(`${clientPopup} .pipeline-client-service-quotes`);
 assert.match(await page.$eval(`${clientPopup} .pipeline-client-service-quotes`, el => el.textContent), /AT\/26-27\/526/);
 const clientFits = await page.$eval(clientPopup, el => {
   const body = el.querySelector('.pipeline-dialog-body');
   return el.offsetWidth <= 374 && body.scrollWidth <= body.clientWidth + 1;
 });
 assert.ok(clientFits);
 await page.locator(`${clientPopup} [aria-label="Close services"]`).click();
 await page.waitForSelector(clientPopup, { hidden: true });
 assert.ok(await page.$(leadPopup));
 assert.deepEqual(errors, []);
 }finally{await browser.close();}
});
