const { afterEach, test } = require('node:test');
const assert = require('node:assert/strict');
const Quotation = require('../src/models/Quotation');
const QuotationEmailAttempt = require('../src/models/QuotationEmailAttempt');
const Lead = require('../src/models/Lead');
const mailer = require('../src/utils/mailer');
const delivery = require('../src/services/quotationDelivery');
const controller = require('../src/controllers/quotationController');

const query = value => ({
  select() { return this; },
  populate() { return this; },
  lean: async () => value,
  then: (yes, no) => Promise.resolve(value).then(yes, no)
});

function response() {
  return {
    code: 200,
    status(value) { this.code = value; return this; },
    json(value) { this.body = value; return this; }
  };
}

afterEach(() => require('node:test').mock.restoreAll());

test('credit email totals include 18% GST on all credit rows and show the final payable amount', async () => {
  const items = [[1.25, 244], [1.25, 367], [0.95, 332], [2.4, 222], [0.6, 47], [5, 30]].map(([basicAmount, eprCreditTargetMt]) => ({ businessCategory: 'EPR Credit', basicAmount, eprCreditTargetMt }));
  const html = await delivery.eprCreditCalculationTable({ items });
  assert.match(html, /Subtotal \(before GST\)/);
  assert.match(html, /₹17,90,150\.00/);
  assert.match(html, /GST \(18%\)/);
  assert.match(html, /₹3,22,227\.00/);
  assert.match(html, /Final Amount \(including GST\)/);
  assert.match(html, /₹21,12,377\.00/);
  const { eprCreditCalculationTotals } = await import('../../frontend/src/utils/eprCreditCalculation.mjs');
  assert.deepEqual(eprCreditCalculationTotals([{ totalAmount: 0.03 }]), { subtotal: 0.03, gst: 0.01, finalAmount: 0.04 });
  assert.deepEqual(eprCreditCalculationTotals([{ totalAmount: 0 }]), { subtotal: 0, gst: 0, finalAmount: 0 });
  assert.equal(eprCreditCalculationTotals([{ totalAmount: null }]), null);
  assert.equal(await delivery.eprCreditCalculationTable({ items: [{ businessCategory: 'Consultancy', basicAmount: 100 }] }), '');
});

test('EPR Credit Target values are validated for every EPR Credit quotation item', () => {
  const { normalizeEprCreditTargetUpdates } = controller._test;
  const items = [
    { businessCategory: 'EPR Credit' },
    { businessCategory: 'EPR Consultancy' },
    { businessCategory: 'EPR Credit' }
  ];

  assert.deepEqual(normalizeEprCreditTargetUpdates(items, [
    { itemIndex: 0, targetMt: '10' },
    { itemIndex: 2, targetMt: 0.25 }
  ]), {
    values: [
      { itemIndex: 0, targetMt: 10 },
      { itemIndex: 2, targetMt: 0.25 }
    ]
  });
  assert.match(normalizeEprCreditTargetUpdates(items, [{ itemIndex: 0, targetMt: 10 }]).error, /every EPR Credit item/i);
  assert.match(normalizeEprCreditTargetUpdates(items, [
    { itemIndex: 0, targetMt: -1 },
    { itemIndex: 2, targetMt: 5 }
  ]).error, /non-negative number/i);
});

test('EPR Credit targets persist on approved quotation items', async t => {
  let saved = false;
  const quotation = {
    status: 'admin_approved',
    items: [
      { businessCategory: 'EPR Credit', basicAmount: 2 },
      { businessCategory: 'EPR Consultancy', basicAmount: 500 },
      { businessCategory: 'EPR Credit', basicAmount: 0.94 }
    ],
    markModified() {},
    async save() { saved = true; }
  };
  t.mock.method(Quotation, 'findOne', async () => quotation);
  const res = response();

  await controller.updateEprCreditCalculations({
    user: { role: 'admin' },
    params: { id: 'quotation-1' },
    body: { targets: [{ itemIndex: 0, targetMt: 10 }, { itemIndex: 2, targetMt: 5 }] }
  }, res);

  assert.equal(res.code, 200);
  assert.equal(saved, true);
  assert.equal(quotation.items[0].eprCreditTargetMt, 10);
  assert.equal(quotation.items[0].eprCreditTargetKg, undefined);
  assert.equal(quotation.items[1].eprCreditTargetKg, undefined);
  assert.equal(quotation.items[2].eprCreditTargetMt, 5);
});

test('quotation email attachments accept images and PDFs and validate by file signature', () => {
  const { quotationEmailAttachments } = controller._test;
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const pdf = Buffer.from('%PDF-1.4 test content');
  assert.deepEqual(quotationEmailAttachments([]), []);
  const [imageAttachment] = quotationEmailAttachments([{
    originalname: 'client-photo.png',
    mimetype: 'image/png',
    buffer: png
  }]);
  assert.equal(imageAttachment.filename, 'client-photo.png');
  assert.equal(imageAttachment.contentType, 'image/png');
  assert.equal(imageAttachment.content, png);
  const [pdfAttachment] = quotationEmailAttachments([{
    originalname: 'terms.pdf',
    mimetype: 'application/pdf',
    buffer: pdf
  }]);
  assert.equal(pdfAttachment.filename, 'terms.pdf');
  assert.equal(pdfAttachment.contentType, 'application/pdf');
  assert.equal(pdfAttachment.content, pdf);
  assert.throws(() => quotationEmailAttachments([{
    originalname: 'not-an-image.png',
    mimetype: 'image/png',
    buffer: Buffer.from('not an image')
  }]), /valid JPEG, PNG, GIF, WebP, or PDF/i);
});

test('approved quotation email includes the per kg and converted per MT EPR Credit table', async t => {
  let sent;
  let archived;
  const imageBuffer = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const quotation = {
    _id: '507f1f77bcf86cd799439012',
    quotationNumber: 'AT-TEST-CREDIT',
    status: 'admin_approved',
    leadDetails: { companyName: 'Test Client' },
    items: [{
      businessCategory: 'EPR Credit',
      servicesOffered: '<script>Annual Return</script>',
      unit: '1',
      unitLabel: 'KG',
      basicAmount: 4.7,
      eprCreditTargetMt: 10
    }]
  };
  t.mock.method(Lead, 'find', () => query([]));
  t.mock.method(Quotation, 'findOne', () => query(quotation));
  t.mock.method(Quotation, 'exists', async () => ({ _id: quotation._id }));
  t.mock.method(QuotationEmailAttempt, 'create', async data => {
    archived = { ...data, _id: 'attempt-1' };
    return archived;
  });
  t.mock.method(QuotationEmailAttempt, 'updateOne', async ({ _id }, { $set }) => {
    assert.equal(_id, archived._id);
    Object.assign(archived, $set);
  });
  t.mock.method(delivery, 'createApprovedQuotationPdf', async () => Buffer.from('%PDF-test'));
  t.mock.method(mailer, 'sendMail', async (...args) => { sent = args; });

  const res = response();
  await controller.emailQuotation({
    user: { _id: '507f1f77bcf86cd799439011', email: 'sender@example.test', role: 'admin' },
    params: { id: quotation._id },
    body: { email: 'client@example.test', subject: 'Quotation', body: 'Please see the details.' },
    files: [{ originalname: 'client-photo.png', mimetype: 'image/png', buffer: imageBuffer }]
  }, res, error => { throw error; });

  assert.equal(res.code, 200);
  assert.equal(archived.quotation, quotation._id);
  assert.equal(archived.status, 'accepted');
  assert.equal(archived.html, sent[2]);
  assert.deepEqual(archived.pdf, sent[3].attachments[0].content);
  assert.match(sent[2], /EPR Credit Calculation/);
  assert.match(sent[2], /Services Offered/);
  assert.match(sent[2], /Rate\/kg/);
  assert.match(sent[2], /Target \(MT\)/);
  assert.match(sent[2], /Total Amount \(INR\)/);
  assert.match(sent[2], /₹4\.70/);
  assert.doesNotMatch(sent[2], /Basic Amount|₹4,700\.00/);
  assert.match(sent[2], /10/);
  assert.match(sent[2], /₹47,000\.00/);
  assert.match(sent[2], /&lt;script&gt;Annual Return&lt;\/script&gt;/);
  assert.doesNotMatch(sent[2], /<script>/);
  const sentImage = sent[3].attachments.find(attachment => attachment.filename === 'client-photo.png');
  assert.ok(sentImage);
  assert.equal(sentImage.contentType, 'image/png');
  assert.equal(sentImage.content, imageBuffer);
});
