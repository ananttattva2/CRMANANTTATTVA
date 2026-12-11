const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { summaryDashboardViews, requireSummaryDashboardView } = require('../src/utils/summaryDashboardAccess');
const cases = [
  [{ role: 'sales', roles: ['sales', 'operation'] }, ['sales']],
  [{ role: 'operation', roles: ['operation', 'sales'] }, ['operations']],
  [{ role: 'Sales', roles: ['manager', 'operation', 'sales'] }, ['sales']],
  [{ role: 'Operations', roles: ['sales', 'manager'] }, ['operations']],
  [{ role: 'manager', roles: ['manager', 'sales'], team: 'Sales' }, []],
  [{ role: 'manager', roles: ['operation', 'manager'], team: 'Operations' }, []],
  [{ role: 'accounts', roles: ['sales', 'operation'] }, []],
  [{ roles: ['sales', 'operation'] }, []],
  [{ role: 'sales', isActive: false }, []],
  [{ role: 'admin' }, ['sales', 'operations']],
  [{ role: 'Super Admin' }, ['sales', 'operations']],
  [{ role: 'sales', roles: ['sales', 'superadmin'] }, ['sales', 'operations']]
];
for (const [user, expected] of cases) test('primary dashboard policy: ' + JSON.stringify(user), () => assert.deepEqual(summaryDashboardViews(user), expected));
test('frontend policy matches backend for primary roles and ignores secondary department roles', async () => {
  const frontend = await import('../../frontend/src/utils/summaryDashboardAccess.mjs');
  for (const [user, expected] of cases) assert.deepEqual(frontend.summaryDashboardViews(user), expected);
  assert.equal(frontend.summaryDashboardLanding({ role: 'operation', roles: ['sales'] }), '/summary-dashboard/operations');
  assert.equal(frontend.summaryDashboardLanding({ role: 'manager', roles: ['sales'] }), '/overall-dashboard');
});
test('API guard denies cross-dashboard access before queries or exports', () => {
  for (const [user, expected] of cases) for (const view of ['sales', 'operations']) {
    let passed = false, status;
    const res = { set() {}, status(code) { status = code; return this; }, json(body) { assert.equal(body.code, 'DASHBOARD_ACCESS_DENIED'); } };
    requireSummaryDashboardView(view)({ user, query: { role: view, export: 'true' } }, res, () => { passed = true; });
    assert.equal(passed, expected.includes(view)); if (!passed) assert.equal(status, 403);
  }
});
test('Summary API, service drilldown and Operations export routes apply the primary guard', () => {
  const leads = fs.readFileSync(path.resolve(__dirname, '../src/routes/leads.js'), 'utf8');
  const insights = fs.readFileSync(path.resolve(__dirname, '../src/routes/dashboardInsights.js'), 'utf8');
  assert.ok(leads.includes("'/summary-dashboard', requireAuth, requireSummaryDashboardView('sales'), revenueCtrl.pipeline"));
  assert.ok(leads.includes("'/summary-dashboard/:kind/:id/services', requireAuth, requireSummaryDashboardView('sales'), revenueCtrl.services"));
  assert.ok(insights.includes("'/annual-return-operations', requireAuth, requireSummaryDashboardView('operations')"));
  const app = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/App.jsx'), 'utf8');
  assert.ok(app.includes('path="/summary-dashboard" element={<ProtectedRoute dashboardView="sales">'));
  assert.ok(app.includes('path="/summary-dashboard/operations" element={<ProtectedRoute dashboardView="operations">'));
  const sidebar = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/components/dashboard/Sidebar.jsx'), 'utf8');
  assert.ok(sidebar.includes("item.label === 'Summary Dashboard' && !summaryDashboardViews(sidebarUser).length"));
  assert.ok(sidebar.includes('summaryDashboardLanding(sidebarUser)'));
});

test('Revenue Pipeline page, navigation aliases and APIs use the same Sales primary-role rule', () => {
  const source = file => fs.readFileSync(path.resolve(__dirname, file), 'utf8');
  const routes = source('../src/routes/leads.js'), app = source('../../frontend/src/App.jsx'), sidebar = source('../../frontend/src/components/dashboard/Sidebar.jsx');
  assert.ok(routes.includes("'/pipeline-revenue', requireAuth, requireSummaryDashboardView('sales'), cacheRead"));
  assert.ok(routes.includes("'/pipeline-revenue/:kind/:id/services', requireAuth, requireSummaryDashboardView('sales'), revenueCtrl.services"));
  assert.ok(app.includes('path="/sales/lead-pipeline" element={<ProtectedRoute dashboardView="sales">'));
  assert.ok(sidebar.includes("item.path === '/sales/lead-pipeline' && !summaryDashboardViews(sidebarUser).includes('sales')"));
});
