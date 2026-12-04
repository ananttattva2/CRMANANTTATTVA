const User = require('../models/User');
const Lead = require('../models/Lead');
const Approval = require('../models/PendingApproval');
const Review = require('../models/ClientUploadReview');
const Upload = require('../models/ClientPortalUpload');
const Onboarding = require('../models/ClientOnboardingReminder');
const Client = require('../models/Client');
const Calendar = require('../models/CalendarItem');
const Quotation = require('../models/Quotation');
const Invoice = require('../models/ProformaInvoice');
const { getVisibleUserScope, ownerFilter } = require('../utils/visibilityScope');
const { uploadLeadFilter } = require('../controllers/clientPortalStaffController');
const { isActiveUser } = require('../../../shared/activeUsers.cjs');
const { assigneesOf } = require('../../../shared/calendarAssignment.cjs');
const { addClientCorrectionHours } = require('../utils/clientCorrectionDeadline');
const quotationRules = require('./approvedQuotationPoReminders').__test;
const postPoRules = require('./postPoApprovalReminders').__test;
const HOUR = 3600000;
const key = value => String(value?._id || value || '').trim().toLowerCase();
const date = value => value && Number.isFinite(+new Date(value)) ? new Date(value) : null;
const add = (value, hours) => date(value) ? new Date(+date(value) + hours * HOUR) : null;
const and = (...filters) => ({ $and: filters });
const read = (model, filter, fields) => model.find(filter).select(fields).maxTimeMS(15000).lean();

function buildDeadlineInbox({ users = [], leads = [], approvals = [], reviews = [], uploads = [], onboarding = [], calendar = [], quotations = [], invoices = [], clients = [], scope = null }, now = new Date()) {
  const directory = users.filter(isActiveUser);
  const allowed = new Set(scope === null ? directory.map(user => key(user._id)) : (scope.ids || []).map(key));
  const identities = new Map();
  for (const user of users) for (const token of new Set([user._id, user.crmUserId, user.email, user.name].map(key).filter(Boolean))) {
    if (!identities.has(token)) identities.set(token, user); else if (key(identities.get(token)?._id) !== key(user._id)) identities.set(token, null);
  }
  const resolve = (...values) => values.map(value => identities.get(key(value))).find(Boolean);
  const visible = user => user && isActiveUser(user) && allowed.has(key(user._id));
  const leadById = new Map(leads.flatMap(lead => [lead._id, lead.leadCode, lead.sourceLeadId].filter(Boolean).map(value => [key(value), lead])));
  const uploadById = new Map(uploads.map(row => [key(row._id), row]));
  const rows = [];
  function push(id, owner, bucket, rule, company, reference, dueAt, path, detail = '') {
    if (!visible(owner) || !date(dueAt)) return;
    rows.push({ id, bucket, rule, company: company || 'Client / activity', reference: reference || '-', userId: String(owner._id), userName: owner.name || owner.email, dueAt: date(dueAt).toISOString(), overdue: +date(dueAt) <= +now, path, detail });
  }
  for (const review of reviews) {
    if (review.status === 'complete' || !review.downloadedAt) continue;
    const upload = uploadById.get(key(review.latestUpload)), lead = leadById.get(key(review.lead));
    const owner = resolve(review.downloadedBy?.id, review.downloadedBy?.email);
    const stage = review.escalationStage || 'review';
    const deadline = review.reminderAt || (stage === 'admin' ? review.managerDueAt : review.reviewDueAt || add(review.downloadedAt, 168));
    push(`excel:${review._id}`, owner, stage === 'review' ? '7d' : '48h', stage === 'review' ? 'Excel review' : stage === 'grace' ? 'Excel review grace' : stage === 'manager' ? 'Manager escalation' : 'Admin escalation', lead?.company, upload?.name, deadline, '/client-data-uploads', 'Complete the client data review');
  }
  const unregistered = new Set(clients.filter(client => client.data?.cpcbOnboarding?.cpcbPortalRegistered === false).map(client => `${key(client.selectedLead)}:${key(client.createdBy)}`));
  for (const item of onboarding) if (!unregistered.has(`${key(item.sourceLeadId)}:${key(item.ownerId)}`) && !item.completed && !['PENDING_COMPLIANCE', 'APPROVED'].includes(item.reviewStatus)) {
    push(`onboarding:${item._id}`, resolve(item.ownerId), '7d', 'Client Master completion', item.clientName, item.uniqueId, add(item.firstBasicInfoAt, 168), '/sales/client-master', 'Complete and submit the Client Master');
  }
  for (const approval of approvals) {
    if (approval.deletedAt) continue;
    const lead = [approval.payload?.leadId, approval.payload?.leadCode, approval.uniqueId, String(approval.sourceClientId || '').split(':po:')[0]].map(value => leadById.get(key(value))).find(Boolean);
    if (approval.type === 'client' && ['OPEN', 'BREACHED'].includes(approval.correctionStatus) && ['REJECTED','PARTIALLY_APPROVED'].includes(approval.approvalStatus)) {
      const recovery = approval.correctionStatus === 'BREACHED';
      const due = recovery ? approval.greenFlagDeadline || (date(approval.correctionStartedAt) && addClientCorrectionHours(approval.correctionStartedAt, 96)) : approval.correctionDueAt || (date(approval.correctionStartedAt) && addClientCorrectionHours(approval.correctionStartedAt, 48));
      const reminder = approval.correctionReminderAt || (date(approval.correctionStartedAt) ? addClientCorrectionHours(approval.correctionStartedAt, 24) : null);
      const warning = !recovery && date(reminder) && +now >= +date(reminder) && +now < +date(due);
      push(`correction:${approval._id}`, resolve(approval.correctionRecipientId, approval.correctionRecipientEmail, approval.correctionRecipientName), warning ? '24h' : '48h', recovery ? 'Compliance recovery' : 'Compliance correction', approval.clientName, approval.uniqueId, due, '/pending-approval', warning ? 'Final 24-hour correction warning' : 'Correct and obtain compliance approval');
    }
    if (approval.type !== 'purchase_order' || !lead || !approval.actionAt) continue;
    const assignment = postPoRules.assignmentFor(approval, lead);
    if (!assignment) continue;
    if (approval.approvalStatus === 'REJECTED' && String(assignment.poApprovalStatus).toUpperCase() === 'REJECTED') {
      push(`po-rejected:${approval._id}`, resolve(approval.payload?.poSubmittedById, approval.payload?.poSubmittedByEmail, assignment.closureRequestedBy), '48h', 'Rejected PO correction', lead.company, lead.leadCode, add(approval.actionAt, 48), '/sales/lead-generation');
    }
    if (approval.approvalStatus !== 'APPROVED' || ['REJECTED','REVISION_REQUIRED'].includes(assignment.poApprovalStatus)) continue;
    const owner = resolve(assignment.assignedTo, assignment.assignedToEmail, assignment.assignedToText);
    if (owner && !assignment.assignedStaff && !assignment.assignedStaffText && !assignment.assignedStaffEmail) {
      const start = new Date(Math.max(+date(approval.actionAt), +date(assignment.managerAssignedAt || assignment.assignedAt || lead.updatedAt || lead.createdAt || approval.actionAt)));
      const escalated = +now >= +start + 48 * HOUR;
      push(`po-staff:${approval._id}`, owner, escalated ? '48h' : '24h', 'Assign staff to approved PO', lead.company, lead.leadCode, add(start, escalated ? 48 : 24), '/sales/lead-generation');
    }
    const tasks = postPoRules.tasksFor(approval, leads, invoices, users, now);
    if (tasks) for (const task of tasks.tasks || []) {
      const actor = resolve(approval.payload?.poSubmittedById, approval.payload?.poSubmittedByEmail, lead.generatedForUser, lead.createdBy);
      push(`post-po:${approval._id}:${task}`, actor, task === 'manager' ? '48h' : '7d', task === 'manager' ? 'Assign PO manager' : 'Email proforma invoice', lead.company, lead.leadCode, add(approval.actionAt, task === 'manager' ? 48 : 168), task === 'manager' ? '/sales/lead-generation' : '/sales/proforma-invoices');
    }
  }
  for (const lead of leads) for (const [index, assignment] of (lead.assignments || []).entries()) {
    const owner = resolve(assignment.assignedStaff, assignment.assignedStaffEmail, assignment.assignedTo, lead.createdBy);
    if (assignment.poStatus === 'provisional' && !assignment.clientPoReceivedAt) push(`provisional:${lead._id}:${index}`, owner, '7d', 'Original PO upload (7 working days)', lead.company, lead.leadCode, assignment.provisionalCloseExpiresAt, '/sales/lead-generation');
    const temporary = assignment.temporaryUser;
    if (temporary?.status === 'ACTIVE' && date(temporary.expiresAt) && +date(temporary.expiresAt) <= +now + 24 * HOUR) push(`temporary:${lead._id}:${index}`, resolve(temporary.temporaryUserId, temporary.temporaryUserEmail, temporary.temporaryUserName, temporary.managerId), '24h', 'Temporary assignment expiry', lead.company, lead.leadCode, temporary.expiresAt, '/sales/lead-generation');
  }
  for (const item of calendar) {
    if (['completed','cancelled','canceled','deleted'].includes(String(item.status).toLowerCase())) continue;
    const started = date(item.assignedAt) || date(Math.max(...[item.createdAt, ...(item.assignmentHistory || []).map(entry => entry.changedAt)].map(value => +date(value)).filter(value => value > 0)));
    if (!started) continue;
    const hours = (+now - +started) / HOUR;
    const bucket = hours > 48 ? '72h' : '48h';
    for (const owner of new Map(assigneesOf(item).map(person => resolve(person.id, person.email, person.name)).filter(Boolean).map(user => [key(user._id), user])).values()) push(`calendar:${item._id}:${owner._id}`, owner, bucket, 'To-do / follow-up turnaround', item.title, item.leadNumber || item.clientNumber, add(started, hours > 48 ? 72 : 48), '/calendar');
  }
  for (const quote of quotations) {
    if (!['approved','admin_approved'].includes(quote.status)) continue;
    const lead = [quote.leadRef,quote.leadId,quote.leadCode,quote.businessLeadCode].map(value => leadById.get(key(value))).find(Boolean);
    if (!lead) continue;
    const open = quotationRules.openServices(quote, lead);
    if (!open.length) continue;
    push(`quote-po:${quote._id}`, resolve(quote.createdBy, quote.createdByName), '7d', 'Approved quotation PO follow-up', quote.companyName || lead.company, quote.quotationNumber, add(quotationRules.approvalAt(quote), 168), '/sales/quotations', `${open.length} service PO(s) still open`);
  }
  rows.sort((a,b) => new Date(a.dueAt) - new Date(b.dueAt) || a.id.localeCompare(b.id));
  return { rows, counts: Object.fromEntries(['24h','48h','72h','7d'].map(bucket => [bucket, rows.filter(row => row.bucket === bucket).length])), overdue: rows.filter(row => row.overdue).length, total: rows.length, updatedAt: now.toISOString() };
}

async function loadDeadlineInbox(requester, now = new Date()) {
  const scope = await getVisibleUserScope(requester);
  const closureFields = 'assignedServiceId serviceAssignmentId servicesOffered applicableService subApplicantType piboCategory applicantType eprCategory serviceCategory servicesForYear assignedTo assignedToText assignedToEmail assignedStaff assignedStaffText assignedStaffEmail managerAssignedAt assignedAt poApprovalStatus poStatus provisionalCloseExpiresAt clientPoReceivedAt closedAt closedBy closedByText permanentClosedAt'.split(' ');
  const poFields = 'poNumber poNo poFileUrl poProofUrl quotationId quotationNumber fy financialYear'.split(' ');
  const leadFields = ['company','leadCode','sourceLeadId','createdBy','createdByName','createdByEmail','generatedForUser','generatedForName','generatedForEmail','updatedAt','createdAt', ...closureFields, ...poFields.map(field => `poYearRows.${field}`), ...poFields.map(field => `originalPoDetails.${field}`), ...['assignments','serviceSelections'].flatMap(prefix => [...closureFields.map(field => `${prefix}.${field}`), ...poFields.map(field => `${prefix}.poYearRows.${field}`), ...poFields.map(field => `${prefix}.originalPoDetails.${field}`)]), 'assignments.temporaryUser.status','assignments.temporaryUser.expiresAt','assignments.temporaryUser.temporaryUserId','assignments.temporaryUser.temporaryUserEmail','assignments.temporaryUser.temporaryUserName','assignments.temporaryUser.managerId'].join(' ');
  const [users, leads] = await Promise.all([
    read(User, {}, 'name email crmUserId isActive role roles'),
    read(Lead, uploadLeadFilter(scope), leadFields)
  ]);
  const ids = users.filter(user => isActiveUser(user) && (scope === null || (scope.ids || []).map(String).includes(String(user._id)))).map(user => user._id);
  const ownerScope = field => scope === null ? {} : { [field]: { $in: ids } };
  const leadIds = leads.flatMap(lead => [lead._id, String(lead._id), lead.leadCode].filter(Boolean));
  const approvalScope = scope === null ? {} : { $or: [{ 'payload.leadId': { $in: leadIds } }, { 'payload.leadCode': { $in: leadIds.map(String) } }, { uniqueId: { $in: leadIds.map(String) } }, { sourceClientId: { $in: leadIds.map(String) } }, { correctionRecipientId: { $in: ids } }, { 'payload.poSubmittedById': { $in: ids.map(String) } }] };
  const [approvals, reviews, onboarding, calendar, quotations, invoices, clients] = await Promise.all([
    read(Approval, and({ deletedAt: null, type: { $in: ['client','purchase_order'] } }, approvalScope), 'type approvalStatus clientName uniqueId actionAt deletedAt payload.leadId payload.leadCode payload.assignmentIndex payload.assignedServiceId sourceClientId poReview.adminApproval.at poReview.finalStatus payload.poSubmittedById payload.poSubmittedByEmail payload.poYearRows payload.service correctionStatus correctionRecipientId correctionRecipientEmail correctionRecipientName correctionStartedAt correctionReminderAt correctionDueAt greenFlagDeadline'),
    read(Review, and({ status: { $ne: 'complete' }, downloadedAt: { $ne: null } }, scope === null ? {} : { 'downloadedBy.id': { $in: ids.map(String) } }), 'lead latestUpload status downloadedAt downloadedBy reminderAt reviewDueAt managerDueAt escalationStage'),
    read(Onboarding, and({ completed: false }, ownerScope('ownerId')), 'ownerId sourceLeadId clientName uniqueId firstBasicInfoAt reviewStatus completed'),
    read(Calendar, and({ status: { $nin: ['completed','cancelled','canceled','deleted'] }, type: { $in: ['todo','followup','follow-up'] } }, ownerFilter(scope, 'createdBy', 'assignedToId', ['assignedToEmail','assignedToName','assignedTo'], ['assignees.id'])), 'title type status assignedAt createdAt assignmentHistory.changedAt assignees assignedTo assignedToId assignedToName assignedToEmail leadNumber clientNumber'),
    read(Quotation, and({ status: { $in: ['approved','admin_approved'] } }, ownerScope('createdBy')), 'companyName quotationNumber leadRef leadId leadCode businessLeadCode createdBy createdByName status managementApproval approvalDecision createdAt items'),
    read(Invoice, scope === null ? {} : { $or: [{ leadId: { $in: leadIds } }, { leadRef: { $in: leads.map(lead => lead._id) } }, { leadCode: { $in: leadIds.map(String) } }, { createdBy: { $in: ids } }] }, 'leadId leadRef leadCode quotationId quotationNumber poNumber poYearRows.poNumber items.assignedServiceId items.sourceItemIndex emailHistory.to emailHistory.sentAt status'),
    read(Client, and({ 'data.cpcbOnboarding.cpcbPortalRegistered': false }, ownerScope('createdBy')), 'selectedLead createdBy data.cpcbOnboarding.cpcbPortalRegistered')
  ]);
  const uploads = reviews.length ? await read(Upload, { _id: { $in: reviews.map(row => row.latestUpload) } }, 'name') : [];
  return buildDeadlineInbox({ users, leads, approvals, reviews, uploads, onboarding, calendar, quotations, invoices, clients, scope }, now);
}
module.exports = { buildDeadlineInbox, loadDeadlineInbox };
