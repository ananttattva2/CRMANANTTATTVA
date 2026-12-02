const { createHash } = require('node:crypto');
const { userHasAnyRole } = require('../utils/userRoles');
const ACTIVE_STAGES = ['FINANCE_READY', 'LEAD_OWNER_PENDING', 'LEAD_CLOSURE_PENDING', 'FINANCE_RELEASED'];
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function canonical(value) {
  if (value && typeof value.toObject === 'function') value = value.toObject();
  if (value instanceof Date) return value.toISOString();
  if (value?.toHexString) return value.toHexString();
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined && value[key] !== null && value[key] !== '' && value[key] !== 0 && !(Array.isArray(value[key]) && !value[key].length)).map(key => [key, canonical(value[key])]));
}
function sourceSignature(assignment = {}, service = {}) {
  return createHash('sha256').update(JSON.stringify(canonical({
    service: Object.fromEntries(['assignedServiceId', 'eprCategory', 'applicantType', 'subApplicantType', 'piboCategory', 'servicesOffered', 'applicableService', 'financialYear', 'firstAnnualReturnYearApplicable'].map(key => [key, service[key]])),
    poStatus: assignment.poStatus || '', quotationSent: assignment.quotationSent || '',
    poYearRows: (assignment.poYearRows || []).map(value => { const row = typeof value?.toObject === 'function' ? value.toObject() : value; return ({ ...Object.fromEntries(['poNumber', 'poNo', 'poDate', 'fy', 'poFinancialYear', 'quotationId', 'quotationNumber', 'paymentTerm', 'terms', 'customTerms', 'poFileUrl', 'poProofUrl', 'poFileName', 'poFileMimeType', 'quotationSent', 'quotationItems', 'serviceAssignmentIds', 'assignedServiceId'].map(key => [key, row[key]])), currency: String(row.currency || 'INR').toUpperCase(), poAmount: Number(row.poAmount) || 0, quotationBasicAmount: Number(row.quotationBasicAmount) || 0, poFileSize: Number(row.poFileSize) || 0 }); }), earlierQuotationProofUrl: assignment.earlierQuotationProofUrl || ''
  }))).digest('hex');
}
function transition(review, event, user, remarks, expectedVersion, now = new Date(), paymentDate = '') {
  const text = String(remarks || '').trim();
  if (!text || text.length > 2500) fail(400, 'Enter remarks between 1 and 2,500 characters.');
  if (event === 'LEAD_OWNER_REQUEST' || event === 'FINANCE_REFER_DIRECT') {
    const paymentDateText = String(paymentDate || '').trim();
    const parsedPaymentDate = /^\d{4}-\d{2}-\d{2}$/.test(paymentDateText) ? new Date(`${paymentDateText}T00:00:00Z`) : null;
    if (!parsedPaymentDate || Number.isNaN(parsedPaymentDate.getTime()) || parsedPaymentDate.toISOString().slice(0, 10) !== paymentDateText) {
      fail(400, 'Enter a valid payment date.');
    }
  }
  const rules = {
    ADMIN_APPROVE: { roles: ['admin', 'superadmin'], from: null, to: 'FINANCE_READY' },
    FINANCE_APPROVE: { roles: ['accounts', 'finance'], from: 'FINANCE_READY', to: 'FINALIZED' },
    FINANCE_REFER: { roles: ['accounts', 'finance'], from: 'FINANCE_READY', to: 'LEAD_OWNER_PENDING' },
    FINANCE_REFER_DIRECT: { roles: ['accounts', 'finance'], from: 'FINANCE_READY', to: 'LEAD_CLOSURE_PENDING' },
    LEAD_OWNER_REQUEST: { roles: ['any'], from: 'LEAD_OWNER_PENDING', to: 'LEAD_CLOSURE_PENDING' },
    LEAD_CLOSURE_APPROVE: { roles: ['superadmin'], from: 'LEAD_CLOSURE_PENDING', to: 'FINANCE_RELEASED' },
    FINANCE_FINAL: { roles: ['accounts', 'finance'], from: 'FINANCE_RELEASED', to: 'FINALIZED' }
  };
  const rule = rules[event];
  if (!rule) fail(404, 'Unknown review action.');
  if (rule.roles[0] !== 'any' && !userHasAnyRole(user, rule.roles)) fail(403, event === 'LEAD_CLOSURE_APPROVE' ? 'Only Super Admin can give Lead Closure Approval.' : 'Your role cannot perform this approval step.');
  if ((review?.stage || null) !== rule.from) fail(409, 'This PO is not ready for that action. Refresh the approval list.');
  if (event !== 'ADMIN_APPROVE' && Number(expectedVersion) !== review.version) fail(409, 'This PO changed after you opened it. Refresh and try again.');
  const entry = { event, remarks: text, by: String(user._id), name: user.name || user.email || '', at: now.toISOString() };
  return { ...(review || {}), stage: rule.to, frozen: rule.to === 'LEAD_OWNER_PENDING' || rule.to === 'LEAD_CLOSURE_PENDING' || rule.to === 'MANAGEMENT_PENDING', version: (review?.version || 0) + 1,
    history: [...(review?.history || []), entry],
    ...(event === 'ADMIN_APPROVE' ? { adminApproval: entry } : {}),
    ...(event === 'FINANCE_APPROVE' ? { financeFinal: entry } : {}),
    ...(event === 'FINANCE_REFER' || event === 'FINANCE_REFER_DIRECT' ? { financeReferral: entry } : {}),
    ...(event === 'FINANCE_REFER_DIRECT' ? { leadOwnerRequest: { ...entry, paymentDate: String(paymentDate).trim(), submittedByFinance: true } } : {}),
    ...(event === 'LEAD_OWNER_REQUEST' ? { leadOwnerRequest: { ...entry, paymentDate: String(paymentDate || '').trim() } } : {}),
    ...(event === 'LEAD_CLOSURE_APPROVE' ? { leadClosureApproval: entry, managementGoAhead: entry } : {}),
    ...(event === 'FINANCE_FINAL' ? { financeFinal: entry } : {}) };
}
function termsSnapshot(rows = [], quotations = []) {
  return rows.map((row, index) => {
    const quotation = quotations.find(quote => String(quote._id) === String(row.quotationId || ''))
      || quotations.find(quote => row.quotationNumber && quote.quotationNumber === row.quotationNumber);
    return { poNumber: String(row.poNumber || row.poNo || `PO ${index + 1}`), quotationNumber: row.quotationNumber || quotation?.quotationNumber || '',
      paymentTerm: String(row.paymentTerm || quotation?.paymentTerm || ''),
      customTerms: [...new Set([...(quotation?.terms || []), ...(Array.isArray(row.terms) ? row.terms : []), ...(Array.isArray(row.customTerms) ? row.customTerms : [])].map(value => String(value).trim()).filter(Boolean))] };
  });
}
module.exports = { ACTIVE_STAGES, transition, sourceSignature, termsSnapshot, fail };
