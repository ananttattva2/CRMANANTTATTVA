const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const esbuild = require('../../frontend/node_modules/esbuild');
test('browser hides secondary-role tabs, redirects wrong URLs, hides generic Manager sidebar and refreshes stale roles', async () => {
  const bundle = await esbuild.build({ stdin: { resolveDir: path.resolve(__dirname, '../../frontend'), loader: 'jsx', contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client'; import {MemoryRouter, Routes, Route, useLocation} from 'react-router-dom';
    import Guard from './src/components/ProtectedRoute'; import Tabs from './src/components/dashboard/DashboardViewTabs'; import Sidebar from './src/components/dashboard/Sidebar';
    localStorage.setItem('user', JSON.stringify(window.cachedUser || window.serverUser));
    function App(){const location=useLocation();return <><output id="path">{location.pathname}</output><Sidebar currentUser={window.cachedUser || window.serverUser}/><Routes>
      <Route path="/summary-dashboard" element={<Guard dashboardView="sales"><div id="sales-page"><Tabs/>Sales page</div></Guard>}/>
      <Route path="/summary-dashboard/operations" element={<Guard dashboardView="operations"><div id="ops-page"><Tabs/>Operations page</div></Guard>}/>
      <Route path="/sales/lead-pipeline" element={<Guard dashboardView="sales"><div id="pipeline-page">Revenue pipeline</div></Guard>}/>
      <Route path="/overall-dashboard" element={<div id="other-page">Other workspace</div>}/></Routes></>}
    createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={[window.entry]}><App/></MemoryRouter>);
  ` }, bundle: true, write: false, format: 'iife', loader: { '.css': 'empty' }, plugins: [{ name: 'isolated-fixtures', setup(build) {
    build.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
    build.onResolve({ filter: /AnnouncementGate$|BrandLoader$/ }, args => ({ path: args.path.endsWith('AnnouncementGate') ? 'gate' : 'loader', namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'jsx', resolveDir: path.resolve(__dirname, '../../frontend'), contents: args.path === 'api' ? `
      export const hasStoredAuthToken=()=>true; export const clearStoredSession=()=>{}; export const storeSessionUser=user=>localStorage.setItem('user',JSON.stringify(user));
      export default {get:async url=>({data:url==='/auth/me'?{user:window.serverUser}:{ok:true,count:0}})};
    ` : args.path === 'gate' ? `export default function Gate({children}){return children}` : `import React from 'react';export default function Loader(){return <span>Checking access</span>}` }));
  } }] });
  const puppeteer = require('puppeteer'); const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    for (const profile of [
      { user: { role: 'sales', roles: ['sales','operation'] }, entry: '/sales/lead-pipeline', path: '/sales/lead-pipeline', tabs: [], sidebar: true },
      { user: { role: 'operation', roles: ['operation','sales'] }, entry: '/sales/lead-pipeline', path: '/summary-dashboard/operations', tabs: ['Operations dashboard'], sidebar: true },
      { user: { role: 'manager', roles: ['manager','sales'] }, entry: '/sales/lead-pipeline', path: '/overall-dashboard', tabs: [], sidebar: false },
      { user: { role: 'admin' }, entry: '/sales/lead-pipeline', path: '/sales/lead-pipeline', tabs: [], sidebar: true },
      { user: { role: 'sales', roles: ['sales','operation'] }, entry: '/summary-dashboard/operations', path: '/summary-dashboard', tabs: ['Sales dashboard'], sidebar: true },
      { user: { role: 'operation', roles: ['sales','operation'] }, entry: '/summary-dashboard', path: '/summary-dashboard/operations', tabs: ['Operations dashboard'], sidebar: true },
      { user: { role: 'manager', roles: ['manager','sales'], team: 'Sales' }, entry: '/summary-dashboard', path: '/overall-dashboard', tabs: [], sidebar: false },
      { user: { role: 'admin' }, entry: '/summary-dashboard/operations', path: '/summary-dashboard/operations', tabs: ['Sales dashboard','Operations dashboard'], sidebar: true },
      { user: { role: 'operation', roles: ['sales'] }, cached: { role: 'sales', roles: ['operation'] }, entry: '/summary-dashboard', path: '/summary-dashboard/operations', tabs: ['Operations dashboard'], sidebar: true }
    ]) {
      const page = await browser.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.setRequestInterception(true); page.on('request', request => request.respond({ status: 200, contentType: 'text/html', body: '<div id="root"></div>' }));
      await page.goto('http://dashboard-fixture.test');
      await page.evaluate(profile => { window.serverUser = { _id: 'fixture', isActive: true, ...profile.user }; window.cachedUser = profile.cached; window.entry = profile.entry; }, profile);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.waitForFunction(expected => document.querySelector('#path')?.textContent === expected && !!document.querySelector('#sales-page, #ops-page, #other-page, #pipeline-page'), {}, profile.path);
      assert.deepEqual(await page.$$eval('[role="tab"][aria-label$="dashboard"]', nodes => nodes.map(node => node.getAttribute('aria-label'))), profile.tabs);
      await page.evaluate(() => { const button = [...document.querySelectorAll('button')].find(button => button.textContent.includes('Dashboards & Reports')); if (button && button.getAttribute('aria-expanded') !== 'true') button.click(); });
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.includes('User Performance')));
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Summary Dashboard')), profile.sidebar);
      await page.evaluate(() => { const button = document.querySelector('button[aria-label="Lead Management"]'); if (button && button.getAttribute('aria-expanded') !== 'true') button.click(); });
      await page.waitForFunction(() => document.querySelector('button[aria-label="Lead Management"]')?.getAttribute('aria-expanded') === 'true');
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Revenue Pipeline')), ['sales','admin','superadmin'].includes(profile.user.role));
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});
