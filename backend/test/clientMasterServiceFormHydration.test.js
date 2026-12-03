const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { mergePopulated } = require('../src/services/clientMasterResolver');
const source = fs.readFileSync(require('node:path').resolve(__dirname, '../../frontend/src/pages/ClientMaster.jsx'), 'utf8');
const start = source.indexOf('function activateAssignedService(');
const end = source.indexOf('\nconst calendarTodoStorageKey', start);
const activate = vm.runInNewContext(`(${source.slice(start, end).trim()})`, {
  readAssignedServiceId: value => value.assignedServiceId || value.selectedLeadSnapshot?.assignedServiceId || '',
  legacyServiceFingerprintCompatible: () => false,
  mergeClientData: mergePopulated
});
const service = { assignedServiceId: 'annual', servicesOffered: 'Annual Return Filling', subApplicantType: 'Producer' };
test('Client Master loads selected service Company Overview, Documents, CTE and diagrams', () => {
 const saved = { cpcb: { ceprUserId: 'Saved login' }, cpcbScreenshots: [{ name: 'Portal', file: { url: 'https://example.test/portal.png' } }], companyOverview: { companySummary: 'Entered company summary', productName: 'Packaging' }, compliance: { pan: 'Saved PAN', gstFile: { url: 'https://example.test/gst.pdf' } }, cte: { plantWiseDetails: [{ plantName: 'Plant 1' }] }, msmeRows: [{ status: 'Small' }], processDiagrams: [{ name: 'Flow', file: { url: 'https://example.test/flow.pdf' } }] };
 for (const assignedServiceId of ['annual', 'other-service']) {
  const data = { assignedServiceId, companyOverview: {}, compliance: {}, serviceDetailsByAssignedServiceId: { annual: saved } };
  const result = activate(data, service, 3);
  for (const key of Object.keys(saved)) assert.equal(JSON.stringify(key === 'cpcb' ? { ceprUserId: result.cpcb.ceprUserId } : result[key]), JSON.stringify(saved[key]), key);
 }
});
test('selected service never displays another service scope or unrelated root data', () => {
 const result = activate({ assignedServiceId: 'other', companyOverview: { companySummary: 'Other applicant' }, compliance: { pan: 'Other PAN' }, serviceDetailsByAssignedServiceId: { other: { companyOverview: { companySummary: 'Other service' } } } }, service, 3);
 assert.equal(result.companyOverview.companySummary, undefined);
 assert.equal(result.compliance.pan, undefined);
});
test('empty scoped fields fall back to populated data only for the same selected assignment', () => {
 const result = activate({ assignedServiceId: 'annual', companyOverview: { companySummary: 'Legacy summary' }, serviceDetailsByAssignedServiceId: { annual: { companyOverview: { companySummary: '' } } } }, service, 3);
 assert.equal(result.companyOverview.companySummary, 'Legacy summary');
});
