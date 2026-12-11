const { id } = require('./policy');
function involvesSales(notification, audience) {
  return audience.some(user => id(user) === id(notification.createdBy) || (notification.audience || []).some(value => id(value) === id(user)));
}
async function revalidate(job, env = process.env) {
  if (job.department !== 'sales') return true;
  const { salesRoster, normalize } = require('../departmentResolver');
  const roster = await salesRoster(env);
  if (job.scope?.membershipPolicy !== 'sales-department-v2' || job.scope.departmentLabel !== normalize(roster.selectedDepartment) || job.scope.cohort !== roster.fingerprint || !roster.included.length) return false;
  if (job.kind === 'event' && job.scope.eventSource === 'lead-created') {
    const lead = await require('../../models/Lead').findById(job.reference).select('createdBy generatedForUser createdOnBehalfOfUser').lean();
    return require('./salesLeadEvents').authorizedLead(lead, roster.included);
  }
  if (job.kind === 'event') {
    const notification = await require('../../models/Notification').findById(job.reference).lean();
    return notification?.status === 'Active' && involvesSales(notification, roster.included) && require('./automation').mayBroadcast(notification, roster.included, true);
  }
  if (job.kind === 'report') {
    const report = await require('../../models/TeamsIntegration').Report.findById(job.reference).lean();
    return !!report && report.scope?.cohort === roster.fingerprint && report.snapshot.staff.every(row => roster.included.some(user => id(user) === id(row.id)));
  }
  if (job.kind === 'document') {
    const document = await require('../../models/TeamsIntegration').Document.findById(job.reference).lean();
    if (!document || document.scope?.cohort !== roster.fingerprint) return false;
    if (roster.included.some(user => id(user) === id(document.createdBy))) return true;
    const creator = await require('../../models/User').findById(document.createdBy).select('role roles isActive').lean();
    return creator?.isActive === true && require('./policy').admin(creator);
  }
  return false;
}
module.exports = { revalidate, involvesSales };
