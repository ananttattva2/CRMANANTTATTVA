const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('../../frontend/node_modules/esbuild');
test('completion proof uploads against its year and Back opens the selected client Service history',async()=>{
  const bundle=await esbuild.build({stdin:{resolveDir:path.resolve(__dirname,'../../frontend'),loader:'jsx',contents:`import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useLocation}from'react-router-dom';import Page from './src/pages/ClientDataWorkspace.jsx';function Target(){const location=useLocation();return <div id="target">{location.pathname+location.search}</div>};createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/sales/client-data/client-one?financialYear=2025-26']}><Routes><Route path="/sales/client-data/:clientId" element={<Page/>}/><Route path="/sales/client-master" element={<Target/>}/></Routes></MemoryRouter>);`},bundle:true,write:false,format:'iife',platform:'browser',plugins:[{name:'fixtures',setup(build){
    build.onResolve({filter:/DashboardShell$/},()=>({path:'shell',namespace:'fixture'}));
    build.onResolve({filter:/PurchaseDataWorkspace$/},()=>({path:'workspace',namespace:'fixture'}));
    build.onResolve({filter:/services\/api$/},()=>({path:'api',namespace:'fixture'}));
    build.onResolve({filter:/services\/mediaUpload$/},()=>({path:'media',namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:path.resolve(__dirname,'../../frontend/src'),contents:args.path==='shell'?'export default function Shell({children}){return children}':args.path==='workspace'?`import React from 'react';import Completion from './features/clientMaster/AnnualReturnCompletion.jsx';export default function Workspace({clientId}){return <Completion clientId={clientId}/>}`:args.path==='media'?`export async function uploadMedia(){return {url:'https://files.test/annual-proof.pdf'}}`:`export default{get:async url=>({data:url.includes('annual-return-summary')?{total:1,completed:0,pending:1,rows:[{annualYear:'2025-26',status:'pending',completed:false}]}:{client:{data:{basic:{clientLegalName:'Test Client'}}}}}),put:async(url,body)=>{window.savedProof={url,body};return{data:{proof:body.proof}}}}` }));
  }}]});
  const {default:puppeteer}=await import('puppeteer');
  const browser=await puppeteer.launch({headless:true,...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{}),args:process.platform==='linux'?['--no-sandbox']:[]});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'completion-proof-'));
  const file=path.join(dir,'annual-proof.pdf');fs.writeFileSync(file,'%PDF-1.7 test');
  try{
    const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));await page.setContent('<div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForSelector('input[aria-label="Upload completion proof for 2025-26"]',{timeout:5000}).catch(async()=>{throw new Error(JSON.stringify({errors,body:await page.evaluate(()=>document.body.textContent)}));});
    await (await page.$('input[type=file]')).uploadFile(file);
    await page.waitForFunction(()=>document.body.textContent.includes('Proof saved for 2025-26'));
    const saved=await page.evaluate(()=>window.savedProof);assert.equal(saved.url,'/clients/client-one/annual-return-summary/2025-26/proof');assert.equal(saved.body.proof.name,'annual-proof.pdf');
    assert.equal(await page.$eval('a',link=>link.href),'https://files.test/annual-proof.pdf');
    await page.evaluate(()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='Back to Annual Return').click());
    await page.waitForSelector('#target');assert.equal(await page.$eval('#target',element=>element.textContent),'/sales/client-master?clientId=client-one&tab=annual');
    const source=fs.readFileSync(path.resolve(__dirname,'../../frontend/src/pages/ClientMaster.jsx'),'utf8');
    assert.match(source,/get\('clientId'\)/);assert.match(source,/get\('tab'\) === 'annual' \? 'annual'/);
  }finally{await browser.close();fs.rmSync(dir,{recursive:true,force:true});}
});
