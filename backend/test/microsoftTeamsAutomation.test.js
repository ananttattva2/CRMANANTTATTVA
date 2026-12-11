const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),jwt=require('jsonwebtoken');
const policy=require('../src/services/microsoftTeams/policy');
const {verifyWorkerToken}=require('../src/services/microsoftTeams/entraAuth');
const models=require('../src/models/TeamsIntegration');
const queue=require('../src/services/microsoftTeams/queue');
const docs=require('../src/services/microsoftTeams/documents');
const {card,approvalCard}=require('../src/services/microsoftTeams/cards');
const {reportBytes}=require('../src/services/microsoftTeams/reports');
const {mayBroadcast}=require('../src/services/microsoftTeams/automation');
const query=value=>({select(){return this},sort(){return this},limit(){return this},maxTimeMS(){return this},populate(){return this},lean:async()=>value,then(resolve,reject){return Promise.resolve(value).then(resolve,reject)}});
const TENANT='11111111-1111-4111-8111-111111111111',CLIENT='22222222-2222-4222-8222-222222222222',AUDIENCE='33333333-3333-4333-8333-333333333333';
function env(t,values){const old=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));Object.assign(process.env,values);t.after(()=>{for(const[k,v]of Object.entries(old))v===undefined?delete process.env[k]:process.env[k]=v})}
const department={key:'sales',name:'Sales',crmTeamIds:['507f1f77bcf86cd799439011'],teamsTeamId:TENANT,channelId:'19:sales-example@thread.tacv2',audienceReviewed:true,enabled:true};

test('13:40 IST scheduling, previous-day period, midnight/year boundaries and Sunday are exact',()=>{
 assert.equal(policy.dueDate(new Date('2026-12-06T08:09:59Z')),null);
 assert.equal(policy.dueDate(new Date('2026-12-06T08:10:00Z')),'2026-12-06');
 assert.equal(policy.dueDate(new Date('2026-12-06T03:30:00Z'),'09:00'),'2026-12-06');
 assert.equal(policy.previousDay('2027-01-01'),'2026-12-31');
 assert.equal(policy.dayAt(new Date('2026-12-31T18:30:00Z')),'2027-01-01');
 assert.throws(()=>policy.dueDate(new Date(),'25:00'),/INVALID_REPORT_TIME/);
 assert.equal(policy.normalizeConfig({departments:[]}).reportTime,'13:40');
});
test('configuration fails closed for unreviewed routes, bad teams, duplicate keys and cross-scope defaults',()=>{
 const config=policy.normalizeConfig({departments:[department]});assert.equal(config.enabled,false);assert.equal(config.testMode,true);assert.equal(config.departments[0].dailyReport,true);
 for(const patch of [{audienceReviewed:false},{teamsTeamId:'https://evil.test'},{channelId:'arbitrary'},{key:'../sales'}])assert.throws(()=>policy.normalizeConfig({departments:[{...department,...patch}]}));
 assert.throws(()=>policy.normalizeConfig({departments:[department,department]}));
});
test('server OFF gate never queries Mongo or creates jobs',async t=>{
 env(t,{TEAMS_INTEGRATION_ENABLED:'false'});t.mock.method(models.Config,'findById',()=>{throw Error('No query allowed')});
 assert.deepEqual(await require('../src/services/microsoftTeams/automation').runTeamsAutomation(),{disabled:true});
});
test('normal CRM Sunday mail remains blocked before any provider request',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T06:00:00Z')});t.mock.method(global,'fetch',()=>{throw Error('No real network')});
 assert.equal((await require('../src/utils/mailer').sendMail('fixture@example.test','Fixture','Fixture')).reason,'SUNDAY_EMAIL_BLOCKED');assert.equal(global.fetch.mock.callCount(),0);
});
const pair=crypto.generateKeyPairSync('rsa',{modulusLength:2048});const jwk={...pair.publicKey.export({format:'jwk'}),kid:'fixture-signing-key',use:'sig'};
const authEnv={TEAMS_INTEGRATION_ENABLED:'true',TEAMS_TENANT_ID:TENANT,TEAMS_FLOW_CLIENT_ID:CLIENT,TEAMS_API_AUDIENCE:AUDIENCE};
function token(patch={},options={}){return jwt.sign({tid:TENANT,azp:CLIENT,ver:'2.0',roles:['CRM.Teams.Worker'],...patch},pair.privateKey,{algorithm:'RS256',keyid:jwk.kid,issuer:`https://login.microsoftonline.com/${TENANT}/v2.0`,audience:AUDIENCE,expiresIn:'1h',...options})}
test('dedicated Entra app-only worker JWT verifies signature, issuer, audience and application role',async()=>{
 const claims=await verifyWorkerToken(token(),{env:authEnv,keys:[jwk]});assert.equal(claims.azp,CLIENT);
 for(const value of [token({azp:TENANT}),token({roles:[]}),token({scp:'User.Read'}),token({tid:CLIENT}),token({}, {audience:CLIENT}),token({ver:'1.0'}),token({}, {expiresIn:-3600}),jwt.sign({tid:TENANT},'fake-crm-secret'),token({}, {keyid:'unknown-key'})])await assert.rejects(verifyWorkerToken(value,{env:authEnv,keys:[jwk]}));
 await assert.rejects(verifyWorkerToken(token(),{env:{...authEnv,TEAMS_INTEGRATION_ENABLED:'false'},keys:[jwk]}),/NOT_CONFIGURED/);
});
test('worker acknowledgement retries only definitive pre-post rejection, with bounded attempts',()=>{
 for(const kind of ['report','approval']){
  assert.equal(queue.ackTransition({kind,attempts:1},'AUTH_REJECTED').state,'pending');
  assert.equal(queue.ackTransition({kind,attempts:3},'THROTTLED_BEFORE_POST').state,'failed');
  assert.equal(queue.ackTransition({kind,attempts:1},'timeout-or-503').state,'unknown');
 }
 assert.equal(queue.ackTransition({kind:'report'},'posted').state,'posted');
 assert.throws(()=>queue.ackTransition({kind:'approval'},'posted'),/VERIFIED_RESPONSE/);
});
test('exclusive worker-run receipt prevents concurrent/repeated claims and claim is atomic',async t=>{
 t.mock.method(require('../src/services/microsoftTeams/storage'),'assertReady',async()=>{});
 const seen=new Set();let claims=0;
 t.mock.method(models.WorkerRun,'create',async row=>{if(seen.has(row._id))throw Object.assign(Error('duplicate'),{code:11000});seen.add(row._id)});
 t.mock.method(models.Delivery,'findOneAndUpdate',(filter,update)=>{assert.equal(filter.state,'pending');assert.equal(filter.attempts.$lt,3);assert.ok(update.$set.claimId);claims++;return query({_id:'fixture',...update.$set})});
 const result=await Promise.allSettled([queue.claim('notification','fixture-run-0001'),queue.claim('notification','fixture-run-0001')]);
 assert.equal(result.filter(row=>row.status==='fulfilled').length,1);assert.equal(claims,1);
});
test('dedupe-key collisions do not recreate a report/event/document/approval job',async t=>{
 t.mock.method(require('../src/services/microsoftTeams/storage'),'assertReady',async()=>{});
 t.mock.method(models.Delivery,'create',async()=>{throw Object.assign(Error('duplicate'),{code:11000})});assert.equal(await queue.enqueue({dedupeKey:'same'}),null);
});
test('adaptive cards escape customer markdown and use protected CRM links only',()=>{
 const value=card('Fixture [text](evil)',[['Company','<script>bad</script>']],`${policy.baseUrl()}/integrations/teams`);
 assert.ok(value.body[0].text.includes('\\['));assert.ok(value.body[1].facts[0].value.includes('\\<'));
 const approval=approvalCard({_id:'fixture',nonce:'synthetic',expiresAt:new Date('2026-12-10')},{companyName:'Fixture',status:'submitted',grandTotal:1},true);
 assert.ok(approval.body[0].text.startsWith('[TEST]'));assert.equal(approval.actions[0].data.responderObjectId,undefined);
});
test('eligible event broadcast requires EVERY department recipient to have the existing notification scope',()=>{
 const users=[{_id:'a',role:'sales'},{_id:'b',role:'sales'}];assert.equal(mayBroadcast({audience:['a']},users),false);
 assert.equal(mayBroadcast({audience:['a','b']},users),true);assert.equal(mayBroadcast({visibleToRoles:['sales']},users),true);
 assert.equal(mayBroadcast({visibleToRoles:['admin']},users),false);assert.equal(mayBroadcast({},[]),false);
});
test('supported PDF Office and image uploads reject MIME spoofing, traversal and oversize data',()=>{
 const pdf=docs.validateDocument({originalname:'../../safe.pdf',mimetype:'application/pdf',buffer:Buffer.from('%PDF-fixture')});assert.equal(pdf.name,'safe.pdf');assert.equal(pdf.sha256.length,64);
 for(const file of [{originalname:'secret.env',mimetype:'text/plain',buffer:Buffer.from('fixture')},{originalname:'x.pdf',mimetype:'application/pdf',buffer:Buffer.from('not-pdf')},{originalname:'x.pdf',mimetype:'text/html',buffer:Buffer.from('%PDF-fixture')},{originalname:'x.pdf',mimetype:'application/pdf',buffer:Buffer.alloc(8*1024*1024+1)}])assert.throws(()=>docs.validateDocument(file));
 for(const[name,mime,bytes]of [['x.docx',docs.MIME['.docx'],Buffer.from([0x50,0x4b,3,4])],['x.xlsx',docs.MIME['.xlsx'],Buffer.from([0x50,0x4b,3,4])],['x.doc','application/msword',Buffer.from('d0cf11e0a1b11ae1','hex')],['x.png','image/png',Buffer.from('89504e470d0a1a0a','hex')]])assert.equal(docs.validateDocument({originalname:name,mimetype:mime,buffer:bytes}).mime,mime);
});
test('PDF and XLSX report exports contain actual supplied metrics and no payment mislabel',async()=>{
 const snapshot={name:'Sales',department:'sales',date:'2026-12-09',metrics:{'Leads created':7},staff:[{name:'Fixture',role:'sales',leads:7,clients:2,actions:4,activeSeconds:10,tickets:0}],note:'Billed amounts are not payments received.'};
 const pdf=await reportBytes(snapshot,'pdf');assert.equal(pdf.bytes.subarray(0,5).toString(),'%PDF-');
 const xlsx=await reportBytes(snapshot,'xlsx');const Excel=require('exceljs'),book=new Excel.Workbook();await book.xlsx.load(xlsx.bytes);assert.equal(book.worksheets[0].getCell('B3').value,7);
 await assert.rejects(reportBytes(snapshot,'html'));
});
test('department access does not widen to another CRM team or Management for ordinary staff',async t=>{
 const Team=require('../src/models/Team'),User=require('../src/models/User');
 t.mock.method(Team,'find',()=>query([{name:'Sales',members:['one'],manager:'manager'}]));t.mock.method(User,'find',()=>query([{_id:'one',role:'sales',isActive:true,team:'Sales'}]));
 const {canReadDepartment}=require('../src/services/microsoftTeams/reports');
 assert.equal(await canReadDepartment({_id:'other',role:'sales'},department),false);assert.equal(await canReadDepartment({_id:'one',role:'sales',isActive:true,team:'Sales'},department),true);
 assert.equal(await canReadDepartment({_id:'one',role:'sales',isActive:true,team:'Sales'},{consolidated:true}),false);assert.equal(await canReadDepartment({_id:'admin',role:'admin'},{consolidated:true}),true);
});
test('worker routes require dedicated Entra auth; identity mapping requires Super Admin; documents require staff login',()=>{
 const fs=require('node:fs'),source=fs.readFileSync(require('node:path').resolve(__dirname,'../src/routes/microsoftTeams.js'),'utf8');
 assert.match(source,/worker\/respond', requireTeamsWorker/);assert.match(source,/router.use\(requireAuth\)/);assert.match(source,/identities', requireRoles\(\['superadmin'\]\)/);
 assert.doesNotMatch(source,/webhook-secret|bypassSunday|requireAuth, controller.workerRespond/);
});
module.exports={query,env,TENANT,CLIENT,AUDIENCE};


test('actual department report reads strict scoped sources and does not fabricate metrics on database failure',async t=>{
 const User=require('../src/models/User'),Team=require('../src/models/Team');const uid='507f1f77bcf86cd799439011';
 t.mock.method(Team,'find',()=>query([{name:'Sales',members:[uid]}]));t.mock.method(User,'find',()=>query([{_id:uid,name:'Fixture Sales',email:'sales@example.test',role:'sales',isActive:true,team:'Sales'}]));
 for(const[name,rows]of [
 ['UserSession',[]],['AuditLog',[]],['Lead',[{_id:'lead',createdBy:uid,status:'Closed'}]],['TemporaryLead',[{createdBy:uid}]],['Client',[]],
 ['SupportTicket',[{assignedTo:uid,createdBy:uid,status:'Open'}]],['Quotation',[{status:'approved',grandTotal:100}]],['ProformaInvoice',[{status:'issued',grandTotal:123}]]
 ])t.mock.method(require('../src/models/'+name),'find',()=>query(rows));
 const reports=require('../src/services/microsoftTeams/reports');const value=await reports.departmentSnapshot(department,'2026-12-09');
 assert.equal(value.metrics['Leads created in period'],1);assert.equal(value.metrics['Cold leads created'],1);assert.equal(value.metrics['Issued invoice total INR'],123);assert.equal(value.metrics['Approved quotations created'],1);
 assert.equal(value.staff[0].id,uid);assert.match(value.note,/not payments received/);
 require('../src/models/Quotation').find.mock.restore();t.mock.method(require('../src/models/Quotation'),'find',()=>{throw Error('fixture database timeout')});
 await assert.rejects(reports.departmentSnapshot(department,'2026-12-09'),/database timeout/);
});
test('acknowledgement without claim binding or provider message ID cannot advance a job',async t=>{
 t.mock.method(models.Delivery,'findOne',()=>{throw Error('Invalid ACK must not read or change a job')});
 for(const input of [{deliveryId:'fixture',outcome:'posted'},{claimId:TENANT,flowRunId:'fixture-flow',outcome:'posted'},{claimId:TENANT,flowRunId:'fixture-flow',outcome:'anything'}])await assert.rejects(queue.ack(input),/INVALID_WORKER_ACKNOWLEDGEMENT/);
});


test('durable document notification recovery does not copy the file again after queue startup failure',async t=>{
 t.mock.method(require('../src/services/microsoftTeams/storage'),'assertReady',async()=>{});
 const doc={_id:'507f1f77bcf86cd799439022',name:'fixture.pdf',department:'operations',shareRequested:true,shareState:'pending',scope:{crmTeamIds:department.crmTeamIds,consolidated:false},target:{type:'channel',teamId:department.teamsTeamId,channelId:department.channelId},test:true};
 const config={enabled:true,testMode:true,departments:[{...department,key:'operations',documents:true}]};env(t,{TEAMS_INTEGRATION_ENABLED:'true'});
 let updates=0;t.mock.method(models.Document,'updateOne',async()=>{updates++;return{modifiedCount:1}});
 t.mock.method(models.Delivery,'create',async()=>{throw Error('queue temporarily unavailable')});
 await assert.rejects(docs.queueDocument(doc,config));assert.equal(doc.shareState,'pending');assert.equal(updates,0);
 models.Delivery.create.mock.restore();let deliveries=0;t.mock.method(models.Delivery,'create',async()=>{deliveries++;return{}});
 assert.equal(await docs.queueDocument(doc,config),true);assert.equal(doc.shareState,'queued');assert.equal(await docs.queueDocument(doc,config),true);assert.equal(deliveries,1);assert.equal(updates,1);
});
test('storage checks reject missing/partial dedupe indexes and automatic ledger TTL deletion',async()=>{
 const storage=require('../src/services/microsoftTeams/storage');assert.equal(storage.hasUniqueIndex([{key:{key:1},unique:true}],['key']),true);
 assert.equal(storage.hasUniqueIndex([{key:{key:1},unique:true,partialFilterExpression:{active:true}}],['key']),false);
 const fixtures=Object.fromEntries(Object.entries(storage.REQUIRED).map(([name,fields])=>[name,{collection:{indexes:async()=>[{key:Object.fromEntries(fields.map(field=>[field,1])),unique:true},...(name==='Identity'?[{key:{user:1},unique:true}]:[])]}}]));fixtures.WorkerRun={collection:{indexes:async()=>[{key:{_id:1},name:'_id_'}]}};
 await storage.checkIndexes(fixtures);fixtures.Delivery.collection.indexes=async()=>[];await assert.rejects(storage.checkIndexes(fixtures),/TEAMS_STORAGE_NOT_READY/);
});
test('offline previews contain TEST simulated data, no callback token, no network and never overwrite files',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');const root=await fs.mkdtemp(path.join(os.tmpdir(),'teams-preview-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 t.mock.method(global,'fetch',()=>{throw Error('Offline preview cannot access network')});const cli=require('../src/scripts/previewTeamsAutomation');
 for(const scenario of ['report','approval']){const file=path.join(root,scenario+'.json');await cli.main(['--scenario',scenario,'--output',file]);const content=JSON.parse(await fs.readFile(file,'utf8'));assert.equal(content.noDelivery,true);assert.match(content.card.body[0].text,/TEST/);assert.equal(JSON.stringify(content).includes('nonce'),false);await assert.rejects(cli.main(['--scenario',scenario,'--output',file]));}
 assert.equal(global.fetch.mock.callCount(),0);
});
