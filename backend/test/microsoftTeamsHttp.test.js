const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),express=require('express'),crypto=require('node:crypto'),jwt=require('jsonwebtoken');
const models=require('../src/models/TeamsIntegration');
const query=value=>({select(){return this},sort(){return this},limit(){return this},maxTimeMS(){return this},populate(){return this},lean:async()=>value,then(resolve,reject){return Promise.resolve(value).then(resolve,reject)}});
function env(t,values){const old=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));Object.assign(process.env,values);t.after(()=>{for(const[k,v]of Object.entries(old))v===undefined?delete process.env[k]:process.env[k]=v})}
async function server(t){const app=express();app.use(express.json());app.use('/api/integrations/microsoft-teams',require('../src/routes/microsoftTeams'));const srv=http.createServer(app);await new Promise(r=>srv.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>srv.close(r)));return (method,url,body={},token)=>new Promise((resolve,reject)=>{const req=http.request({hostname:'127.0.0.1',port:srv.address().port,path:'/api/integrations/microsoft-teams'+url,method,agent:false,headers:{Connection:'close','Content-Length':Buffer.byteLength(JSON.stringify(body)),'Content-Type':'application/json',...(token?{authorization:'Bearer '+token}:{})}},res=>{let data='';res.on('data',chunk=>data+=chunk);res.on('end',()=>resolve({code:res.statusCode,headers:res.headers,body:data?JSON.parse(data):null}))});req.on('error',reject);req.end(JSON.stringify(body))})}
test('real HTTP routes reject anonymous calls and CRM JWTs cannot act as the Teams worker',async t=>{
 env(t,{TEAMS_INTEGRATION_ENABLED:'true',TEAMS_TENANT_ID:'11111111-1111-4111-8111-111111111111',TEAMS_FLOW_CLIENT_ID:'22222222-2222-4222-8222-222222222222',TEAMS_API_AUDIENCE:'33333333-3333-4333-8333-333333333333'});
 t.mock.method(global,'fetch',()=>{throw Error('No network allowed')});const call=await server(t);
 for(const route of ['/worker/claim','/worker/ack','/worker/respond']){assert.equal((await call('POST',route,{user:{role:'superadmin'}})).code,401);assert.equal((await call('POST',route,{},jwt.sign({sub:'fake'},'fake-crm-key'))).code,401)}
 assert.equal((await call('GET','/')).code,401);assert.equal((await call('GET','/documents/507f1f77bcf86cd799439011')).code,401);assert.equal(global.fetch.mock.callCount(),0);
});
test('real HTTP worker claim/ack uses verified app role and private current destination',async t=>{
 t.mock.method(require('../src/services/microsoftTeams/storage'),'assertReady',async()=>{});
 const tenant='11111111-1111-4111-8111-111111111111',client='22222222-2222-4222-8222-222222222222',audience='33333333-3333-4333-8333-333333333333';
 env(t,{TEAMS_INTEGRATION_ENABLED:'true',TEAMS_TENANT_ID:tenant,TEAMS_FLOW_CLIENT_ID:client,TEAMS_API_AUDIENCE:audience});
 const keys=crypto.generateKeyPairSync('rsa',{modulusLength:2048}),jwk={...keys.publicKey.export({format:'jwk'}),kid:'http-fixture-key',use:'sig'};
 t.mock.method(global,'fetch',async url=>{assert.equal(url,`https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`);return new Response(JSON.stringify({keys:[jwk]}),{status:200})});
 const token=jwt.sign({tid:tenant,azp:client,ver:'2.0',roles:['CRM.Teams.Worker']},keys.privateKey,{algorithm:'RS256',keyid:jwk.kid,issuer:`https://login.microsoftonline.com/${tenant}/v2.0`,audience,expiresIn:'1h'});
 const scope={consolidated:false,crmTeamIds:['507f1f77bcf86cd799439010']};
 const department={key:'operations',name:'Operations',...scope,teamsTeamId:tenant,channelId:'19:sales@thread.tacv2',enabled:true,audienceReviewed:true,events:true};
 t.mock.method(models.Config,'findById',()=>query({enabled:true,testMode:true,departments:[department]}));
 const job={_id:'507f1f77bcf86cd799439011',kind:'event',state:'pending',department:'operations',scope,test:true,attempts:0,target:{type:'channel',teamId:tenant,channelId:department.channelId},payload:{type:'AdaptiveCard',body:[]}};
 t.mock.method(models.WorkerRun,'create',async()=>({}));
 t.mock.method(models.Delivery,'findOneAndUpdate',(filter,update)=>{Object.assign(job,update.$set);if(update.$inc)job.attempts++;return query({...job})});
 t.mock.method(models.Delivery,'findOne',()=>query({...job}));
 const call=await server(t),claimed=await call('POST','/worker/claim',{kind:'notification',flowRunId:'http-fixture-flow'},token);
 assert.equal(claimed.code,200);assert.equal(claimed.body.target.channelId,department.channelId);assert.ok(claimed.headers['cache-control'].includes('no-store'));assert.equal(claimed.body.approvalBinding,undefined);
 const acknowledged=await call('POST','/worker/ack',{deliveryId:job._id,claimId:job.claimId,flowRunId:job.flowRunId,outcome:'posted',messageId:'fixture-message'},token);assert.equal(acknowledged.code,200);assert.equal(job.state,'posted');
});
test('HTTP staff roles cannot edit configuration or bind a CEO identity',async t=>{
 env(t,{JWT_SECRET:'synthetic-http-staff-secret'});
 t.mock.method(require('../src/models/User'),'findById',()=>query({_id:'507f1f77bcf86cd799439011',isActive:true,role:'sales'}));
 t.mock.method(require('../src/models/AuditLog'),'create',async()=>({}));t.mock.method(require('../src/models/UserSession'),'updateOne',async()=>({}));
 const token=jwt.sign({sub:'507f1f77bcf86cd799439011'},'synthetic-http-staff-secret',{expiresIn:'1h'}),call=await server(t);
 assert.equal((await call('PUT','/config',{enabled:true},token)).code,403);assert.equal((await call('PUT','/identities',{},token)).code,403);
});
