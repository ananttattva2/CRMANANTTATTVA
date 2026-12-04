const test=require('node:test');const assert=require('node:assert/strict');
const Upload=require('../src/models/ClientPortalUpload');const Lead=require('../src/models/Lead');const spaces=require('../src/services/spacesStorage');const reviews=require('../src/services/clientUploadReviews');const staff=require('../src/controllers/clientPortalStaffController');
const id='507f1f77bcf86cd799439011';const query=value=>({lean:async()=>value});
const response=()=>({code:200,status(code){this.code=code;return this;},json(body){this.body=body;return this;},set(){return this;},type(){return this;},send(body){this.body=body;return this;}});

test('authorized workbook preview returns original bytes without starting the review clock',async t=>{
 const bytes=Buffer.from('original workbook bytes');
 t.mock.method(Upload,'findOne',()=>query({_id:id,lead:id,storageKey:'spaces:crm/client-portal/example/data.xlsx'}));
 t.mock.method(Lead,'exists',async()=>({_id:id}));
 t.mock.method(reviews,'recordDownload',async()=>assert.fail('Preview must not start the timer'));
 t.mock.method(spaces,'get',async key=>{assert.equal(key,'crm/client-portal/example/data.xlsx');return{ContentLength:bytes.length,Body:{transformToByteArray:async()=>bytes}};});
 const res=response();await staff.preview({params:{id},user:{_id:id,role:'admin'}},res);assert.equal(res.code,200);assert.deepEqual(res.body,bytes);
});
test('workbook previews enforce the same client authorization and do not fetch arbitrary URLs',async t=>{
 let allowed=false;let stored={_id:id,lead:id,url:'https://untrusted.example/file.xlsx'};
 t.mock.method(Upload,'findOne',()=>query(stored));t.mock.method(Lead,'exists',async()=>allowed?{_id:id}:null);
 t.mock.method(spaces,'get',async()=>assert.fail('Unauthorized storage read'));
 let res=response();await staff.preview({params:{id},user:{_id:id,role:'admin'}},res);assert.equal(res.code,403);
 allowed=true;res=response();await staff.preview({params:{id},user:{_id:id,role:'admin'}},res);assert.equal(res.code,409);
});

test('an Excel with unrelated headers is accepted unchanged and its validation reaches the account-team notification',async t=>{
 const ExcelJS=require('exceljs');const workbook=new ExcelJS.Workbook();workbook.addWorksheet('Client raw data').addRows([['Unrelated heading','Other heading'],['Client data',123]]);const bytes=Buffer.from(await workbook.xlsx.writeBuffer());
 const applicants=require('../src/services/clientPortalApplicantTypes');const notifications=require('../src/services/clientPortalUploadNotifications');
 t.mock.method(applicants,'applicantTypes',async()=>['Producer']);
 let notified;t.mock.method(notifications,'notifyUpload',async row=>{notified=row;return{sent:1,failed:0};});
 t.mock.method(Lead,'exists',async()=>({_id:id}));
 t.mock.method(spaces,'uploadBuffer',async uploaded=>{assert.deepEqual(uploaded,bytes);return{url:'https://example.test/raw.xlsx',storageKey:'spaces:crm/client-portal/raw.xlsx'};});
 t.mock.method(Upload,'create',async row=>({...row,_id:id,createdAt:new Date()}));t.mock.method(Upload,'updateOne',async()=>({}));
 t.mock.method(reviews,'registerUpload',async()=>({_id:'review1',status:'received'}));
 const controllerPath=require.resolve('../src/controllers/clientPortalUploadController');delete require.cache[controllerPath];const controller=require(controllerPath);
 const res=response();await controller.create({params:{lead:id,kind:'excel'},body:{applicantType:'Producer'},clientEmail:'client@example.test',file:{originalname:'raw.xlsx',buffer:bytes,size:bytes.length}},res);
 assert.equal(res.code,201);assert.equal(res.body.validation.valid,false);assert.equal(res.body.validation.submitted,true);assert.ok(res.body.validation.totalErrors>0);assert.equal(notified.validation.valid,false);assert.equal(res.body.notificationStatus,'sent');
 delete require.cache[controllerPath];
});
