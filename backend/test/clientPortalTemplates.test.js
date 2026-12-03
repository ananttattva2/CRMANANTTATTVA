const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('portal templates are isolated by applicant and data category and all downloads exist', async () => {
  const { getPortalDataTemplates } = await import('../../frontend/src/utils/clientPortalTemplates.mjs');
  const files = new Set();
  for (const [applicant, purchase, sales] of [['Brand Owner', 1, 1], ['Importer', 2, 2], ['Producer', 1, 2]]) {
    for (const [kind, count] of [['purchase', purchase], ['sales', sales]]) {
      const templates = getPortalDataTemplates(applicant, kind);
      assert.equal(templates.length, count);
      for (const template of templates) {
        assert.equal(decodeURIComponent(template.url.split('?')[0]), `/templates/cpcb/${template.filename}`);
        assert.ok(template.filename.startsWith(applicant));
        const bytes = fs.readFileSync(path.resolve(__dirname, '../../frontend/public', decodeURIComponent(template.url.split('?')[0]).slice(1)));
        assert.equal(bytes.subarray(0, 4).toString('hex'), '504b0304');
        files.add(template.filename);
      }
    }
  }
  assert.equal(files.size, 9);
  assert.equal(getPortalDataTemplates('Brand-Owner', 'sales').length, 1);
  assert.equal(getPortalDataTemplates('Producer (Small & Micro)', 'sales').length, 2);
  assert.deepEqual(getPortalDataTemplates('PIBO', 'sales'), []);
  assert.deepEqual(getPortalDataTemplates('Recycler', 'purchase'), []);
  assert.deepEqual(getPortalDataTemplates('', 'purchase'), []);
  assert.deepEqual(getPortalDataTemplates('Importer', 'po'), []);
});


test('every client template has UOM beside quantity and a final description, with native dropdowns intact', async () => {
 const ExcelJS=require('exceljs'),JSZip=require('jszip');
 const current=require('../src/data/cpcbTemplateRules.json'),legacy=require('../src/data/cpcbTemplateRules.legacy.json');
 const col=address=>[...address.replace(/\d+$/,'')].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
 for(const schema of current){
  const old=legacy.find(item=>item.filename===schema.filename),last=Math.max(...Object.keys(old.headers).map(col));
  const quantity=old.headerRows>1?last:Math.max(...Object.entries(old.headers).filter(([,label])=>/(Qty\. of Plastic|Total Plastic Quantity)/i.test(label)).map(([address])=>col(address)));
  const workbook=new ExcelJS.Workbook();const bytes=fs.readFileSync(path.resolve(__dirname,'../../frontend/public/templates/cpcb',schema.filename));await workbook.xlsx.load(bytes);
  const sheet=workbook.getWorksheet(schema.sheet),header=schema.headerRows>1?3:1;
  assert.equal(sheet.getCell(header,quantity+1).value,'UOM',schema.filename);
  assert.equal(sheet.getCell(header,last+2).value,'Any Specific Description',schema.filename);
  assert.equal(sheet.getCell(schema.headerRows+1,quantity+1).value,null);
  assert.equal(sheet.getColumn(quantity+1).width,12);assert.equal(sheet.getColumn(last+2).width,44);
  for(const [address,label] of Object.entries(old.headers))assert.equal(sheet.getCell(Number(address.match(/\d+/)[0]),col(address)+(col(address)>quantity?1:0)).text.replace(/\s+/g,' ').trim(),label.replace(/\s+/g,' ').trim(),`${schema.filename}:${address}`);
  const zip=await JSZip.loadAsync(bytes),xml=await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.equal((xml.match(/<(?:\w+:)?dataValidation\b/g)||[]).length,old.rules.length,schema.filename);
  assert.deepEqual(schema.rules.map(rule=>[rule.field,rule.allowed]),old.rules.map(rule=>[rule.field,rule.allowed]));
  if(schema.headerRows>1){assert.equal(sheet.getCell('V3').isMerged,true);assert.equal(sheet.getCell('W3').isMerged,true);assert.equal(sheet.getCell('D1').value.formula,'SUM(D5:D40)');}
 }
});
