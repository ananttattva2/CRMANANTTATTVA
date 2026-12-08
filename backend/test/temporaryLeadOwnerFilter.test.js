const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const first = '111111111111111111111111', second = '222222222222222222222222';
const rows = [
  { createdBy: first, status: 'DRAFT', pipelineClosedAt: null, isActive: true },
  { createdBy: first, status: 'CONVERTED', isActive: true },
  { createdBy: second, status: 'DRAFT', pipelineClosedAt: null, isActive: true },
  { createdBy: second, status: 'DRAFT', pipelineClosedAt: null, isActive: false },
  { createdBy: null, status: 'DRAFT', pipelineClosedAt: null, isActive: true }
];
function matches(row, filter) {
  return Object.entries(filter).every(([key, value]) => key === '$and' ? value.every(item => matches(row, item)) :
    value && typeof value === 'object' ? ('$ne' in value ? row[key] !== value.$ne : value.$in.includes(row[key])) : row[key] === value);
}
async function list(query, visible = {}) {
  const source = fs.readFileSync(require.resolve('../src/controllers/temporaryLeadController'), 'utf8');
  const context = { exports: {}, temporaryLeadAccessFilter: async () => visible,
    combineFilters: (...filters) => ({ $and: filters.filter(Boolean) }),
    mongoose: { Types: { ObjectId: { isValid: value => /^[a-f0-9]{24}$/i.test(value) } } },
    TemporaryLead: {
      find: filter => {
        let result = rows.filter(row => matches(row, filter));
        const chain = { populate: () => chain, sort: () => chain, skip: count => { result = result.slice(count); return chain; }, limit: count => { result = result.slice(0, count); return chain; }, lean: async () => result };
        return chain;
      }, countDocuments: async filter => rows.filter(row => matches(row, filter)).length
    }
  };
  vm.runInNewContext(source.slice(source.indexOf('exports.list ='), source.indexOf('exports.reassign =')), context);
  let result; await context.exports.list({ query, user: {} }, { json: value => { result = value; } }); return result;
}
test('selected owner filters rows, pagination and summary counts together', async () => {
  const result = await list({ allocationOwner: second, active: 'active' });
  assert.equal(result.pagination.total, 1);
  assert.equal(result.temporaryLeads[0].createdBy, second);
  assert.equal(result.counts.total, 2);
  assert.equal(result.counts.active, 1);
  assert.equal(result.counts.inactive, 1);
  assert.equal(result.counts.converted, 0);
});
test('unassigned and all users return the corresponding lead universe', async () => {
  assert.equal((await list({ allocationOwner: 'unassigned' })).pagination.total, 1);
  assert.equal((await list({})).pagination.total, 5);
});
test('choosing a different user never bypasses existing visibility restrictions', async () => {
  const result = await list({ allocationOwner: second }, { createdBy: first });
  assert.equal(result.pagination.total, 0);
  assert.equal(result.counts.total, 0);
});
