const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const esbuild=require('../../frontend/node_modules/esbuild');
test('custom Applicant Type supports add, selection and reload without losing its scoped category',async()=>{
 const bundle=await esbuild.build({stdin:{resolveDir:path.resolve(__dirname,'../../frontend'),loader:'jsx',contents:`
 import React,{useState}from'react';import{createRoot}from'react-dom/client';import Select from './src/components/form/PiboDependentSelect';import{normalizePiboCategories}from './src/constants/piboCategories';
 window.saved=[{parent:'Manufacturer',name:'Existing',custom:true}];
 function App(){const[categories,setCategories]=useState(window.saved),[parent,setParent]=useState('Manufacturer'),[value,setValue]=useState('');return <><Select parent={parent} value={value} categories={categories} onChange={(p,v)=>{setParent(p);setValue(v);window.selection={parent:p,value:v}}} onAddCategory={async(p,n)=>{window.created={parent:p,name:n};const item={parent:p,name:n,custom:true};window.saved=[...window.saved,item];setCategories(window.saved);return item}}/><button onClick={()=>{setCategories(normalizePiboCategories(window.saved));setParent('Manufacturer');setValue('N/A')}}>Reload saved options</button></>};createRoot(document.getElementById('root')).render(<App/>);
 `},bundle:true,write:false,format:'iife'});
 const{default:puppeteer}=await import('puppeteer');const browser=await puppeteer.launch({headless:true,...(process.env.QUOTATION_CHROME_PATH?{executablePath:process.env.QUOTATION_CHROME_PATH}:{}),args:process.platform==='linux'?['--no-sandbox']:[]});
 try{const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent('<div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.click('button[aria-haspopup="listbox"]');await page.waitForSelector('[role="option"]');assert.deepEqual(await page.$$eval('[role="option"]',options=>options.map(o=>o.textContent)),['PIBO','SIMP','PWP','Manufacturer']);
 await page.evaluate(()=>[...document.querySelectorAll('[role="option"]')].find(o=>o.textContent==='Manufacturer').click());
 await page.click('label:nth-child(2) button[aria-haspopup="listbox"]');await page.waitForSelector('[role="listbox"]');await page.evaluate(()=>[...document.querySelectorAll('button')].find(o=>o.textContent==='Add New Category').click());await page.waitForSelector('form input');await page.type('form input','N/A');await page.click('form button[type="submit"]');await page.waitForFunction(()=>window.selection?.value==='N/A');assert.deepEqual(await page.evaluate(()=>window.created),{parent:'Manufacturer',name:'N/A'});
 await page.evaluate(()=>[...document.querySelectorAll('button')].find(o=>o.textContent==='Reload saved options').click());await page.click('label:nth-child(2) button[aria-haspopup="listbox"]');await page.waitForSelector('[role="listbox"]');assert.ok(await page.$$eval('[role="option"]',options=>options.some(o=>o.textContent==='N/A'&&o.getAttribute('aria-selected')==='true')));assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});
