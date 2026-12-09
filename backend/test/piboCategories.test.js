const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  PIBO_PARENTS,
  BUILT_IN_PIBO_CATEGORIES,
  inferPiboParent,
  normalizeLegacyPiboCategory,
  normalizedCategoryName,
  validatePiboSelection
} = require('../src/utils/piboCategories');

test('built-in PIBO hierarchy preserves the three standard parents and exact children', () => {
  assert.deepEqual(PIBO_PARENTS, ['PIBO', 'SIMP', 'PWP']);
  assert.deepEqual(BUILT_IN_PIBO_CATEGORIES.PIBO, ['Producer', 'Brand Owner', 'Importer']);
  assert.deepEqual(BUILT_IN_PIBO_CATEGORIES.SIMP, ['Producer (Small & Micro)', 'Importer of Raw Material', 'Manufacturer of Raw Material', 'Seller']);
  assert.deepEqual(BUILT_IN_PIBO_CATEGORIES.PWP, ['PWP', 'Recycler', 'Refurbisher', 'Waste to Energy', 'Waste to Oil', 'Cement Co-processing']);
});

test('actual Excel legacy PIBO codes normalize without losing their meaning', async () => {
  const expected = {
    PRODUCER: ['PIBO', 'Producer'],
    'BRAND OWNER': ['PIBO', 'Brand Owner'],
    IMPORTER: ['PIBO', 'Importer'],
    PWP: ['PWP', 'PWP'],
    RECYCLER: ['PWP', 'Recycler'],
    REFURBISHER: ['PWP', 'Refurbisher'],
    SIMP_PRODUCER: ['SIMP', 'Producer (Small & Micro)'],
    SIMP_IMPORTER_RAW: ['SIMP', 'Importer of Raw Material'],
    SIMP_MANUFACTURER_RAW: ['SIMP', 'Manufacturer of Raw Material'],
    SIMP_SELLER: ['SIMP', 'Seller']
  };
  for (const [raw, [parent, child]] of Object.entries(expected)) {
    assert.deepEqual(normalizeLegacyPiboCategory(raw), { parent, child });
    assert.deepEqual(await validatePiboSelection({ child: raw }), { piboParent: parent, piboCategory: child });
  }
});

test('legacy flat values infer their parent', () => {
  assert.equal(inferPiboParent('Brand Owner'), 'PIBO');
  assert.equal(inferPiboParent('SIMP – Seller'), 'SIMP');
  assert.equal(inferPiboParent('Recycler'), 'PWP');
});

test('normalized custom category key is parent scoped and case insensitive', () => {
  assert.equal(normalizedCategoryName('PWP', ' Custom Category '), 'pwp:custom category');
  assert.notEqual(normalizedCategoryName('PWP', 'Shared'), normalizedCategoryName('PIBO', 'Shared'));
});

test('built-in selection validation rejects invalid parent-child combinations', async t => {
  t.mock.method(require('../src/models/LeadDropdownOption'), 'findOne', () => ({ select(){return this},lean:async()=>null }));
  assert.deepEqual(await validatePiboSelection({ parent: 'PWP', child: 'Recycler' }), { piboParent: 'PWP', piboCategory: 'Recycler' });
  await assert.rejects(() => validatePiboSelection({ parent: 'PIBO', child: 'Recycler' }), /belongs to PWP, not PIBO/);
  await assert.rejects(() => validatePiboSelection({ parent: 'OTHER', child: 'Recycler' }), /configured Applicant Type/);
});

test('both forms use the shared dependent selector and piboParent contract', () => {
  const root = path.resolve(__dirname, '../../frontend/src/pages');
  const lead = fs.readFileSync(path.join(root, 'LeadGeneration.jsx'), 'utf8');
  const quotation = fs.readFileSync(path.join(root, 'Quotations.jsx'), 'utf8');
  assert.match(lead, /PiboDependentSelect/);
  assert.match(quotation, /PiboDependentSelect/);
  assert.match(lead, /piboParent/);
  assert.match(quotation, /piboParent/);
});

test('lead details normalize sub applicant types and omit applicable-services columns', () => {
  const lead = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/LeadGeneration.jsx'), 'utf8');
  const pending = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/pages/PendingLeads.jsx'), 'utf8');
  assert.match(lead, /const detailServices = normalizeLegacyServiceSelections\(activeLead\)/);
  assert.match(lead, /'Applicant Type', 'Sub Applicant Type', 'Services Offered', 'Financial Year'/);
  assert.match(lead, /'Applicant Type', 'Sub Applicant Type', 'Services Offered', 'Lead Closed By'/);
  assert.doesNotMatch(lead, /detailApplicantLabel/);
  assert.match(pending, /row\.subApplicantType \|\| row\.piboCategory/);
  assert.doesNotMatch(pending, /'Applicable Services'/);
});


test('configured Applicant Types accept only their own registered sub options and preserve custom labels',async t=>{
 const Dropdown=require('../src/models/LeadDropdownOption');const Category=require('../src/models/QuotationPiboCategory');
 const catalog=['Manufacturer','Distributor','__proto__','Another:Type'];
 t.mock.method(Dropdown,'findOne',filter=>({select(){return this},lean:async()=>{const name=catalog.find(name=>name.toLowerCase()===filter.normalizedName);return name?{name}:null}}));
 const keys=new Set(['manufacturer:n/a','distributor:dealer','__proto__:n/a','manufacturer:SIMP_SELLER'.toLowerCase()]);
 t.mock.method(Category,'exists',async filter=>keys.has(filter.normalizedName));
 for(const parent of ['Manufacturer',' manufacturer ']) assert.deepEqual(await validatePiboSelection({parent,child:'N/A'}),{piboParent:'Manufacturer',piboCategory:'N/A'});
 assert.deepEqual(await validatePiboSelection({parent:'Distributor',child:'Dealer'}),{piboParent:'Distributor',piboCategory:'Dealer'});
 assert.deepEqual(await validatePiboSelection({parent:'__proto__',child:'N/A'}),{piboParent:'__proto__',piboCategory:'N/A'});
 assert.deepEqual(await validatePiboSelection({parent:'Manufacturer',child:'SIMP_SELLER'}),{piboParent:'Manufacturer',piboCategory:'SIMP_SELLER'});
 await assert.rejects(validatePiboSelection({parent:'Distributor',child:'N/A'}),/not a valid Distributor/);
 await assert.rejects(validatePiboSelection({parent:'Unregistered',child:'N/A'}),/configured Applicant Type/);
 assert.notEqual(normalizedCategoryName('Another:Type','Child'),normalizedCategoryName('Another','Type:Child'));
});

test('custom sub applicant API creates, lists and protects parent-scoped duplicate options',async t=>{
 const controller=require('../src/controllers/quotationController');const Dropdown=require('../src/models/LeadDropdownOption');const Category=require('../src/models/QuotationPiboCategory');
 t.mock.method(Dropdown,'findOne',filter=>({select(){return this},lean:async()=>filter.normalizedName==='manufacturer'?{name:'Manufacturer'}:null}));
 let saved;
 t.mock.method(Category,'create',async body=>{if(saved)throw Object.assign(new Error('duplicate'),{code:11000});saved=body;return body});
 t.mock.method(Category,'find',()=>({sort(){return this},lean:async()=>saved?[saved]:[]}));
 const response=()=>({code:200,status(code){this.code=code;return this},json(body){this.body=body;return this}});
 const req={body:{parent:'manufacturer',name:'N/A'},user:{_id:'507f1f77bcf86cd799439011'}};
 const created=response();await controller.createPiboCategory(req,created);assert.equal(created.code,201);assert.equal(saved.parent,'Manufacturer');
 const listed=response();await controller.listPiboCategories({},listed);assert.ok(listed.body.categories.some(row=>row.parent==='Manufacturer'&&row.name==='N/A'));
 const duplicate=response();await controller.createPiboCategory(req,duplicate);assert.equal(duplicate.code,409);
 const unknown=response();await controller.createPiboCategory({...req,body:{parent:'Unregistered',name:'N/A'}},unknown);assert.equal(unknown.code,400);
 const model=new Category({parent:'Manufacturer',name:'N/A',normalizedName:'manufacturer:n/a'});assert.equal(model.validateSync(),undefined);await model.validate();
 await assert.rejects(new Category({parent:'Unregistered',name:'N/A',normalizedName:'unregistered:n/a'}).validate(),error=>error.name==='ValidationError');
 const Lead=require('../src/models/Lead');assert.equal(Lead.schema.path('piboParent').doValidateSync('Manufacturer',{}),undefined);
 const Quotation=require('../src/models/Quotation');assert.equal(Quotation.schema.path('items').schema.path('piboParent').doValidateSync('Manufacturer',{}),undefined);
});


test('lead and quotation payload cleanup preserves configured custom applicant identity',()=>{
 const leads=require('../src/controllers/leadController')._test;
 const cleaned=leads.cleanBody({company:'Fixture',eprCategory:'EPR - Plastic Waste',applicantType:'Manufacturer',piboParent:'Manufacturer',subApplicantType:'N/A',workflowStatus:'draft'});
 assert.equal(cleaned.piboParent,'Manufacturer');assert.equal(cleaned.subApplicantType,'N/A');assert.equal(leads.shouldValidatePiboSelection(cleaned),true);
 const quote=require('../src/controllers/quotationController')._test.cleanItems([{piboParent:'Manufacturer',piboCategory:'N/A',periodUnit:'annual',servicePeriod:1,serviceStartDate:'2026-04-01',serviceEndDate:'2027-03-31'}]);
 assert.equal(quote[0].piboParent,'Manufacturer');assert.equal(quote[0].piboCategory,'N/A');
 const routes=fs.readFileSync(path.resolve(__dirname,'../src/routes/quotations.js'),'utf8');
 assert.match(routes,/router\.post\('\/pibo-categories', requireAuth, requireRoles\(ADMIN_ROLES\)/);
});
