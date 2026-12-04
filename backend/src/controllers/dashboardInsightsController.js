const { isActiveUser } = require('../../../shared/activeUsers.cjs');
const { mergeManagerStaffAllocations, dashboardStatusClient } = require('../services/managerStaffAllocations');
const Client = require('../models/Client');
const Lead = require('../models/Lead');
const PurchaseData = require('../models/PurchaseData');
const Quotation = require('../models/Quotation');
const SalesData = require('../models/SalesData');
const User = require('../models/User');
const AnnualReturn = require('../models/AnnualReturn');
const ArComplianceReview = require('../models/ArComplianceReview');
const Team = require('../models/Team');
const { loadPurchaseOrders } = require('./purchaseOrderController');
const { getVisibleUserScope, ownerFilter } = require('../utils/visibilityScope');
const { loadOverallRecords } = require('../services/overallDashboardData');
const { loadDashboardAssignments, hydratePortfolioLeadAccounts, createDashboardCache, leadProjection } = require('../services/dashboardReadModel');
const { allocatedOwnerKeyGroups } = require('../services/overallDashboardUsers');
const cachedOverallRecords = createDashboardCache({ name: 'overall-records' });
const cachedAssignmentReviews = createDashboardCache({ name: 'assignment-reviews' });
const cachedMonthlyPurchaseOrders = createDashboardCache({ name: 'monthly-purchase-orders' });
const { overallLeadFilter } = require('../services/overallDashboardVisibility');
const { userHasAnyRole } = require('../utils/userRoles');
const { clientMasterSourceRecordFilter } = require('../services/clientMasterVisibility');
const {
  getAdminCreatedLeadReferences,
  getAssignmentDashboardLeadReferences,
  dashboardLeadExclusionFilter,
  dashboardClientExclusionFilter
} = require('../services/dashboardTestLeadExclusion');

function combineFilters(...filters) {
  const active = filters.filter((filter) => filter && Object.keys(filter).length);
  return active.length > 1 ? { $and: active } : active[0] || {};
}

const text = (value) => String(value?._id || value?.id || value || '').trim();

function countBy(rows, key) {
  const totals = new Map();
  rows.forEach((row) => {
    const value = String(row[key] || 'Not specified').trim() || 'Not specified';
    totals.set(value, (totals.get(value) || 0) + 1);
  });
  return [...totals.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

async function visibleUsers(scope, requester) {
  const filter = scope === null ? { isActive: { $ne: false } } : { _id: { $in: scope.ids }, isActive: { $ne: false } };
  const users = await require('../services/crmCache').getCrmCache().remember(`dashboard-users:${require('mongoose').mongo.BSON.EJSON.stringify(filter)}`, () => User.find(filter).select('_id crmUserId name email role roles managerId teamId isActive').sort({ name: 1 }).maxTimeMS(10000).lean());
  if (!users.length && requester?._id && isActiveUser(requester)) return [{ _id: requester._id, name: requester.name, email: requester.email, role: requester.role }];
  return users.filter(isActiveUser);
}

exports.purchaseOrders = async (req, res) => {
  try {
  const monthly = req.query?.view === 'monthly';
  const scope = await getVisibleUserScope(req.user);
  const accessFilter = ownerFilter(scope, 'createdBy', 'assignedTo', [
    'createdByCrmUserId', 'createdByEmail', 'createdByName', 'assignedToText',
    'assignedStaffText', 'assignedStaffEmail', 'assignments.assignedToText',
    'assignments.assignedToEmail', 'serviceSelections.createdByCrmUserId',
    'serviceSelections.createdByEmail', 'serviceSelections.createdByName',
    ...(monthly ? ['generatedForName', 'generatedForEmail', 'createdOnBehalfOfName', 'createdOnBehalfOfEmail'] : [])
  ], ['assignedStaff', 'assignments.assignedTo', 'assignments.assignedStaff', ...(monthly ? ['generatedForUser', 'createdOnBehalfOfUser'] : [])]);
  const testLeadReferences = monthly
    ? await getAssignmentDashboardLeadReferences()
    : await getAdminCreatedLeadReferences();
  const leadFilter = combineFilters(accessFilter, dashboardLeadExclusionFilter(testLeadReferences));
  const [loadedRecords, users] = await Promise.all([
    monthly
      ? cachedMonthlyPurchaseOrders(JSON.stringify(leadFilter), () => loadPurchaseOrders({ Lead, Client, Quotation, User }, leadFilter, { monthly: true }))
      : loadPurchaseOrders({ Lead, Client, Quotation }, leadFilter),
    monthly ? Promise.resolve([]) : visibleUsers(scope, req.user)
  ]);
  const allowedIds = new Set((scope?.ids || []).map(text));
  const allowedIdentities = new Set((scope?.identities || []).map((value) => String(value).trim().toLowerCase()));
  const records = scope === null ? loadedRecords : loadedRecords.filter((record) => (
    allowedIds.has(text(record.ownerId)) || allowedIdentities.has(String(record.ownerName || '').trim().toLowerCase())
    || (monthly && (allowedIds.has(text(record.leadOwnerId)) || allowedIdentities.has(String(record.leadOwnerName || '').trim().toLowerCase())))
  ));
  if (req.query?.view === 'monthly') {
    return res.json({
      ok: true,
      scope: scope === null ? 'all' : 'role-scoped',
      records: records.map(({ id, leadId, clientId, clientName, leadOwnerId, leadOwnerName, poNumber, poDate, poAmount, approvalStatus, applicantType, subApplicantType }) => ({
        id, leadId, clientId, clientName, ownerId: leadOwnerId || null, ownerName: leadOwnerName || 'Unassigned', poNumber, poDate, poAmount, approvalStatus, applicantType, subApplicantType
      }))
    });
  }
  const userMap = new Map(users.map((user) => [text(user), user]));
  const grouped = new Map(users.map((user) => [text(user), { userId: text(user), userName: user.name || user.email, role: user.role || '', clientIds: new Set(), total: 0, open: 0, closed: 0, amount: 0 }]));
  records.forEach((record) => {
    const ownerId = text(record.ownerId);
    if (!grouped.has(ownerId)) grouped.set(ownerId || 'unassigned', { userId: ownerId, userName: record.ownerName || 'Unassigned', role: userMap.get(ownerId)?.role || '', clientIds: new Set(), total: 0, open: 0, closed: 0, amount: 0 });
    const row = grouped.get(ownerId || 'unassigned');
    row.clientIds.add(record.clientId || record.leadId);
    row.total += 1;
    row.amount += Number(record.poAmount) || 0;
    if (record.approvalStatus === 'APPROVED') row.closed += 1;
    else row.open += 1;
  });
  const userRows = [...grouped.values()].map(({ clientIds, ...row }) => ({ ...row, clients: clientIds.size })).filter((row) => row.total || row.clients);
  return res.json({
    ok: true,
    scope: scope === null ? 'all' : 'role-scoped',
    summary: {
      total: records.length,
      open: records.filter((row) => row.approvalStatus !== 'APPROVED').length,
      closed: records.filter((row) => row.approvalStatus === 'APPROVED').length,
      clients: new Set(records.map((row) => row.clientId || row.leadId)).size,
      amount: records.reduce((sum, row) => sum + (Number(row.poAmount) || 0), 0)
    },
    applicantTypes: countBy(records, 'applicantType'),
    subApplicantTypes: countBy(records, 'subApplicantType'),
    users: userRows.sort((a, b) => b.total - a.total || a.userName.localeCompare(b.userName)),
    records: records.sort((a, b) => new Date(b.poReceivedDate || 0) - new Date(a.poReceivedDate || 0))
  });
  } catch (error) {
    console.error('[purchase-order-dashboard] read failed', { name: error.name, code: error.code });
    return res.status(503).json({ ok: false, error: 'Purchase order data is temporarily unavailable. Please refresh and retry.' });
  }
};

exports.purchaseSales = async (req, res) => {
  const scope = await getVisibleUserScope(req.user);
  const accessFilter = ownerFilter(scope, 'createdBy', 'adminControls.assignedTo', [
    'data.importMeta.assignedTo', 'data.importMeta.user', 'data.importMeta.userName',
    'data.importMeta.createdBy', 'data.importMeta.createdByEmail'
  ]);
  const testLeadReferences = await getAdminCreatedLeadReferences();
  const clientFilter = combineFilters(accessFilter, dashboardClientExclusionFilter(testLeadReferences));
  const [clients, users] = await Promise.all([
    Client.find(clientFilter).select('_id createdBy adminControls.assignedTo data.basic.clientLegalName data.basic.tradeName data.importMeta.companyName').lean(),
    visibleUsers(scope, req.user)
  ]);
  const clientIds = clients.map((client) => client._id);
  const [purchases, sales] = await Promise.all([
    PurchaseData.find({ clientId: { $in: clientIds } }).select('clientId financialYear calculatedStatus managerVerificationStatus complianceVerificationStatus submittedBy createdBy updatedAt').lean(),
    SalesData.find({ clientId: { $in: clientIds } }).select('clientId financialYear calculatedStatus managerVerificationStatus complianceVerificationStatus submittedBy createdBy updatedAt').lean()
  ]);
  const purchaseByClient = new Map();
  const salesByClient = new Map();
  purchases.forEach((row) => purchaseByClient.set(text(row.clientId), [...(purchaseByClient.get(text(row.clientId)) || []), row]));
  sales.forEach((row) => salesByClient.set(text(row.clientId), [...(salesByClient.get(text(row.clientId)) || []), row]));
  const details = clients.map((client) => {
    const clientId = text(client);
    const purchaseRows = purchaseByClient.get(clientId) || [];
    const salesRows = salesByClient.get(clientId) || [];
    const ownerId = text(client.adminControls?.assignedTo || client.createdBy);
    return {
      clientId,
      clientName: client.data?.basic?.clientLegalName || client.data?.basic?.tradeName || client.data?.importMeta?.companyName || 'Untitled client',
      ownerId,
      purchaseCount: purchaseRows.length,
      salesCount: salesRows.length,
      purchaseStatus: purchaseRows[0]?.calculatedStatus || 'Not started',
      salesStatus: salesRows[0]?.calculatedStatus || 'Not started',
      financialYears: [...new Set([...purchaseRows, ...salesRows].map((row) => row.financialYear).filter(Boolean))]
    };
  });
  const userMap = new Map(users.map((user) => [text(user), user]));
  const grouped = new Map(users.map((user) => [text(user), { userId: text(user), userName: user.name || user.email, role: user.role || '', clients: 0, purchased: 0, sales: 0, complete: 0 }]));
  details.forEach((detail) => {
    if (!grouped.has(detail.ownerId)) grouped.set(detail.ownerId || 'unassigned', { userId: detail.ownerId, userName: userMap.get(detail.ownerId)?.name || 'Unassigned', role: userMap.get(detail.ownerId)?.role || '', clients: 0, purchased: 0, sales: 0, complete: 0 });
    const row = grouped.get(detail.ownerId || 'unassigned');
    row.clients += 1;
    row.purchased += detail.purchaseCount;
    row.sales += detail.salesCount;
    if (detail.purchaseCount && detail.salesCount) row.complete += 1;
  });
  return res.json({
    ok: true,
    scope: scope === null ? 'all' : 'role-scoped',
    summary: { clients: clients.length, purchased: purchases.length, sales: sales.length, complete: details.filter((row) => row.purchaseCount && row.salesCount).length },
    users: [...grouped.values()].filter((row) => row.clients || row.purchased || row.sales).sort((a, b) => b.clients - a.clients || a.userName.localeCompare(b.userName)),
    clients: details
  });
};

exports.overall = async (req, res) => {
  const startedAt = Date.now();
  try {
    const scope = await getVisibleUserScope(req.user);
    const testLeadReferences = await getAssignmentDashboardLeadReferences();
    const filter = combineFilters(
      overallLeadFilter(scope),
      dashboardLeadExclusionFilter(testLeadReferences)
    );
    const canViewUsers = userHasAnyRole(req.user, ['admin', 'superadmin', 'manager']);
    const allocatedClientFilter = canViewUsers ? await require('./clientController').clientAccessFilter(req.user) : {};
    const [records, requests, users, teams, snapshot] = await Promise.all([
      cachedOverallRecords(JSON.stringify({ filter, scope }), () => loadOverallRecords(Lead, filter, scope)),
      require('../models/ClientDeactivation').find({ status: 'INACTIVE' }).select('companyKey status').maxTimeMS(10000).lean(),
      canViewUsers ? visibleUsers(scope, req.user) : [],
      canViewUsers ? require('../models/Team').find(scope === null ? {} : { manager: { $in: scope.ids } }).select('_id manager members').maxTimeMS(10000).lean() : [],
      canViewUsers ? loadDashboardAssignments({ Client, Lead }, combineFilters(
        clientMasterSourceRecordFilter(), allocatedClientFilter,
        dashboardClientExclusionFilter(testLeadReferences)
      ), dashboardLeadExclusionFilter(testLeadReferences)) : { clients: [], leads: [] }
    ]);
    const allocatedClients = snapshot.clients;
    const staffLeads = snapshot.leads;
    res.set('Cache-Control', 'private, no-store');
    res.set('Server-Timing', `overall;dur=${Date.now() - startedAt}`);
    const visibility = scope === null ? 'all' : userHasAnyRole(req.user, ['manager']) ? 'team' : 'self';
    return res.json({ ...require('../services/overallDashboard').buildOverall(records, requests, req.query.financialYear), userSections: canViewUsers ? require('../services/overallDashboardUsers').buildUserSections(records, requests, users, teams, mergeManagerStaffAllocations(allocatedClients, staffLeads)) : [], canViewUsers, visibility });
  } catch (error) {
    console.error('[overall-dashboard] load failed', { durationMs: Date.now() - startedAt, name: error.name, code: error.code });
    return res.status(error.code === 50 ? 503 : 500).json({ error: 'Unable to load Application Dashboard. Please refresh and retry.' });
  }
};

exports.annualReturnOperations = async (req, res) => {
  const startedAt = Date.now();
  const diagnosticVersion = 'ar-dashboard-v3';
  let stage = 'scope';
  try {
    res.set('X-Annual-Return-Dashboard', diagnosticVersion);
    const scope = await getVisibleUserScope(req.user);
    stage = 'lead exclusions';
    const excluded = await getAssignmentDashboardLeadReferences();
    stage = 'client visibility';
    const clientVisibility = await require('./clientController').clientAccessFilter(req.user);
    stage = 'assignment snapshot';
    const clientFilter = combineFilters(clientMasterSourceRecordFilter(), clientVisibility, dashboardClientExclusionFilter(excluded));
    const leadFilter = combineFilters(overallLeadFilter(scope), dashboardLeadExclusionFilter(excluded));
    const [snapshotResult, usersResult] = await Promise.allSettled([
      loadDashboardAssignments({ Client, Lead }, clientFilter, leadFilter),
      visibleUsers(scope, req.user)
    ]);
    let snapshot = snapshotResult.status === 'fulfilled' ? snapshotResult.value : null;
    const users = usersResult.status === 'fulfilled' && usersResult.value.length
      ? usersResult.value
      : [{ _id: req.user._id, name: req.user.name, email: req.user.email, role: req.user.role }];
    if (usersResult.status === 'rejected') console.warn('[annual-return-operations-dashboard] user directory fallback', {
      name: usersResult.reason?.name, code: usersResult.reason?.code, message: usersResult.reason?.message
    });
    if (!snapshot) {
      console.warn('[annual-return-operations-dashboard] compact Client Master snapshot failed; using authorised lead fallback', {
        name: snapshotResult.reason?.name, code: snapshotResult.reason?.code, message: snapshotResult.reason?.message
      });
      stage = 'lead assignment fallback';
      const fallback = await Promise.allSettled([
        Lead.aggregate([{ $match: leadFilter }, { $project: leadProjection }]).option({ maxTimeMS: 12000 })
      ]);
      if (fallback[0].status === 'rejected') console.warn('[annual-return-operations-dashboard] lead fallback failed', {
        name: fallback[0].reason?.name, code: fallback[0].reason?.code, message: fallback[0].reason?.message
      });
      snapshot = { clients: [], leads: fallback[0].status === 'fulfilled' ? fallback[0].value : [] };
    }
    stage = 'assignment merge';
    const assignedClients = mergeManagerStaffAllocations(snapshot.clients, snapshot.leads);
    stage = 'lead account IDs';
    const accountClients = req.query?.export === 'true'
      ? await hydratePortfolioLeadAccounts(Lead, assignedClients, leadFilter, { includeServiceProfiles: true })
      : assignedClients;
    const mongoose = require('mongoose');
    const validObjectIds = values => [...new Map(values
      .filter(value => value && mongoose.isValidObjectId(value))
      .map(value => [String(value), value])).values()];
    const clientIds = validObjectIds(assignedClients
      .filter(client => !client.assignmentOnly)
      .map(client => client._id));
    const teamIds = validObjectIds(users.map(user => user.teamId));
    const userIds = validObjectIds(users.map(user => user._id));
    stage = 'supporting records';
    const supporting = await Promise.allSettled([
      clientIds.length
        ? AnnualReturn.find({ client: { $in: clientIds } }).select('client clientKey annualYear status filings approvalWorkflow savedAt updatedAt').maxTimeMS(10000).lean()
        : Promise.resolve([]),
      clientIds.length
        ? Client.find({ _id: { $in: clientIds } }).select('_id data.annualReturn.filings').maxTimeMS(10000).lean()
        : Promise.resolve([]),
      teamIds.length || userIds.length
        ? Team.find({ $or: [{ _id: { $in: teamIds } }, { manager: { $in: userIds } }] }).select('_id name manager members').maxTimeMS(10000).lean()
        : Promise.resolve([])
    ]);
    const labels = ['Annual Return filings', 'embedded client filings', 'teams'];
    supporting.forEach((result, index) => {
      if (result.status === 'rejected') console.warn('[annual-return-operations-dashboard] optional lookup failed', {
        lookup: labels[index], name: result.reason?.name, code: result.reason?.code, message: result.reason?.message
      });
    });
    const [annualReturns, clientFilings, teams] = supporting.map(result => result.status === 'fulfilled' ? result.value : []);
    stage = 'dashboard aggregation';
    const dashboard = require('../services/annualReturnOperationsDashboard');
    const records = dashboard.buildRecords({
      clients: accountClients,
      leads: snapshot.leads,
      users,
      teams,
      filings: dashboard.filingIndex(annualReturns, clientFilings)
    });
    const result = dashboard.buildDashboard(records, req.query || {});
    if (req.query?.view === 'purchase-sales') {
      stage = 'purchase and sales workflow summary';
      const workflowClientIds = validObjectIds(records.flatMap(record => record.sourceClientIds || [record.clientId]));
      const workflowFilter = { clientId: { $in: workflowClientIds }, financialYear: result.selectedYear };
      const workflowProjection = 'clientId financialYear checklist baseUpload.importStatus portalUpload.importStatus managerVerificationStatus complianceVerificationStatus createdAt updatedAt';
      const [purchases, sales, annualReviews] = workflowClientIds.length ? await Promise.all([
        PurchaseData.find(workflowFilter).select(workflowProjection).maxTimeMS(15000).lean(),
        SalesData.find(workflowFilter).select(workflowProjection).maxTimeMS(15000).lean(),
        ArComplianceReview.find({ client: { $in: workflowClientIds }, financialYear: result.selectedYear }).select('client financialYear managerStatus status managerDecidedAt decidedAt').maxTimeMS(15000).lean()
      ]) : [[], [], []];
      result.purchaseSales = dashboard.purchaseSalesSummary(records, result.selectedYear, req.query || {}, purchases, sales, annualReviews);
    }
    res.set('Cache-Control', 'private, no-store');
    res.set('Server-Timing', `annual-return-operations;dur=${Date.now() - startedAt}`);
    return res.json(result);
  } catch (error) {
    console.error('[annual-return-operations-dashboard] load failed', { stage, durationMs: Date.now() - startedAt, name: error.name, code: error.code, message: error.message, stack: error.stack });
    return res.status(error.code === 50 ? 503 : 500).json({
      error: 'Unable to load the Annual Return operations dashboard. Please refresh and retry.',
      diagnostic: { version: diagnosticVersion, stage, code: String(error.code || error.name || 'UNKNOWN') },
      ...(process.env.NODE_ENV === 'production' ? {} : { detail: error.message })
    });
  }
};

exports.uploadTracker = async (req, res) => {
  const startedAt = Date.now();
  try {
    const serviceType = String(req.query.serviceType || '').trim();
    if (serviceType && !['annual', 'registration'].includes(serviceType)) return res.status(400).json({ error: 'Invalid serviceType' });
    const financialYear = String(req.query.financialYear || '').trim();
    if (req.query.assignmentsOnly !== 'true' && !/^20\d{2}-\d{2}$/.test(financialYear)) return res.status(400).json({ error: 'Valid financialYear (YYYY-YY) is required.' });
    const scope = await getVisibleUserScope(req.user);
    const excluded = await getAssignmentDashboardLeadReferences();
    const referencesAt = Date.now();
    const [snapshot, users] = await Promise.all([
      loadDashboardAssignments({ Client, Lead }, dashboardClientExclusionFilter(excluded), dashboardLeadExclusionFilter(excluded)),
      visibleUsers(scope, req.user)
    ]);
    const clients = snapshot.clients, staffLeads = snapshot.leads;
    const snapshotAt = Date.now();
    const { STAGES, buildUploadTracker } = require('../services/clientUploadTracker');
    const assignedClients = mergeManagerStaffAllocations(clients.map(dashboardStatusClient), staffLeads);
    const allocated = buildUploadTracker(assignedClients, users, [], []);
    const visibleIds = new Set(allocated.flatMap(user => user.clients.flatMap(client => client.clientIds || [client.clientId])));
    const visibleClients = assignedClients.filter(client => visibleIds.has(String(client._id)));
    if (req.query.assignmentsOnly === 'true') {
      // Portfolio counts need application status, not the full compliance
      // review/SLA histories used by the operations dashboard.
      if (req.query.portfolioOnly === 'true') {
        // The portfolio must include leads with no operations owner (admin-approved PO
        // assigned to a manager but not yet delegated to staff) so they surface under
        // the Unassigned SPOC row. Data scope is enforced by the exclusion filters in
        // loadDashboardAssignments, but we must still drop leads whose permanent owner
        // is outside the requester's visible user set. A client with no permanent/legacy
        // owner is treated as unassigned and remains visible to everyone.
        const visibleIdentities = new Set();
        users.forEach(user => [user._id, user.crmUserId, user.name, user.email].filter(Boolean).forEach(value => visibleIdentities.add(String(value).trim().toLowerCase())));
        const portfolioClients = assignedClients.filter(client => {
          const [permanentOwners] = allocatedOwnerKeyGroups(client);
          if (!permanentOwners.length) return true; // unassigned -> visible to all
          return permanentOwners.some(key => visibleIdentities.has(String(key).trim().toLowerCase()));
        });
        const assignments = await hydratePortfolioLeadAccounts(Lead, portfolioClients, dashboardLeadExclusionFilter(excluded));
        res.set('Cache-Control', 'private, no-store');
        res.set('Server-Timing', `references;dur=${referencesAt - startedAt}, snapshot;dur=${snapshotAt - referencesAt}, assignments;dur=${Date.now() - startedAt}`);
        return res.json({ ok: true, visibility: scope === null ? 'all' : scope.ids.length > 1 ? 'team' : 'own', users, assignments });
      }
      const realIds = visibleClients.filter(client => !client.assignmentOnly).map(client => client._id);
      const loadReviews = () => Promise.all([
        require('../models/ClientComplianceReview').find({ client: { $in: realIds } }).select('client status sections finalRemarks updatedAt').populate('sections.reviewedBy', 'name email').maxTimeMS(15000).lean(),
        require('../models/PendingApproval').find({ type: 'client', source: 'crm', sourceClientId: { $in: realIds.map(String) } }).select('sourceClientId approvalStatus actionAt createdAt reminderFlag redFlagAt greenFlagDeadline correctionStatus correctionStartedAt correctionDueAt correctionBreachedAt correctionDeadlinePolicy').maxTimeMS(15000).lean()
      ]);
      const [reviews, approvals] = req.query.freshReviews === 'true' ? await loadReviews()
        : await cachedAssignmentReviews(JSON.stringify(realIds.map(String).sort()), loadReviews);
      const reviewByClient = new Map(reviews.map(review => [String(review.client), review]));
      const approvalByClient = new Map();
      const decisionTime = approval => new Date(approval?.actionAt || approval?.createdAt || 0).getTime() || 0;
      for (const approval of approvals) {
        const id = String(approval.sourceClientId);
        if (!approvalByClient.has(id) || decisionTime(approval) > decisionTime(approvalByClient.get(id))) {
          approvalByClient.set(id, approval);
        }
      }
      res.set('Cache-Control', 'private, no-store');
      res.set('Server-Timing', `references;dur=${referencesAt - startedAt}, snapshot;dur=${snapshotAt - referencesAt}, reviews;dur=${Date.now() - snapshotAt}, assignments;dur=${Date.now() - startedAt}`);
      return res.json({ ok: true, users, assignments: visibleClients.map(client => ({ ...client, complianceReview: reviewByClient.get(String(client._id)) || null, operationsSla: approvalByClient.get(String(client._id)) || null })) });
    }
    // Load workflows for every assignment in scope before deciding which rows
    // are visible. A saved Purchase/Sales record may be the only reliable owner
    // link after a Lead service id or permanent assignment is edited.
    const trackerClients = assignedClients;
    const filter = { clientId: { $in: trackerClients.filter(client => !client.assignmentOnly).map(client => client._id) }, financialYear };
    const projection = 'clientId financialYear checklist baseUpload.importStatus portalUpload.importStatus managerVerificationStatus complianceVerificationStatus submittedBy createdBy updatedBy createdAt updatedAt';
    const workflowAt = Date.now();
    const [purchases, sales, annualReviews] = await Promise.all([
      PurchaseData.find(filter).select(projection).maxTimeMS(15000).lean(),
      SalesData.find(filter).select(projection).maxTimeMS(15000).lean(),
      ArComplianceReview.find({ client: filter.clientId, financialYear }).select('client financialYear managerStatus status managerDecidedAt decidedAt').maxTimeMS(15000).lean()
    ]);
    const buildAt = Date.now();
    const trackerUsers = buildUploadTracker(trackerClients, users, purchases, sales, { groupBy: serviceType ? 'application' : 'company', serviceType, financialYear, annualReviews });
    res.set('Cache-Control', 'private, no-store');
    res.set('Server-Timing', `references;dur=${referencesAt - startedAt}, snapshot;dur=${snapshotAt - referencesAt}, workflow;dur=${buildAt - workflowAt}, build;dur=${Date.now() - buildAt}, total;dur=${Date.now() - startedAt}`);
    res.json({ ok: true, financialYear, serviceType, scope: scope === null ? 'all' : 'role-scoped', stages: STAGES, users: trackerUsers });
  } catch (error) {
    console.error('Upload tracker failed', { message: error.message });
    res.status(500).json({ error: 'Unable to load client upload tracker.' });
  }
};

// Returns the scoped pending application count for the sidebar notification
// badge. The count reflects the same Application Status Summary "Pending"
// group (AR Action Required, Applied, Under Review, Not Started, Rejected)
// and is scoped by the requester's role: own for operations users, team for
// managers, all for admin/super admin.
exports.pendingCount = async (req, res) => {
  const startedAt = Date.now();
  try {
    const scope = await getVisibleUserScope(req.user);
    const excluded = await getAssignmentDashboardLeadReferences();
    const [snapshot, users] = await Promise.all([
      loadDashboardAssignments({ Client, Lead }, dashboardClientExclusionFilter(excluded), dashboardLeadExclusionFilter(excluded)),
      visibleUsers(scope, req.user)
    ]);
    const assignedClients = mergeManagerStaffAllocations(snapshot.clients.map(dashboardStatusClient), snapshot.leads);
    // Scope to the same portfolio clients used by the Application Dashboard
    // (visible-owned + unassigned), then compute the pending count using the
    // shared frontend summary logic so the badge always matches the table.
    const visibleIdentities = new Set();
    users.forEach(user => [user._id, user.crmUserId, user.name, user.email].filter(Boolean).forEach(value => visibleIdentities.add(String(value).trim().toLowerCase())));
    const portfolioClients = assignedClients.filter(client => {
      const [permanentOwners] = allocatedOwnerKeyGroups(client);
      if (!permanentOwners.length) return true;
      return permanentOwners.some(key => visibleIdentities.has(String(key).trim().toLowerCase()));
    });
    const { buildApplicationPortfolio, applicationServiceSummaryRecords, matchesStatusSummary, PENDING_STATUS_KEYS } = await require('../../../frontend/src/utils/applicationPortfolio.mjs');
    const groups = buildApplicationPortfolio(portfolioClients, users);
    let pending = 0;
    const pendingKeys = [...PENDING_STATUS_KEYS];
    const breakdown = Object.fromEntries(pendingKeys.map(key => [key, 0]));
    for (const group of groups) {
      for (const record of applicationServiceSummaryRecords(group)) {
        for (const key of pendingKeys) {
          if (matchesStatusSummary(record, key)) {
            breakdown[key] += 1;
            pending += 1;
            break;
          }
        }
      }
    }
    res.set('Cache-Control', 'private, no-store');
    res.set('Server-Timing', `pending;dur=${Date.now() - startedAt}`);
    return res.json({ ok: true, count: pending, breakdown, visibility: scope === null ? 'all' : scope.ids.length > 1 ? 'team' : 'own' });
  } catch (error) {
    console.error('Pending count failed', { message: error.message });
    res.status(500).json({ error: 'Unable to load pending count.', count: 0 });
  }
};
