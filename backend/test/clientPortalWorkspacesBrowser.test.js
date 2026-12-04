const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const esbuild = require('../../frontend/node_modules/esbuild');
const { serviceWorkspaces } = require('../src/services/clientPortalWorkspaces');
for (const applicant of ['Producer', 'Importer', 'Brand Owner']) test(`${applicant} templates match its workspace and purchase/sales uploads remain scoped`, async () => {
  const lead = { _id: 'lead1', serviceSelections: [{ assignedServiceId: 'ar', subApplicantType: applicant, servicesOffered: 'Annual Return Filling' }], assignments: [{ assignedServiceId: 'ar', closedAt: '2026-01-01', poYearRows: ['2025-26','2026-27'].map(annualReturnYear => ({ fy: '2026-27', annualReturnYear, poNumber: '003' })) }] };
  const client = { ...lead, company: 'KHATRI PLASTIC INDUSTRIES PVT LTD', services: lead.serviceSelections, serviceWorkspaces: serviceWorkspaces(lead), spoc: { name: 'Assigned SPOC' } };
  const bundle = await esbuild.build({ stdin: { resolveDir: path.resolve(__dirname, '../../frontend'), loader: 'jsx', contents: `import React from 'react';import {createRoot} from 'react-dom/client';import Workspace from './src/components/clientPortal/ApplicantWorkspace.jsx';const client=${JSON.stringify(client)};window.fixtureClient=client;const api={get:async()=>({data:window.files||[]}),post:async(url,body)=>{const context=client.serviceWorkspaces.find(row=>row.serviceKey===body.get('serviceKey'));const row={_id:String(Date.now()),lead:client._id,kind:url.split('/').at(-1),name:body.get('file').name,applicantType:body.get('applicantType'),dataType:body.get('dataType'),serviceKey:body.get('serviceKey'),serviceContext:context,notificationStatus:'sent',size:5,uploadedAt:new Date().toISOString(),url:'https://files.test/data.xlsx'};window.files=[...(window.files||[]),row];window.lastUpload=row;return {data:{...row,...(row.kind==='excel'?{validation:window.invalidExcel?{valid:false,rowCount:1,totalErrors:1,columns:[{column:'A',label:'Registration Type',checked:1,invalid:1,filled:1},{column:'C',label:'Name of the Entity',checked:1,invalid:0,filled:1}],preview:[{row:2,cells:[{column:'A',value:'INVALID',checked:true,valid:false},{column:'C',value:'Valid Entity',checked:true,valid:true}]}],errors:[{sheet:'Template',row:2,cell:'A2',column:'Registration Type',value:'INVALID',message:'Select a dropdown value.',allowed:['UnRegistered']}]}:{valid:true,rowCount:1,totalErrors:0,errors:[],template:'Matching applicant template',sheet:'Template'}}:{})}}}};createRoot(document.getElementById('root')).render(<Workspace clients={[client]} api={api} token="test" onViewFile={()=>{}} Table={()=>null} Section={({children})=><section>{children}</section>}/>);` }, bundle: true, write: false, format: 'iife', platform: 'browser' });
  const { default: puppeteer } = await import('puppeteer');
  const browser = await puppeteer.launch({ headless: true, ...(process.env.QUOTATION_CHROME_PATH ? { executablePath: process.env.QUOTATION_CHROME_PATH } : {}), args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-service-ui-'));
  const file = path.join(dir, 'purchase-sales.xlsx'); fs.writeFileSync(file, Buffer.from([80,75,3,4,1]));
  try {
    const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 1000 }); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<div id="root" class="cp cp-portal"></div>'); await page.addStyleTag({ content: fs.readFileSync(path.resolve(__dirname, '../../frontend/src/styles/client-portal.css'), 'utf8') + fs.readFileSync(path.resolve(__dirname, '../../frontend/src/styles/client-workspace.css'), 'utf8') }); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.click('.cp-applicant-cards button'); await page.waitForSelector('.cp-service-card');
    assert.equal(await page.$$eval('.cp-service-card', cards => cards.length), 2);
    assert.ok(await page.$eval('.cp-service-picker', element => element.textContent.includes('2025-26') && element.textContent.includes('2026-27') && element.textContent.includes('003')));
    await page.screenshot({ path: path.resolve(__dirname, '../../reports/client-portal-service-cards.png'), fullPage: true });
    await page.click('.cp-service-card button'); await page.waitForSelector('.cp-upload-panel'); assert.equal(await page.$$('.cp-upload-panel').then(rows => rows.length), 2);
    const downloads = await page.$$eval('.cp-template-links a', links => links.map(link => ({ filename: link.download, href: link.getAttribute('href') })));
    assert.equal(downloads.length, applicant === 'Importer' ? 4 : applicant === 'Producer' ? 3 : 2);
    assert.ok(downloads.every(link => link.filename.startsWith(applicant) && decodeURIComponent(link.href.split('?')[0]).endsWith(link.filename)));
    await page.screenshot({ path: path.resolve(__dirname, `../../reports/client-portal-templates-${applicant.replaceAll(' ', '-')}.png`), fullPage: true });
    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await page.screenshot({ path: path.resolve(__dirname, `../../reports/client-portal-templates-${applicant.replaceAll(' ', '-')}-mobile.png`), fullPage: true });
    await page.setViewport({ width: 1440, height: 1000 });
    const key = client.serviceWorkspaces[0].serviceKey;
    await page.evaluate(() => { window.invalidExcel = true; });
    await (await page.$$('input[type=file]'))[0].uploadFile(file);
    await (await page.$$('.cp-upload-form .cp-upload-submit'))[0].click();
    await page.waitForSelector('.cp-excel-validation tbody tr');
    assert.ok(await page.$eval('.cp-excel-validation', element => ['A2', 'Registration Type', 'INVALID', 'Your file has been accepted', 'Your SPOC will check the data and update you'].every(text => element.textContent.includes(text))));
    await page.click('.cp-excel-validation details summary');
    assert.ok(await page.$eval('.cp-excel-validation details', element => element.textContent.includes('UnRegistered')));
    assert.equal(await page.$$('.cp-upload-history').then(rows => rows.length), 1);
    assert.ok(await page.$eval('.cp-upload-success', element => element.textContent.includes('Your file has been accepted') && element.textContent.includes('Your SPOC will check the data and update you')));
    await page.evaluate(() => [...document.querySelectorAll('.cp-excel-validation [role=tab]')].find(button => button.textContent === 'Summary').click());
    await page.waitForSelector('table[aria-label="Column validation summary"]');
    assert.equal(await page.$$eval('.cp-validation-summary-table tbody tr', rows => rows.length), 2);
    assert.equal(await page.$eval('.cp-validation-summary-table .cp-summary-error-row th', cell => cell.textContent), 'Registration Type');
    assert.equal(await page.$eval('.cp-validation-summary-table tbody tr:last-child .cp-summary-status', cell => cell.textContent), 'Passed');
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.screenshot({ path: path.resolve(__dirname, `../../reports/client-portal-summary-table-${applicant.replaceAll(' ', '-')}.png`), fullPage: false });
    await page.evaluate(() => [...document.querySelectorAll('.cp-excel-validation [role=tab]')].find(button => button.textContent === 'Data preview').click());
    await page.waitForSelector('.cp-validation-dialog td.is-invalid');
    assert.equal(await page.$eval('.cp-validation-dialog td.is-invalid', cell => cell.textContent), 'INVALID');
    assert.equal(await page.$eval('.cp-validation-dialog td.is-valid', cell => cell.textContent), 'Valid Entity');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.cp-validation-overlay'));
    await page.click('.cp-validation-review');
    await page.waitForSelector('.cp-validation-dialog');

    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await page.screenshot({ path: path.resolve(__dirname, `../../reports/client-portal-validation-${applicant.replaceAll(' ', '-')}-mobile.png`), fullPage: true });
    await page.setViewport({ width: 1440, height: 1000 });
    await page.click('[aria-label="Close validation report"]');
    await page.evaluate(() => { window.invalidExcel = false; });
    for (const [index, dataType] of ['purchase','sales'].entries()) {
      const inputs = await page.$$('input[type=file]'); await inputs[index].uploadFile(file);
      const buttons = await page.$$('.cp-upload-form .cp-upload-submit'); await buttons[index].click();
      await page.waitForFunction(type => window.lastUpload?.dataType === type, {}, dataType);
      await page.waitForSelector('[aria-label="Close validation report"]');
      await page.click('[aria-label="Close validation report"]');
      const saved = await page.evaluate(() => window.lastUpload); assert.equal(saved.serviceKey, key); assert.equal(saved.serviceContext.annualReturnYear, '2025-26'); assert.equal(saved.serviceContext.poNumber, '003');
    }
    assert.ok(await page.evaluate(() => document.body.textContent.includes('Excel validation passed')));
    assert.equal(await page.evaluate(() => document.body.textContent.includes('PO Year')), false);
    await page.evaluate(() => [...document.querySelectorAll('.cp-workspace-tabs button')].find(button => button.textContent.includes('PO Upload')).click());
    await page.waitForFunction(() => document.querySelector('.cp-upload-panel')?.textContent.includes('Upload a purchase order'));
    assert.equal(await page.$$('.cp-upload-panel').then(rows => rows.length), 1);
    const poFile = path.join(dir, 'client-po.pdf'); fs.writeFileSync(poFile, '%PDF-1.7 test');
    await (await page.$('input[type=file]')).uploadFile(poFile); await page.click('.cp-upload-form .cp-upload-submit');
    await page.waitForFunction(() => window.lastUpload?.kind === 'po'); assert.equal((await page.evaluate(() => window.lastUpload)).serviceKey, key);
    await page.click('.cp-back-workspaces'); await page.waitForSelector('.cp-service-card'); const cards = await page.$$('.cp-service-card'); await (await cards[1].$('button')).click(); await page.waitForSelector('.cp-upload-panel');
    assert.equal(await page.$$('.cp-upload-history').then(rows => rows.length), 0);
    await page.setViewport({ width: 390, height: 844 }); await page.click('.cp-back-workspaces'); await page.waitForSelector('.cp-service-card'); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await page.evaluate(() => { window.fixtureClient.serviceWorkspaces[0].frozen = true; window.fixtureClient.serviceWorkspaces[0].freezeMessage = 'You were given 7 working days to upload the PO. This service is now frozen.'; });
    await page.click('.cp-service-card button'); await page.waitForSelector('.cp-freeze-notice'); assert.ok(await page.$eval('.cp-freeze-notice', element => element.textContent.includes('7 working days'))); assert.equal(await page.$$('.cp-upload-panel').then(rows => rows.length), 0);
    await page.click('.cp-freeze-notice button'); await page.waitForSelector('.cp-upload-panel'); assert.ok(await page.$eval('.cp-upload-panel', element => element.textContent.includes('Upload a purchase order')));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});


test('multiple linked companies open from separate cards before showing applicant workspaces', async () => {
 const clients=[{_id:'midmark',company:'MIDMARK INDIA PRIVATE LIMITED',leadCode:'L1',services:[{applicantType:'PIBO',subApplicantType:'Importer'}]},{_id:'test',company:'TEST',leadCode:'L2',services:[{applicantType:'PIBO',subApplicantType:'Producer'}]}];
 const bundle=await esbuild.build({stdin:{resolveDir:path.resolve(__dirname,'../../frontend'),loader:'jsx',contents:`import React from 'react';import{createRoot}from'react-dom/client';import Page from './src/components/clientPortal/ApplicantWorkspace.jsx';const api={get:async()=>({data:[]})};createRoot(document.getElementById('root')).render(<Page clients={${JSON.stringify(clients)}} api={api} token="test" Table={()=>null} Section={({children})=><section>{children}</section>} onViewFile={()=>{}}/>);`},bundle:true,write:false,format:'iife',platform:'browser'});
 const{default:puppeteer}=await import('puppeteer');const browser=await puppeteer.launch({headless:true,...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{}),args:process.platform==='linux'?['--no-sandbox']:[]});
 try{
  const page=await browser.newPage();await page.setViewport({width:1440,height:1000});await page.setContent('<div id="root" class="cp" style="padding:28px"></div>');
  await page.addStyleTag({content:fs.readFileSync(path.resolve(__dirname,'../../frontend/src/styles/client-portal.css'),'utf8')+fs.readFileSync(path.resolve(__dirname,'../../frontend/src/styles/client-workspace.css'),'utf8')});await page.addScriptTag({content:bundle.outputFiles[0].text});await page.waitForSelector('.cp-company-card');
  assert.deepEqual(await page.$$eval('.cp-company-card h3',els=>els.map(el=>el.textContent)),['MIDMARK INDIA PRIVATE LIMITED','TEST']);assert.equal(await page.$('.cp-workspace-applicants'),null);
  if(process.env.COMPANY_CARDS_SCREENSHOT)await page.screenshot({path:process.env.COMPANY_CARDS_SCREENSHOT,fullPage:true});
  await page.click('.cp-company-card');await page.waitForSelector('.cp-workspace-applicants');assert.equal(await page.$eval('.cp-workspace-welcome h2',el=>el.textContent),'MIDMARK INDIA PRIVATE LIMITED');assert.deepEqual(await page.$$eval('.cp-applicant-cards h3',els=>els.map(el=>el.textContent)),['Importer']);
  await page.click('.cp-back-workspaces');await page.waitForSelector('.cp-company-card');const cards=await page.$$('.cp-company-card');await cards[1].click();await page.waitForSelector('.cp-workspace-applicants');assert.equal(await page.$eval('.cp-workspace-welcome h2',el=>el.textContent),'TEST');assert.deepEqual(await page.$$eval('.cp-applicant-cards h3',els=>els.map(el=>el.textContent)),['Producer']);
  await page.click('.cp-back-workspaces');await page.waitForSelector('.cp-company-card');await page.setViewport({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
 }finally{await browser.close();}
});
