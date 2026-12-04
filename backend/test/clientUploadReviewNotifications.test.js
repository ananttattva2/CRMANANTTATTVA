const test = require('node:test');
const assert = require('node:assert/strict');
const Review = require('../src/models/ClientUploadReview');
const Upload = require('../src/models/ClientPortalUpload');
const Lead = require('../src/models/Lead');
const User = require('../src/models/User');
const mailer = require('../src/utils/mailer');
const {deliverRound,runClientUploadReviewReminders} = require('../src/services/clientUploadReviewNotifications');
const round={id:'round1',uploadId:'upload1',status:'partial',remarks:'Please update',by:{name:'Reviewer',email:'reviewer@example.test'},tasks:[{id:'t1',text:'Correct the invoice',done:false}]};
const review={_id:'review1',rounds:[round]};
function mailFixture(t) {
 t.mock.method(Upload,'findById',()=>({lean:async()=>({_id:'upload1',lead:'lead1',name:'data.xlsx',uploadedBy:'client@example.test'})}));
 t.mock.method(Lead,'findById',()=>({select:()=>({lean:async()=>({company:'Client company'})})}));
 t.mock.method(User,'find',()=>({select:()=>({lean:async()=>[{email:'super@example.test'}]})}));
}
test('review email uses client To and reviewer/Super Admin CC, with a persistent delivery claim',async t=>{
 mailFixture(t);const updates=[];let calls=0;
 t.mock.method(Review,'findOneAndUpdate',(filter,update)=>{assert.equal(filter.rounds.$elemMatch.id,'round1');assert.deepEqual(filter.rounds.$elemMatch.emailStatus.$in,['pending','failed']);assert.ok(update.$set['rounds.$.emailLease']);return {lean:async()=>calls++?null:review};});
 t.mock.method(Review,'updateOne',async(filter,update)=>updates.push({filter,update}));
 const sent=[];t.mock.method(mailer,'sendMail',async(...args)=>sent.push(args));
 await deliverRound('review1','round1');await deliverRound('review1','round1');
 assert.equal(sent.length,1);assert.equal(sent[0][0],'client@example.test');assert.deepEqual(sent[0][3].cc,['reviewer@example.test','super@example.test']);
 assert.equal(updates[0].update.$set['rounds.$.emailStatus'],'sent');
});
test('failed client email remains saved and gets a delayed retry instead of losing the review',async t=>{
 mailFixture(t);const updates=[];
 t.mock.method(Review,'findOneAndUpdate',()=>({lean:async()=>review}));t.mock.method(Review,'updateOne',async(filter,update)=>updates.push(update));
 t.mock.method(mailer,'sendMail',async()=>{throw new Error('offline');});
 const now=new Date('2026-12-02T05:00:00Z');await deliverRound('review1','round1',now);
 assert.equal(updates[0].$set['rounds.$.emailStatus'],'failed');assert.equal(updates[0].$set['rounds.$.emailLease'].toISOString(),'2026-12-02T06:00:00.000Z');
});
test('review deadlines progress through grace, the actual manager and Admin/Super Admin until Complete',async t=>{
 mailFixture(t);
 const query = value => ({select(){return this;},lean:async()=>value});
 t.mock.method(User,'findOne',filter=>query(filter.email?{email:'reviewer@example.test',managerId:'manager1'}:{email:'manager@example.test'}));
 t.mock.method(User,'find',()=>query([{email:'admin@example.test'},{email:'super@example.test'}]));
 t.mock.method(Review,'updateMany',async()=>({modifiedCount:0}));
 let due={_id:'review1',revision:2,status:'raw',escalationStage:'review',latestUpload:'upload1',reminderAt:new Date('2026-12-11T06:00:00Z'),downloadedBy:{id:'staff',email:'reviewer@example.test'}};
 let scan=0;
 t.mock.method(Review,'find',filter=>{const rows=scan++%2===0?[structuredClone(due)]:[];if(rows.length){assert.deepEqual(filter.status,{$nin:['complete']});assert.equal(filter.downloadedAt.$ne,null);}return{limit:()=>({lean:async()=>rows})};});
 t.mock.method(Review,'findOneAndUpdate',(filter,update)=>{assert.equal(filter.revision,2);assert.deepEqual(filter.status,{$nin:['complete']});return{lean:async()=>structuredClone(due)};});
 const writes=[];t.mock.method(Review,'updateOne',async(filter,update)=>{writes.push(update);Object.assign(due,update.$set);});
 const sent=[];t.mock.method(mailer,'sendMail',async(...args)=>sent.push(args));
 for(const day of ['2026-12-11','2026-12-13','2026-12-15'])assert.equal((await runClientUploadReviewReminders(new Date(day+'T06:00:00Z'))).remindersSent,1);
 assert.deepEqual(sent.map(args=>[args[0],args[3].cc]),[
  ['reviewer@example.test',[]],['manager@example.test',['reviewer@example.test']],['admin@example.test',['super@example.test','manager@example.test','reviewer@example.test']]
 ]);
 assert.equal(writes[0].$set.reminderAt.toISOString(),'2026-12-13T06:00:00.000Z');assert.equal(writes[1].$set.reminderAt.toISOString(),'2026-12-15T06:00:00.000Z');
 assert.equal(due.reminderAt,null);assert.equal(due.escalationStage,'admin');
});

test('deferred or failed escalation email retains the current stage for retry',async t=>{
 mailFixture(t);t.mock.method(User,'findOne',()=>({select:()=>({lean:async()=>null})}));
 t.mock.method(Review,'updateMany',async()=>({modifiedCount:0}));
 const item={_id:'review1',revision:1,status:'partial',latestUpload:'upload1',escalationStage:'review',reminderAt:new Date('2026-12-11'),downloadedBy:{email:'reviewer@example.test'}};
 let scan=0;t.mock.method(Review,'find',()=>({limit:()=>({lean:async()=>scan++%2===0?[item]:[]})}));
 t.mock.method(Review,'findOneAndUpdate',()=>({lean:async()=>item}));
 const writes=[];t.mock.method(Review,'updateOne',async(filter,update)=>writes.push(update));
 t.mock.method(mailer,'sendMail',async()=>({skipped:true}));
 const result=await runClientUploadReviewReminders(new Date('2026-12-11T06:00:00Z'));
 assert.equal(result.remindersSent,0);assert.equal(writes[0].$set.reminderLease.toISOString(),'2026-12-11T07:00:00.000Z');assert.equal(writes[0].$set.escalationStage,undefined);
});
