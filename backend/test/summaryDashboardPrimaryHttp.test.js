const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http'), express = require('express'), jwt = require('jsonwebtoken');
const query = user => ({ select() { return this; }, maxTimeMS() { return this; }, then(resolve, reject) { return Promise.resolve(user).then(resolve, reject); } });
test('actual authenticated routes enforce DB primary role for pages, service drilldowns and exports', async t => {
  const old = process.env.JWT_SECRET; process.env.JWT_SECRET = 'primary-role-fixture-secret';
  t.after(() => old === undefined ? delete process.env.JWT_SECRET : process.env.JWT_SECRET = old);
  let user;
  t.mock.method(require('../src/models/User'), 'findById', () => query(user));
  t.mock.method(require('../src/models/UserSession'), 'updateOne', async () => ({}));
  t.mock.method(require('../src/models/AuditLog'), 'create', async () => ({}));
  t.mock.method(require('../src/services/crmCache'), 'cacheRead', (_req, _res, next) => next());
  const revenue = require('../src/controllers/leadRevenueController');
  t.mock.method(revenue, 'pipeline', (req, res) => res.json({ role: req.user.role }));
  t.mock.method(revenue, 'services', (req, res) => res.json({ role: req.user.role }));
  t.mock.method(require('../src/controllers/dashboardInsightsController'), 'annualReturnOperations', (req, res) => res.json({ role: req.user.role }));
  const app = express(); app.use('/leads', require('../src/routes/leads')); app.use('/insights', require('../src/routes/dashboardInsights'));
  const server = http.createServer(app); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const token = jwt.sign({ sub: '507f1f77bcf86cd799439011', role: 'superadmin' }, process.env.JWT_SECRET);
  const get = (path, auth = true) => new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port: server.address().port, path, agent: false, headers: auth ? { authorization: 'Bearer ' + token, connection: 'close' } : {} }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); }).on('error', reject);
  });
  for (const [profile, sales, operations] of [
    [{ role: 'sales', roles: ['operation', 'sales'] }, 200, 403],
    [{ role: 'operation', roles: ['sales', 'operation'] }, 403, 200],
    [{ role: 'manager', roles: ['manager', 'sales'], team: 'Sales' }, 403, 403],
    [{ role: 'sales', roles: ['sales', 'manager'] }, 200, 403],
    [{ role: 'operation', roles: ['operation', 'manager'] }, 403, 200],
    [{ role: 'admin' }, 200, 200]
  ]) {
    user = { _id: '507f1f77bcf86cd799439011', isActive: true, ...profile };
    assert.equal(await get('/leads/summary-dashboard?role=superadmin'), sales);
    assert.equal(await get('/leads/summary-dashboard/hot/fixture/services'), sales);
    assert.equal(await get('/leads/pipeline-revenue?view=sales-rep-v6&role=sales'), sales);
    assert.equal(await get('/leads/pipeline-revenue/hot/fixture/services'), sales);
    assert.equal(await get('/insights/annual-return-operations?export=true&role=superadmin'), operations);
  }
  assert.equal(await get('/leads/summary-dashboard', false), 401);
  user.isActive = false; assert.equal(await get('/insights/annual-return-operations?export=true'), 401);
});
