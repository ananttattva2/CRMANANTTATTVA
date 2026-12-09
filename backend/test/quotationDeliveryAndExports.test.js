const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const User = require('../src/models/User');
const Lead = require('../src/models/Lead');
const Quotation = require('../src/models/Quotation');
const QuotationEmailAttempt = require('../src/models/QuotationEmailAttempt');
const ProformaInvoice = require('../src/models/ProformaInvoice');
const PendingApproval = require('../src/models/PendingApproval');
const DataExport = require('../src/models/DataExport');
const Notification = require('../src/models/Notification');
const mailer = require('../src/utils/mailer');
const delivery = require('../src/services/quotationDelivery');
const controller = require('../src/controllers/quotationController');
const { requireRoles } = require('../src/middleware/auth');
const query = value => ({ select() { return this; }, populate() { return this; }, lean: async () => value, then: (yes, no) => Promise.resolve(value).then(yes, no) });
const actor = { _id: '507f1f77bcf86cd799439011', name: 'Test User', email: 'user@example.test', role: 'operation' };
const quote = { _id: '507f1f77bcf86cd799439012', quotationNumber: 'AT-TEST-01', status: 'admin_approved', createdAt: new Date(), leadDetails: { companyName: 'Test Client' }, items: [{ serviceCategory: 'EPR', servicesOffered: 'Annual Return', unit: 1, basicAmount: 2000 }], subtotal: 2000, grandTotal: 2000, terms: ['Payment before work starts'], scopeOfWork: ['Prepare and file annual return'] };
function response() { return { code: 200, status(value) { this.code = value; return this; }, json(value) { this.body = value; return this; }, set() { return this; }, type() { return this; }, attachment(value) { this.filename = value; return this; }, send(value) { this.body = value; return this; } }; }
let attempts;
beforeEach(t => {
  attempts = [];
  t.mock.method(Quotation, 'exists', async () => ({ _id: quote._id }));
  t.mock.method(QuotationEmailAttempt, 'create', async data => {
    const entry = { ...data, _id: String(attempts.length + 1) };
    attempts.push(entry);
    return entry;
  });
  t.mock.method(QuotationEmailAttempt, 'updateOne', async ({ _id }, { $set }) => {
    Object.assign(attempts.find(entry => entry._id === _id), $set);
  });
});
afterEach(() => require('node:test').mock.restoreAll());

test('only current approval enables delivery; revisions cannot reuse historical approval', () => {
  for (const status of ['draft', 'submitted', 'rejected']) assert.equal(delivery.isApproved({ status, managementApproval: { adminApprovalStatus: 'APPROVED' } }), false);
  for (const status of ['admin_approved', 'approved']) assert.equal(delivery.isApproved({ status }), true);
});

test('PDF permissions reject staff and accept both primary and secondary admin roles', () => {
  const gate = requireRoles(['admin', 'superadmin']);
  const denied = response(); gate({ user: actor }, denied, () => assert.fail('staff download allowed')); assert.equal(denied.code, 403);
  for (const user of [{ role: 'admin' }, { role: 'superadmin' }, { role: 'operation', roles: ['admin'] }]) { let passed = false; gate({ user }, response(), () => { passed = true; }); assert.equal(passed, true); }
});

test('approved client email uses server PDF, entered recipient, escaped message and inline company signature', async t => {
  let message;
  t.mock.method(Lead, 'find', () => query([]));
  t.mock.method(Quotation, 'findOne', filter => { assert.ok(filter.$and, 'staff access scope is applied'); return query(quote); });
  t.mock.method(delivery, 'createApprovedQuotationPdf', async () => Buffer.from('%PDF-test'));
  t.mock.method(mailer, 'sendMail', async (...args) => { message = args; });
  const res = response();
  await controller.emailQuotation({ user: actor, params: { id: quote._id }, body: { email: 'Client@example.test', cc: 'Finance@example.test; manager@example.test, finance@example.test, client@example.test', subject: 'Your quotation', body: 'Hello <script>alert(1)</script>\nPlease review.' } }, res, error => { throw error; });
  assert.equal(res.code, 200); assert.equal(message[0], 'client@example.test');
  assert.match(message[2], /&lt;script&gt;/); assert.doesNotMatch(message[2], /<script>/);
  assert.match(message[2], /Thanks &amp; Regards/); assert.match(message[2], /आओ सब मिलकर/); assert.match(message[2], /whatsapp.com\/channel/);
  assert.equal(message[3].attachments.length, 2);
  assert.equal(message[3].attachments[0].filename, 'Test Client.pdf');
  assert.equal(message[3].attachments[0].content.subarray(0, 5).toString(), '%PDF-');
  assert.equal(message[3].attachments[1].contentDisposition, 'inline');
  assert.equal(attempts[0].to, 'client@example.test');
  assert.equal(attempts[0].status, 'accepted');
  assert.equal(attempts[0].revision, 1);
  assert.deepEqual(attempts[0].pdf, message[3].attachments[0].content);
  assert.deepEqual(message[3].cc, ['finance@example.test', 'manager@example.test', 'user@example.test']);
  assert.deepEqual(attempts[0].cc, message[3].cc);
});

test('invalid or excessive CC recipients are rejected before sending', async t => {
  t.mock.method(mailer, 'sendMail', async () => assert.fail('Invalid CC was sent'));
  for (const cc of ['invalid-email', 'bad@example.test\rBcc: secret@example.test', Array.from({ length: 11 }, (_, i) => `person${i}@example.test`)]) {
    const res = response();
    await controller.emailQuotation({ user: actor, params: { id: quote._id }, body: { email: 'client@example.test', cc, subject: 'Quote', body: 'Review' } }, res, error => { throw error; });
    assert.equal(res.code, 400);
  }
});

test('multiple addresses pasted into Client email use the first as To and the rest as CC', async t => {
  let message;
  t.mock.method(Lead, 'find', () => query([]));
  t.mock.method(Quotation, 'findOne', () => query(quote));
  t.mock.method(Quotation, 'updateOne', async () => {});
  t.mock.method(delivery, 'createApprovedQuotationPdf', async () => Buffer.from('%PDF-test'));
  t.mock.method(mailer, 'sendMail', async (...args) => { message = args; });
  const res = response();
  await controller.emailQuotation({ user: actor, params: { id: quote._id }, body: { email: 'client@example.test project@example.test; accounts@example.test', cc: '', subject: 'Quote', body: 'Review' } }, res, error => { throw error; });
  assert.equal(res.code, 200);
  assert.equal(message[0], 'client@example.test');
  assert.deepEqual(message[3].cc, ['project@example.test', 'accounts@example.test', 'user@example.test']);
});

test('sender is copied exactly once and automatic copy does not reduce the client recipient limit', async t => {
  const messages = [];
  t.mock.method(Lead, 'find', () => query([]));
  t.mock.method(Quotation, 'findOne', () => query(quote));
  t.mock.method(Quotation, 'updateOne', async () => {});
  t.mock.method(delivery, 'createApprovedQuotationPdf', async () => Buffer.from('%PDF-test'));
  t.mock.method(mailer, 'sendMail', async (...args) => { messages.push(args); });
  for (const body of [
    { email: 'USER@example.test', cc: 'user@example.test' },
    { email: 'client@example.test', cc: 'USER@example.test; finance@example.test' },
    { email: 'client@example.test', cc: Array.from({ length: 10 }, (_, i) => `recipient${i}@example.test`) }
  ]) {
    const res = response();
    await controller.emailQuotation({ user: actor, params: { id: quote._id }, body: { ...body, subject: 'Quote', body: 'Review' } }, res, error => { throw error; });
    assert.equal(res.code, 200);
    const message = messages.at(-1);
    assert.equal([message[0], ...message[3].cc].filter(email => email === actor.email).length, 1);
  }
  assert.equal(messages[2][3].cc.length, 11);
});

test('unapproved quotations cannot be emailed or downloaded by staff', async t => {
  t.mock.method(Lead, 'find', () => query([]));
  let current = { ...quote, status: 'submitted' };
  t.mock.method(Quotation, 'findOne', () => query(current));
  t.mock.method(mailer, 'sendMail', async () => assert.fail('unapproved mail sent'));
  const req = { user: actor, params: { id: quote._id }, body: { email: 'client@example.test', subject: 'Quote', body: 'Review' } };
  for (const handler of [controller.emailQuotation, controller.downloadQuotation]) { const res = response(); await handler(req, res, error => { throw error; }); assert.equal(res.code, 403); }
  current = null;
  const res = response(); await controller.emailQuotation(req, res, error => { throw error; }); assert.equal(res.code, 404);
});

test('an approved admin download returns the client-named PDF attachment', async t => {
  t.mock.method(Quotation, 'findOne', () => query(quote));
  const res = response();
  await controller.downloadQuotation({ user: { ...actor, role: 'admin' }, params: { id: quote._id } }, res, error => { throw error; });
  assert.equal(res.code, 200);
  assert.equal(res.filename, 'Test Client.pdf');
  assert.equal(res.body.subarray(0, 5).toString(), '%PDF-');
});

test('Admin and Super Admin can download an unapproved quotation PDF', async t => {
  const submittedQuote = { ...quote, status: 'submitted' };
  t.mock.method(Quotation, 'findOne', () => query(submittedQuote));
  t.mock.method(delivery, 'createApprovedQuotationPdf', async (quotation, options) => {
    assert.equal(quotation.status, 'submitted');
    assert.deepEqual(options, { allowUnapproved: true });
    return Buffer.from('%PDF-test');
  });
  for (const user of [{ ...actor, role: 'admin' }, { ...actor, role: 'superadmin' }, { ...actor, roles: ['admin'] }]) {
    const res = response();
    await controller.downloadQuotation({ user, params: { id: quote._id } }, res, error => { throw error; });
    assert.equal(res.code, 200);
    assert.equal(res.filename, 'Test Client.pdf');
    assert.equal(res.body.subarray(0, 5).toString(), '%PDF-');
  }
});

test('email provider failure is returned without recording a successful send', async t => {
  t.mock.method(Lead, 'find', () => query([]));
  t.mock.method(Quotation, 'findOne', () => query(quote));
  t.mock.method(mailer, 'sendMail', async () => { throw new Error('provider unavailable'); });
  t.mock.method(delivery, 'createApprovedQuotationPdf', async () => Buffer.from('%PDF-test'));
  let caught;
  await controller.emailQuotation({ user: actor, params: { id: quote._id }, body: { email: 'client@example.test', subject: 'Quote', body: 'Review' } }, response(), error => { caught = error; });
  assert.match(caught.message, /provider unavailable/);
  assert.equal(attempts[0].status, 'failed');
  assert.ok(attempts[0].error);
});

test('service cancellation previews the new total and preserves the sent revision under the same quotation number', async t => {
  const saved = { ...quote, status: 'approved', updatedAt: new Date(), items: [
    ...quote.items, { servicesOffered: 'Registration', unit: '2', basicAmount: 500 }
  ], grandTotal: 3000 };
  t.mock.method(Quotation, 'findOne', () => query(saved));
  t.mock.method(ProformaInvoice, 'exists', async () => null);
  t.mock.method(PendingApproval, 'exists', async () => null);
  t.mock.method(Lead, 'exists', async () => null);
  t.mock.method(PendingApproval, 'findOneAndUpdate', async () => ({ _id: 'approval-1' }));
  t.mock.method(User, 'find', () => query([]));
  t.mock.method(Notification, 'create', async () => ({ _id: 'notice-1', save: async () => {} }));
  let update;
  t.mock.method(Quotation, 'findOneAndUpdate', (filter, value) => {
    assert.ok(filter.$and.some(part => part.updatedAt === saved.updatedAt));
    update = value;
    return query({ ...saved, ...value.$set });
  });
  const request = { user: { ...actor, role: 'admin' }, params: { id: saved._id }, body: {
    index: 1, version: saved.updatedAt.toISOString(), preview: true
  } };
  const preview = response();
  await controller.cancelQuotationService(request, preview, assert.ifError);
  assert.equal(preview.body.total, 2000);
  assert.equal(update, undefined);
  request.body = { ...request.body, preview: false, requiresReview: false, reason: 'Customer declined Registration' };
  const result = response();
  await controller.cancelQuotationService(request, result, assert.ifError);
  assert.equal(result.body.quotation.quotationNumber, saved.quotationNumber);
  assert.equal(update.$set.status, 'submitted');
  assert.deepEqual(update.$set.items, quote.items);
  assert.equal(update.$push.revisionHistory.changes[0].before.length, 2);
  assert.equal(update.$push.serviceCancellationHistory.reason, request.body.reason);
});

test('a billing-linked cancellation saves a Finance review request without editing the quotation', async t => {
  const saved = { ...quote, updatedAt: new Date(), items: [...quote.items, { servicesOffered: 'Registration' }] };
  t.mock.method(Quotation, 'findOne', () => query(saved));
  t.mock.method(ProformaInvoice, 'exists', async () => ({ _id: 'invoice-1' }));
  t.mock.method(PendingApproval, 'exists', async () => null);
  t.mock.method(Lead, 'exists', async () => null);
  t.mock.method(Quotation, 'findOneAndUpdate', (_filter, update) => {
    assert.equal(update.$set, undefined);
    assert.equal(update.$push.serviceCancellationHistory.status, 'review_requested');
    return query(saved);
  });
  t.mock.method(Notification, 'create', async update => assert.ok(update.visibleToRoles.includes('finance')));
  const result = response();
  await controller.cancelQuotationService({
    user: { ...actor, role: 'admin' }, params: { id: saved._id },
    body: { index: 1, version: saved.updatedAt.toISOString(), requiresReview: true, reason: 'Customer request' }
  }, result, assert.ifError);
  assert.equal(result.body.requiresReview, true);
});

test('Excel audit history is personal for staff and searchable across users for admins', async t => {
  const router = require('../src/routes/dataExports');
  const handler = router.stack.find(layer => layer.route.methods.get).route.stack.at(-1).handle;
  const entries = Array.from({ length: 101 }, (_, index) => ({ _id: String(index) }));
  let filter;
  t.mock.method(DataExport, 'find', value => {
    filter = value;
    return { ...query([...entries]), sort() { return this; }, limit(count) { assert.equal(count, 101); return this; } };
  });
  for (const role of ['operation', 'manager', 'admin', 'superadmin']) {
    const res = response();
    await handler({ user: { ...actor, role }, query: { user: 'a+b' } }, res, assert.ifError);
    assert.equal(filter.userId, ['admin', 'superadmin'].includes(role) ? undefined : actor._id);
    assert.equal(filter.status, 'authorized');
    assert.ok(filter.filename.test('report.XLSX'));
    assert.ok(!filter.filename.test('report.pdf'));
    assert.ok(filter.$or[0].userName.test('A+B'));
    assert.ok(!filter.$or[0].userName.test('AAAB'));
    assert.equal(res.body.rows.length, 100);
    assert.equal(res.body.nextCursor, '99');
  }
});

test('only the exporting user can mark their authorized Excel download as started', async t => {
  const router = require('../src/routes/dataExports');
  const handler = router.stack.find(layer => layer.route.methods.patch).route.stack.at(-1).handle;
  t.mock.method(DataExport, 'updateOne', async (filter, update) => {
    assert.deepEqual(filter, { _id: quote._id, userId: actor._id, status: 'authorized', downloadStartedAt: null });
    assert.ok(update.$set.downloadStartedAt instanceof Date);
    return { matchedCount: 0 };
  });
  t.mock.method(DataExport, 'exists', async filter => {
    assert.equal(filter.userId, actor._id);
    return null;
  });
  const res = { sendStatus(status) { this.status = status; } };
  await handler({ user: actor, params: { id: quote._id } }, res, assert.ifError);
  assert.equal(res.status, 404);
});

test('export needs a reason, records IST timestamp and emails all active administrator recipients', async t => {
  let messages = [], record;
  t.mock.method(User, 'find', () => query([{ email: 'admin@example.test' }, { email: 'super@example.test' }]));
  t.mock.method(DataExport, 'create', async data => { record = { ...data, _id: 'export-1', createdAt: new Date('2026-11-04T05:00:00Z'), save: async () => {} }; return record; });
  t.mock.method(Notification, 'create', async data => ({ ...data, _id: 'notification-1' }));
  t.mock.method(mailer, 'sendMail', async (...args) => { messages.push(args); });
  // Load after mail mock because this router destructures the provider function.
  const routePath = require.resolve('../src/routes/dataExports'); delete require.cache[routePath];
  const handler = require(routePath).stack.find(layer => layer.route.methods.post).route.stack.at(-1).handle;
  const req = { user: actor, body: { section: 'Lead Generation (/leads)', filename: 'leads.xlsx', reason: '' } };
  const invalid = response(); await handler(req, invalid, error => { throw error; }); assert.equal(invalid.code, 400); assert.equal(messages.length, 0);
  req.body.reason = 'Prepare the monthly client follow-up report';
  const res = response(); await handler(req, res, error => { throw error; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(res.code, 200); assert.equal(record.status, 'authorized');
  assert.deepEqual(record.notifiedEmails, ['admin@example.test', 'super@example.test']);
  assert.equal(messages.length, 2); assert.match(messages[0][2], /10:30:00/); assert.match(messages[0][2], /IST/); assert.match(messages[0][2], /monthly client follow-up report/);
});

test('email provider failure does not block an audited in-app administrator notification', async t => {
  let record;
  t.mock.method(User, 'find', () => query([{ email: 'admin@example.test' }]));
  t.mock.method(DataExport, 'create', async data => { record = { ...data, _id: 'export-2', createdAt: new Date(), save: async () => {} }; return record; });
  t.mock.method(Notification, 'create', async data => ({ ...data, _id: 'notification-2' }));
  t.mock.method(mailer, 'sendMail', async () => { throw new Error('offline'); });
  const routePath = require.resolve('../src/routes/dataExports'); delete require.cache[routePath];
  const handler = require(routePath).stack.find(layer => layer.route.methods.post).route.stack.at(-1).handle;
  const res = response(); await handler({ user: actor, body: { section: 'Clients', filename: 'clients.xlsx', reason: 'Client review meeting' } }, res, error => { throw error; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(res.code, 200); assert.equal(record.status, 'authorized'); assert.equal(record.emailStatus, 'failed');
});
test('quotation send automatically copies the configured CTO and Solid Waste owners without duplicate client CC', async t => {
  t.mock.method(Lead, 'find', () => query([]));
  t.mock.method(Quotation, 'findOne', () => query({ ...quote, items: [{ serviceCategory: 'Solid Waste Management', servicesOffered: 'CTO' }] }));
  t.mock.method(User, 'find', () => query([{ name: 'KSHITIJ TRIMUKHE', email: 'kshitij@example.test' }, { name: 'Suraj Shetty', email: 'suraj@example.test' }]));
  t.mock.method(delivery, 'createApprovedQuotationPdf', async () => Buffer.from('%PDF-1.7'));
  t.mock.method(Quotation, 'updateOne', async () => {});
  let options;
  t.mock.method(mailer, 'sendMail', async (_to, _subject, _html, value) => { options = value; });
  const res = response(); await controller.emailQuotation({ user: actor, params: { id: quote._id }, body: { email: 'client@example.test', cc: 'kshitij@example.test', subject: 'Quote', body: 'Please review' } }, res, error => { throw error; });
  assert.equal(res.code, 200); assert.ok(options.cc.includes('kshitij@example.test')); assert.ok(options.cc.includes('suraj@example.test')); assert.equal(options.cc.filter(email => email === 'kshitij@example.test').length, 1);
});

test('bulk cancellation is one version-guarded write with a shared remark and supports all services', async t => {
  const saved = { ...quote, updatedAt: new Date(), items: Array.from({length: 5}, (_, i) => ({servicesOffered: `Service ${i}`, basicAmount: 100, unit: 1})), grandTotal: 500 };
  t.mock.method(Quotation, 'findOne', () => query(saved));
  t.mock.method(Lead, 'find', () => query([]));
  t.mock.method(ProformaInvoice, 'exists', async () => null);
  t.mock.method(PendingApproval, 'exists', async () => null);
  t.mock.method(Lead, 'exists', async () => null);
  t.mock.method(PendingApproval, 'findOneAndUpdate', async () => ({_id: 'approval'}));
  t.mock.method(User, 'find', () => query([]));
  t.mock.method(Notification, 'create', async () => ({save: async () => {}}));
  let updates = [];
  t.mock.method(Quotation, 'findOneAndUpdate', (filter, update) => { updates.push(update); return query({...saved, ...update.$set}); });
  for (const indices of [[0, 3], [0, 1, 2, 3, 4]]) {
    const body = {indices, version: saved.updatedAt.toISOString(), reason: 'One shared remark', requiresReview: false};
    const preview = response();await controller.cancelQuotationService({user: {...actor,role:'admin'},params:{id:saved._id},body:{...body,preview:true}}, preview, assert.ifError);
    assert.equal(preview.body.total, (5-indices.length)*100);
    const res = response();await controller.cancelQuotationService({user:{...actor,role:'admin'},params:{id:saved._id},body}, res, assert.ifError);
    assert.equal(updates.at(-1).$set.items.length, 5-indices.length);
    assert.equal(updates.at(-1).$push.serviceCancellationHistory.items.length, indices.length);
    assert.equal(updates.at(-1).$push.serviceCancellationHistory.reason, body.reason);
  }
  assert.equal(updates.length,2);
  const bad=response();await controller.cancelQuotationService({user:actor,params:{id:saved._id},body:{indices:[99],version:saved.updatedAt.toISOString()}},bad,assert.ifError);
  assert.equal(bad.code,400);assert.equal(updates.length,2);
});
