const test = require('node:test');
const assert = require('node:assert/strict');
const { serviceWorkspaces } = require('../src/services/clientPortalWorkspaces');
const Lead = require('../src/models/Lead');
const Upload = require('../src/models/ClientPortalUpload');
const { filledTemplate } = require('./helpers/portalExcelFixture.cjs');
const leadId = '012345678901234567890123';
const source = (id = leadId) => ({ _id: id, serviceSelections: [{ assignedServiceId: 'producer-ar', applicantType: 'PIBO', subApplicantType: 'Producer', servicesOffered: 'Annual Return Filling' }], assignments: [{ assignedServiceId: 'producer-ar', closedAt: new Date(), poYearRows: ['2025-26', '2026-27'].map(annualReturnYear => ({ fy: '2026-27', annualReturnYear, poNumber: '003' })) }] });
const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
test('same Producer and PO have separate stable workspaces for each annual year', () => {
  const rows = serviceWorkspaces(source());
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.annualReturnYear).sort(), ['2025-26', '2026-27']);
  assert.ok(rows.every(row => row.applicantType === 'Producer' && row.poNumber === '003' && row.servicesOffered === 'Annual Return Filling'));
  assert.notEqual(rows[0].serviceKey, rows[1].serviceKey);
  assert.deepEqual(rows.map(row => row.serviceKey), serviceWorkspaces(source()).map(row => row.serviceKey));
  assert.notEqual(rows[0].serviceKey, serviceWorkspaces(source('112345678901234567890123'))[0].serviceKey);
  const open = source(); delete open.assignments[0].closedAt;
  assert.deepEqual(serviceWorkspaces(open), []);
});
test('uploads validate company service keys and persist server-owned year and PO context', async t => {
  t.mock.method(require('../src/services/clientUploadReviews'), 'registerUpload', async () => ({ _id: 'review', status: 'received', tasks: [], rounds: [], history: [] }));
  const notifications = require('../src/services/clientPortalUploadNotifications');
  const storagePath = require.resolve('../src/services/spacesStorage');
  const controllerPath = require.resolve('../src/controllers/clientPortalUploadController');
  const saved = { exists: Lead.exists, find: Lead.find, byId: Lead.findById, create: Upload.create, update: Upload.updateOne, notify: notifications.notifyUpload, storage: require.cache[storagePath], controller: require.cache[controllerPath] };
  let activeSource = source();
  const persisted = [];
  Lead.exists = async () => ({ _id: leadId });
  Lead.find = () => ({ select() { return this; }, lean: async () => [activeSource] });
  Lead.findById = () => ({ select() { return this; }, lean: async () => activeSource });
  Upload.create = async row => { persisted.push(row); return { ...row, _id: 'file1' }; };
  Upload.updateOne = async () => {};
  notifications.notifyUpload = async () => ({ sent: 4, failed: 0 });
  let uploads = 0;
  require.cache[storagePath] = { id: storagePath, filename: storagePath, loaded: true, exports: { uploadBuffer: async () => { uploads++; return { url: 'https://files.test/data.xlsx', storageKey: 'spaces:key' }; } } };
  delete require.cache[controllerPath];
  try {
    const ctrl = require(controllerPath);
    const contexts = serviceWorkspaces(source());
    const req = { params: { lead: leadId, kind: 'excel' }, clientEmail: 'client@example.com', file: { originalname: 'purchase.xlsx', buffer: (await filledTemplate('Producer_Procurement_Template 1.xlsx')).buffer, size: 20000 } };
    for (const key of ['', 'forged', serviceWorkspaces(source('112345678901234567890123'))[0].serviceKey]) {
      const res = response(); await ctrl.create({ ...req, body: { applicantType: 'Producer', dataType: 'purchase', serviceKey: key } }, res); assert.equal(res.code, 422);
    }
    assert.equal(uploads, 0);
    const invalid = await filledTemplate('Producer_Procurement_Template 1.xlsx');
    invalid.sheet.getCell('A2').value = 'Not a dropdown option';
    req.file.buffer = Buffer.from(await invalid.workbook.xlsx.writeBuffer());
    const rejected = response();
    await ctrl.create({ ...req, body: { applicantType: 'Producer', dataType: 'purchase', serviceKey: contexts[0].serviceKey } }, rejected);
    assert.equal(rejected.code, 201);
    assert.equal(rejected.body.validation.valid, false); assert.equal(rejected.body.validation.submitted, true);
    assert.equal(rejected.body.validation.errors[0].cell, 'A2');
    assert.equal(uploads, 1, 'original Excel with validation issues must reach file storage');
    assert.equal(persisted.length, 1, 'Excel with issues must be saved for the account team'); assert.equal(persisted[0].validation.errors[0].cell, 'A2');
    const wrongLayout = await filledTemplate('Producer_Procurement_Template 1.xlsx');
    wrongLayout.sheet.getCell('A1').value = 'Client custom heading';
    for (const file of [
      { originalname: 'custom-layout.xlsx', buffer: Buffer.from(await wrongLayout.workbook.xlsx.writeBuffer()), size: 20000 },
      { originalname: 'legacy.xls', buffer: Buffer.from([208,207,17,224,161,177,26,225]), size: 8 },
      { originalname: 'unreadable.xlsx', buffer: Buffer.from([80,75,3,4,1,2]), size: 6 }
    ]) {
      const res = response();
      await ctrl.create({ ...req, file, body: { applicantType: 'Producer', dataType: 'purchase', serviceKey: contexts[0].serviceKey } }, res);
      assert.equal(res.code, 201, file.originalname); assert.equal(res.body.validation.valid, false); assert.equal(res.body.validation.submitted, true);
      assert.equal(persisted.at(-1).name, file.originalname); assert.ok(persisted.at(-1).validation.errors.length);
    }
    const beforeValid = persisted.length;
    for (const [index, context] of contexts.entries()) {
      req.file.buffer = (await filledTemplate(index ? 'Producer_domestic_Sales_Template.xlsx' : 'Producer_Procurement_Template 1.xlsx')).buffer;
      const res = response(); await ctrl.create({ ...req, body: { applicantType: 'Producer', dataType: index ? 'sales' : 'purchase', serviceKey: context.serviceKey, annualReturnYear: '2099-00', poNumber: 'forged' } }, res);
      assert.equal(res.code, 201); assert.equal(res.body.serviceKey, context.serviceKey); assert.equal(res.body.serviceContext.annualReturnYear, context.annualReturnYear); assert.equal(res.body.serviceContext.poNumber, '003');
    }
    assert.equal(persisted.length, beforeValid + 2);
    activeSource = source(); activeSource.serviceSelections[0].subApplicantType = 'Brand Owner';
    const brandContext = serviceWorkspaces(activeSource)[0];
    const brandResponse = response();
    req.file.buffer = (await filledTemplate('Brand Owner Statewise format.xlsx')).buffer;
    await ctrl.create({ ...req, body: { applicantType: 'Brand Owner', dataType: 'sales', serviceKey: brandContext.serviceKey } }, brandResponse);
    assert.equal(brandResponse.code, 201);
    assert.equal(brandResponse.body.applicantType, 'Brand Owner');
    assert.equal(brandResponse.body.dataType, 'sales'); assert.notEqual(persisted[beforeValid].serviceKey, persisted[beforeValid + 1].serviceKey);
  } finally { Lead.exists = saved.exists; Lead.find = saved.find; Lead.findById = saved.byId; Upload.create = saved.create; Upload.updateOne = saved.update; notifications.notifyUpload = saved.notify; require.cache[storagePath] = saved.storage; require.cache[controllerPath] = saved.controller; }
});

test('special approval without a PO still exposes a scoped workspace for client PO upload', () => {
 const lead = source(); lead.assignments[0].poStatus = 'provisional'; lead.assignments[0].poYearRows = [];
 const rows = serviceWorkspaces(lead); assert.equal(rows.length, 1); assert.equal(rows[0].applicantType, 'Producer'); assert.equal(rows[0].poNumber, ''); assert.ok(rows[0].serviceKey);
});
