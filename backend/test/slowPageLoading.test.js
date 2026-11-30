const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const page = name => fs.readFileSync(path.resolve(__dirname, `../../frontend/src/pages/${name}.jsx`), 'utf8');

test('Hot Lead rows display without waiting for staff or profile requests', { timeout: 2000 }, async () => {
  const source = page('LeadGeneration');
  const code = source.slice(source.indexOf('  async function loadPage()'), source.indexOf('  const lastDirectoryParams'));
  const calls = [];
  let displayed = false;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const context = { location: { search: '' }, viewMode: 'list', viewLead: null, leadListRequestRef: { current: 0 }, leadMetadataRequestRef: { current: 0 }, URLSearchParams,
    API_ENDPOINTS: { auth: { me: 'me' }, leads: { assignmentUsers: 'users', list: 'leads' } },
    api: { get(url, options) { calls.push({ url, options }); return url === 'leads' ? Promise.resolve({ data: { leads: [{ leadCode: 'FAST' }] } }) : pending.then(() => ({ data: { user: { name: 'User' }, users: [] } })); } },
    setLoading() {}, setError() {}, setCurrentUser() {}, setStaff() {}, setAllCcpLeads() {}, setLeads(rows) { displayed = rows[0]?.leadCode === 'FAST'; }, setLeadPagination() {}, setLeadSummary() {},
    loadLeadReferenceData() { assert.fail('Form data must not block the directory'); }
  };
  vm.createContext(context); vm.runInContext(code, context);
  const load = context.loadPage();
  assert.deepEqual(calls.map(row => row.url), ['me', 'users', 'leads']);
  assert.equal(calls[2].options.params.directory, true);
  assert.equal(calls[2].options.params.limit, 10);
  await load;
  assert.equal(displayed, true, 'lead rows must display while profile and staff are unresolved');
  assert.equal(calls[1].options.params.view, 'directory');
  release();
});

test('Pending Approval starts the special/PO feed alongside primary reads and preserves pagination on live refresh', async () => {
  const source = page('PendingApproval');
  const code = source.slice(source.indexOf('  async function loadPage(options'), source.indexOf('  function requestClientDecision'));
  const calls = [], resets = [];
  let poVisible = false, clientTotal;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const context = { loadRequestRef: { current: 0 }, currentUser: {}, cachedApprovalData: null, readPendingApprovalCache: () => null,
    PENDING_APPROVAL_AUTH_TIMEOUT_MS: 4500, PENDING_APPROVAL_DATA_TIMEOUT_MS: 20000,
    API_ENDPOINTS: { auth: { me: 'me' }, clients: { pendingApprovals: 'approvals', list: 'directory' }, leads: { duplicateApprovals: 'special' } },
    api: { get(url, options) { calls.push(url); return options?.params?.type === 'purchase_order' ? Promise.resolve({ data: { approvals: [{ type: 'purchase_order', normalizedPoRows: [] }] } }) : pending.then(() => ({ data: { pendingClients: [], pendingQuotations: [], approvals: [], summary: { total: 242 } } })); } },
    console: { info() {}, groupCollapsed() {}, table() {}, groupEnd() {}, error() {} },
    applyBulkLeadCreators: rows => rows, applyBulkQuotationOwners: rows => rows, hydratePurchaseOrderApprovals: rows => rows, normalizeApprovalPoRows: () => [],
    storeSessionUser() {}, writePendingApprovalCache() {}, setLoading() {}, setError() {}, setCurrentUser() {}, setPendingClients() {}, setTotalClientCount(value) { clientTotal = value; }, setPendingQuotations() {}, setDebugInfo() {},
    setClientPage: () => resets.push('clients'), setQuotePage: () => resets.push('quotes'), setPoPage: () => resets.push('po'),
    setDuplicateLeadApprovals() {}, setServiceApprovals() {}, setRoyaltyApprovals() {}, setTemporaryApprovals() {}, setPoApprovals(rows) { poVisible = rows.length === 1; }, setPoLoading() {}
  };
  vm.createContext(context); vm.runInContext(code, context);
  const load = context.loadPage({ force: true, silent: true });
  assert.deepEqual(calls, ['special', 'special', 'me', 'approvals', 'directory']);
  await new Promise(setImmediate);
  assert.equal(poVisible, true, 'PO feed must display while Clients/Quotations, profile and special feeds remain unresolved');
  release(); await load;
  assert.equal(clientTotal, 242);
  assert.deepEqual(resets, []);
});

test('sidebar Lead Open/Close renders from review leads without waiting for quotation prices', async () => {
  const source = page('PendingLeads');
  const code = source.slice(source.indexOf('  async function load('), source.indexOf('  useEffect(() => { load(); }'));
  const calls = [];
  let assignedRows, error;
  const context = {
    loadRequestRef: { current: 0 }, quotationRequestRef: { current: 0 },
    API_ENDPOINTS: { auth: { me: 'me' }, leads: { list: 'leads' }, quotations: { list: 'quotes' } },
    api: { get(url, config) { calls.push({ url, config }); return url === 'leads'
      ? Promise.reject(new Error('timeout')) : Promise.resolve({ data: { user: {}, quotations: [] } }); } },
    setLoading() {}, setCurrentUser() {}, setQuotations() {}, setLeads: rows => { assignedRows = rows; }, setError: message => { error = message; }
  };
  vm.createContext(context); vm.runInContext(code, context);
  await context.load({ silent: true });
  assert.equal(calls.find(row => row.url === 'leads').config.params.view, 'review');
  assert.equal(calls.some(row => row.url === 'quotes'), false);
  assert.equal(assignedRows, undefined);
  assert.ok(error.includes('Unable to refresh'));
  await context.loadQuotations();
  assert.equal(calls.find(row => row.url === 'quotes').config.params.view, 'lead-review');
});

test('temporary lead review uses one lightweight snapshot request instead of serial pages', () => {
  const hook = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/hooks/useTemporaryReviewLeads.js'), 'utf8');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/temporaryLeadController.js'), 'utf8');
  assert.match(hook, /view: 'review', snapshot: 'true'/);
  assert.doesNotMatch(hook, /do \{/);
  assert.match(controller, /req\.query\.view === 'review' && req\.query\.snapshot === 'true'/);
  assert.match(controller, /tempLeadCode clientName status(?: isActive)? createdAt createdBy createdByName createdByEmail followUpRemarks/);
});
