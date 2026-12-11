// New lead notices have no existing Notification producer. Read the source record;
// never change a lead or invent a channel-wide permission grant.
const { id, baseUrl } = require('./policy');
async function authorizedLead(lead, employees) {
  if (!lead || !employees.length || !employees.some(user => [lead.createdBy, lead.generatedForUser, lead.createdOnBehalfOfUser].some(value => id(value) === id(user)))) return false;
  const { leadAccessFilter } = require('../../controllers/leadController');
  for (const user of employees) {
    const access = await leadAccessFilter(user);
    if (!await require('../../models/Lead').exists({ $and: [{ _id: lead._id }, access] })) return false;
  }
  return true;
}
async function scanNewLeads(department, test) {
  const { Cursor } = require('../../models/TeamsIntegration');
  const { salesRoster } = require('../departmentResolver');
  const roster = await salesRoster();
  const start = department.eventsFrom || new Date();
  const cursor = await Cursor.findOneAndUpdate({ _id: `sales:lead-created:${+new Date(start)}` }, { $setOnInsert: { afterTime: start } }, { upsert: true, new: true }).lean();
  const rows = await require('../../models/Lead').find(cursor.afterId
    ? { $or: [{ createdAt: { $gt: cursor.afterTime } }, { createdAt: cursor.afterTime, _id: { $gt: cursor.afterId } }] }
    : { createdAt: { $gte: cursor.afterTime } }).select('createdAt createdBy generatedForUser createdOnBehalfOfUser').sort({ createdAt: 1, _id: 1 }).limit(50).maxTimeMS(15000).lean();
  for (const lead of rows) {
    if (!await authorizedLead(lead, roster.included)) continue;
    await require('./queue').enqueue({ dedupeKey: `sales:lead-created:${test ? 'test' : 'live'}:${id(lead)}`, kind: 'event', department: 'sales', test,
      scope: { ...require('./automation').departmentScope(department), cohort: roster.fingerprint, eventSource: 'lead-created' },
      reference: id(lead), target: require('./webhook').reportTarget(department),
      payload: require('./cards').card('New Sales lead', [['Details', 'Sign in to CRM to view authorized lead details.']], `${baseUrl()}/sales/lead-generation`, [], test) });
  }
  if (rows.length) await Cursor.updateOne({ _id: cursor._id, afterTime: cursor.afterTime, afterId: cursor.afterId || null },
    { $set: { afterTime: rows.at(-1).createdAt, afterId: rows.at(-1)._id } });
}
module.exports = { authorizedLead, scanNewLeads };
