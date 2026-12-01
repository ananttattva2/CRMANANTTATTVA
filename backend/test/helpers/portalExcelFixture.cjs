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
  return { workbook, sheet, schema, row, buffer: Buffer.from(await workbook.xlsx.writeBuffer()) };
}
module.exports = { filledTemplate };
