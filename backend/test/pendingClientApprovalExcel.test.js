const test = require('node:test');
const assert = require('node:assert/strict');
const { reconcileLegacyPendingClients } = require('../src/services/pendingClientReconciliation');

test('legacy blank-service duplicate retains the actual decision and exports once', async () => {
  const base = { clientName: 'CAPITAL COLOURS', eprCategory: 'EPR - Plastic Waste', piboCategory: 'PWP', assignedStaff: 'SIDDHESH NIKAM' };
  const pending = { ...base, id: 'shell', serviceOffered: 'Annual Return Filling', approvalStatus: 'PENDING', createdAt: '2026-11-24' };
  const reviewed = { ...base, id: 'reviewed', serviceOffered: '-', approvalStatus: 'PARTIALLY_APPROVED', decisionBy: 'Khushboo Bhavsar', decisionAt: '2026-10-13', remarks: 'Upload CPCB screenshots' };
  const result = reconcileLegacyPendingClients([pending, reviewed]);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'reviewed');
  assert.equal(result[0].serviceOffered, 'Annual Return Filling');
  assert.equal(result[0].approvalStatus, 'PARTIALLY_APPROVED');
  assert.equal(result[0].decisionBy, 'Khushboo Bhavsar');
  assert.equal(result[0].remarks, 'Upload CPCB screenshots');
  const { buildPendingClientApprovalExportRows } = await import('../../frontend/src/utils/pendingClientApprovalExport.mjs');
  assert.equal(buildPendingClientApprovalExportRows(result).length, 1);
  const resubmitted = reconcileLegacyPendingClients([{ ...pending, submittedAt: '2026-11-27' }, reviewed]);
  assert.equal(resubmitted[0].approvalStatus, 'PENDING');
  assert.equal(resubmitted[0].decisionBy, 'Khushboo Bhavsar');
  assert.equal(reconcileLegacyPendingClients([pending, { ...reviewed, piboCategory: 'Importer' }]).length, 2);
  assert.equal(reconcileLegacyPendingClients([pending, reviewed, { ...pending, id: 'registration', serviceOffered: 'Registration' }]).length, 3);
  assert.equal(reconcileLegacyPendingClients([pending, { ...reviewed, serviceOffered: 'Registration' }]).length, 2);
  // Production legacy data has no plant/assignment, while its service draft
  // has Unit 1. The chooser treats these as one application too.
  const unit = { ...pending, selectedLeadId: 'same-lead', plantUnit: 'Unit 1', assignedServiceId: 'annual-return' };
  const legacy = { ...reviewed, selectedLeadId: 'same-lead', plantUnit: '' };
  assert.equal(reconcileLegacyPendingClients([unit, legacy]).length, 1);
  assert.equal(reconcileLegacyPendingClients([unit, { ...unit, id: 'second-unit', plantUnit: 'Unit 2' }, legacy]).length, 3);
  assert.equal(reconcileLegacyPendingClients([unit, { ...legacy, plantUnit: 'Unit 2' }]).length, 2);
});

test('Pending Clients Excel includes every approval status, assigned staff, and service offered', async () => {
  const { buildPendingClientApprovalExportRows, buildPendingClientApprovalSummary } = await import('../../frontend/src/utils/pendingClientApprovalExport.mjs');
  const clients = [
    { clientName: 'Pending Co', approvalStatus: 'PENDING', assignedStaff: 'Prachi', serviceOffered: 'Registration' },
    { clientName: 'Partial Co', approvalStatus: 'PARTIALLY_APPROVED', assignedStaff: 'Sonal', serviceOffered: 'Annual Return', decisionBy: 'Compliance A' },
    { clientName: 'Approved Co', approvalStatus: 'APPROVED', assignedStaff: 'Tushar', serviceOffered: 'EPR Audit', decisionBy: 'Compliance B' },
    { clientName: 'Rejected Co', approvalStatus: 'REJECTED', assignedStaff: 'Shubham', serviceOffered: 'Consulting', decisionBy: 'Compliance C' }
  ];

  const rows = buildPendingClientApprovalExportRows(clients);
  assert.deepEqual(rows.map((row) => row['Approval Status']), ['Pending', 'Partially Approved', 'Approved', 'Rejected']);
  assert.deepEqual(rows.map((row) => row['Assigned Staff']), ['Prachi', 'Sonal', 'Tushar', 'Shubham']);
  assert.deepEqual(rows.map((row) => row['Service Offered']), ['Registration', 'Annual Return', 'EPR Audit', 'Consulting']);
  assert.equal(rows[0]['Decision By'], 'Awaiting decision');
  assert.equal(rows[1]['Decision By'], 'Compliance A');
  assert.deepEqual(buildPendingClientApprovalSummary(clients).map((row) => row.Count), [1, 1, 1, 1, 0]);
});


test('returned applications have a separate status and export applicant metadata until resubmission', async () => {
  const { clientApprovalStatus, buildPendingClientApprovalExportRows, buildPendingClientApprovalSummary } = await import('../../frontend/src/utils/pendingClientApprovalExport.mjs');
  const returned = { clientName: 'Returned Co', approvalStatus: 'PENDING', applicantType: 'PIBO', subApplicantType: 'Brand Owner', applicationType: 'Annual Return Filling', complianceReview: { status: 'CHANGES_REQUIRED', finalRemarks: 'Correct company name' } };
  assert.equal(clientApprovalStatus(returned), 'CHANGES_REQUIRED');
  const [row] = buildPendingClientApprovalExportRows([returned]);
  assert.equal(row['Approval Status'], 'Return for Correction');
  assert.equal(row['Applicant Type'], 'PIBO');
  assert.equal(row['Sub Applicant Type'], 'Brand Owner');
  assert.equal(row['Application Type'], 'Annual Return Filling');
  assert.equal(row['Decision Remarks'], 'Correct company name');
  assert.deepEqual(buildPendingClientApprovalSummary([returned]).map(row => row.Count), [0, 0, 0, 0, 1]);
  assert.equal(clientApprovalStatus({ ...returned, complianceReview: { status: 'PENDING' } }), 'PENDING');
  assert.equal(clientApprovalStatus({ ...returned, approvalStatus: 'APPROVED' }), 'APPROVED');
});


test('directory reconciliation does not restore legacy duplicates into status buckets', async () => {
  const { reconcileLegacyPendingClients, reconcileDirectoryApprovalRows } = require('../src/services/pendingClientReconciliation');
  const { buildPendingClientApprovalExportRows, buildPendingClientApprovalSummary } = await import('../../frontend/src/utils/pendingClientApprovalExport.mjs');
  const rows=[];
  for (const [approvalStatus,count] of [['PENDING',3],['PARTIALLY_APPROVED',164],['APPROVED',55],['REJECTED',6],['CHANGES_REQUIRED',13]]) {
    for(let index=0;index<count;index++)rows.push({id:`client-${rows.length}`,clientName:`Company ${rows.length}`,serviceOffered:'Annual Return',approvalStatus,eprCategory:'Plastic',piboCategory:'Brand Owner',assignedStaff:'Assigned Staff'});
  }
  for(let index=0;index<3;index++)rows.push({...rows[index],id:`legacy-${index}`,serviceOffered:'-'});
  assert.equal(rows.length,244);
  const legacyReconciled=reconcileLegacyPendingClients(rows);
  assert.equal(legacyReconciled.length,241);
  const result=reconcileDirectoryApprovalRows([...legacyReconciled,{id:'stale-index',approvalStatus:'APPROVED'}],rows);
  assert.equal(result.length,241);
  assert.equal(new Set(result.map(row=>row.id)).size,241);
  const summary=buildPendingClientApprovalSummary(result);
  assert.equal(summary.reduce((sum,row)=>sum+row.Count,0),241);
  assert.deepEqual(summary.map(row=>row.Count),[3,164,55,6,13]);
  assert.equal(buildPendingClientApprovalExportRows(result).length,241);
  assert.equal(result.some(row=>row.id==='stale-index'),false);
  assert.equal(reconcileDirectoryApprovalRows(result,[...rows,rows[0]]).length,241);
});


test('AARNA directory and legacy entries show once with the latest compliance decision', () => {
  const { reconcileDirectoryApprovalRows } = require('../src/services/pendingClientReconciliation');
  const common = { clientName: 'AARNA POLYPLAST', applicantType: 'PIBO', subApplicantType: 'Producer', piboCategory: 'Producer', eprCategory: 'EPR - Plastic Waste', assignedStaff: 'SIDDHESH NIKAM', approvalStatus: 'PARTIALLY_APPROVED' };
  const current = { ...common, id: 'annual', plantUnit: 'Unit 1', serviceOffered: 'Annual Return Filling', decisionBy: 'Khushboo Bhavsar', decisionAt: '2026-11-27', remarks: 'follow the remarks' };
  const legacy = { ...common, id: 'legacy', serviceOffered: '-', decisionBy: 'SHIVANI JADHAV', decisionAt: '2026-10-12' };
  const result = reconcileDirectoryApprovalRows([current, legacy], [current, legacy]);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'annual');
  assert.equal(result[0].decisionBy, 'Khushboo Bhavsar');
  assert.equal(result[0].serviceOffered, 'Annual Return Filling');
  assert.equal(reconcileDirectoryApprovalRows([], [current, { ...legacy, subApplicantType: 'Importer' }]).length, 2);
  assert.equal(reconcileDirectoryApprovalRows([], [current, { ...legacy, plantUnit: 'Unit 2' }]).length, 2);
});
