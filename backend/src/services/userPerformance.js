const { isActiveUser } = require('../../../shared/activeUsers.cjs');
const Lead = require('../models/Lead');
const LeadActivity = require('../models/LeadActivity');
const CalendarItem = require('../models/CalendarItem');
const Quotation = require('../models/Quotation');
const QuotationEmailAttempt = require('../models/QuotationEmailAttempt');
const PendingApproval = require('../models/PendingApproval');
const User = require('../models/User');
const { assigneesOf } = require('../../../shared/calendarAssignment.cjs');
const { getVisibleUserScope } = require('../utils/visibilityScope');

const HOUR = 3600000;
const DAY = 24 * HOUR;
const text = value => String(value || '').trim();
const key = value => text(value).toLowerCase();
const time = value => value ? new Date(value).getTime() : NaN;
const iso = value => Number.isFinite(value) ? new Date(value).toISOString() : null;

function performancePeriod(from, to, now = Date.now()) {
  function startOfDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const utc = time(value);
    return iso(utc)?.slice(0, 10) === value ? utc - 5.5 * HOUR : NaN;
  }
  const start = startOfDay(from);
  const end = Math.min(startOfDay(to) + DAY - 1, now);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start >= 366 * DAY) {
    throw Object.assign(new Error('Choose a valid date range of up to 366 days, starting today or earlier.'), { statusCode: 400 });
  }
  return { start, end };
}

function uniqueLookup(rows, keys) {
  const lookup = new Map();
  for (const row of rows) {
    for (const value of new Set(keys(row).map(key).filter(Boolean))) {
      if (!lookup.has(value)) lookup.set(value, row);
      else if (lookup.get(value) !== row) lookup.set(value, null);
    }
  }
  return lookup;
}

function userResolver(users) {
  const ids = uniqueLookup(users, user => [user._id, user.crmUserId]);
  const emails = uniqueLookup(users, user => [user.email]);
  const names = uniqueLookup(users, user => [user.name]);
  return ({ id, email, name } = {}) => id
    ? ids.get(key(id))
    : email ? emails.get(key(email))
      : names.get(key(name)) || emails.get(key(name)) || ids.get(key(name));
}

function operationRows(calendar, resolve, period) {
  const rows = [];
  function add(owner, fields, assigned, completed) {
    if (!owner || !(assigned >= period.start && assigned <= period.end)) return;
    if (completed < assigned) return;
    const finished = completed >= assigned && completed <= period.end;
    const hours = ((finished ? completed : period.end) - assigned) / HOUR;
    if (!finished && hours <= 48) return;
    const stage = finished ? hours <= 48 ? 'onTime' : hours <= 72 ? 'late' : 'veryLate' : 'overdue';
    rows.push({ ...fields, userId: String(owner._id), stage, assignedAt: iso(assigned), completedAt: finished ? iso(completed) : null, hours });
  }
  for (const item of calendar) {
    const assigned = item.assignedAt ? time(item.assignedAt) : Math.max(...[time(item.createdAt), ...(item.assignmentHistory || []).map(entry => time(entry.changedAt))]
      .filter(value => Number.isFinite(value)));
    const users = [...new Set(assigneesOf(item).map(resolve).filter(Boolean))];
    const completed = key(item.status) === 'completed' ? time(item.completedAt) : NaN;
    if (key(item.status) === 'completed' && !Number.isFinite(completed)) continue;
    const finished = completed >= assigned && completed <= period.end;
    const completion = (item.completionHistory || []).find(entry => time(entry.completedAt || entry.at) === completed)
      || item.completionHistory?.[0];
    const actor = resolve({ id: item.completedByUser || completion?.completedById, name: completion?.completedBy || completion?.by });
    const owners = finished
      ? (actor && users.includes(actor) ? [actor] : users.length === 1 ? users : [])
      : users;
    for (const owner of owners) add(owner, {
      id: String(item._id), label: item.title, reference: item.leadNumber || item.clientNumber,
      kind: ['followup', 'follow-up'].includes(item.type) || key(item.category) === 'follow-up' ? 'Follow-up' : 'To-do',
      completedBy: finished ? actor?.name || completion?.completedBy || completion?.by : ''
    }, assigned, completed);
  }
  return rows;
}

const leadKeys = lead => [lead._id, lead.leadCode, lead.sourceLeadId, lead.externalLeadId];
const quoteKeys = quote => [quote.leadRef, quote.leadId, quote.leadCode, quote.businessLeadCode];
const byDate = (field, start, end) => ({ [field]: { $gte: new Date(start), $lte: new Date(end) } });
const leadDetail = lead => ({ id: String(lead._id), reference: lead.leadCode, label: lead.company });

function salesRows({ leads, quotes, created, approvals, releases, releaseLeads }, resolve, period) {
  const leadLookup = uniqueLookup(leads, leadKeys);
  const reference = value => leadLookup.get(key(value));
  const earliest = new Map();
  for (const event of created) {
    const id = String(event.lead);
    if (!earliest.has(id)) earliest.set(id, event.actor);
  }
  const quotationCounts = new Map();
  const quotations = [];
  for (const quote of quotes) {
    const lead = quote.leadRef ? reference(quote.leadRef) : quoteKeys(quote).map(reference).find(Boolean);
    if (lead) {
      const id = String(lead._id);
      quotationCounts.set(id, (quotationCounts.get(id) || 0) + 1);
    }
    const owner = resolve({ id: quote.createdBy, name: quote.createdByName });
    const generated = time(quote.createdAt || quote.quotationDate);
    if (owner && generated >= period.start && generated <= period.end) quotations.push({
      id: String(quote._id), userId: String(owner._id), reference: quote.quotationNumber,
      label: quote.companyName || quote.leadDetails?.companyName || lead?.company, at: iso(generated),
      approved: ['approved', 'admin_approved'].includes(quote.status), sent: Boolean(quote.sentToClient)
    });
  }
  const won = new Map();
  for (const approval of approvals) {
    const lead = reference(approval.payload?.leadId) || reference(approval.payload?.leadCode);
    const at = time(approval.actionAt);
    if (!lead || !(at <= period.end)) continue;
    const id = String(lead._id);
    won.set(id, Math.min(won.get(id) ?? Infinity, at));
  }
  const funnel = leads.flatMap(lead => {
    const id = String(lead._id);
    const prior = lead.noOwner?.previousOwner;
    const owner = resolve({ id: earliest.get(id) || prior?.createdBy || lead.createdBy,
      email: lead.createdByEmail || prior?.email, name: lead.createdByName || lead.importedCreatedBy || prior?.name });
    if (!owner) return [];
    const knownClosure = [lead, ...(lead.assignments || [])].map(row => {
      const converted = ['won', 'converted', 'closed won'].includes(key(row.status))
        || key(row.poApprovalStatus) === 'approved';
      return converted ? time(row.closedAt) : NaN;
    }).filter(at => at <= period.end);
    const closedAt = Math.min(won.get(id) ?? Infinity, ...knownClosure);
    return [{ ...leadDetail(lead), userId: String(owner._id), at: iso(time(lead.createdAt)),
      quotationCount: quotationCounts.get(id) || 0, closedAt: iso(closedAt) }];
  });
  const leadsById = new Map(releaseLeads.map(lead => [String(lead._id), lead]));
  const unassigned = releases.flatMap(event => {
    const lead = leadsById.get(String(event.lead));
    const owner = resolve(event.metadata?.previousOwner);
    if (!lead || !owner) return [];
    return [{ ...leadDetail(lead), id: String(event._id), userId: String(owner._id),
      at: iso(time(event.createdAt)), lastActivityAt: iso(time(event.metadata?.lastActivityAt)) }];
  });
  return { funnel, quotations, unassigned };
}

function markQuotationDelivery(quotes, accepted, end) {
  const sentRevisions = new Set(accepted.map(attempt => `${attempt.quotation}:${attempt.revision}`));
  for (const quote of quotes) {
    const revision = 1 + (quote.revisionHistory?.length || 0);
    const revisedAt = time(quote.revisionHistory?.at(-1)?.at);
    quote.sentToClient = sentRevisions.has(`${quote._id}:${revision}`) || (quote.emailHistory || []).some(entry => {
      const sent = time(entry.sentAt);
      return sent <= end && (!Number.isFinite(revisedAt) || sent >= revisedAt);
    });
  }
}

async function loadUserPerformance(requester, from, to) {
  const period = performancePeriod(from, to);
  const [scope, directory] = await Promise.all([
    getVisibleUserScope(requester),
    User.find().select('name email crmUserId team teamId isActive').populate('teamId', 'name').lean()
  ]);
  const scopeIds = new Set((scope?.ids || []).map(String));
  const available = directory.filter(user => isActiveUser(user) && (scope === null || scopeIds.has(String(user._id))));
  const allowed = new Set(available.map(user => String(user._id)));
  const resolve = userResolver(directory);
  const { start, end } = period;
  const range = (field) => byDate(field, start, end);
  const [leads, calendar, releases] = await Promise.all([
    Lead.find(range('createdAt')).select('company leadCode sourceLeadId externalLeadId createdAt createdBy createdByEmail createdByName importedCreatedBy noOwner.previousOwner status closedAt poApprovalStatus assignments.status assignments.closedAt assignments.poApprovalStatus').lean(),
    CalendarItem.find({ type: { $in: ['todo', 'followup', 'follow-up'] }, status: { $nin: ['cancelled', 'canceled', 'deleted'] }, $or: [
      range('assignedAt'), range('createdAt'), { 'assignmentHistory.changedAt': { $gte: iso(start), $lte: iso(end) } }, range('assignmentHistory.changedAt')
    ] }).select('title leadNumber clientNumber type category status createdAt assignedAt assignedTo assignedToId assignedToName assignedToEmail assignees assignmentHistory.changedAt completedAt completedByUser completionHistory').lean(),
    LeadActivity.find({ type: 'no_owner', actorName: 'CRM automation', ...range('createdAt') }).select('lead createdAt metadata').lean()
  ]);
  const ids = leads.map(lead => lead._id);
  const references = [...new Set(leads.flatMap(leadKeys).map(text).filter(Boolean))];
  const [quotes, created, approvals, releaseLeads] = await Promise.all([
    Quotation.find({ $or: [
      { $and: [
        { $or: [{ createdAt: { $lte: new Date(end) } }, { createdAt: null, quotationDate: { $lte: new Date(end) } }] },
        { $or: [{ leadRef: { $in: ids } }, ...['leadId', 'leadCode', 'businessLeadCode'].map(field => ({ [field]: { $in: references } }))] }
      ] },
      { $and: [
        { $or: [range('createdAt'), { createdAt: null, ...range('quotationDate') }] },
        { $or: [{ createdBy: { $in: available.map(user => user._id) } }, { createdBy: null }] }
      ] }
    ] }).select('status revisionHistory.at emailHistory.sentAt createdAt quotationDate quotationNumber leadRef leadId leadCode businessLeadCode companyName leadDetails.companyName createdBy createdByName').lean(),
    LeadActivity.find({ type: 'lead_created', lead: { $in: ids }, actor: { $ne: null } }).select('lead actor').sort({ createdAt: 1 }).lean(),
    PendingApproval.find({ type: 'purchase_order', deletedAt: null, approvalStatus: 'APPROVED', actionAt: { $ne: null, $lte: new Date(end) },
      $or: [{ 'payload.leadId': { $in: [...ids, ...references] } }, { 'payload.leadCode': { $in: references } }]
    }).select('payload.leadId payload.leadCode actionAt').lean(),
    Lead.find({ _id: { $in: releases.map(event => event.lead) } }).select('leadCode company').lean()
  ]);
  const accepted = quotes.length ? await QuotationEmailAttempt.find({ quotation: { $in: quotes.map(quote => quote._id) }, status: 'accepted', sentAt: { $lte: new Date(end) } }).select('quotation revision sentAt').lean() : [];
  markQuotationDelivery(quotes, accepted, end);
  const visible = rows => rows.filter(row => allowed.has(row.userId));
  const sales = salesRows({ leads, quotes, created, approvals, releases, releaseLeads }, resolve, period);
  return {
    users: available.map(user => ({ id: String(user._id), name: user.name || user.email, team: user.teamId?.name || user.team || 'No team assigned', active: user.isActive !== false })),
    operations: visible(operationRows(calendar, resolve, period)),
    funnel: visible(sales.funnel),
    quotations: visible(sales.quotations),
    unassigned: visible(sales.unassigned)
  };
}

module.exports = { markQuotationDelivery, loadUserPerformance, performancePeriod, operationRows, salesRows, userResolver };
