const test = require('node:test'), assert = require('node:assert/strict');
const { canViewPoAmountDashboard, requirePoAmountDashboard } = require('../src/utils/poDashboardAccess');
test('Operations primary/secondary roles cannot see PO amounts; Admin overrides and other roles retain access', () => {
  for (const user of [null, {}, { role: 'operation' }, { role: ' Operations ' }, { role: 'manager', team: 'Operations' }, { role: 'sales', team: { name: 'Operations Team' } }, { role: 'sales', roles: ['operation'] }, { role: 'manager', roles: ['operations'] }]) assert.equal(canViewPoAmountDashboard(user), false);
  for (const user of [{ role: 'sales' }, { role: 'manager' }, { role: 'finance' }, { role: 'accounts' }, { role: 'compliance' },
    { role: 'admin', team: 'Operations', roles: ['operation'] }, { role: 'operation', roles: ['superadmin'] }]) assert.equal(canViewPoAmountDashboard(user), true);
});
test('actual dashboard route denies Operations before cached financial data and preserves operational dashboards', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), express = require('express');
  let cacheCalls = 0, controllerCalls = 0;
  const controller = new Proxy({}, { get: () => (req, res) => { controllerCalls++; res.json({ records: [] }); } });
  const context = { module: { exports: {} }, require(name) {
    if (name === 'express') return express;
    if (name.includes('dashboardInsightsController')) return controller;
    if (name.includes('poDashboardAccess')) return { requirePoAmountDashboard };
    if (name.includes('middleware/auth')) return { requireAuth: (req, res, next) => next(), requireRoles: () => (req,res,next) => next() };
    if (name.includes('constants/roles')) return { ADMIN_ROLES: ['admin','superadmin'] };
    if (name.includes('services/crmCache')) return { cacheRead: (req,res,next) => { cacheCalls++; next(); } };
    throw Error('Unexpected dependency: '+name);
  } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/routes/dashboardInsights.js'),'utf8'),context);
  const router = context.module.exports;
  function call(url,user) {
    cacheCalls=0;controllerCalls=0;
    const res = { code: 200, headers: {}, set(k,v) { this.headers[k]=v; return this; }, status(n) { this.code=n; return this; }, json(body) { this.body=body; return this; } };
    router.handle({ method:'GET',url,headers:{},user },res,error=>{if(error)throw error; throw Error('Route did not match');});
    return res;
  }
  for(const url of ['/purchase-orders','/purchase-orders?view=monthly','/purchase-orders?view=other']) {
    const result=call(url,{role:'operation'});assert.equal(result.code,403);assert.equal(result.headers['Cache-Control'],'private, no-store');assert.equal(cacheCalls,0);assert.equal(controllerCalls,0);assert.equal(result.body.records,undefined);
  }
  for(const user of [{role:'sales'},{role:'admin',roles:['operation']},{role:'operation',roles:['superadmin']}]) {
    assert.equal(call('/purchase-orders?view=monthly',user).code,200);assert.equal(cacheCalls,1);assert.equal(controllerCalls,1);
  }
  for(const url of ['/overall','/upload-tracker','/purchase-sales']) {
    assert.equal(call(url,{role:'operation'}).code,200);assert.equal(controllerCalls,1);
  }
});
