const crypto = require('node:crypto');
const { Approval, Identity, Delivery } = require('../../models/TeamsIntegration');
const Quotation = require('../../models/Quotation');
const User = require('../../models/User');
const { userHasAnyRole } = require('../../utils/userRoles');
const { id, admin, fail, assertVersion, sameSecret, quotationVersion, baseUrl } = require('./policy');
const { enqueue } = require('./queue');
const { approvalCard } = require('./cards');
async function auditDecision(request, quotation, user) {
  if (request.test) return;
  await require('../../models/AuditLog').updateOne({ _id: request._id }, { $setOnInsert: {
    userId: request.actionBy, userName: user?.name || quotation.managementApproval?.actionByName || '',
    action: 'TEAMS_QUOTATION_DECISION', module: 'Quotation', method: 'POST', statusCode: 200,
    description: `Verified Teams quotation decision: ${quotation.status}.`, entityId: request.quotation,
    metadata: { teamsRequestId: id(request), flowRunId: request.flowRunId, messageId: request.messageId, decision: request.decision },
    occurredAt: quotation.approvalDecision?.actionAt || new Date()
  } }, { upsert: true });
}

async function requestApproval(quotation, identity, test, now = new Date(), manualKey = '') {
  await require('./storage').assertReady();
  const user = await User.findById(identity.user).select('role roles isActive').lean();
  if (!user?.isActive || !admin(user) || (quotation.status === 'admin_approved' && !userHasAnyRole(user, ['superadmin']))) return null;
  const key = `${test ? 'test' : 'live'}:${id(quotation)}:${quotationVersion(quotation)}:${id(identity)}:${+new Date(identity.verifiedAt)}:${manualKey}`;
  // Find-or-insert preserves the same nonce on crash/restart before enqueue.
  let request;
  try {
    request = await Approval.findOneAndUpdate({ key }, { $setOnInsert: { key, quotation: quotation._id, identity: identity._id,
      expectedObjectId: identity.objectId, expectedTenantId: identity.tenantId,
      expectedUpdatedAt: quotation.updatedAt, expectedStatus: quotation.status, nonce: crypto.randomBytes(32).toString('hex'),
      expiresAt: new Date(+now + 86400000), test } }, { upsert: true, new: true, setDefaultsOnInsert: true }).select('+nonce').lean();
  } catch (error) { if (error.code === 11000) return null; throw error; }
  if (request.state !== 'pending' || +request.expiresAt <= +now) return request;
  await enqueue({ dedupeKey: `approval:${key}`, kind: 'approval', department: 'management', reference: id(request), test,
    expiresAt: request.expiresAt, target: { type: 'user', objectId: identity.objectId, upn: identity.upn }, payload: approvalCard(request, quotation, test) });
  return request;
}

async function reconcileApplied(request, quotation) {
  if (id(quotation?.approvalDecision?.teamsRequestId) !== id(request)) return false;
  const state = quotation.status === 'admin_approved' ? 'PENDING' : quotation.status === 'approved' ? 'APPROVED' : 'REJECTED';
  await require('../../models/PendingApproval').updateMany({ type: 'quotation', $or: [{ sourceClientId: id(quotation) }, { 'payload.quotationId': quotation._id }, { 'payload.quotationId': id(quotation) }] },
    { $set: { approvalStatus: state, actionBy: request.actionBy, actionAt: quotation.approvalDecision.actionAt, remarks: request.remarks,
      'payload.managementApprovalStatus': state, ...(state !== 'PENDING' ? { nextReminderAt: null } : {
        'payload.adminApprovalStatus': 'APPROVED', 'payload.adminApprovedByName': quotation.managementApproval?.adminApprovedByName || '',
        'payload.adminApprovedAt': quotation.managementApproval?.adminApprovedAt || quotation.approvalDecision.actionAt
      }) } });
  await auditDecision(request, quotation);
  await Approval.updateOne({ _id: request._id, state: { $in: ['processing', 'unknown'] } }, { $set: { state: 'applied', resultStatus: quotation.status, appliedAt: quotation.approvalDecision.actionAt, outcomeCode: 'RECOVERED_COMMITTED_DECISION' } });
  await Delivery.updateMany({ kind: 'approval', reference: id(request) }, { $set: { state: 'responded', outcomeCode: 'CRM_DECISION_APPLIED' } });
  return true;
}

async function respond(input, options = {}) {
  await require('./storage').assertReady();
  const now = options.now || new Date();
  if (!/^[a-f0-9]{24}$/i.test(input.requestId || '') || !/^[a-f0-9]{64}$/i.test(input.nonce || '') ||
      !['APPROVED', 'REJECTED'].includes(input.decision) || typeof input.remarks !== 'string' || input.remarks.length > 500 ||
      !/^[A-Za-z0-9_.:-]{8,160}$/.test(input.flowRunId || '') || !/^[A-Za-z0-9_.:@/-]{1,200}$/.test(input.messageId || '')) throw fail('INVALID_TEAMS_RESPONSE');
  if (input.decision === 'REJECTED' && !input.remarks.trim()) throw fail('REJECTION_REASON_REQUIRED');
  const request = await Approval.findById(input.requestId).select('+nonce').lean();
  if (!request || !sameSecret(request.nonce, input.nonce)) throw fail('APPROVAL_NOT_FOUND', 404);
  const identity = await Identity.findById(request.identity).lean();
  if (!identity?.enabled || identity.tenantId !== input.tenantId || identity.objectId !== input.responderObjectId ||
      request.expectedObjectId !== identity.objectId || request.expectedTenantId !== identity.tenantId) throw fail('TEAMS_RESPONDER_NOT_AUTHORIZED', 403);
  const user = await User.findById(identity.user).select('_id name email role roles isActive').lean();
  if (!user?.isActive || !admin(user)) throw fail('CRM_APPROVER_NOT_AUTHORIZED', 403);
  const delivery = await Delivery.findOne({ reference: id(request), kind: 'approval', flowRunId: input.flowRunId, state: { $in: ['claimed', 'responded'] } }).lean();
  if (!delivery) throw fail('APPROVAL_FLOW_MISMATCH', 403);
  if (request.state === 'applied') {
    if (request.decision !== input.decision || request.responderObjectId !== input.responderObjectId) throw fail('APPROVAL_ALREADY_DECIDED', 409);
    return { duplicate: true, state: request.resultStatus };
  }
  if (['processing', 'unknown'].includes(request.state)) {
    const currentQuotation = await Quotation.findById(request.quotation).lean();
    if (await reconcileApplied(request, currentQuotation)) return { duplicate: true, state: currentQuotation.status };
    throw fail('APPROVAL_OUTCOME_REQUIRES_RECONCILIATION', 409);
  }
  if (request.state !== 'pending' || +new Date(request.expiresAt) <= +now) throw fail('APPROVAL_EXPIRED_OR_STALE', 409);
  const quotation = await Quotation.findById(request.quotation).lean();
  assertVersion(quotation, { updatedAt: request.expectedUpdatedAt, status: request.expectedStatus });
  if (['draft', 'approved', 'rejected'].includes(quotation.status)) throw fail('QUOTATION_NOT_PENDING', 409);
  if (quotation.status === 'admin_approved' && !userHasAnyRole(user, ['superadmin'])) throw fail('FINAL_APPROVAL_REQUIRES_SUPER_ADMIN', 403);
  const claimed = await Approval.findOneAndUpdate({ _id: request._id, state: 'pending' }, { $set: { state: 'processing', decision: input.decision, remarks: input.remarks.trim(),
    actionBy: user._id, responderObjectId: identity.objectId, tenantId: identity.tenantId, flowRunId: input.flowRunId, messageId: input.messageId } }, { new: true }).lean();
  if (!claimed) throw fail('APPROVAL_ALREADY_PROCESSING', 409);
  let result;
  try {
    if (request.test) result = { quotation: { status: 'TEST_NO_CRM_CHANGE' } };
    else {
      const apply = options.apply || require('../../controllers/quotationController').updateQuotationApproval;
      const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
      await apply({ params: { id: id(request.quotation) }, user,
        teamsApprovalExpected: { requestId: id(request), updatedAt: request.expectedUpdatedAt, status: request.expectedStatus },
        body: { status: input.decision, remarks: input.remarks.trim(), proofUrl: `${baseUrl()}/integrations/teams?approval=${request._id}`, proofName: 'Verified Teams connector response' } }, response);
      if (response.statusCode >= 400) {
        await Approval.updateOne({ _id: request._id, state: 'processing' }, { $set: { state: 'blocked', outcomeCode: 'CRM_APPROVAL_POLICY_REJECTED' } });
        throw fail('CRM_APPROVAL_POLICY_REJECTED_OPEN_CRM', response.statusCode);
      }
      result = response.body;
    }
    const status = result.quotation?.status;
    if (!status) throw fail('CRM_APPROVAL_OUTCOME_UNKNOWN', 503);
    await auditDecision(claimed, result.quotation, user);
    await Approval.updateOne({ _id: request._id, state: 'processing' }, { $set: { state: 'applied', resultStatus: status, appliedAt: now, outcomeCode: request.test ? 'TEST_NO_CHANGE' : 'CRM_DECISION_APPLIED' } });
    await Delivery.updateMany({ reference: id(request), kind: 'approval' }, { $set: { state: 'responded', messageId: input.messageId, outcomeCode: request.test ? 'TEST_NO_CHANGE' : 'CRM_DECISION_APPLIED' } });
    if (!request.test) await require('../crmCache').invalidateCrmCache().catch(() => {});
    return { state: status, test: request.test };
  } catch (error) {
    // The quotation may already be committed. Never replay the controller/email.
    if (error.code !== 'CRM_APPROVAL_POLICY_REJECTED_OPEN_CRM') await Approval.updateOne({ _id: request._id, state: 'processing' }, { $set: { state: 'unknown', outcomeCode: 'CRM_OUTCOME_UNCONFIRMED' } }).catch(() => {});
    throw error.code ? error : fail('CRM_APPROVAL_OUTCOME_UNKNOWN', 503);
  }
}
module.exports = { requestApproval, respond, reconcileApplied };
