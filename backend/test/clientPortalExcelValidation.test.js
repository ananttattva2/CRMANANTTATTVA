const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validatePortalExcel } = require('../src/services/clientPortalExcelValidation');
const { filledTemplate } = require('./helpers/portalExcelFixture.cjs');
const schemas = require('../src/data/cpcbTemplateRules.json');
const options = schema => ({ applicantType: schema.applicantType, dataType: schema.dataType, filename: 'completed.xlsx' });

test('every supplied purchase/sales template validates using its original rules', async () => {
  for (const schema of schemas) {
    const fixture = await filledTemplate(schema.filename);
    const result = await validatePortalExcel(fixture.buffer, options(schema));
    assert.equal(result.valid, true, `${schema.filename}: ${JSON.stringify(result.errors)}`);
    assert.equal(result.rowCount, 1);
  }
});

test('all 47 embedded and extended dropdown rules reject unlisted values with exact Excel locations', async () => {
  let checked = 0;
  for (const schema of schemas.filter(schema => schema.rules.length)) {
    const fixture = await filledTemplate(schema.filename);
    for (const rule of schema.rules) fixture.sheet.getCell(`${rule.column}${fixture.row}`).value = 'INVALID OPTION';
    const result = await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()), options(schema));
    assert.equal(result.valid, false);
    assert.equal(result.totalErrors, schema.rules.length);
    for (const rule of schema.rules) {
      const error = result.errors.find(error => error.cell === `${rule.column}${fixture.row}`);
      assert.equal(error.column, rule.field);
      assert.deepEqual(error.allowed, rule.allowed);
      assert.equal(error.value, 'INVALID OPTION');
      assert.equal(error.row, fixture.row);
      checked++;
    }
  }
  assert.equal(checked, 47);
});

test('removed rules, edited lookup lists, and pasted rows beyond Excel validation ranges cannot bypass validation', async () => {
  const fixture = await filledTemplate('Importer procurement-bulk-entry-template.xlsx');
  fixture.sheet.dataValidations.model = {};
  fixture.workbook.getWorksheet('_Lookups').getCell('A2').value = 'FAKE COUNTRY';
  fixture.sheet.getCell('D2').value = 'FAKE COUNTRY';
  for (const rule of fixture.schema.rules) fixture.sheet.getCell(`${rule.column}600`).value = rule.allowed[0];
  for (const address of Object.keys(fixture.schema.headers)) { const column = address.replace(/\d+$/, ''); fixture.sheet.getCell(`${column}600`).value = fixture.sheet.getCell(`${column}2`).value; }
  fixture.sheet.getCell('D600').value = fixture.schema.rules.find(rule => rule.column === 'D').allowed[0];
  fixture.sheet.getCell('G600').value = 'FAKE PLASTIC';
  const result = await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()), options(fixture.schema));
  assert.deepEqual(result.errors.map(error => error.cell).sort(), ['D2', 'G600']);
  assert.equal(result.rowCount, 2);
});

test('optional blanks stay optional and dropdown formulas/required blanks are reported', async () => {
  const fixture = await filledTemplate('Importer_Procurement_Template 1.xlsx');
  fixture.sheet.getCell('I2').value = null;
  assert.equal((await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()), options(fixture.schema))).valid, true);
  fixture.sheet.getCell('A2').value = null;
  fixture.sheet.getCell('G2').value = { formula: '"HDPE"', result: 'HDPE' };
  const result = await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()), options(fixture.schema));
  assert.deepEqual(result.errors.map(error => error.cell).sort(), ['A2', 'G2']);
});

test('empty, corrupt, legacy and wrong-applicant/category workbooks fail clearly', async () => {
  for (const schema of schemas) {
    const empty = fs.readFileSync(path.resolve(__dirname, '../../frontend/public/templates/cpcb', schema.filename));
    assert.equal((await validatePortalExcel(empty, options(schema))).valid, false, schema.filename);
  }
  const fixture = await filledTemplate('Producer_Procurement_Template 1.xlsx');
  assert.equal((await validatePortalExcel(fixture.buffer, { ...options(fixture.schema), applicantType: 'Importer', dataType: 'sales' })).valid, false);
  assert.equal((await validatePortalExcel(Buffer.from('corrupt'), options(fixture.schema))).valid, false);
  assert.match((await validatePortalExcel(fixture.buffer, { ...options(fixture.schema), filename: 'old.xls' })).errors[0].message, /xlsx/);
});


test('changed column headings show exact header cells and large error reports are bounded without hiding their total', async () => {
  const fixture = await filledTemplate('Brand Owner_Procurement_Template 1.xlsx');
  fixture.sheet.getCell('D1').value = 'Other field';
  let result = await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()), options(fixture.schema));
  assert.equal(result.errors[0].cell, 'D1');
  assert.deepEqual(result.errors[0].allowed, ['State']);
  fixture.sheet.getCell('D1').value = 'State';
  for (let row = 2; row < 102; row++) { for (const rule of fixture.schema.rules) fixture.sheet.getCell(`${rule.column}${row}`).value = 'INVALID'; fixture.sheet.getCell(`C${row}`).value = 'Valid Entity'; fixture.sheet.getCell(`E${row}`).value = 'Plot 12'; fixture.sheet.getCell(`F${row}`).value = '9876543210'; }
  result = await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()), options(fixture.schema));
  assert.equal(result.totalErrors, fixture.schema.rules.length * 100);
  assert.equal(result.errors.length, 500);
  assert.equal(result.truncated, true);
});


test('entity names and addresses reject special characters and mobile numbers require exactly ten digits', async () => {
  const fixture = await filledTemplate('Importer_Procurement_Template 1.xlsx');
  for (const mobile of ['12345', '12345678901', '+919876543210', '98765 43210', '98abc43210']) {
    fixture.sheet.getCell('C2').value = 'Entity & Co';
    fixture.sheet.getCell('E2').value = 'Plot 12, Road #3';
    fixture.sheet.getCell('F2').value = mobile;
    const result = await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()), options(fixture.schema));
    assert.deepEqual(result.errors.map(error => error.cell).sort(), ['C2', 'E2', 'F2']);
    assert.equal(result.columns.find(column => column.column === 'F').invalid, 1);
    assert.equal(result.preview[0].cells.find(cell => cell.column === 'F').valid, false);
  }
  fixture.sheet.getCell('C2').value = 'Entity 123'; fixture.sheet.getCell('E2').value = 'Plot 12 Road 3'; fixture.sheet.getCell('F2').value = '0123456789';
  const result = await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()), options(fixture.schema));
  assert.equal(result.valid, true);
  assert.equal(result.columns.find(column => column.column === 'F').checked, 1);
  assert.equal(result.preview[0].cells.find(cell => cell.column === 'F').valid, true);
});


test('non Cat-I capacity must be blank and Cat-II MLP gives a verification warning', async () => {
 const f = await filledTemplate('Brand Owner_Procurement_Template 1.xlsx');
 for (const category of ['Cat-II', 'Cat-III', 'Cat-IV']) {
   f.sheet.getCell('H2').value = category;
   let result = await validatePortalExcel(Buffer.from(await f.workbook.xlsx.writeBuffer()), options(f.schema));
   assert.ok(result.errors.some(error => error.cell === 'I2' && /must be blank/.test(error.message)));
 }
 f.sheet.getCell('I2').value = null; f.sheet.getCell('H2').value = 'Cat-II'; f.sheet.getCell('G2').value = 'MLP';
 const result = await validatePortalExcel(Buffer.from(await f.workbook.xlsx.writeBuffer()), options(f.schema));
 assert.equal(result.valid, true); assert.ok(result.warnings.some(warning => warning.cell === 'G2' && /MLP/.test(warning.message)));
 assert.equal(result.preview[0].cells.find(cell => cell.column === 'G').warning, true);
});
test('seller and buyer GSTIN must differ, case insensitively', async () => {
 const f = await filledTemplate('Producer_export_Sales_Template.xlsx');
 f.sheet.getCell('Q2').value = '27ABCDE1234F1Z5'; f.sheet.getCell('R2').value = '27abcde1234f1z5';
 const result = await validatePortalExcel(Buffer.from(await f.workbook.xlsx.writeBuffer()), options(f.schema));
 assert.ok(result.errors.some(error => error.cell === 'Q2' && /cannot be the same/.test(error.message)));
 assert.ok(result.errors.some(error => error.cell === 'R2'));
});
test('quantity warnings compare the file distribution and preserve legitimate high-scale data', async () => {
 const f = await filledTemplate('Producer_Procurement_Template 1.xlsx');
 const values = [1,2,3,4,5,6,7,8,9,10,300,0.001,'001'];
 values.forEach((value, index) => { for (const address of Object.keys(f.schema.headers)) { const col = address.replace(/\d+$/, ''); f.sheet.getCell(`${col}${index+2}`).value = f.sheet.getCell(`${col}2`).value; } f.sheet.getCell(`I${index+2}`).value = value; });
 let result = await validatePortalExcel(Buffer.from(await f.workbook.xlsx.writeBuffer()), options(f.schema));
 assert.equal(result.valid,true);
 for (const cell of ['I12','I13','I14']) assert.ok(result.warnings.some(warning => warning.cell === cell), cell);
 for(let row=2;row<15;row++)f.sheet.getCell(`I${row}`).value=10000+(row*100);
 result = await validatePortalExcel(Buffer.from(await f.workbook.xlsx.writeBuffer()), options(f.schema));
 assert.equal(result.totalWarnings,0);
});


test('legacy client templates still validate without the new optional columns', async () => {
 const ExcelJS=require('exceljs');const legacy=require('../src/data/cpcbTemplateRules.legacy.json').find(schema=>schema.filename==='Producer_Procurement_Template 1.xlsx');
 const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet(legacy.sheet);
 for(const [address,label] of Object.entries(legacy.headers)){sheet.getCell(address).value=label;const cell=sheet.getCell(address.replace(/1$/,'2'));if(/Name of the Entity/.test(label))cell.value='Legacy Entity';if(label==='Address')cell.value='Plot 12';if(label==='Mobile Number')cell.value='9876543210';}
 for(const rule of legacy.rules)sheet.getCell(`${rule.column}2`).value=rule.allowed[0];
 const result=await validatePortalExcel(Buffer.from(await workbook.xlsx.writeBuffer()),{applicantType:'Producer',dataType:'purchase',filename:'legacy.xlsx'});
 assert.equal(result.valid,true,JSON.stringify(result.errors));
});


test('UOM and specific description accept text in every client template', async () => {
 for(const schema of schemas){
  const fixture=await filledTemplate(schema.filename);
  for(const [address,label] of Object.entries(schema.headers)){
   if(label==='UOM')fixture.sheet.getCell(address.replace(/\d+$/,String(fixture.row))).value='MT';
   if(label==='Any Specific Description')fixture.sheet.getCell(address.replace(/\d+$/,String(fixture.row))).value='Lot #1 / Additional client details';
  }
  const result=await validatePortalExcel(Buffer.from(await fixture.workbook.xlsx.writeBuffer()),options(schema));
  assert.equal(result.valid,true,`${schema.filename}: ${JSON.stringify(result.errors)}`);
 }
});
