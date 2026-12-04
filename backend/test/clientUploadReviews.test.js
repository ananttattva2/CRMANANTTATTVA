const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareReview, idOf, recordDownload, submitReview, registerUpload } = require('../src/services/clientUploadReviews');
const Review = require('../src/models/ClientUploadReview');
const Upload = require('../src/models/ClientPortalUpload');
const notifications = require('../src/services/clientUploadReviewNotifications');
const user = { _id: 'staff', name: 'Reviewer', email: 'reviewer@example.test' };
const upload = (id, at) => ({ _id: id, lead: 'lead1', kind: 'excel', applicantType: 'Producer', serviceKey: 'ar-2025-po1', dataType: 'purchase', createdAt: new Date(at), name: `${id}.xlsx`, uploadedBy: 'client@example.test' });
const scalar = value => value instanceof Date ? value.getTime() : value;
function match(row, filter) {
 return Object.entries(filter).every(([key, value]) => {
   if (key === '$or') return value.some(part => match(row, part));
   const actual = row?.[key];
   if (value && typeof value === 'object' && !(value instanceof Date)) {
     if ('$lt' in value) return scalar(actual) < scalar(value.$lt);
     if ('$ne' in value) return actual !== value.$ne;
   }
   return value == null ? actual == null : scalar(actual) === scalar(value);
 });
}
function memory(t) {
 const documents = new Map(), uploads = [];
 const clone = value => structuredClone(value);
 const write = (filter, update, options = {}) => {
   let row = [...documents.values()].find(row => match(row, filter));
   if (!row && options.upsert) { row = { _id: filter._id, ...clone(update.$setOnInsert) }; documents.set(row._id,row); return { modifiedCount: 0, upsertedCount: 1 }; }
   if (!row) return null;
   Object.assign(row,clone(update.$set || {}));
   for (const [key, value] of Object.entries(update.$inc || {})) row[key] = (row[key] || 0) + value;
   for (const [key, value] of Object.entries(update.$push || {})) (row[key] ||= []).push(clone(value));
   return clone(row);
 };
 t.mock.method(Review,'updateOne',async (filter, update, options) => write(filter,update,options));
 t.mock.method(Review,'findById',id => ({ lean: async () => clone(documents.get(id)) }));
 t.mock.method(Review,'findOneAndUpdate',(filter, update, options) => ({ lean: async () => write(filter,update,options) }));
 t.mock.method(Upload,'findOne',filter => ({ sort: () => ({ lean: async () => clone(uploads.filter(row => row.lead === filter.lead && row.serviceKey === filter.serviceKey && row.dataType === filter.dataType).sort((a,b) => b.createdAt-a.createdAt)[0]) }) }));
 t.mock.method(notifications,'deliverRound',async () => {});
 return { documents, uploads };
}
test('review scope separates purchase/sales, applicant, service, PO and year', () => {
 const row = upload('one','2026-12-01');
 for (const variation of [{dataType:'sales'},{serviceKey:'ar-2026-po1'},{serviceKey:'ar-2025-po2'},{applicantType:'Importer'},{lead:'other'}]) assert.notEqual(idOf(row),idOf({...row,...variation}));
});
test('three old points plus three new points retain all six, resolved points and remarks', () => {
 const original = prepareReview({latestUpload:'one',tasks:[]},{status:'partial',remarks:'Please correct these points',tasks:['Wrong material','Only 30% data','Invoice number missing'].map(text=>({text}))},user);
 const second = prepareReview({latestUpload:'two',tasks:original.tasks},{status:'partial',remarks:'Two corrected; four pending',tasks:[...original.tasks.map((task,index)=>({id:task.id,done:index!==1})),...['New point A','New point B','New point C'].map(text=>({text}))]},user);
 assert.equal(second.tasks.length,6); assert.equal(second.tasks.filter(task=>task.done).length,2); assert.equal(second.tasks.filter(task=>!task.done).length,4);
 assert.equal(original.round.tasks.filter(task=>task.done).length,0);
 const html = notifications.renderReviewEmail({company:'Company <unsafe>',row:{name:'revised.xlsx'},round:second.round});
 for (const task of second.tasks) assert.ok(html.includes(task.text));
 assert.match(html,/Completed \(2\)/);assert.match(html,/Pending \(4\)/);assert.match(html,/Two corrected; four pending/);assert.match(html,/Company &lt;unsafe&gt;/);
});
test('invalid status, missing remarks, unknown task ids and empty Partial cannot be submitted', () => {
 for (const body of [{status:'bad',remarks:'a'},{status:'complete',remarks:''},{status:'partial',remarks:'a',tasks:[]},{status:'partial',remarks:'a',tasks:[{id:'foreign',done:true}]}]) assert.throws(()=>prepareReview({tasks:[]},body,user));
});
test('download starts 7 calendar days once, revised uploads preserve tasks, and completion stops reminders', async t => {
 const state = memory(t), first = upload('one','2026-12-04T05:00:00Z');state.uploads.push(first);
 await registerUpload(first);
 let review = await recordDownload(first,user,new Date('2026-12-04T06:00:00Z'));
 assert.equal(new Date(review.reminderAt).toISOString(),'2026-12-11T06:00:00.000Z');
 const firstRevision = review.revision;
 review = await recordDownload(first,user,new Date('2026-12-07T06:00:00Z'));
 assert.equal(review.revision,firstRevision);assert.equal(new Date(review.reminderAt).toISOString(),'2026-12-11T06:00:00.000Z');
 review = await submitReview(first,{revision:review.revision,status:'partial',remarks:'Please correct',tasks:[{text:'Material wrong'},{text:'Missing invoice'}]},user);
 assert.equal(review.status,'partial');assert.equal(new Date(review.reminderAt).toISOString(),'2026-12-11T06:00:00.000Z');
 const second = upload('two','2026-12-08T05:00:00Z');state.uploads.push(second);await registerUpload(second);
 review = await recordDownload(second,user,new Date('2026-12-08T06:00:00Z'));
 assert.equal(review.tasks.length,2);assert.equal(review.rounds.length,1);assert.equal(review.status,'in_review');
 await assert.rejects(()=>submitReview(first,{revision:review.revision,status:'complete',remarks:'Done'},user),/newer Excel/);
 await assert.rejects(()=>submitReview(second,{revision:review.revision-1,status:'complete',remarks:'Done'},user),/changed/);
 review = await submitReview(second,{revision:review.revision,status:'complete',remarks:'All verified',tasks:review.tasks.map(task=>({id:task.id,done:true}))},user);
 assert.equal(review.status,'complete');assert.equal(review.reminderAt,null);assert.equal(review.rounds.length,2);assert.ok(review.tasks.every(task=>task.done));
 assert.deepEqual(review.history.map(event=>event.type),['uploaded','downloaded','review_sent','resubmitted','downloaded','completed']);
 const next = await recordDownload(second,user,new Date('2026-12-09'));assert.equal(next.status,'complete');assert.equal(next.reminderAt,null);
});
test('newly uploaded data after completion reopens review without discarding the old rounds', async t => {
 const state = memory(t), first = upload('one','2026-12-01');state.uploads.push(first);await registerUpload(first);
 await submitReview(first,{revision:0,status:'complete',remarks:'Complete'},user);
 const second=upload('two','2026-12-02');state.uploads.push(second);const next=await registerUpload(second);
 assert.equal(next.status,'resubmitted');assert.equal(next.rounds.length,1);assert.equal(next.completedAt,null);assert.equal(next.downloadedAt,null);
});


test('Raw data is a persistent review status, keeps pending tasks and does not stop or reset the deadline', async t => {
 const state=memory(t), row=upload('raw','2026-12-04T05:00:00Z'); state.uploads.push(row);
 let review=await recordDownload(row,user,new Date('2026-12-04T06:00:00Z'));
 const deadline=review.reminderAt;
 review=await submitReview(row,{revision:review.revision,status:'raw',remarks:'Headers do not match; SPOC will verify',tasks:[]},user);
 assert.equal(review.status,'raw');assert.equal(+new Date(review.reminderAt),+new Date(deadline));assert.equal(review.completedAt,null);
 assert.equal(review.rounds[0].status,'raw');assert.equal(review.history.at(-1).type,'raw_data');
 const again=await recordDownload(row,user,new Date('2026-12-09T06:00:00Z'));
 assert.equal(again.status,'raw');assert.equal(+new Date(again.reminderAt),+new Date(deadline));
 review=await submitReview(row,{revision:again.revision,status:'complete',remarks:'Verified and completed',tasks:[]},user);
 assert.equal(review.status,'complete');assert.equal(review.reminderAt,null);
});


test('reopening a completed review as Raw data waits for a new first download', async t => {
 const state=memory(t), row=upload('reopened','2026-12-04T05:00:00Z');state.uploads.push(row);
 let review=await recordDownload(row,user,new Date('2026-12-04T06:00:00Z'));
 review=await submitReview(row,{revision:review.revision,status:'complete',remarks:'Verified'},user);
 review=await submitReview(row,{revision:review.revision,status:'raw',remarks:'Reopened for additional review'},user);
 assert.equal(review.reminderAt,null);assert.equal(review.downloadedAt,null);
 review=await recordDownload(row,user,new Date('2026-12-10T06:00:00Z'));
 assert.equal(new Date(review.reminderAt).toISOString(),'2026-12-17T06:00:00.000Z');assert.equal(review.status,'raw');
});

test('invalid uploads start as Raw data and a proper replacement clears the automatic Raw state', async t => {
 const state=memory(t), first={...upload('raw-auto','2026-12-04T05:00:00Z'),validation:{valid:false,totalErrors:10}};state.uploads.push(first);
 let review=await registerUpload(first);assert.equal(review.status,'raw');assert.equal(review.downloadedAt,undefined);
 const next={...upload('proper','2026-12-05T05:00:00Z'),validation:{valid:true,totalErrors:0}};state.uploads.push(next);
 review=await registerUpload(next);assert.equal(review.status,'resubmitted');assert.equal(review.downloadedAt,null);
});
