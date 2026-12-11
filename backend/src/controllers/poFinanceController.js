const { hasReceivedOriginalPo } = require('../utils/provisionalClosureDeadline');
const mongoose = require('mongoose');
const Approval = require('../models/PendingApproval');
const Lead = require('../models/Lead');
const Quotation = require('../models/Quotation');
const User = require('../models/User');
const { annualPaymentSchedule, annualPaymentQueue } = require('../services/annualReturnPayments');
const { userHasAnyRole } = require('../utils/userRoles');
const { transition, sourceSignature, termsSnapshot, fail } = require('../services/poApprovalWorkflow');
const REVIEW_ROLES = ['accounts', 'finance', 'admin', 'superadmin'];
const canReview = user => userHasAnyRole(user, REVIEW_ROLES);
const canViewAll = user => userHasAnyRole(user, ['finance', 'admin', 'superadmin']);
const LEAD_OWNER_FIELDS = 'generatedForUser generatedForCrmUserId generatedForName generatedForEmail createdBy createdByCrmUserId createdByName createdByEmail assignedStaff assignedStaffText assignedStaffEmail assignedStaffCrmUserId closedOnBehalfOfUser closedOnBehalfOfName closedOnBehalfOfEmail';
const FINANCE_LIST_STAGES = ['FINANCE_READY', 'LEAD_OWNER_PENDING', 'LEAD_CLOSURE_PENDING', 'FINANCE_RELEASED', 'FINALIZED'];
function identity(value) {
  if (value && typeof value === 'object') {
    if (typeof value.toHexString === 'function') return value.toHexString().toLowerCase();
    const nested = value._id || (typeof value.id === 'string' ? value.id : '') || value.crmUserId || value.email || value.name;
    return nested ? identity(nested) : '';
  }
  return String(value || '').trim().toLowerCase();
}
function isAssignedStaff(assignment, lead, user, service = {}) {
  const userValues = typeof user === 'object' && user !== null
    ? [user._id, user.id, user.crmUserId, user.email, user.name]
    : [user];
  const userKeys = new Set(userValues.map(identity).filter(Boolean));
  const hasGeneratedForOwner = [
    lead?.generatedForUser, lead?.generatedForCrmUserId, lead?.generatedForName, lead?.generatedForEmail
  ].some(Boolean);
  const leadOwnerValues = hasGeneratedForOwner
    ? [lead.generatedForUser, lead.generatedForCrmUserId, lead.generatedForEmail, lead.generatedForName]
    : [lead?.createdBy, lead?.createdByCrmUserId, lead?.createdByEmail, lead?.createdByName];
  const leadOwner = leadOwnerValues.find(value => identity(value));
  if (leadOwner) return userKeys.has(identity(leadOwner));
  const allowLeadOwnerFallback = Math.max(lead?.assignments?.length || 0, lead?.serviceSelections?.length || 0) <= 1;
  const assignedOwnerValues = [
    assignment?.assignedStaff, assignment?.assignedStaffCrmUserId,
    assignment?.assignedStaffText, assignment?.assignedStaffEmail, assignment?.assignedStaffCrmUserId,
    service?.assignedStaffText, service?.assignedStaffEmail, service?.assignedStaffCrmUserId,
    service?.assignedStaff, service?.assignedStaffCrmUserId,
    ...(allowLeadOwnerFallback ? [lead?.assignedStaff, lead?.assignedStaffText, lead?.assignedStaffEmail, lead?.assignedStaffCrmUserId] : [])
  ];
  if (assignedOwnerValues.some(value => userKeys.has(identity(value)))) return true;
  if (assignedOwnerValues.some(Boolean)) return false;
  return [
    assignment?.closedOnBehalfOfUser, assignment?.closedOnBehalfOfName, assignment?.closedOnBehalfOfEmail,
    lead?.closedOnBehalfOfUser, lead?.closedOnBehalfOfName, lead?.closedOnBehalfOfEmail
  ].some(value => userKeys.has(identity(value)));
}
const bypassLeadOwner = owner => Boolean(owner && userHasAnyRole(owner, ['franchise', 'superadmin']));

async function referralOwner(approval, lead, index, session) {
  const assignment = lead.assignments[index] || {};
  const service = ownerService(approval, lead, index);
  const generated = [lead.generatedForUser, lead.generatedForCrmUserId, lead.generatedForEmail, lead.generatedForName];
  const creator = [lead.createdBy, lead.createdByCrmUserId, lead.createdByEmail, lead.createdByName];
  const allowRoot = Math.max(lead.assignments?.length || 0, lead.serviceSelections?.length || 0) <= 1;
  const assigned = [assignment.assignedStaff, assignment.assignedStaffCrmUserId, assignment.assignedStaffEmail, assignment.assignedStaffText,
    service.assignedStaff, service.assignedStaffCrmUserId, service.assignedStaffEmail, service.assignedStaffText,
    ...(allowRoot ? [lead.assignedStaff, lead.assignedStaffCrmUserId, lead.assignedStaffEmail, lead.assignedStaffText] : [])];
  const closure = [assignment.closedOnBehalfOfUser, assignment.closedOnBehalfOfEmail, assignment.closedOnBehalfOfName,
    lead.closedOnBehalfOfUser, lead.closedOnBehalfOfEmail, lead.closedOnBehalfOfName];
  const keys = [generated, creator, assigned, closure].find(group => group.some(Boolean))?.filter(Boolean).map(value => String(value?._id || value).trim());
  if (!keys?.length) fail(409, 'Assign a lead owner to this service before referring the PO.');
  const ids = keys.filter(mongoose.isValidObjectId);
  const owners = await User.find({ $or: [
    { _id: { $in: ids } }, { crmUserId: { $in: keys } }, { email: { $in: keys.map(key => key.toLowerCase()) } }, { name: { $in: keys } }
  ] }).select('_id crmUserId email name role roles').session(session).lean();
  return ids.map(id => owners.find(owner => String(owner._id) === id)).find(Boolean)
    || (owners.length === 1 ? owners[0] : null);
}

function ownerService(approval, lead, index) {
  const serviceId = String(approval?.payload?.assignedServiceId || '');
  const selections = lead?.serviceSelections || [];
  const matches = serviceId
    ? selections.filter(row => String(row.assignedServiceId || row.serviceAssignmentId || '') === serviceId)
    : [];
  const saved = matches.length === 1 ? matches[0] : matches.length > 1 ? {} : selections[index] || {};
  const snapshot = approval?.payload?.service || {};
  return {
    assignedStaff: snapshot.assignedStaff || saved.assignedStaff,
    assignedStaffCrmUserId: snapshot.assignedStaffCrmUserId || saved.assignedStaffCrmUserId,
    assignedStaffText: snapshot.assignedStaffText || saved.assignedStaffText,
    assignedStaffEmail: snapshot.assignedStaffEmail || saved.assignedStaffEmail
  };
}
function resolveAssignmentIndex(approval, lead) {
  const serviceId = String(approval?.payload?.assignedServiceId || '');
  const assignments = lead?.assignments || [];
  if (serviceId) {
    const matches = assignments
      .map((row, index) => String(row.assignedServiceId || row.serviceAssignmentId || '') === serviceId ? index : -1)
      .filter(index => index >= 0);
    if (matches.length > 1) return -1;
    if (matches.length === 1) return matches[0];
  }
  const rawIndex = approval?.payload?.assignmentIndex;
  const index = rawIndex !== null && rawIndex !== undefined && rawIndex !== '' ? Number(rawIndex) : NaN;
  if (Number.isInteger(index) && index >= 0) {
    const indexedServiceId = String(assignments[index]?.assignedServiceId || assignments[index]?.serviceAssignmentId || '');
    if (!serviceId || !indexedServiceId || indexedServiceId === serviceId) return index;
  }
  if (serviceId) {
    const selections = lead?.serviceSelections || [];
    const matches = selections
      .map((row, selectionIndex) => String(row.assignedServiceId || row.serviceAssignmentId || '') === serviceId ? selectionIndex : -1)
      .filter(selectionIndex => selectionIndex >= 0);
    if (matches.length === 1) return matches[0];
  }
  return -1;
}
function isAssignedLeadOwner(approval, lead, user) {
  if (!approval || !lead || !user) return false;
  const index = resolveAssignmentIndex(approval, lead);
  const service = ownerService(approval, lead, index);
  if (index < 0) {
    return isAssignedStaff({}, lead, user, service);
  }
  const assignment = lead.assignments?.[index] || {};
  return isAssignedStaff(assignment, lead, user, service);
}
async function filterAssignedLeadOwnerApprovals(approvals, user) {
  const leadIds = [...new Set(approvals.map(row => String(row.payload?.leadId || '')).filter(mongoose.isValidObjectId))];
  if (!leadIds.length) return [];
  const leads = await Lead.find({ _id: { $in: leadIds }, deletedAt: null })
    .select(`${LEAD_OWNER_FIELDS} serviceSelections.assignedServiceId serviceSelections.serviceAssignmentId serviceSelections.assignedStaff serviceSelections.assignedStaffText serviceSelections.assignedStaffEmail serviceSelections.assignedStaffCrmUserId assignments.assignedServiceId assignments.serviceAssignmentId assignments.assignedStaff assignments.assignedStaffText assignments.assignedStaffEmail assignments.assignedStaffCrmUserId assignments.closedOnBehalfOfUser assignments.closedOnBehalfOfName assignments.closedOnBehalfOfEmail`)
    .maxTimeMS(15000).lean();
  const leadsById = new Map(leads.map(lead => [String(lead._id), lead]));
  return approvals.filter(approval => isAssignedLeadOwner(
    approval,
    leadsById.get(String(approval.payload?.leadId || '')),
    user
  ));
}
function report(res, error) {
  console.error('PO review failed', { name: error.name, code: error.code, status: error.status });
  return res.status(error.status || 503).json({ error: error.status ? error.message : 'Unable to save this PO review. Refresh and try again.',
    ...(error.paymentDateRequired ? { paymentDateRequired: true } : {}),
    ...(error.poNumberCorrection ? { poNumberCorrection: error.poNumberCorrection } : {}) });
}
async function deliverDecisionNotification(notification) {
  try {
    return await require('./leadController').notifyPurchaseOrderDecision(notification);
  } catch (error) {
    console.error('PO decision notification could not be delivered', {
      approvalId: String(notification.approval?._id || ''),
      name: error.name,
      code: error.code,
      message: error.message
    });
    return { recipients: 0, sent: 0, failed: 0, error: true };
  }
}
async function inTransaction(id, work) {
  if (!mongoose.isValidObjectId(id)) fail(400, 'Invalid PO approval ID.');
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const approval = await Approval.findOne({ _id: id, type: 'purchase_order' }).session(session);
      if (!approval) fail(404, 'PO approval not found.');
      const lead = await Lead.findById(approval.payload?.leadId).session(session);
      const serviceId = String(approval.payload?.assignedServiceId || '');
      const matching = serviceId && lead ? (lead.assignments || []).map((row, index) => String(row.assignedServiceId || '') === serviceId ? index : -1).filter(index => index >= 0) : [];
      if (serviceId && matching.length !== 1) fail(409, 'The source PO service changed. Refresh and resubmit the PO for Admin review.');
      const rawIndex = approval.payload?.assignmentIndex;
      const index = serviceId ? matching[0] : rawIndex !== null && rawIndex !== undefined && rawIndex !== '' ? Number(rawIndex) : NaN;
      if (!lead || !Number.isInteger(index) || !lead.assignments?.[index]) fail(409, 'The source PO assignment is unavailable.');
      if (approval.payload.assignmentIndex !== index) {
        approval.payload = { ...approval.payload, assignmentIndex: index };
        approval.markModified('payload');
      }
      const freeze = require('../services/provisionalFreeze').provisionalState(lead.assignments[index]);
      if (freeze.frozen) fail(423, freeze.message);
      result = await work({ approval, lead, index, session });
      approval.markModified('poReview');
      await approval.save({ session });
      lead.markModified('assignments');
      await lead.save({ session });
    });
    await require('../services/crmCache').invalidateCrmCache();
    return result;
  } finally { await session.endSession(); }
}
function requireUnchanged(approval, assignment, service, acknowledgedSignature = '') {
  const current = sourceSignature(assignment, service);
  if (approval.poReview?.sourceSignature === current) return;
  // Older hashes included Mongoose internals. Recover only when the complete
  // submitted PO snapshot still matches the live business data.
  const snapshot = approval.payload || {};
  if (Array.isArray(snapshot.poYearRows) && snapshot.poYearRows.length
    && hasReceivedOriginalPo(assignment) && snapshot.service
    && sourceSignature({ ...snapshot, poStatus: snapshot.poStatus || 'received' }, snapshot.service) === current) {
    approval.poReview.sourceSignature = current;
    return;
  }
  // A corrected PO reference can be reviewed by Finance only when every
  // other commercial field, service and proof still matches Admin's snapshot.
  const liveRows = assignment.poYearRows || [];
  const savedRows = snapshot.poYearRows || [];
  const changes = savedRows.map((row, index) => ({
    previous: String(row.poNumber || '').trim(), current: String(liveRows[index]?.poNumber || '').trim()
  })).filter(row => row.previous !== row.current);
  const corrected = { ...snapshot, poStatus: snapshot.poStatus || 'received',
    poYearRows: savedRows.map((row, index) => ({ ...row, poNumber: liveRows[index]?.poNumber })) };
  if (approval.poReview?.adminApproval && hasReceivedOriginalPo(assignment)
    && savedRows.length === liveRows.length && changes.length
    && changes.every(row => row.previous && row.current)
    && sourceSignature(corrected, snapshot.service) === current) {
    if (acknowledgedSignature !== current) {
      throw Object.assign(new Error('The PO number was corrected after Admin approval. Review and confirm the current PO number below.'), {
        status: 409, poNumberCorrection: { changes, signature: current }
      });
    }
    approval.poReview.sourceSignature = current;
    approval.poReview.history = [...(approval.poReview.history || []), {
      event: 'PO_NUMBER_CORRECTION_REVIEWED', name: 'Finance review', at: new Date().toISOString(),
      remarks: changes.map(row => `${row.previous} → ${row.current}`).join('; ')
    }];
    for (const field of ['terms', 'poSummary']) {
      approval.poReview[field] = (approval.poReview[field] || []).map((row, index) => ({ ...row, poNumber: liveRows[index]?.poNumber || row.poNumber }));
    }
    approval.payload = { ...snapshot, poYearRows: corrected.poYearRows, poStatus: assignment.poStatus };
    approval.markModified?.('payload');
    return;
  }
  fail(409, 'The PO details changed after Admin review. Resubmit the updated PO for Admin review before approving.');
}
function clearRejectedPoClosure(lead, index) {
  const assignment = lead?.assignments?.[index];
  if (!assignment) return;
  for (const key of ['closedBy', 'closedByText', 'closedByEmail', 'closedAt', 'closureFinalizedByManager']) {
    assignment[key] = undefined;
  }
  const hasOtherClosure = (lead.assignments || []).some((row, rowIndex) => {
    if (rowIndex === index) return false;
    const status = String(row.poApprovalStatus || '').trim().toUpperCase();
    if (['REJECTED', 'REVISION_REQUIRED'].includes(status)) {
      return Boolean(row.permanentClosedAt || row.poStatus === 'permanently_closed');
    }
    return Boolean(row.closedBy || row.closedAt || row.closureRequestedBy
      || row.poStatus === 'provisional' || row.poStatus === 'permanently_closed');
  });
  if (!hasOtherClosure) {
    for (const key of ['closedBy', 'closedByText', 'closedByEmail', 'closedAt', 'closedOnBehalfOfUser', 'closedOnBehalfOfName', 'closedOnBehalfOfEmail']) {
      lead[key] = undefined;
    }
  }
}
exports.initialApproval = async (req, res) => {
  try {
    let notification;
    const result = await inTransaction(req.params.id, async ({ approval, lead, index, session }) => {
      if (!req.body.reviewedAt || new Date(req.body.reviewedAt).getTime() !== new Date(approval.updatedAt).getTime()) fail(409, 'The submitted PO changed after you opened it. Reopen the latest PO details before approving.');
      if (approval.approvalStatus === 'APPROVED') fail(409, 'This PO is already finally approved.');
      const status = String(req.body.status || 'APPROVED').toUpperCase();
      if (!['APPROVED', 'REJECTED', 'REVISION_REQUIRED'].includes(status)) fail(400, 'Select Approve, Reject, or Revise.');
      if (status !== 'APPROVED') {
        if (!userHasAnyRole(req.user, ['admin', 'superadmin'])) fail(403, 'Admin initial review is required.');
        if (approval.poReview) fail(409, 'Use Finance Approval for this PO.');
        const remarks = String(req.body.remarks || '').trim();
        if (!remarks || remarks.length > 2500) fail(400, 'Enter remarks between 1 and 2,500 characters.');
        approval.approvalStatus = status; approval.remarks = remarks; approval.actionBy = req.user._id; approval.actionAt = new Date();
        lead.assignments[index].poApprovalStatus = status;
        clearRejectedPoClosure(lead, index);
        notification = { approval, lead, index, status, remarks, screenshotUrl: '' };
        return { ok: true, message: 'Admin initial decision saved.' };
      }
      const review = transition(approval.poReview, 'ADMIN_APPROVE', req.user, req.body.remarks);
      if (!hasReceivedOriginalPo(lead.assignments[index])) fail(409, 'The submitted PO is no longer marked as received. Resubmit its current details for review.');
      const rows = lead.assignments[index].poYearRows || [];
      if (!rows.length || rows.some(row => !String(row.poNumber || row.poNo || '').trim() || !(Number(row.poAmount) > 0))) fail(409, 'Record a valid PO number and positive amount before initial approval.');
      const ids = rows.map(row => row.quotationId).filter(id => mongoose.isValidObjectId(id));
      const numbers = rows.map(row => row.quotationNumber).filter(Boolean);
      const quotations = ids.length || numbers.length ? await Quotation.find({ $or: [
        ...(ids.length ? [{ _id: { $in: ids } }] : []), ...(numbers.length ? [{ $and: [{ quotationNumber: { $in: numbers } }, { $or: [
          { leadRef: lead._id }, { leadId: { $in: [String(lead._id), lead.leadCode, lead.sourceLeadId].filter(Boolean) } },
          ...(lead.leadCode ? [{ leadCode: lead.leadCode }, { businessLeadCode: lead.leadCode }] : [])
        ] }] }] : [])
      ] }).select('_id quotationNumber paymentTerm terms').session(session).lean() : [];
      const { resolveApprovalPoProof } = require('../services/poProofResolver');
      const submittedRows = rows.map((row, rowIndex) => ({ ...row, ...resolveApprovalPoProof({ approval, normalizedRow: row, rowIndex }) }));
      const poSummary = submittedRows.map(row => ({ poNumber: row.poNumber || row.poNo || '', poAmount: Number(row.poAmount) || 0, currency: row.currency || 'INR', poDate: row.poDate || '', fy: row.fy || row.poFinancialYear || '', quotationNumber: row.quotationNumber || '', quotationBasicAmount: Number(row.quotationBasicAmount) || 0, poFileName: row.poFileName || '' }));
      approval.payload = { ...(approval.payload || {}), poYearRows: submittedRows, poStatus: lead.assignments[index].poStatus, service: lead.serviceSelections?.[index] || approval.payload?.service || {} };
      approval.markModified('payload');
      approval.poReview = { ...review, poSummary, sourceSignature: sourceSignature(lead.assignments[index], lead.serviceSelections?.[index]), terms: termsSnapshot(rows, quotations) };
      approval.approvalStatus = 'PARTIALLY_APPROVED';
      approval.actionBy = req.user._id; approval.actionAt = new Date();
      approval.remarks = String(req.body.remarks).trim();
      lead.assignments[index].poApprovalStatus = 'FINANCE_PENDING';
      notification = { approval, lead, index, status: 'FINANCE_PENDING', remarks: approval.remarks, screenshotUrl: '', initialApproval: true };
      return { ok: true, message: 'Initial approval saved. The PO is now awaiting Finance review.', review: approval.poReview };
    });
    const emailNotification = notification ? await deliverDecisionNotification(notification) : null;
    let actionReminders = null;
    if (notification?.initialApproval) {
      try {
        actionReminders = await require('../services/postPoApprovalReminders').runPostPoApprovalReminders({ approvalId: notification.approval._id });
      } catch (error) {
        console.error('Initial PO action reminders pending retry', { name: error.name, code: error.code });
        actionReminders = { pendingRetry: true };
      }
    }
    return res.json({ ...result, ...(emailNotification ? { emailNotification } : {}), ...(actionReminders ? { actionReminders } : {}) });
  } catch (error) { return report(res, error); }
};
exports.act = async (req, res) => {
  if (req.params.action === 'approve-special-closure') return exports.approveSpecialClosure(req, res);
  if (req.params.action === 'payment-status') return exports.paymentStatus(req, res);
  const event = req.params.action === 'approve' ? 'FINANCE_APPROVE'
    : req.params.action === 'refer' ? 'FINANCE_REFER'
    : req.params.action === 'request-approval' ? 'LEAD_OWNER_REQUEST'
    : req.params.action === 'lead-closure-approve' ? 'LEAD_CLOSURE_APPROVE'
    : req.params.action === 'final' ? 'FINANCE_FINAL' : '';
  if (!event) return res.status(404).json({ error: 'Unknown review action.' });
  try {
    let notification;
    const result = await inTransaction(req.params.id, async ({ approval, lead, index, session }) => {
      if (!canViewAll(req.user) && !isAssignedLeadOwner(approval, lead, req.user)) fail(403, 'Only the assigned lead owner can access this PO request.');
      requireUnchanged(approval, lead.assignments[index], lead.serviceSelections?.[index], req.body.acknowledgedPoNumberSignature);
      const paymentDate = req.body.paymentDate;
      if (event === 'FINANCE_REFER' && !userHasAnyRole(req.user, ['accounts', 'finance'])) fail(403, 'Your role cannot perform this approval step.');
      const direct = event === 'FINANCE_REFER' && bypassLeadOwner(await referralOwner(approval, lead, index, session));
      if (direct && !paymentDate) throw Object.assign(new Error('Enter the payment date for the Super Admin request.'), { status: 400, paymentDateRequired: true });
      const review = transition(approval.poReview, direct ? 'FINANCE_REFER_DIRECT' : event, req.user, req.body.remarks, req.body.version, new Date(), paymentDate);
      const proofUrl = String(req.body.proof?.url || '').trim();
      if (proofUrl && !/^https:\/\//i.test(proofUrl)) fail(400, 'Upload a valid proof file.');
      if (proofUrl) {
        const entry = review.history[review.history.length - 1];
        entry.proof = { url: proofUrl, name: String(req.body.proof.name || 'Finance proof').slice(0, 250) };
      }

      // Lead owner request: verify the user is the assignment's assigned staff.
      if (event === 'LEAD_OWNER_REQUEST') {
        const assignment = lead.assignments[index];
        const service = ownerService(approval, lead, index);
        if (!isAssignedStaff(assignment, lead, req.user, service)) fail(403, 'Only the assigned lead owner can request management approval.');
      }
      if (event === 'FINANCE_APPROVE' || event === 'FINANCE_FINAL') {
        const status = event === 'FINANCE_APPROVE' ? 'APPROVED' : String(req.body.status || '').toUpperCase();
        if (!['APPROVED', 'REJECTED', 'REVISION_REQUIRED'].includes(status)) fail(400, 'Choose Approve, Reject, or Revise.');
        review.finalStatus = status;
        approval.approvalStatus = status;
        approval.remarks = String(req.body.remarks).trim();
        approval.actionBy = req.user._id; approval.actionAt = new Date();
        lead.assignments[index].poApprovalStatus = status;
        const assignment = lead.assignments[index];
        const closer = assignment.closureRequestedBy || approval.payload?.closureRequestedBy;
        if (status === 'APPROVED' && closer && assignment.assignedTo) {
          assignment.closedBy = closer;
          assignment.closedByText = assignment.closureRequestedByText || approval.payload?.closureRequestedByText || '';
          assignment.closedAt = new Date(); assignment.closureFinalizedByManager = true;
        } else if (status !== 'APPROVED') {
          clearRejectedPoClosure(lead, index);
        }
        approval.payload = { ...(approval.payload || {}), decidedBy: req.user.name || req.user.email || '', poWorkflowReminders: {} };
        approval.markModified('payload');
        notification = { approval, lead, index, status, remarks: approval.remarks, screenshotUrl: '' };
      }
      if (event === 'LEAD_CLOSURE_APPROVE') {
        approval.payload = { ...(approval.payload || {}), decidedBy: req.user.name || req.user.email || '' };
        approval.markModified('payload');
        notification = { approval, lead, index, status: 'APPROVED', remarks: review.leadClosureApproval?.remarks || '', screenshotUrl: '', leadClosure: true };
      }
      if (event === 'FINANCE_REFER' || event === 'LEAD_OWNER_REQUEST') {
        notification = { approval, lead, index, status: 'REFERRED', remarks: String(req.body.remarks).trim(),
          screenshotUrl: '', specialApproval: event === 'FINANCE_REFER' && !direct,
          managementReferral: direct || event === 'LEAD_OWNER_REQUEST', paymentDate: review.leadOwnerRequest?.paymentDate };
      }
      approval.poReview = review;
      return { ok: true, review, message: event === 'FINANCE_APPROVE' ? 'Finance approval saved. Staff assignment is now unlocked.' : event === 'FINANCE_REFER' && !direct ? 'Remark submitted. This PO is now with the lead owner to request management approval.' : direct || event === 'LEAD_OWNER_REQUEST' ? 'Request submitted. This PO is now awaiting Lead Closure Approval from Super Admin.' : event === 'LEAD_CLOSURE_APPROVE' ? 'Lead Closure Approval saved. Finance can now record the final decision.' : 'Finance final decision saved.' };
    });
    const emailNotification = notification ? await deliverDecisionNotification(notification) : null;
    return res.json(emailNotification ? { ...result, emailNotification } : result);
  } catch (error) { return report(res, error); }
};
exports.paymentStatus = async (req, res) => {
  if (!userHasAnyRole(req.user, ['accounts', 'finance'])) return res.status(403).json({ error: 'Only Finance can record payment status.' });
  try {
    const status = String(req.body.status || '').toUpperCase();
    if (!['ADVANCE_RECEIVED', 'COMPLETE_RECEIVED'].includes(status)) fail(400, 'Select a valid payment status.');
    const confirmAmount = req.body.confirmAmount === true;
    const { paymentDate, paymentMode, bank } = req.body;
    const referenceNumber = typeof req.body.referenceNumber === 'string' ? req.body.referenceNumber.trim() : '';
    const narration = typeof req.body.remarks === 'string' ? req.body.remarks.trim() : '';
    const parsedDate = typeof paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate)
      ? new Date(paymentDate) : null;
    if (!parsedDate || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== paymentDate) {
      fail(400, 'Enter a valid payment receipt date.');
    }
    if (!['Cheque', 'Bank Transfer'].includes(paymentMode)) fail(400, 'Select Cheque or Bank Transfer.');
    if (!['IDFC First', 'ICICI Bank'].includes(bank)) fail(400, 'Select IDFC First or ICICI Bank.');
    if (!referenceNumber || referenceNumber.length > 100) fail(400, 'Enter a cheque or UTR number of up to 100 characters.');
    if (!narration || narration.length > 500) fail(400, 'Enter a payment narration of up to 500 characters.');
    const receiptDetails = { paymentDate, paymentMode, bank, referenceNumber };
    let notification;
    const result = await inTransaction(req.params.id, async ({ approval, lead, index, session }) => {
      if (!canViewAll(req.user) && !isAssignedLeadOwner(approval, lead, req.user)) fail(403, 'Only the assigned lead owner can access this PO request.');
      if (!approval.poReview) fail(409, 'This PO is not under Finance review.');
      let annualPayment;
      if (annualPaymentSchedule(approval).length) {
        const siblings = await Approval.find({
          _id: { $ne: approval._id }, type: 'purchase_order', 'payload.leadId': String(lead._id),
          'poReview.stage': { $in: FINANCE_LIST_STAGES },
          approvalStatus: { $nin: ['REJECTED', 'REVISION_REQUIRED'] }
        }).select('payload.service payload.leadId payload.poYearRows poReview').session(session).lean();
        const schedule = annualPaymentQueue([approval, ...siblings]).get(String(approval._id));
        const year = String(req.body.annualReturnYear || '').trim();
        annualPayment = year ? schedule.find(row => row.year === year) : schedule.length === 1 ? schedule[0] : null;
        if (!annualPayment) fail(400, 'Select a valid Annual Return year.');
        if (!annualPayment.unlocked) fail(409, 'Complete payment for the previous Annual Return year first.');
        if (annualPayment.laterPayment && status !== 'COMPLETE_RECEIVED') fail(409, 'A later Annual Return year already has a recorded payment.');
      } else if (req.body.annualReturnYear) {
        fail(400, 'This PO has no payment schedule for the selected Annual Return year.');
      }
      const pos = annualPayment?.rows || approval.payload?.poYearRows || lead.assignments[index]?.poYearRows || [];
      const poAmount = pos.reduce((sum, row) => sum + Number(row.poAmount || 0), 0);
      const amount = confirmAmount ? poAmount : Number(req.body.amount);
      if (!Number.isFinite(amount) || amount <= 0) fail(400, 'Enter a valid received amount.');
      const yearDetails = annualPayment ? { annualReturnYear: annualPayment.year } : {};
      const entry = { status, amount, ...yearDetails, ...receiptDetails, confirmed: confirmAmount, remarks: narration, by: String(req.user._id), name: req.user.name || req.user.email || '', at: new Date().toISOString() };
      approval.poReview = { ...approval.poReview, ...(annualPayment ? { annualPayments: { ...approval.poReview.annualPayments, [annualPayment.year]: entry } } : { paymentStatus: entry }), history: [...(approval.poReview.history || []), { event: `PAYMENT_${status}`, ...yearDetails, ...receiptDetails, narration, remarks: `${status}: ${amount}${confirmAmount ? ' (confirmed as PO amount)' : ''}`, by: entry.by, name: entry.name, at: entry.at }] };
      approval.markModified('poReview');
      notification = { approval, lead, index, status: 'PAYMENT', remarks: entry.remarks, screenshotUrl: '', paymentStatus: entry, poAmount, paymentRows: pos };
      return { ok: true, review: approval.poReview, message: `Payment status recorded: ${status.replace('_', ' ').toLowerCase()} (${amount.toLocaleString('en-IN', { style: 'currency', currency: 'INR' })}).` };
    });
    const emailNotification = notification
      ? await deliverDecisionNotification({ ...notification, paymentReceived: true })
      : null;
    let crmNotification = null;
    if (notification) {
      try {
        await require('../services/paymentStatusNotification').notifyPaymentStatus(notification, req.user);
        crmNotification = { ok: true };
      } catch (error) {
        console.error('Payment CRM notification failed', { name: error.name, code: error.code });
        crmNotification = { ok: false };
      }
    }
    return res.json({ ...result, ...(emailNotification ? { emailNotification } : {}), crmNotification });
  } catch (error) { return report(res, error); }
};
async function withLeadOwnerNames(approvals) {
  const ids = [...new Set(approvals.map(row => String(row.payload?.leadId || '')).filter(mongoose.isValidObjectId))];
  if (!ids.length) return approvals;
  const leads = await Lead.find({ _id: { $in: ids } })
    .select('generatedForUser generatedForCrmUserId generatedForName generatedForEmail createdBy createdByName createdByEmail importedCreatedBy assignedStaffText closedOnBehalfOfName assignments.assignedServiceId assignments.serviceAssignmentId assignments.assignedStaffText assignments.closedOnBehalfOfName serviceSelections.assignedServiceId serviceSelections.serviceAssignmentId serviceSelections.assignedStaffText')
    .populate('generatedForUser createdBy', 'name email role roles').maxTimeMS(15000).lean();
  const byId = new Map(leads.map(lead => [String(lead._id), lead]));
  return approvals.map(row => {
    const lead = byId.get(String(row.payload?.leadId || ''));
    const index = lead ? resolveAssignmentIndex(row, lead) : -1;
    const assignment = lead?.assignments?.[index];
    const service = lead && ownerService(row, lead, index);
    const leadOwnerName = lead?.generatedForUser?.name || lead?.generatedForName || lead?.generatedForEmail || lead?.generatedForUser?.email
      || lead?.createdBy?.name || lead?.createdByName || lead?.importedCreatedBy || lead?.createdByEmail || lead?.createdBy?.email
      || assignment?.assignedStaffText || service?.assignedStaffText || assignment?.closedOnBehalfOfName
      || (lead?.assignments?.length <= 1 ? lead?.assignedStaffText || lead?.closedOnBehalfOfName : '')
      || row.payload?.leadCreatorName || row.poReview?.leadOwnerRequest?.name || '';
    const owner = lead?.generatedForUser || (lead?.generatedForCrmUserId || lead?.generatedForName || lead?.generatedForEmail ? null : lead?.createdBy);
    return { ...row, leadOwnerName, specialApprovalDirect: bypassLeadOwner(owner) };
  });
}
exports.list = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    const baseFilter = { type: 'purchase_order', 'poReview.stage': { $in: FINANCE_LIST_STAGES } };
    const approvals = await Approval.find(baseFilter)
      .select('clientName uniqueId approvalStatus createdByName createdAt actionAt poReview payload.specialApprovalOrigin payload.leadId payload.assignedServiceId payload.assignmentIndex payload.leadCode payload.leadCreatorName payload.poSubmittedByName payload.poSubmittedAt payload.service payload.poYearRows.poNumber payload.poYearRows.poAmount payload.poYearRows.quotationBasicAmount payload.poYearRows.quotationNumber payload.poYearRows.quotationItems.unit payload.poYearRows.quotationItems.basicAmount payload.poYearRows.fy payload.poYearRows.poFinancialYear payload.poYearRows.annualReturnYear payload.poYearRows.poNo payload.poYearRows.services')
      .sort({ updatedAt: -1 }).maxTimeMS(15000).lean();
    for (const approval of approvals) if (approval.payload?.specialApprovalOrigin || approval.poReview?.managementGoAhead || approval.poReview?.financeReferral) approval.approvalSource = 'Special Approval';
    const specialClosures = await require('../services/specialClosureFinance').loadSpecialClosures(approvals);
    const allRows = [...approvals, ...specialClosures];
    const visible = canViewAll(req.user) ? allRows : await filterAssignedLeadOwnerApprovals(allRows, req.user);
    const schedule = annualPaymentQueue(visible.filter(row => !row.specialClosure && !['REJECTED', 'REVISION_REQUIRED'].includes(row.approvalStatus)));
    const listed = visible.map(row => ({
      ...row, annualReturnPayments: schedule.get(String(row._id)) || annualPaymentSchedule(row)
    }));
    return res.json({ ok: true, approvals: await withLeadOwnerNames(listed) });
  } catch (error) { return report(res, error); }
};
exports.detail = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    if (!mongoose.isValidObjectId(req.params.id)) fail(400, 'Invalid PO approval ID.');
    const approval = await Approval.findOne({ _id: req.params.id, type: 'purchase_order', poReview: { $ne: null } }).lean();
    if (!approval) fail(404, 'PO review not found.');
    if (!canViewAll(req.user)) {
      const visible = await filterAssignedLeadOwnerApprovals([approval], req.user);
      if (!visible.length) return res.status(403).json({ error: 'Only the assigned lead owner can view this PO request.' });
    }
    return res.json({ ok: true, approval });
  } catch (error) { return report(res, error); }
};
exports.resendOwnerNotification = async (req, res) => {
  if (!canReview(req.user)) return res.status(403).json({ error: 'Finance review access is required.' });
  try {
    if (!mongoose.isValidObjectId(req.params.id)) fail(400, 'Invalid PO approval ID.');
    const approval = await Approval.findOne({
      _id: req.params.id,
      type: 'purchase_order',
      'poReview.stage': 'LEAD_OWNER_PENDING'
    }).select('clientName uniqueId poReview payload').lean();
    if (!approval) fail(404, 'Pending lead owner PO request not found.');
    const lead = await Lead.findById(approval.payload?.leadId)
      .select('company leadCode generatedForUser generatedForCrmUserId generatedForName generatedForEmail createdBy createdByCrmUserId createdByName createdByEmail assignedStaff assignedStaffText assignedStaffEmail assignedStaffCrmUserId closedOnBehalfOfUser closedOnBehalfOfName closedOnBehalfOfEmail serviceSelections.assignedServiceId serviceSelections.serviceAssignmentId serviceSelections.assignedStaff serviceSelections.assignedStaffText serviceSelections.assignedStaffEmail serviceSelections.assignedStaffCrmUserId assignments.assignedServiceId assignments.serviceAssignmentId assignments.assignedStaff assignments.assignedStaffText assignments.assignedStaffEmail assignments.assignedStaffCrmUserId assignments.closedOnBehalfOfUser assignments.closedOnBehalfOfName assignments.closedOnBehalfOfEmail assignments.poYearRows')
      .lean();
    if (!lead) fail(404, 'The source lead for this PO request was not found.');

    const index = resolveAssignmentIndex(approval, lead);
    if (!canViewAll(req.user) && !isAssignedLeadOwner(approval, lead, req.user)) fail(403, 'Only the assigned lead owner can access this PO request.');
    const service = ownerService(approval, lead, index);
    const snapshotOwner = [
      lead.generatedForUser, lead.generatedForName, lead.generatedForEmail, lead.createdBy, lead.createdByName, lead.createdByEmail,
      service.assignedStaff, service.assignedStaffCrmUserId,
      service.assignedStaffText, service.assignedStaffEmail,
      lead.closedOnBehalfOfUser, lead.closedOnBehalfOfName, lead.closedOnBehalfOfEmail,
      lead.assignments?.[index]?.closedOnBehalfOfUser,
      lead.assignments?.[index]?.closedOnBehalfOfName,
      lead.assignments?.[index]?.closedOnBehalfOfEmail
    ].some(Boolean);
    if (index < 0 && !snapshotOwner) fail(409, 'The PO owner assignment is unavailable.');

    const emailNotification = await deliverDecisionNotification({
      approval,
      lead,
      index,
      status: 'REFERRED',
      remarks: approval.poReview?.financeReferral?.remarks || '',
      screenshotUrl: '',
      specialApproval: true,
      ownerOnly: true
    });
    if (!emailNotification?.recipients) fail(409, 'No lead-owner recipient was found. Assign an active staff user with an email to this service, then retry.');
    return res.json({ ok: true, message: 'Lead owner email retry completed.', emailNotification });
  } catch (error) { return report(res, error); }
};
exports._test = { requireUnchanged, clearRejectedPoClosure, isAssignedLeadOwner, isAssignedStaff, filterAssignedLeadOwnerApprovals, resolveAssignmentIndex, ownerService };

exports.approveSpecialClosure = async (req, res) => {
  try {
    if (!userHasAnyRole(req.user, ['finance', 'accounts'])) fail(403, 'Only a Finance or Accounts user can approve a special closure.');
    const match = String(req.params.id || '').match(/^special:([a-f0-9]{24}):(.+)$/i);
    if (!match) fail(400, 'Invalid special closure reference.');
    const remarks = String(req.body?.remarks || '').trim();
    if (!remarks || remarks.length > 2500) fail(400, 'Enter approval remarks between 1 and 2,500 characters.');
    const lead = await Lead.findById(match[1]).select(`${LEAD_OWNER_FIELDS} assignments serviceSelections`).lean();
    if (!lead) fail(404, 'Lead not found.');
    let index = (lead.assignments || []).findIndex(row => String(row.assignedServiceId || row.serviceAssignmentId || '') === match[2]);
    if (index < 0 && /^\d+$/.test(match[2]) && !lead.assignments?.[Number(match[2])]?.assignedServiceId) index = Number(match[2]);
    if (!canViewAll(req.user) && !isAssignedLeadOwner({ payload: { assignmentIndex: index } }, lead, req.user)) fail(403, 'Only the assigned lead owner can access this PO request.');
    const assignment = lead.assignments?.[index];
    if (!assignment || assignment.poStatus !== 'provisional') fail(409, 'This service is no longer awaiting a special closure approval. Refresh the list.');
    const state = require('../services/provisionalFreeze').provisionalState(assignment);
    if (!state.deadline) fail(409, 'The original PO deadline is unavailable. Contact Admin before approving this special closure.');
    if (state.frozen) fail(423, state.message);
    if (assignment.provisionalFinanceApproval) fail(409, 'Finance has already approved this special closure.');
    const entry = { by: String(req.user._id), name: req.user.name || req.user.email, remarks, at: new Date().toISOString() };
    const prefix = `assignments.${index}`;
    const filter = { _id: lead._id, [`${prefix}.poStatus`]: 'provisional', [`${prefix}.provisionalFinanceApproval`]: { $exists: false } };
    if (assignment.assignedServiceId) filter[`${prefix}.assignedServiceId`] = assignment.assignedServiceId;
    if (state.deadline && !state.receivedInTime) filter[`${prefix}.provisionalCloseExpiresAt`] = { $gt: entry.at };
    const saved = await Lead.updateOne(filter, { $set: { [`${prefix}.provisionalFinanceApproval`]: entry } });
    if (!saved.modifiedCount) fail(409, 'This service changed. Refresh and try again.');
    await require('../services/crmCache').invalidateCrmCache();
    return res.json({ ok: true, message: 'Special closure approved by Finance. The original 7-working-day PO deadline remains unchanged.' });
  } catch (error) { return report(res, error); }
};
