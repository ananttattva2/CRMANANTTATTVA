const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const esbuild=require('../../frontend/node_modules/esbuild');
test('Operations cannot mount PO amount panels or fetch/export the report; authorized roles retain their tabs',async()=>{
  const frontendRoot=path.resolve(__dirname,'../../frontend');
  const mocks = {
    pageReadSnapshot: 'export const readPageSnapshot = () => null; export const savePageSnapshot = () => {};',
    useCrmRefresh: 'export default function useCrmRefresh() {}',
    api: 'export const readApiError = (error, fallback) => fallback; export default { get: async url => { (window.fixtureCalls ||= []).push(url); return { data: { records: [] } } } }',
    DashboardShell: 'import React from "react"; export default function Shell({ children }) { return <div>{children}</div> }',
    ApplicationPortfolio: 'import React from "react"; export default function Portfolio({ mode, pendingOnly }) { return <div id={`portfolio-${mode}`} data-pending-only={String(pendingOnly)}>{mode}</div> }',
    ClientUploadTracker: 'import React from "react"; export default function Upload() { return <div id="upload-tracker-panel">Purchase and Sales panel</div> }',
    PdfExportChoice: 'import React from "react"; export default function PdfChoice() { return null }',
    UserServiceMatrix: 'import React from "react"; export default function Matrix() { return null }',
    FinancialYearTimeline: 'import React from "react"; export default function Timeline() { return null }',
    OverallClientPopup: 'import React from "react"; export default function Popup() { return null }',
    InlineApplicantClients: 'import React from "react"; export default function Clients() { return null }',
    recharts: 'import React from "react"; export const BarChart = () => null; export const Bar = () => null; export const LineChart = () => null; export const Line = () => null; export const XAxis = () => null; export const YAxis = () => null; export const CartesianGrid = () => null; export const Tooltip = () => null; export const Legend = () => null; export const ResponsiveContainer = () => null;'
  };

  const bundle=await esbuild.build({stdin:{resolveDir:frontendRoot,loader:'jsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import Overall from'./src/pages/OverallDashboard';import PO from'./src/components/dashboard/POMonthlyDashboard';window.mountPOFixture=user=>{localStorage.setItem('user',JSON.stringify(user));createRoot(document.getElementById('root')).render(<MemoryRouter><Overall/></MemoryRouter>);createRoot(document.getElementById('direct-root')).render(<PO currentUser={user}/>)};`},bundle:true,write:false,jsx:'automatic',format:'iife',platform:'browser',loader:{'.css':'empty'},plugins:[{name:'fixtures',setup(build){
    build.onResolve({filter:/pageReadSnapshot|useCrmRefresh|\/api$|DashboardShell|ApplicationPortfolio|ClientUploadTracker|PdfExportChoice|UserServiceMatrix|FinancialYearTimeline|OverallClientPopup|InlineApplicantClients|recharts$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[path.basename(args.path)],loader:'jsx',resolveDir:frontendRoot}));
  }}]});
  const puppeteer=require('puppeteer');const browser=await puppeteer.launch({headless:true,...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{}),args:['--no-sandbox']});
  try{
    for(const [user,allowed]of [[{role:'operation'},false],[{role:'operations'},false],[{role:'manager',team:'Operations'},false],[{role:'sales',roles:['operation']},false],[{role:'sales'},true],[{role:'manager'},true],[{role:'admin',roles:['operation']},true],[{role:'operation',roles:['superadmin']},true]]){
      const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
      try{
        await page.setRequestInterception(true);page.on('request',req=>req.respond({status:200,contentType:'text/html',body:'<div id="root"></div><div id="direct-root"></div>'}));await page.goto('http://po-access-fixture.test');
        await page.addScriptTag({content:bundle.outputFiles[0].text});await page.evaluate(user=>window.mountPOFixture(user),user);await page.waitForSelector('#dashboard-tab-status');
        assert.equal(Boolean(await page.$('#dashboard-tab-po')),allowed,JSON.stringify(user));
        if(allowed){
          await page.waitForSelector('#direct-root .po-monthly-table',{timeout:10000}).catch(error=>{throw new Error(JSON.stringify(user)+': '+(errors.join('; ')||error.message))});await page.click('#root #dashboard-tab-po');await page.waitForSelector('#root .po-monthly-table');
          assert.ok(await page.evaluate(()=>window.fixtureCalls.filter(url=>url.includes('/purchase-orders')).length>=2));
        }else{
          assert.equal(await page.$('#po-monthly-panel'),null);assert.equal(await page.$('dialog'),null);
          assert.equal(await page.evaluate(()=>document.body.innerText.includes('PO Amount (GST Excluded)')),false);
          assert.equal(await page.evaluate(()=>(window.fixtureCalls||[]).some(url=>url.includes('/purchase-orders'))),false);
          for(const id of ['services','spoc','upload'])assert.ok(await page.$('#dashboard-tab-'+id));
        }
        assert.deepEqual(errors,[]);
      }finally{await page.close()}
    }
  }finally{await browser.close()}
});
