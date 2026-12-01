const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
test('directory search checks eligibility only for matching client lead references', async () => {
  let candidates = [{ selectedLead: '012345678901234567890123', data: { importMeta: { leadNumber: 'ATPL-0243' } } }];
  let leadFilter, scans = 0;
  const sandbox = { module: { exports: {} }, require(name) {
    if(name === './clientClosedPoDirectory')return { closedPoClientFilter: async (_, options) => { scans++; leadFilter=options.leadFilter; return { allowed: true }; } };
    if(name === './crmCache')return { getCrmCache:()=>({remember(){assert.fail('Search must not load the entire directory eligibility set');}}) };
    if(name === 'mongoose')return { isValidObjectId:value=>/^[a-f\d]{24}$/i.test(value) };
    return { find(filter) { assert.equal(filter.$and[0].createdBy,'owner'); const regex=filter.$and[1].$or[0].companyIdentity; assert.equal(regex.test('A (Co)'),true); assert.equal(regex.test('A Co'),false); return { select(){return this;},maxTimeMS(){return this;},lean:async()=>candidates }; } };
  } };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../src/services/clientDirectoryEligibility.js'),'utf8'),sandbox);
  await sandbox.module.exports.clientDirectoryEligibilityFilter({ search:'A (Co)',baseFilter:{createdBy:'owner'} });
  assert.deepEqual(JSON.parse(JSON.stringify(leadFilter)),{$or:[{_id:{$in:['012345678901234567890123']}},{leadCode:{$in:['ATPL-0243']}}]});
  candidates=[];
  const empty=await sandbox.module.exports.clientDirectoryEligibilityFilter({ search:'A (Co)',baseFilter:{createdBy:'owner'} });
  assert.deepEqual(JSON.parse(JSON.stringify(empty)),{_id:{$in:[]}});
  assert.equal(scans,1);
});
