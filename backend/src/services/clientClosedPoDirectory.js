const Lead = require('../models/Lead');
const { servicesClientFilter } = require('./financeApprovedClients');
const { serviceClosureSummary, serviceClosureRows, staffedPoClosure } = require('../../../shared/leadPoClosure.cjs');
function clientMasterGroup(service) {
  const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const applicant = normalize(service.applicantType || service.piboParent || service.piboCategoryParent);
  const subApplicant = normalize(service.subApplicantType || service.piboCategory) || 'notapplicable';
  const unit = normalize(service.plantUnit) || 'notrecorded';
  return applicant ? `${applicant}:${subApplicant}:${unit}` : '';
}
async function closedPoClientFilter(LeadModel = Lead, { requireStaff = false, leadFilter = null } = {}) {
  const closureFilter = { $or: [
    { closedAt: { $exists: true, $ne: null } }, { closedBy: { $exists: true, $ne: null } },
    { permanentClosedAt: { $exists: true, $nin: ['', null] } },
    { closedByText: { $exists: true, $nin: ['', null] } },
    { 'assignments.closedAt': { $exists: true, $nin: ['', null] } },
    { 'assignments.closedBy': { $exists: true, $ne: null } },
    { 'assignments.closedByText': { $exists: true, $nin: ['', null] } },
    { 'assignments.permanentClosedAt': { $exists: true, $nin: ['', null] } },
    { 'serviceSelections.closedAt': { $exists: true, $nin: ['', null] } },
    { 'serviceSelections.closedByText': { $exists: true, $nin: ['', null] } },
    { 'serviceSelections.closedBy': { $exists: true, $ne: null } }
  ] };
  const leads = await LeadModel.find(leadFilter ? { $and: [closureFilter, leadFilter] } : closureFilter).select('assignedServiceId assignedTo assignedToText assignedToEmail assignedStaff assignedStaffText assignedStaffEmail assignments.assignedTo assignments.assignedToText assignments.assignedToEmail assignments.assignedStaff assignments.assignedStaffText assignments.assignedStaffEmail leadCode closedAt closedBy closedByText permanentClosedAt poStatus poApprovalStatus poYearRows.poNumber poYearRows.poFileUrl originalPoDetails serviceSelections.assignedServiceId serviceSelections.serviceAssignmentId serviceSelections.closedAt serviceSelections.closedBy serviceSelections.closedByText serviceSelections.poStatus serviceSelections.poApprovalStatus serviceSelections.poYearRows.poNumber serviceSelections.poYearRows.poFileUrl serviceSelections.originalPoDetails.poNumber assignments.assignedServiceId assignments.serviceAssignmentId assignments.closedAt assignments.closedBy assignments.closedByText assignments.permanentClosedAt assignments.poStatus assignments.poApprovalStatus assignments.poYearRows.poNumber assignments.poYearRows.poFileUrl assignments.poYearRows.poProofUrl assignments.originalPoDetails serviceSelections.applicantType assignments.applicantType serviceSelections.piboParent assignments.piboParent serviceSelections.piboCategoryParent assignments.piboCategoryParent serviceSelections.subApplicantType assignments.subApplicantType serviceSelections.piboCategory assignments.piboCategory serviceSelections.plantUnit assignments.plantUnit').lean();
  if (requireStaff) {
    return servicesClientFilter(leads.flatMap(lead => {
      const services = serviceClosureRows(lead);
      const ready = services.filter(({ assignment }) => staffedPoClosure(assignment));
      const readyGroups = new Set(ready.map(({ assignment }) => clientMasterGroup(assignment)).filter(Boolean));
      const eligible = services.filter(service => ready.includes(service) || readyGroups.has(clientMasterGroup(service.assignment)));
      // Older company-level Client Masters have no service ID even on multi-service leads.
      return eligible.map(({ serviceId }, index) => ({ lead, serviceId, allowUnscoped: index === 0 }));
    }));
  }
  const eligible = leads.filter(lead => serviceClosureSummary(lead).closedCount > 0);
  const ids = eligible.map(lead => lead._id);
  const values = ids.flatMap(value => [value, String(value)]);
  const codes = eligible.map(lead => lead.leadCode).filter(Boolean);
  return { $or: [ { selectedLead: { $in: ids } }, { 'data.selectedLead': { $in: values } }, { 'data.selectedLeadSnapshot.id': { $in: values } }, { 'data.sourceLeadId': { $in: values } }, { 'data.importMeta.leadNumber': { $in: codes } }, { 'data.selectedLeadSnapshot.leadCode': { $in: codes } } ] };
}
module.exports = { closedPoClientFilter };
