const test = require('node:test');
const assert = require('node:assert/strict');
const Team = require('../src/models/Team');
const User = require('../src/models/User');
const cache = require('../src/services/crmCache');
const controller = require('../src/controllers/teamController');
const userId = '64b000000000000000000001';
const first = '64b000000000000000000002';
const second = '64b000000000000000000003';
function setup(t, leadership = []) {
 const writes = [];
 const user = { teamId: first, save: async () => writes.push('saved') };
 t.mock.method(User, 'findById', async () => user);
 t.mock.method(Team, 'find', query => query.$or ? { select: async () => leadership.map(_id => ({ _id })) } : Promise.resolve(query._id.$in.map(_id => ({ _id, name: `Team ${_id}`, manager: userId }))));
 t.mock.method(Team, 'updateMany', async (filter, update) => writes.push({ filter, update }));
 t.mock.method(cache, 'invalidateCrmCache', async () => {});
 const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
 return { writes, user, res };
}
test('one user can be assigned to multiple teams while retaining their primary team', async t => {
 const { writes, user, res } = setup(t);
 await controller.setUserTeams({ params: { userId }, body: { teamIds: [first, second, second] } }, res);
 assert.equal(res.statusCode, 200);
 assert.equal(user.teamId, first);
 assert.deepEqual(writes[1].filter._id.$in, [first, second]);
 assert.deepEqual(writes[1].update, { $addToSet: { members: userId } });
 assert.deepEqual(writes[0].filter._id.$nin, [first, second]);
});
test('team leadership cannot be silently removed from user assignment', async t => {
 const { writes, res } = setup(t, [first]);
 await controller.setUserTeams({ params: { userId }, body: { teamIds: [second] } }, res);
 assert.equal(res.statusCode, 400); assert.equal(writes.length, 0);
});
test('clearing memberships clears the legacy primary team fields', async t => {
 const { user, res } = setup(t);
 await controller.setUserTeams({ params: { userId }, body: { teamIds: [] } }, res);
 assert.equal(res.statusCode, 200); assert.equal(user.teamId, undefined); assert.equal(user.team, 'No team assigned');
});
test('invalid team IDs are rejected before database changes', async t => {
 const { writes, res } = setup(t);
 await controller.setUserTeams({ params: { userId }, body: { teamIds: ['bad'] } }, res);
 assert.equal(res.statusCode, 400); assert.equal(writes.length, 0);
});
