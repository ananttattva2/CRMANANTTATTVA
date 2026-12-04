const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const {isActiveUser}=require('../../shared/activeUsers.cjs');
test('legacy active flags and API report active flags follow the same dashboard visibility rule',()=>{
 for(const value of [false,0,'false','0','inactive','INACTIVE'])assert.equal(isActiveUser({isActive:value}),false);
 assert.equal(isActiveUser({active:false}),false);for(const user of [{},{isActive:true},{active:true}])assert.equal(isActiveUser(user),true);
});
test('dashboard owner charts do not resurrect inactive users from historical lead names',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../../frontend/src/pages/AdminDashboard.jsx'),'utf8');const start=source.indexOf('function buildOperationsLeadAnalytics('),end=source.indexOf('\nconst salesCommunicationModes',start);
 const context={isUserActive:isActiveUser,normalizeKey:value=>String(value||'').toLowerCase(),adminRoles:['admin'],getLeadOwnerKeys:lead=>[lead.createdBy],findUserByOwnerPriority:(users,keys)=>users.find(user=>keys.includes(user._id)),getUserId:user=>user._id,getUserName:user=>user.name,getLeadOwnerName:lead=>lead.createdByName,getLeadPipelineStage:()=>'',buildDistributionRows:()=>[]};vm.createContext(context);vm.runInContext(source.slice(start,end),context);
 const directory=[{_id:'active',name:'Active',isActive:true},{_id:'inactive',name:'Inactive',isActive:false}];const leads=directory.map(user=>({createdBy:user._id,createdByName:user.name}));const result=context.buildOperationsLeadAnalytics(leads,directory.filter(isActiveUser),{role:'admin'},directory);
 assert.deepEqual(Array.from(result.ownerRows,row=>row.name),['Active']);assert.deepEqual(Array.from(result.leads,lead=>lead.createdBy),['active']);
});
