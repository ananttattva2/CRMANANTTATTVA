const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const M=require('../src/models/TeamsIntegration'),User=require('../src/models/User'),Quotation=require('../src/models/Quotation'),Pending=require('../src/models/PendingApproval');
const {respond}=require('../src/services/microsoftTeams/approvals');
const policy=require('../src/services/microsoftTeams/policy');
const query=value=>({select(){return this},populate(){return this},lean:async()=>value,then(resolve,reject){return Promise.resolve(value).then(resolve,reject)}});
const id=n=>'507f1f77bcf86cd7994390'+String(n).padStart(2,'0');
const TENANT='11111111-1111-4111-8111-111111111111',OID='22222222-2222-4222-8222-222222222222';
function harness(t,options={}){
 t.mock.method(require('../src/services/microsoftTeams/storage'),'assertReady',async()=>{});
 const now=new Date('2026-12-10T04:00:00Z'),created=new Date('2026-12-10T03:00:00Z');
 const user={_id:id(3),isActive:true,role:options.role||'superadmin',name:'Fixture CEO',email:'fixture@example.test'};
 const identity={_id:id(2),user:user._id,enabled:true,tenantId:TENANT,objectId:OID};
 const request={_id:id(4),quotation:id(1),identity:identity._id,expectedObjectId:OID,expectedTenantId:TENANT,expectedUpdatedAt:created,expectedStatus:options.status||'submitted',state:'pending',nonce:'a'.repeat(64),expiresAt:new Date(+now+86400000),test:!!options.test};
 const persisted={status:options.status||'submitted',updatedAt:created};let saves=0,emails=0,pendingWrites=0;
 const quote={_id:id(1),quotationNumber:'FIXTURE-01',companyName:'Fixture company',grandTotal:100,status:persisted.status,updatedAt:created,managementApproval:{status:'PENDING',priceApprovedByName:'KRUNAL GODA',source:'TEAMS'},save:async function(){
   if(options.race)persisted.updatedAt=new Date(+created+1000);
   if(this.$where?.status!==persisted.status||this.$where?.updatedAt&&+this.$where.updatedAt!==+persisted.updatedAt)throw Object.assign(Error('CAS collision'),{name:'DocumentNotFoundError'});
   saves++;persisted.status=this.status;this.updatedAt=new Date(+now+1);persisted.updatedAt=this.updatedAt;persisted.approvalDecision={...this.approvalDecision};return this;
 }};
 const delivery={_id:id(5),state:'claimed',kind:'approval',flowRunId:'fixture-flow-run',reference:request._id};
 t.mock.method(M.Approval,'findById',()=>query({...request}));t.mock.method(M.Identity,'findById',()=>query(identity));t.mock.method(User,'findById',()=>query(user));
 t.mock.method(Quotation,'findById',()=>query(quote));t.mock.method(M.Delivery,'findOne',filter=>query(filter.flowRunId===delivery.flowRunId?delivery:null));
 t.mock.method(M.Approval,'findOneAndUpdate',(filter,update)=>{if(request.state!==filter.state)return query(null);Object.assign(request,update.$set);return query({...request})});
 let failReceipt=options.failReceipt;
 t.mock.method(M.Approval,'updateOne',async(filter,update)=>{if(failReceipt&&update.$set.state==='applied'){failReceipt=false;throw Error('Disk failure after commit')};const states=filter.state?.$in||[filter.state];if(!filter.state||states.includes(request.state))Object.assign(request,update.$set);return{modifiedCount:1}});
 t.mock.method(M.Delivery,'updateMany',async(filter,update)=>{Object.assign(delivery,update.$set);return{modifiedCount:1}});
 t.mock.method(require('../src/models/AuditLog'),'updateOne',async()=>({modifiedCount:1}));
 t.mock.method(Pending,'updateMany',async()=>{pendingWrites++;return{modifiedCount:1}});
 t.mock.method(require('../src/services/crmCache'),'invalidateCrmCache',async()=>{});
 const source=fs.readFileSync(path.resolve(__dirname,'../src/controllers/quotationController.js'),'utf8');const section=source.slice(source.indexOf('exports.updateQuotationApproval ='),source.indexOf('const MANAGEMENT_APPROVAL_SOURCES'));
 const sandbox={exports:{},normalizeApprovalStatus:value=>String(value).toUpperCase(),userHasAnyRole:require('../src/utils/userRoles').userHasAnyRole,Quotation,PendingApproval:Pending,
  PRICE_APPROVER_NAMES:new Set(['KRUNAL GODA','ANAND PADHYA']),MANAGEMENT_APPROVAL_SOURCES:new Set(['TEAMS','OUTLOOK','WHATSAPP']),normalizeManagementApprovalSource:value=>String(value).toUpperCase(),
  sendQuotationLifecycleEmail:async()=>{emails++},console,require:name=>name==='../services/microsoftTeams/policy'?policy:require(name)};
 vm.runInNewContext(section,sandbox);
 const input={requestId:request._id,nonce:request.nonce,decision:'APPROVED',remarks:'Verified fixture decision',tenantId:TENANT,responderObjectId:OID,messageId:'fixture-message',flowRunId:'fixture-flow-run'};
 return{now,user,identity,request,quote,persisted,delivery,input,apply:sandbox.exports.updateQuotationApproval,counts:()=>({saves,emails,pendingWrites})};
}

test('verified CEO Super Admin response executes actual CRM controller and updates quotation plus pending queue once',async t=>{
 const h=harness(t);const result=await respond(h.input,{now:h.now,apply:h.apply});assert.equal(result.state,'approved');assert.equal(h.persisted.status,'approved');assert.equal(h.request.state,'applied');
 assert.equal(h.persisted.approvalDecision.teamsRequestId,h.request._id);assert.equal(String(h.persisted.approvalDecision.actionBy),h.user._id);
 const duplicate=await respond(h.input,{now:h.now,apply:h.apply});assert.equal(duplicate.duplicate,true);assert.equal(h.counts().saves,1);assert.equal(h.counts().emails,1);
});
test('Admin approval through Teams remains preliminary and Super Admin final requirement is preserved',async t=>{
 const h=harness(t,{role:'admin'});const result=await respond(h.input,{now:h.now,apply:h.apply});assert.equal(result.state,'admin_approved');assert.equal(h.quote.managementApproval.status,'PENDING');assert.equal(h.quote.managementApproval.adminApprovalStatus,'APPROVED');assert.equal(h.persisted.status,'admin_approved');
});
test('Admin cannot use Teams to finalize an already Admin-approved quotation',async t=>{
 const h=harness(t,{role:'admin',status:'admin_approved'});await assert.rejects(respond(h.input,{now:h.now,apply:h.apply}),/FINAL_APPROVAL_REQUIRES_SUPER_ADMIN/);assert.equal(h.counts().saves,0);
});
test('Super Admin can finalize the Admin-approved quotation through the same controller',async t=>{
 const h=harness(t,{status:'admin_approved'});assert.equal((await respond(h.input,{now:h.now,apply:h.apply})).state,'approved');assert.equal(h.persisted.approvalDecision.approvalKind,'MANAGEMENT_FINAL');
});
test('rejection records the authenticated actor and requires nonempty remarks',async t=>{
 const h=harness(t);await assert.rejects(respond({...h.input,decision:'REJECTED',remarks:''},{now:h.now,apply:h.apply}),/REJECTION_REASON_REQUIRED/);
 assert.equal((await respond({...h.input,decision:'REJECTED',remarks:'Revise the amount'},{now:h.now,apply:h.apply})).state,'rejected');assert.equal(h.persisted.approvalDecision.remarks,'Revise the amount');
});
for(const [name,patch,change,expected]of [
 ['spoofed responder',{responderObjectId:'33333333-3333-4333-8333-333333333333'},null,/RESPONDER_NOT_AUTHORIZED/],
 ['wrong tenant',{tenantId:'33333333-3333-4333-8333-333333333333'},null,/RESPONDER_NOT_AUTHORIZED/],
 ['untrusted flow run',{flowRunId:'another-flow-run'},null,/FLOW_MISMATCH/],
 ['forged nonce',{nonce:'b'.repeat(64)},null,/NOT_FOUND/],
 ['revoked mapping',{},h=>h.identity.enabled=false,/RESPONDER_NOT_AUTHORIZED/],
 ['inactive CRM user',{},h=>h.user.isActive=false,/CRM_APPROVER_NOT_AUTHORIZED/],
 ['removed CRM approval role',{},h=>h.user.role='sales',/CRM_APPROVER_NOT_AUTHORIZED/],
 ['expired card',{},h=>h.request.expiresAt=new Date('2020-01-01'),/EXPIRED_OR_STALE/],
 ['revised quotation',{},h=>h.quote.updatedAt=new Date(+h.quote.updatedAt+1000),/QUOTATION_CHANGED/],
 ['rebound Microsoft identity',{},h=>{h.identity.objectId='33333333-3333-4333-8333-333333333333';h.input.responderObjectId=h.identity.objectId},/RESPONDER_NOT_AUTHORIZED/]
])test(name+' cannot update the quotation',async t=>{const h=harness(t);change?.(h);await assert.rejects(respond({...h.input,...patch},{now:h.now,apply:h.apply}),expected);assert.equal(h.counts().saves,0)});

test('concurrent button clicks cannot create two CRM decisions or two emails',async t=>{
 const h=harness(t);const values=await Promise.allSettled([respond(h.input,{now:h.now,apply:h.apply}),respond(h.input,{now:h.now,apply:h.apply})]);
 assert.equal(values.filter(value=>value.status==='fulfilled').length,1);assert.equal(h.counts().saves,1);assert.equal(h.counts().emails,1);
});
test('quotation edit racing between card check and save is rejected by actual updatedAt CAS',async t=>{
 const h=harness(t,{race:true});await assert.rejects(respond(h.input,{now:h.now,apply:h.apply}),/CRM_APPROVAL_POLICY_REJECTED/);assert.equal(h.persisted.status,'submitted');assert.equal(h.counts().saves,0);
});
test('commit followed by receipt failure recovers from quotation marker without replaying decision/email',async t=>{
 const h=harness(t,{failReceipt:true});await assert.rejects(respond(h.input,{now:h.now,apply:h.apply}),/CRM_APPROVAL_OUTCOME_UNKNOWN/);assert.equal(h.persisted.status,'approved');assert.equal(h.request.state,'unknown');
 await respond(h.input,{now:h.now,apply:h.apply});assert.equal(h.request.state,'applied');assert.equal(h.counts().saves,1);assert.equal(h.counts().emails,1);
});
test('TEST cards preserve actual quotation, pending status and email flow without mutation',async t=>{
 const h=harness(t,{test:true});const result=await respond(h.input,{now:h.now,apply:()=>{throw Error('TEST must never call business controller')}});assert.equal(result.state,'TEST_NO_CRM_CHANGE');assert.equal(h.persisted.status,'submitted');assert.equal(h.counts().saves,0);assert.equal(h.counts().emails,0);
});
test('missing existing Admin price-approval prerequisites remain blocked',async t=>{
 const h=harness(t,{role:'admin'});h.quote.managementApproval={};await assert.rejects(respond(h.input,{now:h.now,apply:h.apply}),/CRM_APPROVAL_POLICY_REJECTED/);assert.equal(h.counts().saves,0);
});
