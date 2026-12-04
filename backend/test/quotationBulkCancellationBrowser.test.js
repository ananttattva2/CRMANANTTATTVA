const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('../../frontend/node_modules/esbuild');

test('bulk cancellation selects all, submits one remark, and shows mixed cancellation status', async () => {
  const bundle = await esbuild.build({ stdin: { resolveDir: path.resolve(__dirname, '../../frontend'), loader: 'jsx', contents: `
    import React, {useState} from 'react'; import {createRoot} from 'react-dom/client';
    import {QuotationServiceCancellations, QuotationEmailHistory} from './src/components/QuotationActivity.jsx';
    import {QuotationStatus} from './src/features/eprCredit/CompanyQuotationHistory.jsx';
    function App(){const[q,setQ]=useState({_id:'q1',updatedAt:'2026-12-04T00:00:00Z',status:'approved',grandTotal:5000,items:Array.from({length:5},(_,i)=>({servicesOffered:'Service '+(i+1),serviceCategory:'EPR Plastic Waste',servicesForYear:'2026-27'}))});return <><QuotationStatus quotation={q}/><QuotationServiceCancellations quotation={q} onChange={setQ}/><QuotationEmailHistory quotationId="q1"/></>};createRoot(document.getElementById('root')).render(<App/>);
  ` }, bundle: true, write: false, format: 'iife', define: {'import.meta.env':'{}'}, plugins: [{name:'api',setup(build){build.onResolve({filter:/services\/api$/},()=>({path:'api',namespace:'mock'}));build.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`export default {get:async()=>({data:{history:[]}}),post:async(url,body)=>{window.calls=(window.calls||[]).concat([body]);return {data:body.preview?{total:3000,requiresReview:false}:{quotation:{_id:'q1',updatedAt:'2026-12-04T00:00:01Z',status:'approved',grandTotal:3000,items:Array.from({length:3},(_,i)=>({servicesOffered:'Retained '+i})),serviceCancellationHistory:[{status:'cancelled',items:[{servicesOffered:'Service 1'},{servicesOffered:'Service 2'}],reason:body.reason}]}}}}}` }));}}] });
  const {default:puppeteer}=await import('puppeteer');
  const browser=await puppeteer.launch({headless:true,args:process.platform==='linux'?['--no-sandbox']:[],...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{})});
  try {
    const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.setViewport({width:1100,height:1000});await page.setContent('<div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});await page.waitForSelector('input[type=checkbox]');
    const fs=require('node:fs');const assets=path.resolve(__dirname,'../../frontend/dist/assets');const css=fs.existsSync(assets)&&fs.readdirSync(assets).find(n=>/^index-.*\.css$/.test(n));if(css)await page.addStyleTag({content:fs.readFileSync(path.join(assets,css),'utf8')});
    fs.mkdirSync(path.resolve(__dirname,'../../outputs'),{recursive:true});await page.screenshot({path:path.resolve(__dirname,'../../outputs/quotation-services-desktop.png'),fullPage:true});
    await page.click('input[type=checkbox]');assert.equal(await page.$$eval('input[type=checkbox]:checked',r=>r.length),6);
    await page.click('input[type=checkbox]');assert.equal(await page.$$eval('input[type=checkbox]:checked',r=>r.length),0);
    await page.click('input[aria-label="Select Service 1"]');await page.click('input[aria-label="Select Service 2"]');
    await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Cancel selected')).click());await page.waitForSelector('textarea');
    await page.type('textarea','Client requested removal');await page.click('button[type=submit]');
    await page.waitForFunction(()=>document.body.innerText.includes('2 Cancelled'));
    assert.ok(await page.evaluate(()=>document.body.innerText.includes('3 Approved')));
    assert.deepEqual(await page.evaluate(()=>window.calls.map(c=>c.indices)),[[0,1],[0,1]]);
    assert.equal(await page.evaluate(()=>window.calls[1].reason),'Client requested removal');
    assert.ok(await page.evaluate(()=>document.body.innerText.includes('No emails sent yet')));
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
