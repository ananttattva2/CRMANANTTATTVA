const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
async function renderer() {
  const file = path.join(__dirname, '../src/utils/proformaPdf.js');
  const jspdf = pathToFileURL(require.resolve('../node_modules/jspdf/dist/jspdf.node.min.js')).href;
  const stampPath = path.join(__dirname, '../src/assets/proforma-authorized-stamp.png');
  const stampData = `data:image/png;base64,${fs.readFileSync(stampPath, 'base64')}`;
  const stampModule = `data:text/javascript,export%20default%20${encodeURIComponent(JSON.stringify(stampData))}`;
  const source = fs.readFileSync(file, 'utf8')
    .replace("from 'jspdf'", `from '${jspdf}'`)
    .replace("from '../assets/proforma-authorized-stamp.png?inline'", `from '${stampModule}'`);
  return (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).buildInvoicePdf;
}
const sample = { proformaNumber: 'PI/26-27/001', invoiceDate: '2026-07-31', leadDetails: { companyName: 'Example Ltd' }, items: [{ serviceCategory: 'Consultancy fees', unit: '1', basicAmount: 35000 }], invoiceDetails: { deliveryDate: 'Invalid Date', buyerOrderDate: 'bad-date' }, scopeOfWork: ['HIDDEN_SCOPE_MARKER'] };
test('proforma reference layout fits one page, calculates totals and omits scope and invalid dates', async () => {
  const build = await renderer();
  const pdf = build(sample);
  assert.equal(pdf.getNumberOfPages(), 1);
  const content = pdf.output();
  assert.ok(content.includes('41,300.00'));
  assert.ok(content.includes('Forty One Thousand Three Hundred Only'));
  assert.ok(!content.includes('HIDDEN_SCOPE_MARKER'));
  assert.ok(!content.includes('Invalid Date'));
  assert.ok(content.includes('31-Jul-26'));
  assert.ok(content.includes('1st Floor, Technocraft House'));
  assert.ok(content.includes('A-25, Marol Industrial Estate'));
  assert.ok(content.includes('MIDC, Andheri'));
  assert.ok(content.includes('Mumbai - 400093'));
  assert.ok(!content.includes('Midas Building'));
  assert.ok(build({ ...sample, poNumber: 'AT/26-27/525' }).output().includes('AT/26-27/525'));
  assert.ok(build({ ...sample, poYearRows: [{ poNumber: 'AT/26-27/525' }] }).output().includes('AT/26-27/525'));
});
test('proforma shows the city and PIN once per address and supplies missing values', async () => {
  const build = await renderer();
  const leadDetails = { ...sample.leadDetails, city: 'G u n t u r', pinCode: '5 2 2 3 3 0' };
  for (const addressLine1 of ['Duggirala, Guntur, Andhra Pradesh - 522330', 'Duggirala, Guntur', 'Duggirala']) {
    const content = build({ ...sample, leadDetails: { ...leadDetails, addressLine1 } }).output();
    assert.equal(content.match(/Guntur/g)?.length, 2);
    assert.equal(content.match(/522330/g)?.length, 2);
    assert.doesNotMatch(content, /G u n t u r|5 2 2 3 3 0/);
  }
});

test('proforma uses Guntur from the address when the city field is malformed or mistyped', async () => {
  const build = await renderer();
  for (const city of ['Gunt\u0001kr', 'Guntkr', 'G u n t k r', 'G u n t u r']) {
    const content = build({
      ...sample,
      leadDetails: {
        ...sample.leadDetails,
        addressLine1: 'MANCHIKALAPUDI ROAD, DUGGIRALA, Guntur,',
        addressLine2: 'Andhra Pradesh - 522330, India State Code: 37',
        city,
        pinCode: '522330'
      }
    }).output();
    assert.equal(content.match(/Guntur/g)?.length, 2);
    assert.doesNotMatch(content, /Gunt[\u0001 ]?kr|G u n t [ku] r/);
  }
});

test('proforma removes a repeated city and PIN stored inside the address itself', async () => {
  const build = await renderer();
  for (const city of ['G u n t u r', 'G u n t k r']) {
    const content = build({
      ...sample,
      leadDetails: {
        ...sample.leadDetails,
        addressLine1: 'MANCHIKALAPUDI ROAD, DUGGIRALA, Guntur,',
        addressLine2: `Andhra Pradesh - 522330, India State Code: 37\n${city}  5 2 2 3 3 0`
      }
    }).output();
    assert.equal(content.match(/Guntur/g)?.length, 2);
    assert.equal(content.match(/522330/g)?.length, 2);
    assert.doesNotMatch(content, /G u n t [ku] r|5 2 2 3 3 0/);
  }
});

test('proforma supports multiple rows, combined prices and long invoice continuation', async () => {
  const build = await renderer();
  assert.equal(build({ ...sample, items: [sample.items[0], sample.items[0]] }).getNumberOfPages(), 1);
  const combined = build({ ...sample, pricingMode: 'combined', combinedBasicAmount: 100000 }).output();
  assert.ok(combined.includes('1,18,000.00'));
  const long = build({ ...sample, items: Array.from({ length: 35 }, () => sample.items[0]) });
  assert.ok(long.getNumberOfPages() > 1);
});

test('proforma shows explicitly selected Annual Return years instead of the derived service year', async () => {
  const build = await renderer();
  const pdf = build({
    ...sample,
    items: [{
      serviceCategory: 'EPR - Plastic Waste',
      servicesOffered: 'Annual Return',
      servicesForYear: '2025-26',
      annualReturnYears: ['2024-25'],
      basicAmount: 35000
    }]
  });
  const content = pdf.output();
  assert.ok(content.includes('Annual Return: 2024-25'));
  assert.ok(!content.includes('2025-26'));
});

test('proforma ignores stale Annual Return years for a non-Annual Return service', async () => {
  const build = await renderer();
  const pdf = build({
    ...sample,
    items: [{
      serviceCategory: 'EPR - Plastic Waste',
      servicesOffered: 'New Registration',
      servicesForYear: '2026-27',
      annualReturnYears: ['2024-25', '2025-26'],
      basicAmount: 35000
    }]
  });
  const content = pdf.output();
  assert.ok(content.includes('New Registration'));
  assert.ok(content.includes('2026-27'));
  assert.ok(!content.includes('Annual Return: 2024-25'));
  assert.ok(!content.includes('Annual Return: 2025-26'));
});

test('proforma prints fee text, business category, service and year in order', async () => {
  const build = await renderer();
  const categories = [
    { businessCategory: 'EPR Consultancy', descriptionMarker: 'CONSULTANCY FEES FOR WASTE', descriptionTailMarker: 'UNDER EPR', hideBusinessCategory: true },
    { businessCategory: 'EPR - Waste Water', descriptionMarker: 'CONSULTANCY FEES FOR WASTE', descriptionTailMarker: 'UNDER EPR', hideBusinessCategory: true },
    { businessCategory: 'Other Consultancy', descriptionMarker: 'CONSULTANCY FEES FOR WASTE', descriptionTailMarker: 'UNDER EPR', hideBusinessCategory: true },
  ];
  for (const { businessCategory, descriptionMarker, descriptionTailMarker, hideBusinessCategory } of categories) {
    const pdf = build({
      ...sample,
      items: [{
        businessCategory,
        serviceCategory: 'EPR - Plastic Waste',
        servicesOffered: 'New Registration',
        servicesForYear: '2026-27',
        piboCategory: 'PWP',
        annualReturnYears: ['2024-25'],
        basicAmount: 35000
      }]
    });
    const content = pdf.output();
    assert.equal(content.includes(businessCategory), !hideBusinessCategory);
    assert.ok(!content.includes('Business Category:'));
    assert.ok(content.includes(descriptionMarker));
    if (businessCategory === 'EPR Credit') {
      assert.ok(content.includes('FOR EPR NEW REGISTRATION CREDIT AR 25-26'));
    } else {
      assert.ok(content.includes('FOR New Registration - PWP'));
      assert.ok(content.includes('2026-27'));
      assert.ok(content.includes('New Registration'));
    }
    assert.equal(content.includes('100% OF PO VALUE'), businessCategory !== 'EPR Credit');
    assert.ok(!content.includes('2024-25'));
    if (!hideBusinessCategory) {
      assert.ok(content.indexOf(descriptionMarker) < content.indexOf(businessCategory));
      assert.ok(content.indexOf(businessCategory) < content.indexOf('EPR - Plastic Waste'));
    }
    if (descriptionTailMarker) {
      assert.ok(content.indexOf(descriptionMarker) < content.indexOf(descriptionTailMarker));
      const nextLineMarker = hideBusinessCategory ? 'FOR New Registration' : businessCategory;
      assert.ok(content.indexOf(descriptionTailMarker) < content.indexOf(nextLineMarker));
    }
    assert.ok(content.indexOf('FOR New Registration') < content.indexOf('2026-27'));
    assert.ok(content.includes('/Subtype /Image'));
  }
});

test('PI view and download use the approved bank block instead of stale saved bank fields', async () => {
  const build = await renderer();
  const pdf = build({ ...sample, invoiceDetails: { bankName: 'OLD_BANK_MARKER', accountName: 'OLD_ACCOUNT_MARKER', accountNumber: 'OLD_NUMBER_MARKER', ifsc: 'OLD_IFSC_MARKER', pan: 'OLD_PAN_MARKER' } });
  const content = pdf.output();
  for (const line of ['Bank Name : IDFC FIRST BANK', 'Account Name: AnantTattva Private Limited', 'Account No. 10160512998', 'IFSC code: IDFB0040111', "Company's PAN : AAZCA6657R"]) assert.ok(content.includes(line), line);
  for (const marker of ['OLD_BANK_MARKER', 'OLD_ACCOUNT_MARKER', 'OLD_NUMBER_MARKER', 'OLD_IFSC_MARKER', 'OLD_PAN_MARKER', "Company's PAN:"]) assert.ok(!content.includes(marker), marker);
  assert.equal(pdf.getNumberOfPages(), 1);
});

test('reference payment percentage, Services Offered and tax totals render together', async () => {
  const build = await renderer();
  const row = { ...sample, proformaNumber: 'ATPI/26-27/203', paymentPercentage: 50, items: [{ businessCategory: 'EPR Consultancy', serviceCategory: 'EPR - Plastic Waste', servicesOffered: 'Annual Return Filing', annualReturnYears: ['2025-26'], unit: 1, basicAmount: 47500 }] };
  const pdf = build(row), content = pdf.output();
  for (const value of ['ATPI/26-27/203', 'FOR Annual Return Filing', 'Annual Return: 2025-26', '50% OF PO VALUE', '23,750.00', '4,275.00', '28,025.00', 'IGST', '18%']) assert.ok(content.includes(value), value);
  assert.equal(pdf.getNumberOfPages(), 1);
  const local = build({ ...row, leadDetails: { companyName: 'Example Ltd', gstNumber: '27AAZCA6657R1ZB' } }).output();
  assert.ok(local.includes('CGST')); assert.ok(local.includes('SGST')); assert.ok(local.includes('2,137.50'));
});

test('EPR Credit PI matches reference kilograms, rate, category and preceding credit year', async () => {
  const build = await renderer();
  const row = { ...sample, invoiceDetails: { hsn: '998311' }, items: [{ businessCategory: 'EPR Credit', serviceCategory: 'EPR - Plastic Waste', servicesOffered: 'Category 1 - EOL', servicesForYear: '2026-27', annualReturnEprCreditYears: ['2025-26'], unit: '6,83,000.000 Kgs', basicAmount: 819600, eprCreditRatePerKg: 1.2 }] };
  const pdf = build(row), content = pdf.output();
  assert.match(content, /6,83,000.000 Kgs\./);
  assert.match(content, /\(1\.20\) Tj/);
  assert.match(content, /FOR EPR EOL CREDIT AR 25-26/);
  assert.match(content, /CATEGORY-I/);
  const shifted = build({ ...row, items: [{ ...row.items[0], annualReturnEprCreditYears: ['2026-27'], servicesOffered: 'Category 2 - Recycling' }] }).output();
  assert.match(shifted, /FOR EPR RECYCLING CREDIT AR 26-27/);
  assert.match(shifted, /CATEGORY-II/);
  assert.doesNotMatch(shifted, /AR 25-26/);
  assert.match(content, /999422/);
  assert.doesNotMatch(content, /998311|2026-27|1,200.00/);
  assert.match(content, /8,19,600.00/);
  if (process.env.PROFORMA_PREVIEW_DIR) fs.writeFileSync(path.join(process.env.PROFORMA_PREVIEW_DIR, 'credit-format.pdf'), Buffer.from(pdf.output('arraybuffer')));
});


test('Consultancy and AMC descriptions print their own SAC codes, including saved and mixed invoices', async () => {
  const build = await renderer();
  for (const businessCategory of ['EPR Consultancy', 'EPR - Waste Water', 'Other Consultancy']) {
    const content = build({ ...sample, invoiceDetails: { hsn: '999422' }, items: [{ businessCategory, servicesOffered: 'Annual Return Filling', unit: 1, basicAmount: 17500 }] }).output();
    assert.match(content, /998311/); assert.doesNotMatch(content, /999422/);
  }
  const amc = build({ ...sample, invoiceDetails: { hsn: '998311' }, items: [{ businessCategory: 'EPR Credit', servicesOffered: 'Category 1 Recycling', unit: 1, basicAmount: 17500 }] }).output();
  assert.match(amc, /999422/); assert.doesNotMatch(amc, /998311/);
  const mixed = build({ ...sample, items: [{ businessCategory: 'EPR Consultancy', unit: 1, basicAmount: 10000 }, { businessCategory: 'EPR Credit', unit: 1, basicAmount: 5000 }] });
  const content = mixed.output(); assert.match(content, /998311/); assert.match(content, /999422/); assert.match(content, /998311 \/ 999422/); assert.match(content, /17,700.00/); assert.equal(mixed.getNumberOfPages(), 1);
});


test('PI preserves 2025-26 when the credit year equals the financial year and labels full payment', async () => {
  const build = await renderer();
  const content = build({ ...sample, paymentPercentage: 100, paymentStage: 'advance', items: [{ businessCategory: 'EPR Credit', serviceCategory: 'EPR - Plastic Waste', servicesOffered: 'Category 1 - Recycling', financialYear: '2025-26', servicesForYear: '2024-25', annualReturnEprCreditYears: ['2025-26'], unit: '31', basicAmount: 37200 }] }).output();
  assert.match(content, /FOR EPR RECYCLING CREDIT AR 25-26/);
  assert.doesNotMatch(content, /AR 24-25/);
  assert.match(content, /Complete Payment/);
});
