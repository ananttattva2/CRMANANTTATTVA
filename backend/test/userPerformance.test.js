const test = require('node:test');
const assert = require('node:assert/strict');
const { performancePeriod, operationRows, salesRows, userResolver } = require('../src/services/userPerformance');

const hour = 3600000;
const start = Date.parse('2026-12-01T00:00:00+05:30');
const date = hours => new Date(start + hours * hour).toISOString();
const resolve = userResolver([{ _id: 'alex', name: 'Alex' }, { _id: 'sam', name: 'Sam' }]);

test('performance dates start at midnight in India and stop at the report time', () => {
  assert.deepEqual(performancePeriod('2026-12-01', '2026-12-05', start + 72 * hour), {
    start, end: start + 72 * hour
  });
  assert.throws(() => performancePeriod('2026-02-30', '2026-03-05'), { statusCode: 400 });
});

test('Operations uses real reassignment time, inclusive 48 and 72-hour boundaries, and the completion actor on shared work', () => {
  const base = { type: 'todo', createdAt: date(0), assignees: [{ id: 'alex' }, { id: 'sam' }] };
  const tasks = [48, 72, 73].map((hours, index) => ({
    ...base, _id: index + 1, assignedAt: date(2), completedAt: date(hours + 2), status: 'completed', completedByUser: 'sam'
  }));
  tasks.push({ ...base, _id: 'open', status: 'open' });
  tasks.push({ ...base, _id: 'legacy', status: 'completed' });
  const rows = operationRows(tasks, resolve, { start, end: start + 96 * hour });
  assert.deepEqual(rows.map(row => [row.id, row.userId, row.stage]), [
    ['1', 'sam', 'onTime'], ['2', 'sam', 'late'], ['3', 'sam', 'veryLate'],
    ['open', 'alex', 'overdue'], ['open', 'sam', 'overdue']
  ]);
});

test('Sales separates lead generation, quotation authorship, wins, and previous-owner inactivity events', () => {
  const lead = { _id: 'lead', company: 'Example', leadCode: 'AT-1', createdBy: 'sam', createdAt: date(0) };
  const rows = salesRows({
    leads: [lead],
    quotes: [
      { _id: 'q1', leadRef: 'lead', createdBy: 'sam', createdAt: date(1) },
      { _id: 'q2', leadCode: 'AT-1', createdBy: 'sam', createdAt: date(2) }
    ],
    created: [{ lead: 'lead', actor: 'alex' }],
    approvals: [{ payload: { leadId: 'lead' }, actionAt: date(3) }],
    releases: [{ _id: 'event', lead: 'lead', createdAt: date(4), metadata: { previousOwner: { id: 'sam' }, lastActivityAt: date(-716) } }],
    releaseLeads: [lead]
  }, resolve, { start, end: start + 96 * hour });
  assert.equal(rows.funnel.length, 1);
  assert.equal(rows.funnel[0].userId, 'alex');
  assert.equal(rows.funnel[0].quotationCount, 2);
  assert.equal(rows.funnel[0].closedAt, date(3));
  assert.deepEqual(rows.quotations.map(row => row.userId), ['sam', 'sam']);
  assert.equal(rows.unassigned[0].userId, 'sam');
  assert.equal(rows.unassigned[0].lastActivityAt, date(-716));
});


test('unsent quotations require an accepted email for the current revision before report end', () => {
  const { markQuotationDelivery } = require('../src/services/userPerformance');
  const quotes = [
    {_id:'old',revisionHistory:[{at:date(5)}]}, {_id:'current',revisionHistory:[{at:date(5)}]},
    {_id:'failed'}, {_id:'legacy',emailHistory:[{sentAt:date(3)}]}, {_id:'later'},
    {_id:'legacy-revised',revisionHistory:[{at:date(5)}],emailHistory:[{sentAt:date(3)}]}
  ];
  markQuotationDelivery(quotes,[{quotation:'old',revision:1},{quotation:'current',revision:2}],start+10*hour);
  assert.deepEqual(quotes.map(q=>q.sentToClient),[false,true,false,true,false,false]);
});

test('inactive staff do not appear in performance users, filters or metric records', async t => {
 const User=require('../src/models/User'),Lead=require('../src/models/Lead'),Calendar=require('../src/models/CalendarItem'),Quotation=require('../src/models/Quotation'),Activity=require('../src/models/LeadActivity'),Approval=require('../src/models/PendingApproval');
 const query=value=>({select(){return this;},populate(){return this;},sort(){return this;},lean:async()=>value});
 const users=[{_id:'alex',name:'Active',isActive:true},{_id:'sam',name:'Inactive',isActive:false},{_id:'legacy',name:'Legacy active'}];
 t.mock.method(User,'find',()=>query(users));t.mock.method(Lead,'find',()=>query([]));t.mock.method(Quotation,'find',()=>query([]));t.mock.method(Activity,'find',()=>query([]));t.mock.method(Approval,'find',()=>query([]));
 t.mock.method(Calendar,'find',()=>query(users.map(user=>({_id:user._id,createdAt:date(0),assignedAt:date(0),type:'todo',status:'open',assignees:[{id:user._id}]}))));
 const {loadUserPerformance}=require('../src/services/userPerformance');
 const result=await loadUserPerformance({_id:'admin',role:'admin'},'2026-12-01','2026-12-04');
 assert.deepEqual(result.users.map(user=>user.id),['alex','legacy']);assert.deepEqual(result.operations.map(row=>row.userId),['alex','legacy']);
});
