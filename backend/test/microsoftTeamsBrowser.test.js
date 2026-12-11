const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const esbuild=require('../../frontend/node_modules/esbuild');
async function setup(admin=true){
 const user={_id:'507f1f77bcf86cd799439011',name:'Fixture user',role:admin?'superadmin':'sales'};
 const dep={key:'sales',name:'Sales',crmTeamIds:['507f1f77bcf86cd799439012'],teamsTeamId:'11111111-1111-4111-8111-111111111111',channelId:'19:sales@thread.tacv2',enabled:false,audienceReviewed:true,consolidated:false,dailyReport:true,events:false,documents:false};
 const snapshot={department:'sales',name:'Sales',date:'2026-12-09',metrics:{'Leads created':7},staff:[],note:'Fixture report. No live data.'};
 const salesRoster={selectedDepartment:'Sales',included:[{_id:'fixture-included',name:'Synthetic Sales employee',eligibility:{department:'sales'}}],excluded:[{_id:'fixture-excluded',name:'Synthetic Operations employee',eligibility:{reason:'Operations-primary'}}]};
 const data={salesRoster:admin?salesRoster:undefined,webhook:admin?{salesConfigured:true,deliveryEnabled:false}:undefined,environmentEnabled:false,canAdmin:admin,canMapIdentity:admin,config:{enabled:false,testMode:true,approvals:false,reportTime:'13:40',departments:[dep]},reports:[{_id:'507f1f77bcf86cd799439013',department:'sales',date:snapshot.date}],documents:[],history:[],teams:[{_id:dep.crmTeamIds[0],name:'Sales CRM team'}],approvers:[{...user,email:'fixture@example.test'}],identities:[]};
 const bundle=await esbuild.build({stdin:{resolveDir:path.resolve(__dirname,'../../frontend'),loader:'jsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import Page from'./src/pages/MicrosoftTeamsIntegration';localStorage.setItem('user',JSON.stringify(${JSON.stringify(user)}));createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/integrations/teams?report=507f1f77bcf86cd799439013']}><Page/></MemoryRouter>);`},bundle:true,write:false,format:'iife',define:{'import.meta.env':'{}'},plugins:[{name:'fixtures',setup(build){build.onResolve({filter:/dashboard\/DashboardShell$/},()=>({path:'shell',namespace:'fixture'}));build.onResolve({filter:/services\/api$/},()=>({path:'api',namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='shell'?`export default function Shell({children}){return children}`:`const base=${JSON.stringify(data)};export default{get:async url=>{(window.calls||=[]).push({method:'GET',url});return{data:url.includes('/reports/')?{report:{_id:'507f1f77bcf86cd799439013',snapshot:${JSON.stringify(snapshot)},date:'2026-12-09',department:'sales'}}:base}},put:async(url,body)=>{window.calls.push({method:'PUT',url,body});if(url.endsWith('/config'))base.config=body;return{data:{config:body}}},post:async(url,body)=>{window.calls.push({method:'POST',url,body});return{data:{dryRun:true,willSend:false,snapshot:${JSON.stringify(snapshot)}}}}};`}));}}]});
 const{default:puppeteer}=await import('puppeteer');const browser=await puppeteer.launch({headless:true,...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{}),args:process.platform==='linux'?['--no-sandbox']:[]});
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width:1440,height:1000});await page.setRequestInterception(true);page.on('request',req=>req.respond({status:200,contentType:'text/html',body:'<meta charset="utf-8"><div id="root"></div>'}));await page.goto('http://teams-fixture.test');
 // Build the real Tailwind utilities for this component even in a clean CI checkout.
 const postcss=require('../../frontend/node_modules/postcss'),tailwind=require('../../frontend/node_modules/tailwindcss');
 const css=await postcss([tailwind({...require('../../frontend/tailwind.config.cjs'),content:[path.resolve(__dirname,'../../frontend/src/pages/MicrosoftTeamsIntegration.jsx')]})]).process('@tailwind base; @tailwind components; @tailwind utilities;',{from:undefined});
 await page.addStyleTag({content:css.css});
 await page.addScriptTag({content:bundle.outputFiles[0].text});try{await page.waitForFunction(()=>document.body.innerText.includes('Leads created'),{timeout:8000})}catch(error){await browser.close();throw new Error(errors.join('; ')||error.message)};
 return{page,browser,errors};
}
test('Teams Admin UI previews without sending, saves OFF configuration and clears audience review on route edits',async()=>{
 const{page,browser,errors}=await setup(true);try{
 assert.ok(await page.evaluate(()=>document.body.innerText.includes('OFF — deliveries are disabled')));assert.equal(await page.$eval('input[aria-label="Report time IST"]',el=>el.value),'13:40');
 assert.ok(await page.evaluate(()=>document.body.innerText.includes('Synthetic Sales employee') && document.body.innerText.includes('Operations-primary')));
 assert.equal(await page.$('select[aria-label="CRM teams for Sales"]'), null);
 await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Preview report — no send').click());await page.waitForFunction(()=>document.body.innerText.includes('Dry-run preview only.'));
 assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.url.includes('/worker/')).length),0);
 await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Save configuration').click());await page.waitForFunction(()=>window.calls.some(c=>c.method==='PUT'));
 assert.equal(await page.evaluate(()=>window.calls.find(c=>c.method==='PUT').body.enabled),false);
 await page.type('input[aria-label="Channel ID for Sales"]','changed');
 assert.equal(await page.evaluate(()=>[...document.querySelectorAll('label')].find(label=>label.textContent.includes('I verified that channel members')).querySelector('input').checked),false);
 await page.select('select[aria-label="Sales daily report delivery"]','webhook');assert.equal(await page.$eval('select[aria-label="Sales daily report delivery"]',el=>el.value),'webhook');assert.ok(await page.evaluate(()=>document.body.innerText.includes('No secret URL is stored in this form.')));
 fs.mkdirSync(path.resolve(__dirname,'../../outputs/teams-review'),{recursive:true});await page.screenshot({path:path.resolve(__dirname,'../../outputs/teams-review/teams-admin-desktop.png'),fullPage:true});
 await page.setViewport({width:390,height:844});await page.screenshot({path:path.resolve(__dirname,'../../outputs/teams-review/teams-admin-mobile.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});
test('department staff see reports but never Admin settings, mapping or delivery-history controls',async()=>{
 const{page,browser,errors}=await setup(false);try{const text=await page.evaluate(()=>document.body.innerText);assert.ok(text.includes('Leads created'));assert.ok(!text.includes('Admin configuration'));assert.ok(!text.includes('Save verified mapping'));assert.ok(!text.includes('Delivery history'));assert.deepEqual(errors,[]);}finally{await browser.close()}
});
