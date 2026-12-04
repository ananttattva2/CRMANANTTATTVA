const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('../../frontend/node_modules/esbuild');
test('initial receipt, partial tasks, revised checklist and client history work in the browser', async () => {
 const bundle = await esbuild.build({ stdin:{ resolveDir:path.resolve(__dirname,'../../frontend'), loader:'jsx', contents:`import './src/styles/upload-review.css';import './src/styles/client-data-uploads.css';import React from 'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';import Dialog from './src/components/clientPortal/UploadReviewDialog.jsx';import Progress from './src/components/clientPortal/UploadReviewProgress.jsx';const root=createRoot(document.getElementById('root'));let key=0;window.showReview=(review,client=false)=>{window.review=review;window.saved=null;flushSync(()=>root.render(<div key={++key} style={{maxWidth:1000,margin:'30px auto',fontFamily:'Arial',padding:20}}>{client?<Progress review={review}/>:<Dialog row={{_id:'latest',company:'SAMPLE POLYPLAST',name:'Purchase revised.xlsx',applicantType:'Producer',dataType:'purchase'}} onClose={()=>{}} onSaved={data=>window.saved=data}/>}</div>));};`}, bundle:true,write:false,outdir:'fixture',format:'iife',platform:'browser',plugins:[{name:'fixture-api',setup(build){build.onResolve({filter:/services\/api$/},()=>({path:'api',namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`export default {get:async()=>({data:{review:window.review}}),post:async(url,body)=>{window.payload=body;return {data:{review:body}};}};`,loader:'js'}));}}] });
 const {default:puppeteer}=await import('puppeteer');
 const browser=await puppeteer.launch({headless:true,...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{}),args:process.platform==='linux'?['--no-sandbox']:[]});
 try {
  const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.setViewport({width:1440,height:1000});await page.setContent('<div id="root"></div>');
  const css=bundle.outputFiles.find(file=>file.path.endsWith('.css'));if(css)await page.addStyleTag({content:css.text});
  await page.addScriptTag({content:bundle.outputFiles.find(file=>file.path.endsWith('.js')).text});
  const show=async review=>{await page.evaluate(review=>window.showReview(review),review);await page.waitForSelector('dialog[open] fieldset,dialog[open] .ur-task-heading');};
  const first={latestUpload:'latest',revision:0,status:'received',tasks:[],rounds:[],history:[]};
  await show(first);await page.click('input[value=partial]');
  for(let i=0;i<3;i++){await page.click('.ur-task-heading button');await page.waitForSelector(`input[aria-label="New task point ${i+1}"]`);await page.type(`input[aria-label="New task point ${i+1}"]`,['Plastic material incorrect','Only 30% of data received','Invoice number missing'][i]);}
  await page.type('textarea','Please correct these points and upload your revised Excel.');await page.click('button[type=submit]');await page.waitForFunction(()=>window.saved);
  const initial=await page.evaluate(()=>window.payload);assert.equal(initial.status,'partial');assert.equal(initial.tasks.length,3);
  const tasks=initial.tasks.map((task,index)=>({...task,id:`old-${index}`,done:false}));
  const revised={...first,revision:3,status:'resubmitted',tasks,rounds:[{id:'round1',tasks,remarks:initial.remarks,by:{name:'Account reviewer'},status:'partial'}],history:[]};
  await show(revised);assert.ok(await page.$('input[value=raw]'));
  await page.click('.ur-tasks input[type=checkbox]');const boxes=await page.$$('.ur-tasks input[type=checkbox]');await boxes[2].click();
  assert.equal(await page.$$eval('.ur-tasks input[type=checkbox]:checked',els=>els.length),2);
  assert.ok(await page.$eval('.ur-tasks .is-done label span',el=>getComputedStyle(el).textDecorationLine.includes('line-through')));
  for(let i=0;i<3;i++){await page.click('.ur-task-heading button');await page.waitForSelector(`input[aria-label="New task point ${i+1}"]`);await page.type(`input[aria-label="New task point ${i+1}"]`,`New correction ${i+1}`);}
  await page.type('textarea','Two points resolved; one previous and three new points remain.');assert.equal(await page.$eval('dialog',el=>{const footer=el.querySelector('footer').getBoundingClientRect();const bounds=el.getBoundingClientRect();return footer.bottom<=bounds.bottom+1;}),true);if(process.env.UPLOAD_REVIEW_DIALOG_SCREENSHOT)await page.screenshot({path:process.env.UPLOAD_REVIEW_DIALOG_SCREENSHOT,fullPage:true});await page.click('button[type=submit]');await page.waitForFunction(()=>window.saved);
  const next=await page.evaluate(()=>window.payload);assert.equal(next.tasks.length,6);assert.equal(next.tasks.filter(task=>task.done).length,2);assert.equal(next.status,'partial');
  await show({...revised,tasks:tasks.map(task=>({...task,done:true}))});await page.type('textarea','All corrected and verified');await page.click('button[type=submit]');await page.waitForFunction(()=>window.saved);assert.equal(await page.evaluate(()=>window.payload.status),'complete');
  const all=next.tasks.map((task,i)=>({...task,id:task.id||`new-${i}`,text:task.text||tasks.find(old=>old.id===task.id).text}));
  const client={...revised,status:'partial',tasks:all,downloadedAt:'2026-12-02T05:00:00Z',rounds:[...revised.rounds,{id:'round2',tasks:all,remarks:next.remarks,by:{name:'Account reviewer'}}],history:[{id:'e1',type:'uploaded',at:'2026-12-01T05:00:00Z',actor:{name:'Client'},filename:'Purchase.xlsx'},{id:'e2',type:'review_sent',at:'2026-12-02T05:00:00Z',actor:{name:'Account reviewer'},roundId:'round2'}]};
  await page.evaluate(review=>window.showReview(review,true),client);await page.waitForSelector('.ur-stepper');await page.click('.ur-history summary');
  for(const task of all)assert.ok((await page.$eval('#root',el=>el.textContent)).includes(task.text));
  assert.match(await page.$eval('.ur-status',el=>el.textContent),/Partially received/);assert.equal(await page.$$('.ur-stepper li').then(els=>els.length),3);
  if(process.env.UPLOAD_REVIEW_SCREENSHOT)await page.screenshot({path:process.env.UPLOAD_REVIEW_SCREENSHOT,fullPage:true});
  await page.setViewport({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  if(process.env.UPLOAD_REVIEW_MOBILE_SCREENSHOT)await page.screenshot({path:process.env.UPLOAD_REVIEW_MOBILE_SCREENSHOT,fullPage:true});
  await page.evaluate(()=>window.showReview(null,true));await page.waitForSelector('.ur-stepper');assert.match(await page.$eval('.ur-status',el=>el.textContent),/Awaiting upload/);
  await page.evaluate(()=>window.showReview({latestUpload:'latest',uploadedAt:'2026-12-03T05:00:00Z',status:'in_review',downloadedAt:'2026-12-03T05:10:00Z',rounds:[],history:[]},true));
  assert.deepEqual(await page.$$eval('.ur-stepper li',els=>els.map(el=>el.dataset.state)),['done','active','pending']);
  await page.evaluate(()=>window.showReview({latestUpload:'latest',uploadedAt:'2026-12-03T05:00:00Z',status:'partial',rounds:[{uploadId:'latest',at:'2026-12-03T06:00:00Z',tasks:[]}],history:[]},true));
  assert.deepEqual(await page.$$eval('.ur-stepper li',els=>els.map(el=>el.dataset.state)),['done','done','active']);
  await page.evaluate(()=>window.showReview({latestUpload:'latest',uploadedAt:'2026-12-03T05:00:00Z',status:'complete',completedAt:'2026-12-03T07:00:00Z',rounds:[],history:[]},true));
  assert.deepEqual(await page.$$eval('.ur-stepper li',els=>els.map(el=>el.dataset.state)),['done','done','done']);
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});
