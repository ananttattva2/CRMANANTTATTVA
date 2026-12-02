const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/PendingApproval.jsx'), 'utf8');
const start = source.indexOf('function getApprovalStatus');
const end = source.indexOf('function rowMatchesSearch', start);
const context = vm.createContext({});
test.before(async () => {
  context.clientApprovalStatus = (await import('../../frontend/src/utils/pendingClientApprovalExport.mjs')).clientApprovalStatus;
});
vm.runInContext(source.slice(start, end), context);

test('pending clients show one row per applicant so multi-service companies are not merged', () => {
  const rows = [
    { id:'astra-importer', clientName:'ASTRA CHEMTECH PRIVATE LIMITED', approvalStatus:'PENDING', piboCategory:'Importer', eprCategory:'EPR - Plastic Waste', createdBy:'SHRUTI MAIN' },
    { id:'astra-brand-owner', clientName:'ASTRA CHEMTECH PRIVATE LIMITED', approvalStatus:'PENDING', piboCategory:'Brand Owner', eprCategory:'EPR - Plastic Waste', createdBy:'SHRUTI MAIN' },
    { id:'other-producer', clientName:'OTHER CLIENT LIMITED', approvalStatus:'PENDING', piboCategory:'Producer', eprCategory:'EPR - Plastic Waste', createdBy:'SONAL MORE' }
  ];
  const grouped = context.groupPendingClientsByCompany(rows);
  assert.equal(grouped.length, 3);
  const astraRows = grouped.filter((row) => row.clientName === 'ASTRA CHEMTECH PRIVATE LIMITED');
  assert.equal(astraRows.length, 2);
  assert.deepEqual(Array.from(astraRows.map((row) => row.piboCategory)).sort(), ['Brand Owner', 'Importer']);
  astraRows.forEach((row) => {
    assert.equal(row.applicantCount, 1);
    assert.equal(row._clientApprovalRows.length, 1);
  });
});

test('mixed applicant decisions appear independently in their correct status tabs', () => {
  const grouped = context.groupPendingClientsByCompany([
    { id:'one', clientName:'Example Pvt Ltd', approvalStatus:'PARTIALLY_APPROVED', piboCategory:'Importer' },
    { id:'two', clientName:'Example Pvt Ltd', approvalStatus:'PENDING', piboCategory:'Producer' }
  ]);
  assert.equal(grouped.length, 2);
  const partial = grouped.find((row) => row.approvalStatus === 'PARTIALLY_APPROVED');
  const pending = grouped.find((row) => row.approvalStatus === 'PENDING');
  assert.equal(partial.piboCategory, 'Importer');
  assert.equal(pending.piboCategory, 'Producer');
  assert.equal(partial.applicantCount, 1);
  assert.equal(pending.applicantCount, 1);
});
