const test = require('node:test');
const assert = require('node:assert/strict');
const Lead = require('../src/models/Lead');
const User = require('../src/models/User');
const portal = require('../src/services/clientPortal');
const mailer = require('../src/utils/mailer');
test('Excel receipt emails reach deduplicated SPOCs and closing user with escaped professional content', async () => {
  const original = { lead: Lead.findById, users: User.find, portal: portal.loadPortalData, mail: mailer.sendMail };
  const sent = [];
  Lead.findById = () => ({ lean: async () => ({ company: '<Client & Co>', leadCode: 'L-123', closedBy: 'closer', closedByEmail: 'CLOSER@example.com' }) });
  User.find = filter => ({ select: () => ({ lean: async () => filter.email ? [] : filter.$or ? [{ email: 'superadmin@example.com' }, { email: 'spoc@example.com' }] : [{ email: 'closer@example.com' }] }) });
  portal.loadPortalData = async () => ({ clients: [{ _id: 'lead1', spoc: { email: 'spoc@example.com' }, assignments: [{ spoc: { email: 'spoc@example.com' } }, { spoc: { email: 'service@example.com' } }] }] });
  mailer.sendMail = async (to, subject, html) => { sent.push({ to, subject, html }); if (to === 'service@example.com') throw new Error('Mail unavailable'); };
  const servicePath = require.resolve('../src/services/clientPortalUploadNotifications');
  delete require.cache[servicePath];
  try {
    const { notifyUpload } = require(servicePath);
    const result = await notifyUpload({ lead: 'lead1', applicantType: 'Importer', uploadedBy: 'client@example.com', name: 'details.xlsx', validation: { valid: false, totalErrors: 4 }, url: 'https://files.example/data.xlsx' });
    assert.deepEqual(new Set(sent.map(row => row.to)), new Set(['spoc@example.com', 'service@example.com', 'closer@example.com', 'superadmin@example.com']));
    assert.deepEqual(result, { sent: 3, failed: 1 });
    assert.match(sent[0].subject, /Importer data received/);
    assert.match(sent[0].html, /&lt;Client &amp; Co&gt;/);
    assert.match(sent[0].html, /available for your review/);
    assert.match(sent[0].html, /details.xlsx/);
    assert.match(sent[0].html, /Raw data \/ template mismatch/);
    assert.match(sent[0].html, /The assigned SPOC must check the data and update the client/);
    assert.match(sent[0].html, /<html>/);
    assert.match(sent[0].html, /Client Data Uploads/);
    assert.match(sent[0].html, /background:#f26522/);
  } finally { Lead.findById = original.lead; User.find = original.users; portal.loadPortalData = original.portal; mailer.sendMail = original.mail; delete require.cache[servicePath]; }
});
test('service-scoped purchase and sales receipts reach lead generator, selected SPOC, Admin and Super Admin', async () => {
  const original = { lead: Lead.findById, users: User.find, portal: portal.loadPortalData, mail: mailer.sendMail };
  const sent = [];
  Lead.findById = () => ({ lean: async () => ({ company: 'Company', createdBy: 'creator-id', serviceSelections: [{ assignedServiceId: 'one', subApplicantType: 'Producer', closedAt: new Date() }] }) });
  User.find = filter => ({ select: () => ({ lean: async () => {
    if (filter.email) return [];
    if (filter.$or) { assert.ok(filter.$or[0].role.test('admin')); assert.ok(filter.$or[0].role.test('super_admin')); assert.equal(filter.isActive.$ne, false); return [{ email: 'admin@example.com' }, { email: 'super@example.com' }, ...(filter.$or[0].role.test('manager') ? [{ email: 'manager@example.com' }] : [])]; }
    assert.ok(filter._id.$in.includes('creator-id')); return [{ email: 'creator@example.com' }];
  } }) });
  portal.loadPortalData = async () => ({ clients: [{ _id: 'lead1', spoc: { email: 'wrong@example.com' }, assignments: [{ assignedServiceId: 'one', spoc: { email: 'spoc@example.com' } }, { assignedServiceId: 'two', spoc: { email: 'unrelated@example.com' } }] }] });
  mailer.sendMail = async (to, subject, html) => { sent.push({ to, subject, html }); };
  const servicePath = require.resolve('../src/services/clientPortalUploadNotifications'); delete require.cache[servicePath];
  try {
    const { notifyUpload } = require(servicePath);
    for (const dataType of ['purchase', 'sales', 'po']) {
      sent.length = 0;
      const result = await notifyUpload({ lead: 'lead1', kind: dataType === 'po' ? 'po' : 'excel', applicantType: 'Producer', dataType: dataType === 'po' ? undefined : dataType, serviceContext: { assignedServiceId: 'one', servicesOffered: 'Annual Return Filling', annualReturnYear: '2025-26', poNumber: '003' }, uploadedBy: 'client@example.com', name: 'data.xlsx', url: 'https://files.test/data.xlsx' });
      assert.deepEqual(new Set(sent.map(row => row.to)), new Set(['creator@example.com', 'spoc@example.com', 'admin@example.com', 'super@example.com', ...(dataType === 'po' ? ['manager@example.com'] : [])]));
      assert.deepEqual(result, { sent: dataType === 'po' ? 5 : 4, failed: 0 });
      if (dataType === 'po') { assert.match(sent[0].html, /close the corresponding lead/); assert.doesNotMatch(sent[0].html, /an Excel file/); }
      assert.match(sent[0].subject.toLowerCase(), new RegExp(dataType));
      assert.match(sent[0].html, /2025-26/); assert.match(sent[0].html, /003/); assert.match(sent[0].html, /Annual Return Filling/);
    }
  } finally { Lead.findById = original.lead; User.find = original.users; portal.loadPortalData = original.portal; mailer.sendMail = original.mail; delete require.cache[servicePath]; }
});


test('revised Excel notifies the selected SPOC manager without notifying unrelated managers', async t => {
 t.mock.method(Lead,'findById',()=>({lean:async()=>({company:'Scoped client',createdBy:'creator',serviceSelections:[]})}));
 t.mock.method(portal,'loadPortalData',async()=>({clients:[{_id:'lead1',assignments:[{assignedServiceId:'selected',spoc:{email:'spoc@example.com'}},{assignedServiceId:'other',spoc:{email:'other@example.com'}}]}]}));
 t.mock.method(User,'find',filter=>({select:()=>({lean:async()=>{
   if(filter.email){assert.deepEqual(filter.email.$in,['spoc@example.com']);return [{managerId:'manager'}];}
   if(filter._id?.$in.includes('manager'))return [{email:'manager@example.com'}];
   if(filter.$or)return [{email:'super@example.com'},{email:'admin@example.com'}];
   return [];
 }})}));
 const sent=[];t.mock.method(mailer,'sendMail',async to=>sent.push(to));
 const servicePath=require.resolve('../src/services/clientPortalUploadNotifications');delete require.cache[servicePath];
 await require(servicePath).notifyUpload({lead:'lead1',kind:'excel',applicantType:'Producer',dataType:'purchase',serviceContext:{assignedServiceId:'selected'},uploadedBy:'client@example.com',name:'revised.xlsx',url:'https://files.test/revised.xlsx'});
 assert.ok(sent.includes('manager@example.com'));assert.ok(sent.includes('spoc@example.com'));assert.ok(sent.includes('super@example.com'));assert.ok(sent.includes('admin@example.com'));assert.equal(sent.includes('other@example.com'),false);
 delete require.cache[servicePath];
});
