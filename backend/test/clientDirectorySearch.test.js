const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
test('directory search matches company punctuation variants and eligible linked lead names', async () => {
  let candidates = [{ selectedLead: '012345678901234567890123', data: { importMeta: { leadNumber: 'ATPL-0243' } } }];
  const leadFilters = [];
  const sandbox = { module: { exports: {} }, require(name) {
    if(name === './clientClosedPoDirectory')return { closedPoClientFilter: async (_, options) => { assert.equal(options.requireStaff, true); leadFilters.push(options.leadFilter); return { allowed: true }; } };
    if(name === './crmCache')return { getCrmCache:()=>({remember(){assert.fail('Search must not load the entire directory eligibility set');}}) };
    if(name === 'mongoose')return { isValidObjectId:value=>/^[a-f\d]{24}$/i.test(value) };
    return { find(filter) { assert.equal(filter.$and[0].createdBy,'owner'); const regex=filter.$and[1].$or[0].companyIdentity; assert.equal(regex.test('SARVOTTAM POLYMERS PVT LTD.'),true); assert.equal(regex.test('SARVOTTAM PLASTICS PVT LTD'),false); return { select(){return this;},maxTimeMS(){return this;},lean:async()=>candidates }; } };
  } };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../src/services/clientDirectoryEligibility.js'),'utf8'),sandbox);
  const search = 'SARVOTTAM POLYMERS PVT. LTD';
  await sandbox.module.exports.clientDirectoryEligibilityFilter({ search,baseFilter:{createdBy:'owner'} });
  assert.equal(leadFilters[0].company.test('SARVOTTAM POLYMERS PVT LTD.'), true);
  assert.deepEqual(JSON.parse(JSON.stringify(leadFilters[1])),{$or:[{_id:{$in:['012345678901234567890123']}},{leadCode:{$in:['ATPL-0243']}}]});
  candidates=[];
  const linked=await sandbox.module.exports.clientDirectoryEligibilityFilter({ search,baseFilter:{createdBy:'owner'} });
  assert.deepEqual(JSON.parse(JSON.stringify(linked)),{allowed:true});
  assert.equal(leadFilters.length,3);
});
