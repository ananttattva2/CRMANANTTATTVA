const { Config, Identity, Report, Delivery, Cursor, Approval, Document } = require('../../models/TeamsIntegration');
const { departmentSnapshot, members } = require('./reports');
const { enabled, dueDate, previousDay, id, baseUrl, admin } = require('./policy');
const { enqueue } = require('./queue');
const { reportCard, card } = require('./cards');
const { requestApproval, reconcileApplied } = require('./approvals');
let running;
const EVENT_TAGS = ['Payment', 'Quotation', 'Quotation Approval', 'Support Ticket', 'Proforma Invoice', 'Client Approval'];
function departmentScope(department) { return { consolidated: department.consolidated, crmTeamIds: [...department.crmTeamIds] }; }
function mayBroadcast(notification, audience) {
  const { userHasAnyRole } = require('../../utils/userRoles');
  return audience.length > 0 && audience.every(user => (notification.audience || []).some(value => id(value) === id(user)) ||
    userHasAnyRole(user, notification.visibleToRoles || []));
}
async function daily(department, date, test) {
  const strictSales = department.key === 'sales' && department.reportTransport === 'webhook';
  const reportScope = { ...departmentScope(department), ...(strictSales ? { membershipPolicy: 'sales-members-only' } : {}) };
  const key = `${test ? 'test' : 'live'}:${department.key}:${date}${strictSales ? ':sales-members-only' : ''}`;
  let report = await Report.findOne({ key }).lean();
  if (!report) {
    const snapshot = await departmentSnapshot(department, date);
    try { report = (await Report.create({ key, department: department.key, date, snapshot, scope: reportScope, expiresAt: new Date(Date.now() + 90 * 86400000) })).toObject(); }
    catch (error) { if (error.code !== 11000) throw error; report = await Report.findOne({ key }).lean(); }
  }
  await enqueue({ dedupeKey: `report:${key}`, kind: 'report', department: department.key, scope: report.scope, reference: id(report), test,
    target: require('./webhook').reportTarget(department), payload: reportCard(report, test) });
}
async function events(department, test) {
  const start = department.eventsFrom || new Date();
  const cursor = await Cursor.findOneAndUpdate({ _id: `${department.key}:${+new Date(start)}` }, { $setOnInsert: { afterTime: start } }, { upsert: true, new: true }).lean();
  const audience = (await members(department)).filter(user => !department.consolidated || admin(user));
  const rows = await require('../../models/Notification').find({ tag: { $in: EVENT_TAGS }, status: 'Active',
    ...(cursor.afterId ? { $or: [{ createdAt: { $gt: cursor.afterTime } }, { createdAt: cursor.afterTime, _id: { $gt: cursor.afterId } }] } : { createdAt: { $gte: cursor.afterTime } })
  }).select('tag kind audience visibleToRoles createdAt').sort({ createdAt: 1, _id: 1 }).limit(100).lean();
  for (const notification of rows) {
    if (!mayBroadcast(notification, audience)) continue;
    await enqueue({ dedupeKey: `event:${test ? 'test' : 'live'}:${department.key}:${notification._id}`, kind: 'event', department: department.key, scope: departmentScope(department),
      reference: id(notification), test, target: { type: 'channel', teamId: department.teamsTeamId, channelId: department.channelId },
      payload: card(`${notification.tag} update`, [['Department', department.name], ['Details', 'Open CRM Notifications with your own account.']], `${baseUrl()}/notifications`, [], test) });
  }
  if (rows.length) await Cursor.updateOne({ _id: cursor._id, afterTime: cursor.afterTime, ...(cursor.afterId ? { afterId: cursor.afterId } : { afterId: null }) },
    { $set: { afterTime: rows.at(-1).createdAt, afterId: rows.at(-1)._id } });
}
async function scan(now = new Date()) {
  if (process.env.TEAMS_INTEGRATION_ENABLED !== 'true') return { disabled: true };
  const config = await Config.findById('default').lean();
  if (!enabled(config)) return { disabled: true };
  await require('./storage').assertReady();
  const failures = [];
  try {
    const documents = await Document.find({ shareRequested: true, shareQueuedAt: null }).sort({ createdAt: 1 }).limit(50).lean();
    for (const document of documents) await require('./documents').queueDocument(document, config);
  } catch { failures.push('documents'); }
  for (const department of config.departments.filter(row => row.enabled && row.audienceReviewed)) {
    try {
      const day = dueDate(now, config.reportTime);
      if (day && department.dailyReport) await daily(department, previousDay(day), config.testMode);
      if (department.events) await events(department, config.testMode);
    } catch { failures.push(department.key); }
  }
  if (config.approvals) {
    try {
      const identities = await Identity.find({ enabled: true }).lean();
      const cursor = await Cursor.findOneAndUpdate({ _id: 'quotation-scan' }, { $setOnInsert: { afterId: null } }, { upsert: true, new: true }).lean();
      const quotations = await require('../../models/Quotation').find({ status: { $in: ['submitted', 'admin_approved', 'sent'] }, 'managementApproval.status': 'PENDING', updatedAt: { $exists: true }, ...(cursor.afterId ? { _id: { $gt: cursor.afterId } } : {}) }).select('quotationNumber companyName grandTotal status updatedAt').sort({ _id: 1 }).limit(200).lean();
      for (const quotation of quotations) for (const identity of identities) await requestApproval(quotation, identity, config.testMode, now);
      await Cursor.updateOne({ _id: cursor._id, afterId: cursor.afterId || null }, { $set: { afterId: quotations.length === 200 ? quotations.at(-1)._id : null } });
      const uncertain = await Approval.find({ state: { $in: ['processing', 'unknown'] }, updatedAt: { $lt: new Date(+now - 300000) } }).limit(30).lean();
      for (const request of uncertain) if (!request.test) await reconcileApplied(request, await require('../../models/Quotation').findById(request.quotation).lean());
    } catch { failures.push('approvals'); }
  }
  if (config.departments.some(row => row.key === 'sales' && row.enabled && row.reportTransport === 'webhook')) {
    try { await require('./webhook').deliver(config, { now }); } catch { failures.push('sales-webhook'); }
  }
  await Delivery.updateMany({ state: 'claimed', kind: { $ne: 'approval' }, claimedAt: { $lt: new Date(+now - 1800000) } }, { $set: { state: 'unknown', outcomeCode: 'WORKER_ACK_MISSING_NO_AUTO_RESEND' } });
  await Delivery.updateMany({ state: { $in: ['pending', 'claimed'] }, kind: 'approval', expiresAt: { $lte: now } }, { $set: { state: 'expired', outcomeCode: 'APPROVAL_CARD_EXPIRED' } });
  if (failures.length) console.warn('Teams automation scan incomplete', { departments: failures, code: 'TEAMS_SCAN_INCOMPLETE' });
  return { departments: config.departments.length, failures };
}
function runTeamsAutomation(now) {
  if (running) return running;
  running = scan(now).finally(() => { running = null; });
  return running;
}
module.exports = { runTeamsAutomation, scan, daily, events, mayBroadcast, departmentScope, EVENT_TAGS };
