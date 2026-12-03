const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SalesData = require('../src/models/SalesData');
const PurchaseData = require('../src/models/PurchaseData');

const read = (relativePath) => fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

test('Sales Data persists independently from Purchase Data', () => {
  assert.notEqual(SalesData.modelName, PurchaseData.modelName);
  assert.notEqual(SalesData.collection.collectionName, PurchaseData.collection.collectionName);
  assert.ok(SalesData.schema.path('baseUpload'));
  assert.ok(SalesData.schema.path('portalUpload'));
  assert.ok(SalesData.schema.path('managerVerificationStatus'));
  assert.ok(SalesData.schema.path('reviewHistory'));
});

test('Sales routes expose imports, rows, reconciliation and two-level approvals', () => {
  const routes = read('../src/routes/clients.js');
  assert.match(routes, /sales-data\/checklist', requireAuth/);
  assert.match(routes, /sales-data\/screenshots', requireAuth/);
  assert.match(routes, /sales-imports\/:source', requireAuth/);
  assert.match(routes, /sales-data\/rows', requireAuth/);
  assert.match(routes, /sales-reconciliation', requireAuth/);
  assert.match(routes, /sales-data\/manager-review', requireAuth/);
  assert.match(routes, /sales-data\/compliance-review', requireAuth/);
});

test('second Sales Excel import automatically creates Manager review and notification', () => {
  const controller = read('../src/controllers/salesDataController.js');
  const notifications = read('../src/services/salesDataNotifications.js');
  assert.match(controller, /if \(sales\.baseUpload\?\.importStatus === 'Imported' && sales\.portalUpload\?\.importStatus === 'Imported'\) \{[\s\S]*?automaticSubmission = await submitForManager/);
  assert.match(controller, /purchaseReadiness\(sales\)/);
  assert.match(controller, /Automatically submitted after both Sales Excel files were imported/);
  assert.match(controller, /managerVerificationStatus = 'Pending'/);
  assert.match(controller, /managerNotificationCreated/);
  assert.match(notifications, /managerFor\(actor\)/);
  assert.match(notifications, /sales_data_\$\{stage\}/);
});

test('Sales UI provides two templates, preview, reconciliation and approval controls', () => {
  const panel = read('../../frontend/src/features/clientMaster/SalesDataPanel.jsx');
  const checklist = read('../../frontend/src/features/clientMaster/SalesUploadChecklist.jsx');
  const workspace = read('../../frontend/src/features/clientMaster/PurchaseDataWorkspace.jsx');
  assert.match(workspace, /activeTab === 'Sales Data'/);
  assert.match(panel, /downloadDataTemplate\(source, financialYear, 'sales'\)/);
  assert.match(panel, /Sales Base Data/);
  assert.match(panel, /Sales Portal Upload/);
  assert.match(panel, /Manager review starts automatically/);
  assert.match(panel, /Manager Approve/);
  assert.match(panel, /Compliance Approve/);
  assert.match(panel, /salesChecklist/);
  assert.match(panel, /Upload Complete/);
  assert.match(panel, /!canEdit \|\| !uploadUnlocked/);
  assert.match(checklist, /Sales Data Upload Checklist/);
  assert.match(checklist, /partialDataReceived/);
  assert.match(checklist, /completeDataReceived/);
  assert.match(checklist, /disabled=\{!editable \|\| !enabled\}/);
  assert.match(checklist, /const SIMPLE = new Set\(\['Nil Upload'\]\)/);
  assert.doesNotMatch(checklist, /SIMPLE = new Set\([^\n]*Client Approval on data/);
  assert.match(read('../src/controllers/salesDataController.js'), /const canEdit = \(user\) => isAdmin\(user\) \|\| getUserRoles\(user\)\.some/);
});

test('assigned multi-role users share Client Master access for Purchase, Sales and mail proof uploads', () => {
  for (const file of ['../src/controllers/purchaseDataController.js', '../src/controllers/salesDataController.js', '../src/controllers/purchaseProofController.js']) {
    const controller = read(file);
    assert.match(controller, /clientAccessFilter\(user\)/);
    assert.match(controller, /getUserRoles\(user\)\.some\(savedRole => !savedRole\.includes\('compliance'\)\)/);
  }
});

test('Purchase and Sales proof drop zone uses the shared Outlook reader and native file input', () => {
  const dropzone = read('../../frontend/src/features/clientMaster/PurchaseProofDropzone.jsx');
  const reader = read('../../frontend/src/features/clientMaster/droppedProofFiles.mjs');
  assert.match(reader, /dataTransfer\?\.files/);
  assert.match(reader, /dataTransfer\?\.items/);
  assert.match(reader, /getAsFileSystemHandle/);
  assert.match(reader, /webkitGetAsEntry/);
  assert.match(dropzone, /droppedProofFiles\(event.dataTransfer\)/);
  assert.match(dropzone, /handleDrop\(event, true\)/);
  assert.match(dropzone, /Choose saved email \/ file/);
});

test('Sales EML and Outlook MSG proofs use the same decoded mail viewer as Purchase', () => {
  const proofController = read('../src/controllers/purchaseProofController.js');
  const panel = read('../../frontend/src/features/clientMaster/SalesDataPanel.jsx');
  const checklist = read('../../frontend/src/features/clientMaster/SalesUploadChecklist.jsx');
  assert.match(proofController, /\['purchase', 'sales'\]\.includes\(section\)/);
  assert.match(proofController, /section === 'sales' \? SalesData : PurchaseData/);
  assert.match(proofController, /'salesData' : 'purchaseData'/);
  assert.match(panel, /form\.append\('section', 'sales'\)/);
  assert.match(panel, /<OutlookMsgViewer file=\{mailPreview\}/);
  assert.match(panel, /data\.salesData/);
  assert.match(checklist, /onPreview=\{onPreview\}/);
});


const { normalizePurchaseRows } = require('../src/services/purchaseDataService');
const importerSales = {
 'Financial Year':'2025-26','Registration Type':'UnRegistered','Entity Name':'Buyer Company','Entity Type':'Brand Owner',
 'Category of Plastic':'Cat-II','Plastic Material Type':'LDPE','Total Plastic Quantity (Tons)':'0.016',
 'Seller GSTIN':'27AAAFP0226M1ZP','Buyer GSTIN':'27ABCDE1234F1Z5','Prinipal Amount (₹)':'₹ 18,250.50',
 'GST E-Invoice/Invoice Number':'INV-1','Sales Date (dd/mm/yyy)':'01/04/2025'
};
test('Importer domestic and export sales map principal amount and buyer details',()=>{
 for(const label of ['Prinipal Amount (₹)','Principal Amount (₹)','Principal Amount (INR)']) {
  const { 'Prinipal Amount (₹)':amount,...row }=importerSales;
  const parsed=normalizePurchaseRows([{...row,[label]:amount}],'base','2025-26',1,{salesPortal:true});
  assert.equal(parsed.totalGst,18250.5);assert.equal(parsed.totalQuantity,.016);
  assert.equal(parsed.acceptedRows[0].gstin,'27ABCDE1234F1Z5');assert.equal(parsed.acceptedRows[0].invoiceNumber,'INV-1');assert.equal(parsed.acceptedRows[0].invoiceDate,'2025-04-01');
 }
});
test('Sales portal composite GST header maps to its numeric amount and buyer GST',()=>{
 const row={'Financial Year':'2025-26','Register Type':'UnRegistered','Name of the Entity':'Buyer Company','Entity Type':'Brand Owner','Category Of plastic':'Cat-II','Plastic Material Type':'LDPE','Total Plastic Qty (Tons)':'.016','GST Paid/ Total GST Paid':'18,250.50','Seller GST No.':'27AAAFP0226M1ZP','Buyer GST No.':'27ABCDE1234F1Z5','GST einvoice Number':'INV-1','Date':'01/04/2025'};
 const result=normalizePurchaseRows([row],'portal','2025-26',1,{salesPortal:true});
 assert.equal(result.totalGst,18250.5);assert.equal(result.acceptedRows[0].gstin,'27ABCDE1234F1Z5');assert.equal(result.acceptedRows[0].portalReferenceNumber,'INV-1');
});
test('Sales invoice value wins over principal and legacy GST columns; Purchase mapping stays unchanged',()=>{
 const row={...importerSales,'Total Invoice Value':20000,'GST Paid':500};
 assert.equal(normalizePurchaseRows([row],'base','2025-26',1,{salesPortal:true}).totalGst,20000);
 const {'Total Invoice Value':unused,'GST Paid':legacy,...onlyPrincipal}=row;
 assert.throws(()=>normalizePurchaseRows([onlyPrincipal],'base','2025-26'),/Total Invoice Value/);
});

test('Importer Sales accepts missing or invalid amount columns and reconciles quantities only', () => {
 const { reconcilePurchaseRows } = require('../src/services/purchaseDataService');
 const { 'Prinipal Amount (₹)': unused, ...row } = importerSales;
 const options = { salesPortal: true, gstApplicable: false };
 const base = normalizePurchaseRows([row], 'base', '2025-26', 1, options);
 const portal = normalizePurchaseRows([{ ...row, 'Total Plastic Qty (Tons)': '.016', 'GST Paid': 'not applicable' }], 'portal', '2025-26', 1, options);
 assert.equal(base.totalGst, 0);
 assert.equal(portal.invalidRowCount, 0);
 assert.equal(base.acceptedRows[0].gstin, row['Buyer GSTIN']);
 const legacyBase = base.acceptedRows.map(item => ({ ...item, gstPaid: 1000 }));
 const summary = reconcilePurchaseRows(legacyBase, portal.acceptedRows, .001, { gstApplicable: false });
 assert.equal(summary.totals.result, 'Matched');
 assert.equal(summary.totals.baseGst, 0);
 assert.equal(summary.issues.length, 0);
 assert.equal(reconcilePurchaseRows(legacyBase, portal.acceptedRows).totals.result, 'GST Mismatch');
 const changed = portal.acceptedRows.map(item => ({ ...item, quantity: 1 }));
 assert.notEqual(reconcilePurchaseRows(legacyBase, changed, .001, { gstApplicable: false }).totals.result, 'Matched');
 assert.throws(() => normalizePurchaseRows([row], 'base', '2025-26', 1, { salesPortal: true }), /Total Invoice Value/);
});
