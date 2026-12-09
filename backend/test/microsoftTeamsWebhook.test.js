const test = require('node:test'), assert = require('node:assert/strict');
const webhook = require('../src/services/microsoftTeams/webhook');
const models = require('../src/models/TeamsIntegration');
const policy = require('../src/services/microsoftTeams/policy');
// Synthetic fixture only; never copy or invoke a real signed webhook in tests.
const URL = 'https://fixture.c7.environment.api.powerplatform.com/powerautomate/automations/direct/cu/17/workflows/11111111111111111111111111111111/triggers/manual/paths/invoke?api-version=1&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=' + 'x'.repeat(43);
const env = { TEAMS_INTEGRATION_ENABLED: 'true', TEAMS_WEBHOOK_DELIVERY_ENABLED: 'true', TEAMS_SALES_WEBHOOK_URL: URL, TEAMS_SALES_CRM_TEAM_ID: '507f1f77bcf86cd799439011' };
const query = value => ({ select() { return this; }, lean: async () => value });
const scope = { membershipPolicy: 'sales-members-only', consolidated: false, crmTeamIds: ['507f1f77bcf86cd799439011'] };
const department = { key: 'sales', name: 'Sales', ...scope, reportTransport: 'webhook', enabled: true, dailyReport: true, audienceReviewed: true };
const config = { enabled: true, testMode: true, departments: [department] };
function fixture(t, custom = {}) {
  t.mock.method(require('../src/services/microsoftTeams/storage'), 'assertReady', async () => {});
  const job = { _id: '507f1f77bcf86cd799439012', kind: 'report', department: 'sales', scope, test: true, state: 'pending', attempts: 0,
    target: webhook.reportTarget(department, env), payload: { type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', text: '[TEST] Synthetic report' }] }, ...custom };
  t.mock.method(models.Config, 'findById', () => query(config));
  t.mock.method(models.Delivery, 'findOneAndUpdate', (filter, update) => {
    assert.equal(filter['target.type'], 'webhook'); assert.equal(filter.kind, 'report'); assert.equal(filter.department, 'sales');
    if (job.state !== 'pending') return query(null);
    Object.assign(job, update.$set); job.attempts++; return query({ ...job });
  });
  t.mock.method(models.Delivery, 'updateOne', async (filter, update) => { if (job.state === filter.state && job.claimId === filter.claimId) Object.assign(job, update.$set); });
  return job;
}
test('signed endpoints allow only the approved Microsoft host/path/query; errors never echo secrets', () => {
  assert.equal(webhook.settings(env).endpoint, URL);
  assert.equal(webhook.settings(env).binding.length, 64);
  for (const value of [undefined, 'http://127.0.0.1', URL.replace('fixture.c7.environment.api.powerplatform.com', 'evil.test'), URL.replace('https:', 'http:'), URL+'#fragment', URL+'&sig=duplicate', URL+'&extra=bad', URL.replace('/manual/paths/invoke', '/other'), URL.replace('https://', 'https://user:password@'), URL.replace('sig=', 'sig=bad!')]) {
    assert.throws(() => webhook.settings({ TEAMS_SALES_WEBHOOK_URL: value }), error => error.code === 'SALES_WEBHOOK_NOT_CONFIGURED' && !error.message.includes('sig='));
  }
  assert.deepEqual(webhook.status({}), { salesConfigured: false, salesTeamIdConfigured: false, deliveryEnabled: false });
  assert.ok(!JSON.stringify(webhook.status(env)).includes('sig'));
  assert.ok(!JSON.stringify(webhook.reportTarget(department, env)).includes(URL));
});
test('Sales webhook configuration preserves explicit CRM audience and does not authorize other departments', t => {
  const previous = process.env.TEAMS_SALES_WEBHOOK_URL, oldTeam = process.env.TEAMS_SALES_CRM_TEAM_ID; process.env.TEAMS_SALES_WEBHOOK_URL = URL; process.env.TEAMS_SALES_CRM_TEAM_ID = env.TEAMS_SALES_CRM_TEAM_ID;
  t.after(() => { previous === undefined ? delete process.env.TEAMS_SALES_WEBHOOK_URL : process.env.TEAMS_SALES_WEBHOOK_URL = previous; oldTeam === undefined ? delete process.env.TEAMS_SALES_CRM_TEAM_ID : process.env.TEAMS_SALES_CRM_TEAM_ID = oldTeam; });
  assert.equal(policy.normalizeConfig({ departments: [department] }).departments[0].reportTransport, 'webhook');
  for (const change of [{ key: 'it' }, { consolidated: true }, { crmTeamIds: [] }, { audienceReviewed: false }, { events: true }]) assert.throws(() => policy.normalizeConfig({ departments: [{ ...department, ...change }] }));
  assert.deepEqual(webhook.reportTarget({ ...department, reportTransport: 'flow', teamsTeamId: 'a', channelId: 'b' }), { type: 'channel', teamId: 'a', channelId: 'b' });
});
test('webhook payload uses the Teams attachment envelope and rejects interactive approvals or oversize cards', () => {
  const card = { type: 'AdaptiveCard', body: [] }, body = JSON.parse(webhook.payload(card));
  assert.equal(body.type, 'message'); assert.equal(body.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
  assert.deepEqual(body.attachments[0].content, card);
  for (const type of ['Action.Submit', 'Action.Execute', 'Input.Text']) assert.throws(() => webhook.payload({ ...card, actions: [{ type }] }), /INVALID_WEBHOOK_CARD/);
  assert.throws(() => webhook.payload({ ...card, body: [{ text: 'a'.repeat(25000) }] }), /TOO_LARGE/);
});
test('each OFF gate prevents DB claims and network, including TEST mode without explicit send activation', async t => {
  t.mock.method(models.Delivery, 'findOneAndUpdate', () => { throw Error('No DB claim'); });
  const fetch = () => { throw Error('No network'); };
  for (const change of [{ TEAMS_INTEGRATION_ENABLED: 'false' }, { TEAMS_WEBHOOK_DELIVERY_ENABLED: 'false' }]) assert.deepEqual(await webhook.deliver(config, { env: { ...env, ...change }, fetch }), { disabled: true });
  assert.deepEqual(await webhook.deliver({ ...config, enabled: false }, { env, fetch }), { disabled: true });
});
test('202 means workflow accepted, not Teams delivered; signed URL never enters durable receipt', async t => {
  const job = fixture(t); let calls = 0;
  const result = await webhook.deliver(config, { env, fetch: async (url, request) => {
    calls++; assert.equal(url, URL); assert.equal(job.state, 'claimed'); assert.equal(request.redirect, 'error'); assert.ok(request.signal);
    assert.equal(request.headers['X-CRM-Delivery-ID'], job._id); assert.equal(JSON.parse(request.body).attachments.length, 1);
    return { status: 202, body: { cancel: async () => {} } };
  } });
  assert.equal(result.state, 'accepted'); assert.equal(job.outcomeCode, 'WEBHOOK_ACCEPTED_NOT_DELIVERY_CONFIRMED');
  assert.equal(job.messageId, undefined); assert.equal(job.postedAt, undefined); assert.ok(job.acceptedAt instanceof Date); assert.ok(!JSON.stringify(job).includes(URL));
  assert.deepEqual(await webhook.deliver(config, { env, fetch: () => { calls++; } }), { idle: true }); assert.equal(calls, 1);
});
test('routing, role scope, target rotation and TEST/LIVE changes reject an already queued report before send', async t => {
  const job = fixture(t); const original = { ...job };
  const fetch = () => { throw Error('No network'); };
  for (const patch of [{ target: { ...job.target, binding: 'rotated' } }, { test: false }, { scope: { ...scope, consolidated: true } }, { kind: 'approval' }, { department: 'it' }]) {
    Object.assign(job, original, patch, { state: 'pending' }); assert.equal((await webhook.deliver(config, { env, fetch })).state, 'cancelled');
  }
});
test('revoked saved integration and malformed card are rejected before POST', async t => {
  const job = fixture(t);
  t.mock.method(models.Config, 'findById', () => query({ ...config, enabled: false }));
  assert.equal((await webhook.deliver(config, { env, fetch: () => { throw Error('No POST'); } })).state, 'cancelled');
  job.state = 'pending'; job.payload = { type: 'wrong' };
  t.mock.method(models.Config, 'findById', () => query(config));
  assert.equal((await webhook.deliver(config, { env, fetch: () => { throw Error('No POST'); } })).state, 'failed');
});
test('timeout/network uncertainty is durable and never blindly resent', async t => {
  const job = fixture(t); let count = 0;
  const fetch = async () => { count++; throw Error('Sensitive signed URL must never be logged'); };
  assert.equal((await webhook.deliver(config, { env, fetch })).state, 'unknown');
  assert.deepEqual(await webhook.deliver(config, { env, fetch }), { idle: true }); assert.equal(count, 1); assert.equal(job.attempts, 1);
});
test('HTTP failures have conservative outcomes, no redirects, no automatic POST retry', async t => {
  const job = fixture(t);
  for (const status of [401, 403, 404, 410, 429, 500, 302]) {
    job.state = 'pending';
    const result = await webhook.deliver(config, { env, fetch: async () => ({ status }) });
    assert.equal(result.state, 'unknown');
  }
});
test('two simultaneous senders claim one report and perform one POST', async t => {
  fixture(t); let calls = 0;
  const fetch = async () => { calls++; return { status: 202 }; };
  const results = await Promise.all([webhook.deliver(config, { env, fetch }), webhook.deliver(config, { env, fetch })]);
  assert.equal(calls, 1); assert.equal(results.filter(row => row.state === 'accepted').length, 1);
});
test('accepted workflow followed by receipt failure leaves uncertainty without repost', async t => {
  const job = fixture(t); let calls = 0;
  t.mock.method(models.Delivery, 'updateOne', async () => { throw Error('DB receipt unavailable'); });
  const fetch = async () => { calls++; return { status: 202 }; };
  assert.equal((await webhook.deliver(config, { env, fetch })).state, 'unknown'); assert.equal(job.state, 'claimed');
  assert.deepEqual(await webhook.deliver(config, { env, fetch }), { idle: true }); assert.equal(calls, 1);
});
test('existing authenticated Flow cannot claim webhook reports', async t => {
  t.mock.method(require('../src/services/microsoftTeams/storage'), 'assertReady', async () => {});
  t.mock.method(models.WorkerRun, 'create', async () => ({}));
  t.mock.method(models.Delivery, 'findOneAndUpdate', filter => { assert.deepEqual(filter['target.type'], { $ne: 'webhook' }); return query(null); });
  assert.equal(await require('../src/services/microsoftTeams/queue').claim('notification', 'fixture-run-001'), null);
});
test('actual daily report queue uses the protected target without leaking the signed URL', async t => {
  const prior = process.env.TEAMS_SALES_WEBHOOK_URL, oldTeam = process.env.TEAMS_SALES_CRM_TEAM_ID; process.env.TEAMS_SALES_WEBHOOK_URL = URL; process.env.TEAMS_SALES_CRM_TEAM_ID = env.TEAMS_SALES_CRM_TEAM_ID;
  t.after(() => { prior === undefined ? delete process.env.TEAMS_SALES_WEBHOOK_URL : process.env.TEAMS_SALES_WEBHOOK_URL = prior; oldTeam === undefined ? delete process.env.TEAMS_SALES_CRM_TEAM_ID : process.env.TEAMS_SALES_CRM_TEAM_ID = oldTeam; });
  t.mock.method(require('../src/services/microsoftTeams/storage'), 'assertReady', async () => {});
  t.mock.method(models.Report, 'findOne', () => query({ _id: '507f1f77bcf86cd799439014', scope, date: '2026-12-09', snapshot: { name: 'Fixture Sales', metrics: { Leads: 2 } } }));
  let queued;
  t.mock.method(models.Delivery, 'create', async value => { queued = value; return value; });
  await require('../src/services/microsoftTeams/automation').daily(department, '2026-12-09', true);
  assert.equal(queued.target.type, 'webhook'); assert.equal(queued.kind, 'report'); assert.equal(queued.department, 'sales');
  assert.ok(queued.payload.body[0].text.startsWith('[TEST]')); assert.ok(!JSON.stringify(queued).includes(URL));
});
test('missing protected configuration fails before claiming a job, and input URL fields are discarded', async t => {
  t.mock.method(models.Delivery, 'findOneAndUpdate', () => { throw Error('No claim'); });
  await assert.rejects(webhook.deliver(config, { env: { ...env, TEAMS_SALES_WEBHOOK_URL: undefined } }), /SALES_WEBHOOK_NOT_CONFIGURED/);
  const normalized = policy.normalizeConfig({ departments: [{ ...department, enabled: false, webhookUrl: URL }], webhookUrl: URL });
  assert.ok(!JSON.stringify(normalized).includes(URL));
});
test('offline webhook preview produces the exact envelope without any network or secret loading', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'teams-webhook-preview-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  t.mock.method(global, 'fetch', () => { throw Error('No network'); });
  const output = path.join(dir, 'preview.json'), main = require('../src/scripts/previewTeamsAutomation').main;
  await main(['--scenario', 'webhook', '--output', output]);
  const body = JSON.parse(await fs.readFile(output, 'utf8'));
  assert.equal(body.noDelivery, true); assert.equal(body.webhookPayload.type, 'message');
  assert.ok(body.webhookPayload.attachments[0].content.body[0].text.startsWith('[TEST]')); assert.ok(!JSON.stringify(body).includes('sig='));
  await assert.rejects(main(['--scenario', 'webhook', '--output', output]), /EEXIST/); assert.equal(global.fetch.mock.callCount(), 0);
});
test('Sales report includes only active direct Sales members whose primary Team matches, excluding Operations and automatic leadership', async t => {
  const Team = require('../src/models/Team'), User = require('../src/models/User');
  t.mock.method(Team, 'find', () => query([{ members: ['sales-user', 'ops-user', 'inactive-user'], manager: 'manager', operationHead: 'ops-head' }]));
  const users = [{ _id: 'sales-user', teamId: scope.crmTeamIds[0], isActive: true },
    { _id: 'ops-user', teamId: 'ops-team', isActive: true }, { _id: 'inactive-user', teamId: scope.crmTeamIds[0], isActive: false },
    { _id: 'manager', teamId: scope.crmTeamIds[0], isActive: true }];
  t.mock.method(User, 'find', filter => {
    assert.deepEqual(filter._id.$in, ['sales-user','ops-user','inactive-user']);
    assert.deepEqual(filter.teamId.$in, scope.crmTeamIds);
    return query(users.filter(user => filter._id.$in.includes(user._id) && filter.teamId.$in.includes(user.teamId) && user.isActive !== false));
  });
  const result = await require('../src/services/microsoftTeams/reports').members({ ...department, membershipPolicy: 'sales-members-only' });
  assert.deepEqual(result.map(user => user._id), ['sales-user']);
});
test('pinned Sales Team ID rejects unverified, multiple or other department mappings', () => {
  for (const [row, settings] of [[department, {}], [{ ...department, crmTeamIds: ['507f1f77bcf86cd799439099'] }, env],
    [{ ...department, crmTeamIds: [...department.crmTeamIds, '507f1f77bcf86cd799439099'] }, env]]) {
    assert.throws(() => webhook.validateDepartment(row, settings), /SALES_TEAM_MAPPING_NOT_VERIFIED/);
  }
  webhook.validateDepartment(department, env);
});
