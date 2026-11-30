const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('../../frontend/node_modules/esbuild');

test('own-user and manager exports contain the same complete assigned-client details', async () => {
  const bundle = await esbuild.build({
    stdin: { resolveDir: path.resolve(__dirname, '../../frontend'), loader: 'jsx', contents: `
      import { operationsAssignmentRows, operationsAssignmentGroups } from './src/pages/AdminDashboard.jsx';
      import { buildOperationsWorkbookData } from './src/utils/operationsUserProgress.mjs';
      window.exportFixture = (clients, users, preloaded) => {
        const rows = operationsAssignmentRows(preloaded ? operationsAssignmentRows([], clients) : [], clients);
        return buildOperationsWorkbookData(operationsAssignmentGroups(rows, clients, users, Date.parse('2026-11-30')), 'all');
      };` },
    bundle: true, write: false, format: 'iife', platform: 'browser',
    define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
    plugins: [{ name: 'expose-report-helpers', setup(build) {
      build.onLoad({ filter: /AdminDashboard\.jsx$/ }, args => ({ loader: 'jsx', contents: fs.readFileSync(args.path, 'utf8') + '\nexport { operationsAssignmentRows, operationsAssignmentGroups };' }));
    } }]
  });
  const { default: puppeteer } = await import('puppeteer');
  const browser = await puppeteer.launch({ headless: true, ...(process.env.QUOTATION_CHROME_PATH ? { executablePath: process.env.QUOTATION_CHROME_PATH } : {}), args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', request => request.respond({ status: 200, contentType: 'text/html', body: '<div></div>' }));
    await page.goto('https://operations-export.test');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const result = await page.evaluate(() => {
      const users = [{ _id: 'staff', name: 'Assigned Operator', role: 'operation' }];
      const clients = [{ _id: 'client-1', assignedServiceId: 'annual', selectedLead: { _id: 'lead-1', company: 'Assigned Company', leadCode: 'ATPL-0123', assignments: [{ assignedServiceId: 'annual', assignedStaff: 'staff', poYearRows: [{ poNumber: 'PO-123', poDate: '2026-11-01', poAmount: 12500, poFinancialYear: '2026-27' }] }] }, data: { basic: { clientLegalName: 'Assigned Company', applicantType: 'PIBO', subApplicantType: 'Brand Owner', eprCategory: 'EPR - Plastic Waste', servicesOffered: 'Annual Return Filling', contactPerson: 'Client Contact' }, otp: { email: 'client@example.test', mobile: '9876543210' } }, complianceReview: { status: 'PARTIALLY_APPROVED', finalRemarks: 'Update documents', sections: [{ key: 'companyOverview', label: 'Company Overview', status: 'CHANGES_REQUIRED', remarks: 'Correct company name' }] } }];
      return { own: window.exportFixture(clients, users, false), manager: window.exportFixture(clients, users, true) };
    });
    assert.deepEqual(result.own, result.manager);
    assert.equal(result.own.clients.length, 1);
    const client = result.own.clients[0];
    assert.equal(client['Contact Person'], 'Client Contact');
    assert.equal(client.Email, 'client@example.test');
    assert.equal(client['Applicant Type'], 'PIBO');
    assert.equal(client['Sub-applicant Type'], 'Brand Owner');
    assert.equal(client['Compliance Status'], 'PARTIALLY APPROVED');
    assert.equal(result.own.poDetails[0]['PO Number'], 'PO-123');
    assert.equal(result.own.poDetails[0]['PO Amount (INR)'], 12500);
    assert.equal(result.own.tabRemarks[0]['Tab remarks'], 'Correct company name');
  } finally { await browser.close(); }
});
