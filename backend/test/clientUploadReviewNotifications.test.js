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
test('review reminders are leased, stop for submitted reviews, and repeat after seven working days',async t=>{
 mailFixture(t);const now=new Date('2026-12-15T06:00:00Z');
 const due={_id:'review1',revision:2,latestUpload:'upload1',reminderAt:now,downloadedBy:{id:'staff',email:'reviewer@example.test'}};
 const updates=[];let scan=0,claims=0;
 t.mock.method(Review,'find',filter=>{if(!scan++)assert.equal(filter.status,'in_review');return {limit:()=>({lean:async()=>scan===1?[due]:[]})};});
 t.mock.method(Review,'findOneAndUpdate',(filter,update)=>{assert.equal(filter.revision,2);assert.equal(filter.status,'in_review');assert.ok(update.$set.reminderLease);return{lean:async()=>claims++?null:due};});
 t.mock.method(Review,'updateOne',async(filter,update)=>updates.push({filter,update}));
 const sent=[];t.mock.method(mailer,'sendMail',async(...args)=>sent.push(args));
 const result=await runClientUploadReviewReminders(now);
 assert.equal(result.remindersSent,1);assert.equal(sent[0][0],'reviewer@example.test');assert.equal(updates[0].update.$set.reminderAt.toISOString(),'2026-12-24T06:00:00.000Z');
 assert.equal(updates[0].filter.revision,2);
});
