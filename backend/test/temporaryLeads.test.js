const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = (file) => fs.readFileSync(path.resolve(__dirname, file), 'utf8');

test('temporary leads persist with atomic ATPL-TEMP identifiers', () => {
  const controller = read('../src/controllers/temporaryLeadController.js');
  const model = read('../src/models/TemporaryLead.js');
  assert.match(controller, /findOneAndUpdate/);
  assert.match(controller, /ATPL-TEMP-/);
  assert.match(model, /tempLeadCode:[\s\S]*unique: true/);
  assert.match(model, /enum: \['DRAFT', 'CONVERTED'\]/);
});

test('temporary lead APIs support list, create, filters and conversion', () => {
  const routes = read('../src/routes/leads.js');
  const controller = read('../src/controllers/temporaryLeadController.js');
  assert.match(routes, /router\.get\('\/temporary'/);
  assert.match(routes, /router\.post\('\/temporary'/);
  assert.match(routes, /router\.post\('\/temporary\/:id\/convert'/);
  assert.match(controller, /req\.query\.search/);
  assert.match(controller, /req\.query\.status/);
  assert.match(controller, /createLeadRecordInternal/);
  assert.match(controller, /DUPLICATE_LEAD_COMPANY/);
  assert.match(routes, /temporary\/:id\/follow-up/);
  assert.match(routes, /temporary\/:id\/follow-up\/close/);
  assert.match(controller, /CalendarItem\.create/);
  assert.match(controller, /exports\.closeFollowUp/);
  assert.match(controller, /Closing remarks are required/);
  assert.match(controller, /status = 'completed'/);
});

test('lead directory exposes the complete temporary lead workspace', () => {
  const page = read('../../frontend/src/pages/LeadGeneration.jsx');
  const app = read('../../frontend/src/App.jsx');
  assert.match(page, /Cold Leads/);
  assert.match(page, /Submit Cold Lead/);
  assert.match(page, /Convert to Lead/);
  assert.match(page, /Ready to Convert/);
  assert.match(page, /10 per page/);
  assert.match(page, /Back to Leads/);
  assert.match(app, /sales\/lead-generation\/temporary/);
  assert.doesNotMatch(page, /fixed inset-0 z-\[140\]/);
  assert.match(page, /Temporary lead details/);
  assert.match(page, /Save Follow-up/);
  assert.match(page, /View table/);
  assert.doesNotMatch(page, /bg-slate-950 px-3 text-xs font-black text-white/);
});

test('Calendar supports temporary client selection, follow-up creation and clean modal switching', () => {
  const calendar = read('../../frontend/src/pages/CalendarTodo.jsx');
  const controller = read('../src/controllers/calendarItemController.js');
  assert.match(calendar, /temporaryLeads/);
  assert.match(calendar, /Temp Follow-Up/);
  assert.match(calendar, /setBucketPopup\(null\)/);
  assert.match(calendar, /temporaryLeadId/);
  assert.match(controller, /TemporaryLead\.findOne\(combineFilters/);
  assert.match(controller, /linkedTemporaryLeadScopeFilter\(user\)/);
  assert.match(controller, /temporaryLead\.followUpHistory/);
  assert.match(controller, /scheduleLinkedLeadFollowUp[\s\S]*ATPL-TEMP-/);
});

test('temporary lead follow-ups use the full upcoming and previous tracker workflow', () => {
  const page = read('../../frontend/src/pages/LeadGeneration.jsx');
  const temporaryController = read('../src/controllers/temporaryLeadController.js');
  const calendarController = read('../src/controllers/calendarItemController.js');
  assert.match(page, /TemporaryLeadFollowUpTracker/);
  assert.match(page, /Upcoming Follow-Ups/);
  assert.match(page, /Previous Follow-Ups/);
  assert.match(page, /Add Follow-Up/);
  assert.match(page, /No upcoming follow-ups\./);
  assert.match(page, /No previous follow-ups\./);
  assert.match(page, /Close Temporary Lead Follow-Up/);
  assert.match(page, /temporaryLeadFollowUpClose/);
  assert.match(temporaryController, /String\(entry\.status[\s\S]*=== 'open'[\s\S]*status: 'updated'/);
  assert.match(calendarController, /String\(entry\.status[\s\S]*=== 'open'[\s\S]*status: 'updated'/);
});

test('Hot and Cold lead scopes use the current user and include assigned editors', async t => {
  const Team = require('../src/models/Team');
  const { leadAccessFilter } = require('../src/controllers/leadController');
  const { temporaryLeadAccessFilter } = require('../src/controllers/temporaryLeadController');
  t.mock.method(Team, 'find', () => assert.fail('Lead directories should use individual visibility'));
  const user = { _id: '507f1f77bcf86cd799439011', role: 'manager' };
  const hot = await leadAccessFilter(user);
  const cold = await temporaryLeadAccessFilter(user);
  for (const conditions of [hot.$or, cold.$or[0].$or]) {
    assert.deepEqual(conditions.find(item => item.createdBy), { createdBy: { $in: [user._id] } });
    assert.deepEqual(conditions.find(item => item.secondaryCreatedBy), { secondaryCreatedBy: { $in: [user._id] } });
  }
  for (const role of ['admin', 'superadmin']) {
    assert.deepEqual(await leadAccessFilter({ ...user, role }), {});
    assert.deepEqual(await temporaryLeadAccessFilter({ ...user, role }), {});
  }
});

test('Cold Lead editor can be assigned and removed independently of ownership', async t => {
  const TemporaryLead = require('../src/models/TemporaryLead');
  const User = require('../src/models/User');
  const { reassign } = require('../src/controllers/temporaryLeadController');
  const row = { createdBy: '507f1f77bcf86cd799439011', status: 'DRAFT', async save() {}, async populate() {} };
  const editor = '507f1f77bcf86cd799439012';
  t.mock.method(TemporaryLead, 'findById', async () => row);
  t.mock.method(User, 'findOne', () => ({ select: async () => ({ _id: editor }) }));
  const response = { json: result => assert.equal(result.ok, true) };
  for (const userId of [editor, '']) {
    await reassign({ params: { id: '507f1f77bcf86cd799439013' }, body: { userId, mode: 'editor' } }, response);
    assert.equal(row.secondaryCreatedBy, userId || null);
    assert.equal(row.createdBy, '507f1f77bcf86cd799439011');
  }
});
