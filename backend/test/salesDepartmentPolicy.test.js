const test = require('node:test');
const assert = require('node:assert/strict');
const resolver = require('../src/services/departmentResolver');
const User = require('../src/models/User'), Team = require('../src/models/Team');
const models = require('../src/models/TeamsIntegration');
const { members, canReadDepartment } = require('../src/services/microsoftTeams/reports');
const { revalidate, involvesSales } = require('../src/services/microsoftTeams/salesDelivery');
const query = value => ({ select() { return this; }, lean: async () => value });
const sales = { _id: 'employee', name: 'Synthetic employee', role: 'sales', roles: ['sales'], team: 'Sales', isActive: true };
function roster(t, users = [sales], teams = []) {
  t.mock.method(User, 'find', () => query(users));
  t.mock.method(Team, 'find', () => query(teams));
}
test('normalizes labels and uses membership and leadership before User.team', () => {
  assert.equal(resolver.resolveDepartment(sales, []).label, 'sales');
  for (const field of ['members', 'manager', 'operationHead']) {
    const team = { name: '  SALES  ', [field]: field === 'members' ? [sales._id] : sales._id };
    assert.equal(resolver.salesEligibility({ ...sales, team: 'Operations' }, [team]).eligible, true);
  }
  assert.equal(resolver.salesEligibility(sales, [{ name: 'Team A', members: [sales._id] }]).eligible, false);
});
for (const [name, change] of [
  ['inactive', { isActive: false }], ['missing active status', { isActive: undefined }],
  ['no department', { team: 'No team assigned' }], ['other department', { team: 'Operations' }],
  ['missing Sales role', { role: 'manager', roles: [] }],
  ['Operations primary with Sales role', { role: 'operation', roles: ['operation', 'sales'] }],
  ['Admin also Sales', { role: 'sales', roles: ['sales', 'admin'] }],
  ['Super Admin also Sales', { role: 'superadmin', roles: ['sales', 'superadmin'] }]
]) test('excludes ' + name, () => assert.equal(resolver.salesEligibility({ ...sales, ...change }, []).eligible, false));
test('multiple roles require Sales and allow a non-Operations-primary employee', () => {
  assert.equal(resolver.salesEligibility({ ...sales, role: 'sales', roles: ['sales', 'manager'] }, []).eligible, true);
});
test('different memberships are ambiguous; duplicate normalized Sales labels are consistent', () => {
  assert.equal(resolver.salesEligibility(sales, [{ name: 'Sales', members: ['employee'] }, { name: 'Team A', manager: 'employee' }]).reason, 'Conflicting Team assignments');
  assert.equal(resolver.salesEligibility(sales, [{ name: 'Sales', members: ['employee'] }, { name: ' sales ', manager: 'employee' }]).eligible, true);
});
test('new employees, departures and department changes are dynamic with no cached allowlist', async t => {
  const users = [sales]; roster(t, users);
  assert.equal((await members({ key: 'sales' })).length, 1);
  users.push({ ...sales, _id: 'new-employee' }); assert.equal((await members({ key: 'sales' })).length, 2);
  users[0].team = 'Operations'; assert.deepEqual((await members({ key: 'sales' })).map(row => row._id), ['new-employee']);
  users[1].isActive = false; assert.equal((await members({ key: 'sales' })).length, 0);
  users[0].team = 'Sales';
});
test('management access is separate from employee selection', async t => {
  roster(t, [sales, { ...sales, _id: 'admin', role: 'admin' }]);
  assert.equal((await members({ key: 'sales' })).length, 1);
  assert.equal(await canReadDepartment({ _id: 'admin', role: 'admin' }, { key: 'sales' }), true);
  assert.equal(await canReadDepartment({ ...sales, _id: 'outsider' }, { key: 'sales' }), false);
});
test('queued reports fail closed after cohort change and reject legacy scopes', async t => {
  const users = [{ ...sales }]; roster(t, users);
  const current = await resolver.salesRoster();
  const scope = { membershipPolicy: 'sales-department-v2', departmentLabel: 'sales', cohort: current.fingerprint };
  t.mock.method(models.Report, 'findById', () => query({ scope, snapshot: { staff: [{ id: sales._id }] } }));
  const job = { department: 'sales', kind: 'report', reference: 'fixture', scope };
  assert.equal(await revalidate(job), true);
  users[0].isActive = false; assert.equal(await revalidate(job), false);
  assert.equal(await revalidate({ ...job, scope: { crmTeamIds: [] } }), false);
});
test('employee eligibility never overrides original notification audience or hidden status', async t => {
  roster(t); const current = await resolver.salesRoster();
  const notification = { createdBy: sales._id, status: 'Active', audience: [sales._id] };
  t.mock.method(require('../src/models/Notification'), 'findById', () => query(notification));
  const job = { department: 'sales', kind: 'event', reference: 'fixture', scope: { membershipPolicy: 'sales-department-v2', departmentLabel: 'sales', cohort: current.fingerprint } };
  assert.equal(await revalidate(job), true);
  notification.audience = []; assert.equal(await revalidate(job), false);
  notification.audience = [sales._id]; notification.hiddenBy = [sales._id]; assert.equal(await revalidate(job), false);
  assert.equal(involvesSales({ createdBy: 'operations', audience: [] }, [sales]), false);
});
test('disabled switches prevent all claims and network, including TEST mode', async t => {
  t.mock.method(models.Delivery, 'findOneAndUpdate', () => { throw Error('No DB claim'); });
  const fetch = () => { throw Error('No network'); };
  for (const env of [{}, { TEAMS_INTEGRATION_ENABLED: 'true', TEAMS_WEBHOOK_DELIVERY_ENABLED: 'false' }, { TEAMS_INTEGRATION_ENABLED: 'false', TEAMS_WEBHOOK_DELIVERY_ENABLED: 'true' }]) {
    assert.deepEqual(await require('../src/services/microsoftTeams/webhook').deliver({ enabled: true, testMode: true }, { env, fetch }), { disabled: true });
  }
});
test('department setting defaults to Sales; arbitrary department and legacy Team ID cannot widen it', () => {
  assert.equal(resolver.salesLabel({ TEAMS_SALES_CRM_TEAM_ID: 'legacy' }), 'Sales');
  assert.equal(resolver.salesLabel({ TEAMS_SALES_DEPARTMENT: 'sales' }), 'sales');
  assert.throws(() => resolver.salesLabel({ TEAMS_SALES_DEPARTMENT: 'Operations' }));
});

test('user-verified screenshot expectations are reproduced by explicit synthetic fields, not a production query', async t => {
  const names = ['Chandrabhan Singh', 'Suraj Shetty', 'Khushboo Bhavsar', 'Mihirdevsinh Zala', 'Gaurav Chandra', 'Kshitij Trimukhe'];
  const users = names.map((name, i) => ({ ...sales, _id: 'fixture-' + i, name }));
  users.push({ ...sales, _id: 'fixture-morvi', name: 'Morvi Gupta', team: 'No team assigned' });
  users.push({ ...sales, _id: 'fixture-ritul', name: 'Ritul Bhuva', role: 'operation', roles: ['sales', 'operation'], team: 'Team A' });
  roster(t, users, [{ _id: 'fixture-team-a', name: 'Team A', members: ['fixture-ritul'] }, { _id: 'fixture-team-b', name: 'Team B', members: [] }]);
  const result = await resolver.salesRoster();
  assert.deepEqual(result.included.map(user => user.name), names);
  assert.deepEqual(result.excluded.map(user => user.eligibility.reason), ['No confirmed department', 'Operations-primary']);
});
test('stale primary Team pointers fail closed and role aliases cannot bypass management exclusion', () => {
  assert.equal(resolver.salesEligibility({ ...sales, teamId: 'other' }, []).eligible, false);
  assert.equal(resolver.salesEligibility({ ...sales, teamId: 'other' }, [{ _id: 'other', name: 'Team A', members: [] }]).eligible, false);
  assert.equal(resolver.salesEligibility({ ...sales, role: 'sales', roles: ['sales', 'super-admin'] }, []).eligible, false);
});

test('daily aggregate and detail queries include only eligible IDs', async t => {
  roster(t, [sales, { ...sales, _id: 'excluded-ops', role: 'operation' }, { ...sales, _id: 'excluded-admin', role: 'admin' }]);
  for (const name of ['UserSession', 'AuditLog', 'Lead', 'TemporaryLead', 'Client', 'SupportTicket', 'Quotation', 'ProformaInvoice']) {
    t.mock.method(require('../src/models/' + name), 'find', filter => {
      const serialized = JSON.stringify(filter);
      assert.ok(serialized.includes('employee'));
      assert.ok(!serialized.includes('excluded-ops') && !serialized.includes('excluded-admin'));
      return { ...query([]), maxTimeMS() { return this; } };
    });
  }
  const report = await require('../src/services/microsoftTeams/reports').departmentSnapshot({ key: 'sales' }, '2026-12-09');
  assert.equal(report.metrics['Staff in department'], 1);
  assert.deepEqual(report.staff.map(row => row.id), ['employee']);
});
test('Sales event scan deduplicates notices and never queues restricted or unrelated events', async t => {
  roster(t);
  const notification = { _id: 'notice', tag: 'PO Approval', kind: 'po_special_approval', createdBy: sales._id, audience: [sales._id], status: 'Active', createdAt: new Date() };
  const chain = rows => ({ ...query(rows), sort() { return this; }, limit() { return this; } });
  t.mock.method(require('../src/models/Notification'), 'find', () => chain([notification, { ...notification, _id: 'restricted', audience: [] }, { ...notification, _id: 'other-department', audience: [], createdBy: 'ops', visibleToRoles: ['sales'] }]));
  t.mock.method(models.Cursor, 'findOneAndUpdate', () => query({ _id: 'cursor', afterTime: new Date() }));
  t.mock.method(models.Cursor, 'updateOne', async () => ({}));
  t.mock.method(require('../src/services/microsoftTeams/storage'), 'assertReady', async () => {});
  const jobs = new Map();
  t.mock.method(models.Delivery, 'create', async job => {
    if (jobs.has(job.dedupeKey)) throw Object.assign(new Error('duplicate'), { code: 11000 });
    jobs.set(job.dedupeKey, job); return job;
  });
  const department = { key: 'sales', name: 'Sales', reportTransport: 'flow', crmTeamIds: [], teamsTeamId: 'fixture', channelId: 'fixture' };
  const { events } = require('../src/services/microsoftTeams/automation');
  await events(department, true); await events(department, true);
  assert.equal(jobs.size, 1);
  const job = [...jobs.values()][0];
  assert.equal(job.reference, 'notice'); assert.equal(job.scope.membershipPolicy, 'sales-department-v2');
  assert.ok(!JSON.stringify(job.payload).includes('po_special_approval'));
});

test('new-lead notice reuses actual CRM lead access for every employee', async t => {
  const lead = { _id: 'lead', createdBy: sales._id };
  const Lead = require('../src/models/Lead');
  t.mock.method(require('../src/controllers/leadController'), 'leadAccessFilter', async user => ({ assignedStaff: user._id }));
  const inspected = [];
  t.mock.method(Lead, 'exists', async filter => { inspected.push(filter); return { _id: 'lead' }; });
  const { authorizedLead } = require('../src/services/microsoftTeams/salesLeadEvents');
  assert.equal(await authorizedLead(lead, [sales, { ...sales, _id: 'second' }]), true);
  assert.equal(inspected.length, 2);
  assert.deepEqual(inspected[1].$and[1], { assignedStaff: 'second' });
  Lead.exists.mock.restore(); t.mock.method(Lead, 'exists', async () => null);
  assert.equal(await authorizedLead(lead, [sales]), false);
  assert.equal(await authorizedLead({ ...lead, createdBy: 'operations' }, [sales]), false);
});
test('new-lead source queues no customer data and deduplicates without modifying leads', async t => {
  roster(t);
  t.mock.method(models.Cursor, 'findOneAndUpdate', () => query({ _id: 'new-lead-cursor', afterTime: new Date() }));
  t.mock.method(models.Cursor, 'updateOne', async () => ({}));
  const lead = { _id: 'new-lead', createdBy: sales._id, createdAt: new Date() };
  t.mock.method(require('../src/models/Lead'), 'find', () => ({ ...query([lead]), sort() { return this; }, limit() { return this; }, maxTimeMS() { return this; } }));
  t.mock.method(require('../src/controllers/leadController'), 'leadAccessFilter', async () => ({ createdBy: sales._id }));
  t.mock.method(require('../src/models/Lead'), 'exists', async () => ({ _id: lead._id }));
  t.mock.method(require('../src/services/microsoftTeams/storage'), 'assertReady', async () => {});
  const jobs = new Map(); t.mock.method(models.Delivery, 'create', async job => {
    if (jobs.has(job.dedupeKey)) throw Object.assign(new Error('duplicate'), { code: 11000 });
    jobs.set(job.dedupeKey, job); return job;
  });
  const department = { key: 'sales', name: 'Sales', crmTeamIds: [], reportTransport: 'flow' };
  const { scanNewLeads } = require('../src/services/microsoftTeams/salesLeadEvents');
  await scanNewLeads(department, true); await scanNewLeads(department, true);
  assert.equal(jobs.size, 1);
  assert.equal([...jobs.values()][0].scope.eventSource, 'lead-created');
  assert.ok([...jobs.values()][0].payload.actions[0].url.endsWith('/sales/lead-generation'));
});
test('Sales documents retain active management sharing separately from employee eligibility', async t => {
  roster(t); const current = await resolver.salesRoster();
  const scope = { membershipPolicy: 'sales-department-v2', departmentLabel: 'sales', cohort: current.fingerprint };
  const document = { scope, createdBy: sales._id };
  t.mock.method(models.Document, 'findById', () => query(document));
  const job = { department: 'sales', kind: 'document', reference: 'fixture', scope };
  assert.equal(await revalidate(job), true);
  document.createdBy = 'operations';
  const creator = { role: 'operation', isActive: true }; t.mock.method(User, 'findById', () => query(creator));
  assert.equal(await revalidate(job), false);
  creator.role = 'admin'; assert.equal(await revalidate(job), true);
  creator.isActive = false; assert.equal(await revalidate(job), false);
  assert.equal(await revalidate({ ...job, scope: {} }), false);
});

test('automatic scan can deliver a freshly queued report without waiting another minute', async t => {
  const start = new Date('2026-12-11T08:10:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: +start });
  const previous = process.env.TEAMS_INTEGRATION_ENABLED; process.env.TEAMS_INTEGRATION_ENABLED = 'true';
  t.after(() => { if (previous === undefined) delete process.env.TEAMS_INTEGRATION_ENABLED; else process.env.TEAMS_INTEGRATION_ENABLED = previous; });
  roster(t);
  const department = { key: 'sales', name: 'Sales', crmTeamIds: [], enabled: true, audienceReviewed: true, dailyReport: true, events: false, reportTransport: 'webhook' };
  const config = { enabled: true, testMode: false, approvals: false, reportTime: '13:40', departments: [department] };
  t.mock.method(models.Config, 'findById', () => query(config));
  t.mock.method(models.Document, 'find', () => ({ ...query([]), sort() { return this; }, limit() { return this; } }));
  t.mock.method(models.Report, 'findOne', () => query({ _id: 'report-fixture', scope: {}, date: '2026-12-10', snapshot: { name: 'Sales', metrics: {} } }));
  t.mock.method(require('../src/services/microsoftTeams/storage'), 'assertReady', async () => {});
  let queuedAt, delivered = false;
  t.mock.method(models.Delivery, 'create', async job => { t.mock.timers.tick(2000); queuedAt = new Date(); return job; });
  t.mock.method(models.Delivery, 'updateMany', async () => ({}));
  const webhook = require('../src/services/microsoftTeams/webhook');
  t.mock.method(webhook, 'reportTarget', () => ({ type: 'webhook', department: 'sales', binding: 'fixture' }));
  t.mock.method(webhook, 'deliver', async (_, options = {}) => {
    assert.ok(queuedAt);
    assert.ok(+(options.now || new Date()) >= +queuedAt, 'delivery cutoff must include the newly queued report');
    delivered = true; return { state: 'accepted' };
  });
  const result = await require('../src/services/microsoftTeams/automation').scan(start);
  assert.deepEqual(result.failures, []); assert.equal(delivered, true);
});
