const test = require('node:test');
const assert = require('node:assert/strict');
const { sendMail, isSundayInIndia } = require('../src/utils/mailer');
test('Sunday uses India day boundaries rather than server timezone', () => {
  assert.equal(isSundayInIndia(new Date('2026-12-05T18:29:59Z')), false);
  assert.equal(isSundayInIndia(new Date('2026-12-05T18:30:00Z')), true);
  assert.equal(isSundayInIndia(new Date('2026-12-06T18:29:59Z')), true);
  assert.equal(isSundayInIndia(new Date('2026-12-06T18:30:00Z')), false);
});
test('Sunday blocks every email type before either provider can be called', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-06T06:00:00Z').getTime() });
  t.mock.method(global, 'fetch', () => { throw new Error('No mail provider call is allowed'); });
  for (const subject of ['Login OTP', 'Client reminder', 'Approval', 'Quotation']) {
    const result = await sendMail('test@example.test', subject, '<p>Test</p>', { branded: false });
    assert.equal(result.skipped, true);
    assert.equal(result.reason, 'SUNDAY_EMAIL_BLOCKED');
    assert.deepEqual(result.summary.accepted, []);
  }
  assert.equal(global.fetch.mock.callCount(), 0);
});
