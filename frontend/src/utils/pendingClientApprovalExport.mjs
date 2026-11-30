export const CLIENT_APPROVAL_EXPORT_STATUSES = ['PENDING', 'PARTIALLY_APPROVED', 'APPROVED', 'REJECTED', 'CHANGES_REQUIRED'];

const STATUS_LABELS = {
  PENDING: 'Pending',
  PARTIALLY_APPROVED: 'Partially Approved',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CHANGES_REQUIRED: 'Return for Correction'
};

function text(value, fallback = '-') {
  if (Array.isArray(value)) return value.map((item) => text(item, '')).filter(Boolean).join(', ') || fallback;
  if (value && typeof value === 'object') return text(value.name || value.fullName || value.email || value.username || value._id, fallback);
  return String(value ?? '').trim() || fallback;
}

export function clientApprovalStatus(row = {}) {
  const status = String(row.approvalStatus || row.status || 'PENDING').trim().toUpperCase();
  if (['PENDING', 'CHANGES_REQUIRED'].includes(status) && row.complianceReview?.status === 'CHANGES_REQUIRED') return 'CHANGES_REQUIRED';
  return String(row.approvalStatus || row.status || 'PENDING').trim().toUpperCase();
}

function indiaDateTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return text(value);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  }).format(date);
}

export function buildPendingClientApprovalExportRows(clients = []) {
  const statusOrder = new Map(CLIENT_APPROVAL_EXPORT_STATUSES.map((status, index) => [status, index]));
  return clients
    .filter((client) => statusOrder.has(clientApprovalStatus(client)))
    .sort((left, right) => (statusOrder.get(clientApprovalStatus(left)) - statusOrder.get(clientApprovalStatus(right)))
      || text(left.clientName || left.companyName).localeCompare(text(right.clientName || right.companyName)))
    .map((client, index) => ({
      'Sr. No.': index + 1,
      'Client Name': text(client.clientName || client.companyName),
      'Applicant Type': text(client.applicantType),
      'Sub Applicant Type': text(client.subApplicantType || client.piboCategory),
      'Application Type': text(client.applicationType || client.serviceOffered || client.servicesOffered),
      'Decision Remarks': text(client.remarks || client.complianceReview?.finalRemarks),
      'Approval Status': STATUS_LABELS[clientApprovalStatus(client)] || clientApprovalStatus(client),
      'Assigned Staff': text(client.assignedStaff || client.assignedStaffName),
      'Decision By': text(client.decisionBy || client.actionBy) === '-' ? (clientApprovalStatus(client) === 'PENDING' ? 'Awaiting decision' : 'Not recorded') : text(client.decisionBy || client.actionBy),
      'Service Offered': text(client.serviceOffered || client.servicesOffered),
      'Service Category': text(client.eprCategory || client.serviceCategory),
      'Request Date': [text(client.requestDate, ''), text(client.requestTime, '')].filter(Boolean).join(' ') || '-',
      'Decision Date': indiaDateTime(client.decisionAt || client.actionAt)
    }));
}

export function buildPendingClientApprovalSummary(clients = []) {
  return CLIENT_APPROVAL_EXPORT_STATUSES.map((status) => ({
    Status: STATUS_LABELS[status],
    Count: clients.filter((client) => clientApprovalStatus(client) === status).length
  }));
}
