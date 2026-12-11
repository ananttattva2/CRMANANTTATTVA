const mongoose = require('mongoose');
const { Config, Identity, Delivery, Report, Approval, Document } = require('../models/TeamsIntegration');
const { admin, id, fail, GUID, enabled, normalizeConfig, dayAt, previousDay } = require('../services/microsoftTeams/policy');
const { canReadDepartment, departmentSnapshot, reportBytes } = require('../services/microsoftTeams/reports');
const { departmentScope } = require('../services/microsoftTeams/automation');
const { userHasAnyRole } = require('../utils/userRoles');
const { claim, ack } = require('../services/microsoftTeams/queue');
const validId = value => mongoose.isValidObjectId(value);
const wrap = handler => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { await handler(req, res); }
  catch (error) { res.status(error.status || (error.name === 'CastError' ? 400 : 503)).json({ error: error.code && typeof error.code === 'string' ? error.code : 'TEAMS_OPERATION_UNAVAILABLE' }); }
};
async function configuration() { return await Config.findById('default').lean() || { enabled: false, approvals: false, testMode: true, reportTime: '16:45', departments: [] }; }
async function departmentAccess(user, key, scope) {
  const config = await configuration(), department = config.departments.find(row => row.key === key);
  if (!department || !await canReadDepartment(user, department) || (scope && !await canReadDepartment(user, scope))) throw fail('DEPARTMENT_ACCESS_DENIED', 403);
  return { config, department };
}
exports.overview = wrap(async (req, res) => {
  const config = await configuration(), canAdmin = admin(req.user);
  const departments = [];
  for (const row of config.departments) if (await canReadDepartment(req.user, row)) departments.push(row);
  const reportRows = await Report.find({ department: { $in: departments.map(row => row.key) } }).select('department date scope createdAt expiresAt').sort({ createdAt: -1 }).limit(50).lean();
  const reports = [];
  for (const row of reportRows) if (await canReadDepartment(req.user, row.scope)) reports.push(row);
  const documents = await Document.find({ department: { $in: departments.map(row => row.key) } }).select('department name mime size scope createdAt').sort({ createdAt: -1 }).limit(50).lean();
  const visibleDocs = [];
  for (const row of documents) if (await canReadDepartment(req.user, row.scope)) visibleDocs.push(row);
  const history = canAdmin ? await Delivery.find().select('kind department state test reference attempts outcomeCode createdAt updatedAt').sort({ createdAt: -1 }).limit(100).lean() : [];
  res.json({ config: { ...config, departments }, reports, documents: visibleDocs, history, canAdmin,
    salesRoster: canAdmin ? await require('../services/departmentResolver').salesRoster() : undefined,
    webhook: canAdmin ? require('../services/microsoftTeams/webhook').status() : undefined,
    canMapIdentity: userHasAnyRole(req.user, ['superadmin']), environmentEnabled: process.env.TEAMS_INTEGRATION_ENABLED === 'true',
    teams: canAdmin ? await require('../models/Team').find().select('_id name').sort({ name: 1 }).lean() : [],
    approvers: canAdmin ? (await require('../models/User').find({ isActive: { $ne: false } }).select('_id name email role roles').lean()).filter(admin) : [],
    identities: canAdmin ? await Identity.find().lean() : [] });
});
exports.saveConfig = wrap(async (req, res) => {
  const old = await configuration(), next = normalizeConfig(req.body, old);
  if (!next.testMode && req.body.liveDeliveryAcknowledged !== true) throw fail('LIVE_DELIVERY_ACKNOWLEDGEMENT_REQUIRED');
  const teamIds = [...new Set(next.departments.flatMap(row => row.crmTeamIds))];
  if (await require('../models/Team').countDocuments({ _id: { $in: teamIds } }) !== teamIds.length) throw fail('UNKNOWN_CRM_TEAM');
  if (next.enabled) await require('../services/microsoftTeams/storage').assertReady();
  const saved = await Config.findOneAndUpdate({ _id: 'default' }, { $set: { ...next, updatedBy: req.user._id } }, { upsert: true, new: true, runValidators: true }).lean();
  res.json({ config: saved });
});
exports.mapIdentity = wrap(async (req, res) => {
  await require('../services/microsoftTeams/storage').assertReady();
  const user = validId(req.body.userId) ? await require('../models/User').findById(req.body.userId).lean() : null;
  if (!user?.isActive || !admin(user)) throw fail('ACTIVE_ADMIN_APPROVER_REQUIRED');
  const tenantId = String(req.body.tenantId || '').toLowerCase(), objectId = String(req.body.objectId || '').toLowerCase(), upn = String(req.body.upn || '').trim().toLowerCase();
  if (!GUID.test(tenantId) || !GUID.test(objectId) || tenantId !== process.env.TEAMS_TENANT_ID || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(upn) || upn.length > 254 || req.body.directoryVerified !== true) throw fail('VERIFY_ENTRA_IDENTITY_AND_TENANT');
  try {
    const saved = await Identity.findOneAndUpdate({ user: user._id }, { $set: { tenantId, objectId, upn, enabled: req.body.enabled !== false, verifiedBy: req.user._id, verifiedAt: new Date() } }, { new: true, upsert: true, runValidators: true }).lean();
    res.json({ identity: saved });
  } catch (error) { if (error.code === 11000) throw fail('MICROSOFT_IDENTITY_ALREADY_MAPPED', 409); throw error; }
});
exports.preview = wrap(async (req, res) => {
  const { department } = await departmentAccess(req.user, req.body.department);
  const date = String(req.body.date || previousDay(dayAt()));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+new Date(`${date}T12:00:00Z`)) || new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date) throw fail('INVALID_DATE');
  const snapshot = await departmentSnapshot(department, date);
  res.json({ dryRun: true, willSend: false, snapshot });
});
async function viewerSnapshot(user, report) {
  if (admin(user)) return report.snapshot;
  const teams = await require('../models/Team').find({ _id: { $in: report.scope.crmTeamIds || [] } }).select('members manager operationHead').lean();
  const { canViewUserWorkReport } = require('../services/userProductivityReport');
  return { ...report.snapshot, staff: report.snapshot.staff.filter(row => canViewUserWorkReport({ requester: user, targetUserId: row.id, operationTeams: teams })) };
}
exports.readReport = wrap(async (req, res) => {
  const report = validId(req.params.id) ? await Report.findById(req.params.id).lean() : null;
  if (!report) throw fail('REPORT_NOT_FOUND', 404);
  await departmentAccess(req.user, report.department, report.scope);
  if (report.department === 'sales' && !await require('../services/microsoftTeams/salesDelivery').revalidate({ department: 'sales', kind: 'report', reference: id(report), scope: report.scope })) throw fail('SALES_REPORT_SCOPE_CHANGED', 409);
  if (+report.expiresAt < Date.now()) throw fail('REPORT_EXPIRED', 410);
  const snapshot = await viewerSnapshot(req.user, report);
  if (!req.query.format) return res.json({ report: { ...report, snapshot } });
  const file = await reportBytes(snapshot, req.query.format);
  res.set('Content-Type', file.mime); res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Disposition', `attachment; filename="${report.department}-${report.date}.${req.query.format}"`); res.send(file.bytes);
});
exports.uploadDocument = wrap(async (req, res) => {
  const { config, department } = await departmentAccess(req.user, req.params.department);
  if (!department.documents) throw fail('DOCUMENT_SHARING_DISABLED', 409);
  const operationId = req.get('X-Teams-Operation-ID');
  if (!GUID.test(operationId || '')) throw fail('IDEMPOTENCY_OPERATION_ID_REQUIRED');
  await require('../services/microsoftTeams/storage').assertReady();
  const file = require('../services/microsoftTeams/documents').validateDocument(req.file);
  let document = await Document.findOne({ createdBy: req.user._id, operationId });
  if (!document) {
    try { document = await Document.create({ ...file, operationId, department: department.key, scope: { ...departmentScope(department), ...(department.key === 'sales' ? { cohort: (await require('../services/departmentResolver').salesRoster()).fingerprint } : {}) }, createdBy: req.user._id,
      shareRequested: enabled(config) && department.enabled && department.audienceReviewed, shareState: enabled(config) && department.enabled && department.audienceReviewed ? 'pending' : 'private', test: config.testMode,
      target: { type: 'channel', teamId: department.teamsTeamId, channelId: department.channelId } }); }
    catch (error) { if (error.code !== 11000) throw error; document = await Document.findOne({ createdBy: req.user._id, operationId }); }
  }
  if (!document || document.sha256 !== file.sha256 || document.department !== department.key) throw fail('DOCUMENT_OPERATION_ID_MISMATCH', 409);
  let queued = false;
  try { queued = await require('../services/microsoftTeams/documents').queueDocument(document, config); }
  catch { /* durable shareRequested state is recovered by the existing tick */ }
  res.status(201).json({ document: { _id: document._id, name: document.name, size: document.size, department: document.department }, queued, pending: document.shareState === 'pending' && !queued });
});
exports.downloadDocument = wrap(async (req, res) => {
  const document = validId(req.params.id) ? await Document.findById(req.params.id).select('+bytes').lean() : null;
  if (!document) throw fail('DOCUMENT_NOT_FOUND', 404);
  await departmentAccess(req.user, document.department, document.scope);
  res.set('Content-Type', document.mime); res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(document.name)}`); res.send(Buffer.isBuffer(document.bytes) ? document.bytes : Buffer.from(document.bytes.value(true)));
});
exports.readApproval = wrap(async (req, res) => {
  const request = validId(req.params.id) ? await Approval.findById(req.params.id).lean() : null;
  if (!request) throw fail('APPROVAL_NOT_FOUND', 404);
  const quotation = await require('../models/Quotation').findById(request.quotation).select('quotationNumber companyName status grandTotal updatedAt approvalDecision').lean();
  res.json({ request: { ...request, state: request.state === 'pending' && +request.expiresAt <= Date.now() ? 'expired' : request.state }, quotation });
});
exports.manualApproval = wrap(async (req, res) => {
  const config = await configuration();
  if (!enabled(config) || !config.approvals) throw fail('TEAMS_APPROVALS_DISABLED', 409);
  await require('../services/microsoftTeams/storage').assertReady();
  const quotation = validId(req.params.id) ? await require('../models/Quotation').findById(req.params.id).lean() : null;
  if (!quotation || !['submitted', 'sent', 'admin_approved'].includes(quotation.status) || quotation.managementApproval?.status !== 'PENDING') throw fail('QUOTATION_NOT_PENDING', 409);
  if (!/^[a-f0-9-]{36}$/i.test(req.body.operationId || '')) throw fail('IDEMPOTENCY_OPERATION_ID_REQUIRED');
  const identities = await Identity.find({ enabled: true }).lean();
  let count = 0;
  for (const identity of identities) if (await require('../services/microsoftTeams/approvals').requestApproval(quotation, identity, config.testMode, new Date(), req.body.operationId)) count++;
  res.json({ requested: count, test: config.testMode });
});
exports.workerClaim = wrap(async (req, res) => {
  const config = await configuration(); if (!enabled(config)) throw fail('TEAMS_DISABLED', 503);
  const delivery = await claim(req.body.kind, req.body.flowRunId);
  if (!delivery) return res.status(204).end();
  let permitted, approvalBinding;
  if (delivery.kind === 'approval') {
    const request = await Approval.findById(delivery.reference).select('+nonce').lean();
    const identity = request && await Identity.findById(request.identity).lean();
    const quote = request && await require('../models/Quotation').findById(request.quotation).select('status updatedAt').lean();
    permitted = config.approvals && request?.state === 'pending' && identity?.enabled && identity.objectId === request.expectedObjectId &&
      delivery.target.objectId === identity.objectId && delivery.target.upn === identity.upn && quote?.status === request.expectedStatus && +quote.updatedAt === +request.expectedUpdatedAt;
    if (permitted) approvalBinding = { requestId: id(request), nonce: request.nonce };
  } else {
    const department = config.departments.find(row => row.key === delivery.department);
    const sameScope = delivery.scope && Boolean(delivery.scope.consolidated) === Boolean(department?.consolidated) && JSON.stringify((delivery.scope.crmTeamIds || []).map(id).sort()) === JSON.stringify((department?.crmTeamIds || []).map(id).sort());
    permitted = sameScope && department?.enabled && department.audienceReviewed && department.teamsTeamId === delivery.target.teamId && department.channelId === delivery.target.channelId &&
      (delivery.kind !== 'document' || department.documents) && (delivery.kind !== 'report' || (department.dailyReport && department.reportTransport !== 'webhook')) && (delivery.kind !== 'event' || (department.events && (department.key !== 'sales' || department.reportTransport !== 'webhook')));
  }
  if (permitted && delivery.department === 'sales') permitted = await require('../services/microsoftTeams/salesDelivery').revalidate(delivery);
  if (!permitted || delivery.test !== config.testMode) {
    await Delivery.updateOne({ _id: delivery._id, state: 'claimed', claimId: delivery.claimId }, { $set: { state: 'cancelled', outcomeCode: 'ROUTE_OR_APPROVAL_REVOKED' } });
    return res.status(204).end();
  }
  res.json({ deliveryId: delivery._id, claimId: delivery.claimId, flowRunId: delivery.flowRunId, kind: delivery.kind, target: delivery.target, card: delivery.payload, ...(approvalBinding ? { approvalBinding } : {}), test: delivery.test });
});
exports.workerAck = wrap(async (req, res) => {
  if (!enabled(await configuration())) throw fail('TEAMS_DISABLED', 503);
  if (!validId(req.body.deliveryId)) throw fail('INVALID_DELIVERY_ID');
  res.json(await ack(req.body));
});
exports.workerRespond = wrap(async (req, res) => {
  const config = await configuration(); if (!enabled(config) || !config.approvals) throw fail('TEAMS_APPROVALS_DISABLED', 503);
  res.json(await require('../services/microsoftTeams/approvals').respond({ ...req.body, tenantId: req.teamsWorker.tid }));
});
exports.__test = { viewerSnapshot, departmentAccess, configuration, wrap };
