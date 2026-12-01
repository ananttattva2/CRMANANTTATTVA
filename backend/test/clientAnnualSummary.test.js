const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('Annual Return completion merges records and closed PO years without double-counting',async()=>{
 const client={_id:'client',data:{annualReturn:{filings:{'2025-26':{status:'completed'},'2024-25':{status:'draft'}}}}};
 const sandbox={exports:{},require:name=>{
  if(name==='../models/Client')return{findOne:()=>({select:()=>({lean:async()=>client})})};
  if(name==='../models/AnnualReturn')return{find:()=>({select:()=>({lean:async()=>[{annualYear:'2025-26',status:'draft',filings:{}},{annualYear:'2024-25',status:'draft',filings:{}}]})})};
  if(name==='./clientController')return{clientAccessFilter:async()=>({createdBy:'worker'})};
  return{resolveServiceHistory:async()=>[{annual:true,annualYear:'2025-26'},{annual:true,annualYear:'2026-27'},{annual:false,annualYear:'2027-28'}]};
 }};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../src/controllers/clientAnnualSummaryController.js'),'utf8'),sandbox);let data;
 await sandbox.exports.get({params:{id:'client'},user:{_id:'worker'}},{json:value=>{data=value;}},error=>{throw error;});
 assert.equal(data.total,3);assert.equal(data.completed,1);assert.equal(data.pending,2);assert.equal(data.rows.find(row=>row.annualYear==='2025-26').completed,true);
});


test('completion proof is scoped to the client and year and survives summary reload',async()=>{
 const client={_id:'client',data:{annualReturnCompletionProofs:{}}};let readable=true, writes=0;
 const sandbox={exports:{},require:name=>{
  if(name==='../models/Client')return{findOne:filter=>{assert.equal(filter.$and[1].createdBy,'worker');return{select:()=>({lean:async()=>readable?client:null})};},updateOne:async(filter,update)=>{writes++;const key=Object.keys(update.$set)[0];assert.equal(key,'data.annualReturnCompletionProofs.2025-26');client.data.annualReturnCompletionProofs['2025-26']=update.$set[key];return{matchedCount:1};}};
  if(name==='../models/AnnualReturn')return{find:()=>({select:()=>({lean:async()=>[]})})};
  if(name==='./clientController')return{clientAccessFilter:async()=>({createdBy:'worker'})};
  if(name==='../utils/userRoles')return{userHasAnyRole:(user,roles)=>roles.includes(user.role)};
  return{resolveServiceHistory:async()=>[{annual:true,annualYear:'2025-26'}]};
 }};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../src/controllers/clientAnnualSummaryController.js'),'utf8'),sandbox);
 const response=()=>({code:200,status(code){this.code=code;return this;},json(value){this.body=value;}});
 const req={params:{id:'client',year:'2025-26'},user:{_id:'worker',role:'operation'},body:{proof:{name:'completion.pdf',url:'https://files.test/completion.pdf',size:100}}};
 let res=response();await sandbox.exports.saveProof(req,res,error=>{throw error;});assert.equal(res.body.proof.name,'completion.pdf');
 res=response();await sandbox.exports.get(req,res,error=>{throw error;});assert.equal(res.body.rows[0].proof.name,'completion.pdf');assert.equal(res.body.completed,0);
 res=response();await sandbox.exports.saveProof({...req,params:{...req.params,year:'2024-25'}},res,error=>{throw error;});assert.equal(res.code,400);
 readable=false;res=response();await sandbox.exports.saveProof(req,res,error=>{throw error;});assert.equal(res.code,404);assert.equal(writes,1);
});
