const ExcelJS = require('exceljs');
const path = require('node:path');
const schemas = require('../../src/data/cpcbTemplateRules.json');
async function filledTemplate(filename) {
  const schema = schemas.find(item => item.filename === filename);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path.resolve(__dirname, '../../../frontend/public/templates/cpcb', filename));
  const sheet = workbook.getWorksheet(schema.sheet);
  const row = schema.headerRows + 1;
  if (schema.rules.length) for (const rule of schema.rules) sheet.getCell(`${rule.column}${row}`).value = rule.allowed[0];
  else sheet.getCell(`D${row}`).value = 1;
  for (const [address, field] of Object.entries(schema.headers)) {
    const key = field.toLowerCase().replace(/[^a-z]/g, '');
    const cell = sheet.getCell(address.replace(/\d+$/, String(row)));
    if (['nameoftheentity', 'entityname'].includes(key)) cell.value = 'Test Entity Limited';
    if (key === 'address') cell.value = 'Plot 12 Industrial Area';
    if (key === 'mobilenumber') cell.value = '9876543210';
  }
  return { workbook, sheet, schema, row, buffer: Buffer.from(await workbook.xlsx.writeBuffer()) };
}
module.exports = { filledTemplate };
