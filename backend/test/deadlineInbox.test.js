const test=require('node:test');const assert=require('node:assert/strict');
const {buildDeadlineInbox}=require('../src/services/deadlineInbox');const {quotationCancelledAmount}=require('../../shared/quotationCancellation.cjs');
const now=new Date('2026-12-04T12:00:00Z');
const users=[{_id:'alice',name:'Alice',email:'alice@example.test',isActive:true},{_id:'bob',name:'Bob',email:'bob@example.test',isActive:true},{_id:'inactive',name:'Inactive',isActive:false}];
test('deadline buckets include only pending actions for active users in the visible scope',()=>{
 const result=buildDeadlineInbox({users,scope:{ids:['alice']},reviews:[{_id:'r1',latestUpload:'up',lead:'lead',downloadedBy:{id:'alice'},downloadedAt:'2026-12-01T12:00:00Z',reminderAt:'2026-12-08T12:00:00Z',status:'raw'},{_id:'complete',downloadedBy:{id:'alice'},downloadedAt:'2026-12-01',status:'complete'},{_id:'hidden',downloadedBy:{id:'bob'},downloadedAt:'2026-12-01',status:'raw'},{_id:'inactive',downloadedBy:{id:'inactive'},downloadedAt:'2026-12-01',status:'raw'}],uploads:[{_id:'up',name:'Raw.xlsx'}],leads:[{_id:'lead',company:'Example'}],onboarding:[{_id:'onboarding',ownerId:'alice',firstBasicInfoAt:'2026-11-20',clientName:'New client',completed:false}],calendar:[{_id:'task',title:'Pending follow-up',assignedAt:'2026-12-01T12:00:00Z',assignees:[{id:'alice'}],status:'open'},{_id:'done',assignedAt:'2026-12-01',assignees:[{id:'alice'}],status:'completed'}]},now);
 assert.equal(result.total,3);assert.equal(result.counts['7d'],2);assert.equal(result.counts['72h'],1);assert.equal(result.overdue,2);assert.ok(result.rows.every(row=>row.userId==='alice'));assert.equal(result.rows.find(row=>row.id==='excel:r1').reference,'Raw.xlsx');
});
test('PO staff-assignment, compliance recovery and Excel grace use the applicable time bucket',()=>{
 const result=buildDeadlineInbox({users,leads:[{_id:'lead',company:'Company',leadCode:'L1',createdBy:'alice',assignments:[{assignedTo:'alice',managerAssignedAt:'2026-12-04T00:00:00Z',poApprovalStatus:'APPROVED'}]}],approvals:[{_id:'po',type:'purchase_order',approvalStatus:'APPROVED',actionAt:'2026-12-04T00:00:00Z',payload:{leadId:'lead',assignmentIndex:0}},{_id:'correction',type:'client',approvalStatus:'REJECTED',correctionStatus:'BREACHED',correctionRecipientId:'alice',greenFlagDeadline:'2026-12-05T00:00:00Z'}],reviews:[{_id:'grace',status:'partial',escalationStage:'grace',downloadedBy:{id:'alice'},downloadedAt:'2026-11-20',reminderAt:'2026-12-05'}]},now);
 assert.equal(result.rows.find(row=>row.id==='po-staff:po').bucket,'24h');assert.equal(result.rows.find(row=>row.id==='correction:correction').bucket,'48h');assert.equal(result.rows.find(row=>row.id==='excel:grace').bucket,'48h');
});
test('cancelled amount is independent of remaining amount, excludes review requests and honours combined package reductions',()=>{
 const quote={grandTotal:10000,serviceCancellationHistory:[{status:'cancelled',previousTotal:30000,proposedTotal:10000,items:[{basicAmount:8000},{basicAmount:12000}]},{status:'review_requested',previousTotal:10000,proposedTotal:0}]};
 assert.equal(quotationCancelledAmount(quote),20000);assert.equal(quotationCancelledAmount({serviceCancellationHistory:[{status:'cancelled',previousTotal:30000,proposedTotal:30000,item:{basicAmount:10000}}]}),0);
 assert.equal(quotationCancelledAmount({serviceCancellationHistory:[{status:'cancelled',item:{unit:2,basicAmount:1500}}]}),3000);
});

test('deadline loader uses compact projections and excludes unregistered onboarding records',async t=>{
 const {loadDeadlineInbox}=require('../src/services/deadlineInbox');
 const fixtures=[['User',users],['Lead',[]],['PendingApproval',[]],['ClientUploadReview',[]],['ClientPortalUpload',[]],['ClientOnboardingReminder',[{_id:'o',ownerId:'alice',sourceLeadId:'lead',clientName:'Unregistered',firstBasicInfoAt:'2026-12-01'}]],['CalendarItem',[]],['Quotation',[]],['ProformaInvoice',[]],['Client',[{selectedLead:'lead',createdBy:'alice',data:{cpcbOnboarding:{cpcbPortalRegistered:false}}}]]];
 for(const[name,rows]of fixtures){const Model=require('../src/models/'+name);t.mock.method(Model,'find',()=>({select(fields){const parts=fields.split(' ');for(const field of parts)assert.equal(parts.some(other=>other!==field&&other.startsWith(field+'.')),false,`${name}: ${field} projection collision`);return this;},maxTimeMS(){return this;},lean:async()=>rows}));}
 const result=await loadDeadlineInbox({_id:'507f1f77bcf86cd799439011',role:'admin'},now);assert.equal(result.total,0);
});


test('post-PO clocks start at recorded admin approval even while final approval is pending',()=>{
 const result=buildDeadlineInbox({users,leads:[{_id:'lead',company:'Company',createdBy:'alice',assignments:[{}]}],approvals:[{_id:'admin-approved',type:'purchase_order',approvalStatus:'PENDING',poReview:{adminApproval:{at:'2026-12-01T12:00:00Z'}},payload:{leadId:'lead',assignmentIndex:0,poSubmittedById:'alice'}}]},now);
 assert.equal(result.rows.find(row=>row.id==='post-po:admin-approved:manager').dueAt,'2026-12-03T12:00:00.000Z');
 assert.equal(result.rows.find(row=>row.id==='post-po:admin-approved:pi').dueAt,'2026-12-08T12:00:00.000Z');
});
