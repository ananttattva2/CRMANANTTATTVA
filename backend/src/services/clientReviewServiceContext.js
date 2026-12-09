const { getAssignedServiceId } = require('./clientMasterResolver');

// Legacy records can store form fields under service scopes without a root
// assignment. Only infer a scope when it is unambiguous; never combine services.
function resolveReviewServiceId(client, requested = '') {
  if (typeof requested !== 'string') throw new Error('Invalid assigned service');
  const selected = requested.trim();
  const stored = getAssignedServiceId(client);
  const data = client.data || {};
  const scopes = [...new Set([
    ...Object.keys(data.serviceDetailsByAssignedServiceId || {}),
    ...Object.keys(data.cpcbDataByAssignedServiceId || {})
  ].filter(Boolean))];
  if (stored) {
    if (selected && selected !== stored) throw new Error('Assigned service does not match this Client Master');
    return stored;
  }
  if (selected) {
    const assignments = client.selectedLead?.serviceSelections || [];
    const known = scopes.includes(selected) || assignments.some((row) =>
      String(row.assignedServiceId || row.serviceAssignmentId || row.assignmentId || '').trim() === selected);
    if (!known) throw new Error('Assigned service does not belong to this Client Master');
    return selected;
  }
  if (scopes.length > 1) throw new Error('Select the assigned service from Pending Approvals to review this Client Master');
  return scopes[0] || '';
}

module.exports = { resolveReviewServiceId };
