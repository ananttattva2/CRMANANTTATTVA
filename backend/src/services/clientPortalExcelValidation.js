const ExcelJS = require('exceljs');
const schemas = [...require('../data/cpcbTemplateRules.json'), ...require('../data/cpcbTemplateRules.legacy.json')];
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const applicantKey = value => String(value || '').toLowerCase().replace(/[^a-z]/g, '');
const valueOf = cell => {
  const value = cell.value;
  if (value == null) return '';
  if (typeof value !== 'object' || value instanceof Date) return value;
  if (value.richText) return value.richText.map(item => item.text).join('');
  return value.text ?? value.result ?? '';
};
const failure = (message, details = {}) => ({ valid: false, rowCount: 0, totalErrors: 1, errors: [{ sheet: '', row: '', cell: '', column: 'Workbook', value: '', message, allowed: [], ...details }] });

async function validatePortalExcel(buffer, { applicantType, dataType = 'purchase', filename = '' }) {
  const key = applicantKey(applicantType);
  const candidates = schemas.filter(schema => key.startsWith(applicantKey(schema.applicantType)) && schema.dataType === dataType);
  if (!candidates.length) return failure('No supported Excel template is available for this applicant and data category. Contact your account team.');
  if (!/\.xlsx$/i.test(filename)) return failure('Use the downloaded .xlsx template. Legacy .xls files cannot be validated against this template.');
  let workbook;
  try { workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer); }
  catch { return failure('This Excel workbook could not be read. Download the correct template and upload a valid .xlsx file.'); }
  const allMatches = workbook.worksheets.filter(sheet => sheet.state === 'visible').flatMap(sheet => candidates.filter(schema => Object.entries(schema.headers).every(([address, expected]) => normalize(valueOf(sheet.getCell(address))) === normalize(expected))).map(schema => ({ sheet, schema })));
  const matches = allMatches.filter(match => !allMatches.some(other => other.sheet === match.sheet && Object.keys(other.schema.headers).length > Object.keys(match.schema.headers).length));
  if (matches.length !== 1) {
    const result = failure(`The workbook layout does not match the selected ${applicantType} ${dataType} template. Keep all original column headings and use one of the templates below.`, { allowed: [...new Set(candidates.map(item => item.filename))] });
    if (!matches.length) {
      const closest = workbook.worksheets.filter(sheet => sheet.state === 'visible').flatMap(sheet => candidates.map(schema => ({ sheet, schema, differences: Object.entries(schema.headers).filter(([address, expected]) => normalize(valueOf(sheet.getCell(address))) !== normalize(expected)) }))).sort((a, b) => a.differences.length - b.differences.length)[0];
      if (closest) {
        result.errors = closest.differences.slice(0, 50).map(([address, expected]) => ({ sheet: closest.sheet.name, row: closest.sheet.getCell(address).row, cell: address, column: 'Column heading', value: normalize(valueOf(closest.sheet.getCell(address))), message: 'Restore this heading from the matching template.', allowed: [expected] }));
        result.totalErrors = closest.differences.length;
        result.template = closest.schema.filename;
        result.sheet = closest.sheet.name;
        result.truncated = closest.differences.length > result.errors.length;
      }
    }
    return result;
  }
  const { sheet, schema } = matches[0];
  if (sheet.rowCount > 50000) return failure('This workbook exceeds 50,000 rows. Split it into smaller files.');
  const extra = workbook.worksheets.find(other => other !== sheet && other.state === 'visible' && !/^_?lookups$/i.test(other.name) && other.actualRowCount > 0);
  if (extra) return failure('An extra worksheet contains data outside the selected template. Remove it or upload it separately using the correct template.', { sheet: extra.name });
  const headerColumns = new Map();
  for (const [address, label] of Object.entries(schema.headers)) {
    const column = address.replace(/\d+$/, '');
    headerColumns.set(column, [...(headerColumns.get(column) || []), label]);
  }
  const fields = [...headerColumns].map(([column, labels]) => ({ column, label: [...new Set(labels)].join(' / '), checked: 0, invalid: 0, filled: 0 }));
  const additionalRules = fields.flatMap(field => {
    const label = field.label.toLowerCase().replace(/[^a-z]/g, '');
    if (['nameoftheentity', 'entityname', 'address'].includes(label)) return [{ column: field.column, field: field.label, pattern: /^[\p{L}\p{N} ]+$/u, message: 'Use letters, numbers and spaces only. Special characters are not allowed.' }];
    if (label === 'mobilenumber') return [{ column: field.column, field: field.label, pattern: /^\d{10}$/, message: 'Enter exactly 10 digits, without spaces, country code or special characters.' }];
    return [];
  });
  const fieldKey = label => label.toLowerCase().replace(/[^a-z]/g, '');
  const findField = pattern => fields.find(field => pattern.test(fieldKey(field.label)));
  const category = findField(/^categoryofplastic$/), capacity = findField(/^caticontainercapacity$/);
  const material = findField(/^plasticmaterialtype$/), seller = findField(/^sellergst(in)?$/), buyer = findField(/^buyergst(in)?$/);
  const quantityFields = fields.filter(field => /^(totalplasticquantity|qtyofplastic)/.test(fieldKey(field.label)) || (schema.headerRows > 1 && !['uom', 'anyspecificdescription'].includes(fieldKey(field.label)) && !/total|sr|state|year/i.test(field.label)));
  const quantitySamples = new Map(quantityFields.map(field => [field.column, []]));
  const warnings = [], warningCells = new Set();
  let totalWarnings = 0;
  const warn = warning => { const field = fields.find(item => item.column === warning.cell.replace(/\d+$/, '')); if (field) field.warnings = (field.warnings || 0) + 1; totalWarnings++; warningCells.add(warning.cell); if (warnings.length < 500) warnings.push(warning); };
  const preview = [];
  const errors = [];
  let totalErrors = 0, rowCount = 0;
  const add = error => { totalErrors++; if (errors.length < 500) errors.push(error); };
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= schema.headerRows) return;
    // The statewise sheet already contains states, years and total formulas.
    // Count only rows with entered quantities, never those prefilled cells.
    const hasData = row.values.some((value, index) => {
      if (value == null || index < 1) return false;
      const formula = typeof value === 'object' && (value.formula || value.sharedFormula);
      if (schema.headerRows > 1 && (index <= 3 || formula)) return false;
      const entered = normalize(valueOf(row.getCell(index)));
      if (formula) return true;
      return entered !== '' && (schema.headerRows === 1 || entered !== normalize(schema.prefilled?.[row.getCell(index).address]));
    });
    if (!hasData) return;
    rowCount++;
    const rowErrors = new Set();
    for (const rule of schema.rules) {
      const cell = row.getCell(rule.column);
      const entered = normalize(valueOf(cell));
      const formula = cell.value && typeof cell.value === 'object' && (cell.value.formula || cell.value.sharedFormula);
      if (!formula && ((!entered && rule.allowBlank) || rule.allowed.some(option => normalize(option).toLowerCase() === entered.toLowerCase()))) continue;
      rowErrors.add(rule.column);
      add({ sheet: sheet.name, row: rowNumber, cell: cell.address, column: rule.field, value: formula ? `=${cell.value.formula || cell.value.sharedFormula}` : entered, message: formula ? 'Select a dropdown value; formulas are not accepted in this column.' : entered ? 'This value is not in the template dropdown list.' : 'Select a value from the template dropdown list.', allowed: rule.allowed });
    }
    for (const rule of additionalRules) {
      const cell = row.getCell(rule.column);
      const raw = String(valueOf(cell) ?? '').trim();
      const formula = cell.value && typeof cell.value === 'object' && (cell.value.formula || cell.value.sharedFormula);
      if (!formula && rule.pattern.test(raw)) continue;
      rowErrors.add(rule.column);
      add({ sheet: sheet.name, row: rowNumber, cell: cell.address, column: rule.field, value: raw, message: rule.message, allowed: [] });
    }
    const readField = field => field ? normalize(valueOf(row.getCell(field.column))) : '';
    const crossIssue = (field, message, severity = 'error') => {
      const cell = row.getCell(field.column);
      const issue = { sheet: sheet.name, row: rowNumber, cell: cell.address, column: field.label, value: readField(field), message, allowed: [] };
      if (severity === 'warning') warn(issue);
      else { rowErrors.add(field.column); add(issue); }
    };
    const cat = readField(category).toUpperCase().replace(/[^IV]/g, '');
    if (capacity && ['II', 'III', 'IV'].includes(cat) && readField(capacity)) crossIssue(capacity, 'Cat-I Container Capacity must be blank for Cat-II, Cat-III and Cat-IV.');
    if (seller && buyer && readField(seller) && readField(seller).toUpperCase().replace(/\s/g, '') === readField(buyer).toUpperCase().replace(/\s/g, '')) {
      crossIssue(seller, 'Seller GSTIN and Buyer GSTIN cannot be the same.');
      crossIssue(buyer, 'Buyer GSTIN must be different from Seller GSTIN.');
    }
    if (material && cat === 'II' && readField(material).toUpperCase() === 'MLP') crossIssue(material, 'Please verify: MLP material is entered against Cat-II.', 'warning');
    for (const field of quantityFields) {
      const raw = readField(field), cell = row.getCell(field.column);
      if (!raw) continue;
      const number = Number(raw.replace(/,/g, ''));
      if (!Number.isFinite(number) || number < 0) crossIssue(field, 'Enter a numeric quantity of zero or more.');
      else {
        quantitySamples.get(field.column).push({ number, row: rowNumber, cell: cell.address, value: raw });
        if (/^0\d+(?:\.\d+)?$/.test(raw) || (typeof cell.numFmt === 'string' && /^0{2,}(?:\.0+)?$/.test(cell.numFmt))) crossIssue(field, 'Verify this quantity: leading zeros may indicate a typing or number-format error.', 'warning');
      }
    }
    const cells = fields.map(field => {
      const checked = [category, capacity, material, seller, buyer, ...quantityFields].some(item => item?.column === field.column) || schema.rules.some(rule => rule.column === field.column) || additionalRules.some(rule => rule.column === field.column);
      const value = normalize(valueOf(row.getCell(field.column)));
      if (value) field.filled++;
      if (checked) field.checked++;
      if (rowErrors.has(field.column)) field.invalid++;
      return { column: field.column, value, checked, valid: !rowErrors.has(field.column) };
    });
    if (preview.length < 20) preview.push({ row: rowNumber, cells });
  });
  // Compare positive quantities on a log scale so tiny and very large values
  // receive symmetric review warnings. Small files do not establish a baseline.
  const median = values => { const sorted = [...values].sort((a,b) => a-b); const middle = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[middle] : (sorted[middle-1] + sorted[middle]) / 2; };
  for (const field of quantityFields) {
    const samples = quantitySamples.get(field.column), positive = samples.filter(item => item.number > 0);
    if (positive.length < 5) continue;
    const logs = positive.map(item => Math.log(item.number)), center = median(logs);
    const spread = Math.max(Math.log(10), 4 * 1.4826 * median(logs.map(value => Math.abs(value - center))));
    for (const item of samples) if (item.number === 0 || Math.abs(Math.log(item.number) - center) > spread) warn({ sheet: sheet.name, row: item.row, cell: item.cell, column: field.label, value: item.value, message: `Unusually ${item.number < Math.exp(center) ? 'low' : 'high'} quantity compared with this file. Please verify the value and unit.`, allowed: [] });
  }
  for (const row of preview) for (const cell of row.cells) cell.warning = warningCells.has(`${cell.column}${row.row}`);
  if (!rowCount) return failure('No completed data rows were found. Fill the downloaded template before uploading.', { sheet: sheet.name });
  return { valid: totalErrors === 0, template: schema.filename, sheet: sheet.name, rowCount, totalErrors, errors, totalWarnings, warnings, warningsTruncated: totalWarnings > warnings.length, columns: fields, preview, truncated: totalErrors > errors.length };
}

module.exports = { validatePortalExcel };
