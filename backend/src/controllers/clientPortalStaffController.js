const Lead = require('../models/Lead');
const Upload = require('../models/ClientPortalUpload');
const Client = require('../models/Client');
const { uploadWorkflows } = require('../services/clientPortalUploadStages');
const { getVisibleUserScope, ownerFilter } = require('../utils/visibilityScope');
function uploadLeadFilter(scope) {
  return ownerFilter(scope, 'createdBy', 'assignedTo', [
    'createdByName', 'createdByEmail', 'generatedForName', 'generatedForEmail', 'closedByText', 'closedByEmail', 'closedOnBehalfOfEmail',
    'assignedStaffText', 'assignedStaffEmail', 'assignments.assignedStaffText', 'assignments.assignedStaffEmail', 'assignments.closedByText', 'assignments.closedByEmail',
    'serviceSelections.closedByText', 'serviceSelections.closedByEmail'
  ], ['generatedForUser', 'assignedStaff', 'closedBy', 'closedOnBehalfOfUser', 'assignments.assignedStaff', 'assignments.assignedTo', 'assignments.closedBy', 'serviceSelections.closedBy']);
}
exports.list = async (req, res) => {
  try {
    const scope = await getVisibleUserScope(req.user);
    const leadFilter = uploadLeadFilter(scope);
    const assignedClients = scope === null ? [] : await Client.find(ownerFilter(scope, 'createdBy', 'adminControls.assignedTo', ['data.importMeta.assignedTo', 'data.importMeta.userEmail', 'data.importMeta.createdByEmail'])).select('selectedLead').lean();
    const assignedLeads = assignedClients.map(client => client.selectedLead).filter(Boolean);
    const visible = await Lead.find(assignedLeads.length ? { $or: [leadFilter, { _id: { $in: assignedLeads } }] } : leadFilter).select('_id company leadCode serviceSelections assignments applicantType subApplicantType closedAt closedBy').lean();
    const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
    const term = String(req.query.q || '').trim().slice(0, 120);
    const filter = { kind: 'excel', lead: { $in: visible.map(row => row._id) } };
    if (term) {
      const regex = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ lead: { $in: visible.filter(row => regex.test(row.company || '') || regex.test(row.leadCode || '')).map(row => row._id) } }, { applicantType: regex }, { name: regex }, { 'serviceContext.poNumber': regex }, { 'serviceContext.annualReturnYear': regex }, { 'serviceContext.servicesOffered': regex }];
    }
    const [total, rows] = await Promise.all([Upload.countDocuments(filter), Upload.find(filter).sort({ createdAt: -1 }).skip((page - 1) * 25).limit(25).select('lead applicantType dataType serviceKey serviceContext name url size uploadedBy createdAt notificationStatus validation').lean()]);
    const reviews = await require('../services/clientUploadReviews').reviewsFor(rows);
    const workflows = await uploadWorkflows(rows, visible);
    const companies = new Map(visible.map(row => [String(row._id), row]));
    return res.json({ total, page, pages: Math.max(1, Math.ceil(total / 25)), rows: rows.map(row => ({ ...row, review: reviews.get(String(row._id)), workflows: workflows.get(String(row._id)) || [], company: companies.get(String(row.lead))?.company || 'Client company', leadCode: companies.get(String(row.lead))?.leadCode || '' })) });
  } catch { return res.status(503).json({ error: 'Client uploads could not be loaded. Please retry.' }); }
};
exports.uploadLeadFilter = uploadLeadFilter;

async function authorizedUpload(req) {
  const mongoose = require('mongoose');
  if (!mongoose.isValidObjectId(req.params.id)) throw Object.assign(new Error('Invalid upload.'), { status: 400 });
  const row = await Upload.findOne({ _id: req.params.id, kind: 'excel' }).lean();
  if (!row) throw Object.assign(new Error('Upload not found.'), { status: 404 });
  const scope = await getVisibleUserScope(req.user);
  const assignedClients = scope === null ? [] : await Client.find(ownerFilter(scope, 'createdBy', 'adminControls.assignedTo', ['data.importMeta.assignedTo', 'data.importMeta.userEmail', 'data.importMeta.createdByEmail'])).select('selectedLead').lean();
  const linked = assignedClients.some(client => String(client.selectedLead) === String(row.lead));
  const filter = uploadLeadFilter(scope);
  if (!await Lead.exists(linked ? { _id: row.lead } : { $and: [{ _id: row.lead }, filter] })) throw Object.assign(new Error('This upload is outside your client assignments.'), { status: 403 });
  return row;
}
const respondError = (res, error) => res.status(error.status || 503).json({ error: error.status ? error.message : 'The review could not be saved. Please retry.' });
exports.download = async (req, res) => {
  try { const row = await authorizedUpload(req); const review = await require('../services/clientUploadReviews').recordDownload(row, req.user); res.json({ url: row.url, review }); }
  catch (error) { respondError(res, error); }
};
exports.review = async (req, res) => {
  try { const row = await authorizedUpload(req); const service = require('../services/clientUploadReviews'); res.json({ review: service.publicReview(await service.getReview(row)) }); }
  catch (error) { respondError(res, error); }
};
exports.saveReview = async (req, res) => {
  try { const row = await authorizedUpload(req); const review = await require('../services/clientUploadReviews').submitReview(row, req.body || {}, req.user); res.json({ review }); }
  catch (error) { respondError(res, error); }
};
exports.authorizedUpload = authorizedUpload;

// Preview is read-only; only the explicit download action starts the review SLA.
exports.preview = async (req, res) => {
  try {
    const row = await authorizedUpload(req);
    const spaces = require('../services/spacesStorage');
    const key = row.storageKey?.startsWith('spaces:') ? spaces.rawKey(row.storageKey)
      : spaces.managedUrl(row.url) ? new URL(row.url).searchParams.get('key') : null;
    if (!key || !spaces.validKey(key)) return res.status(409).json({ error: 'Preview is unavailable for this archived file. You can still download the original Excel.' });
    const object = await spaces.get(key);
    if (object.ContentLength > 15 * 1024 * 1024) return res.status(413).json({ error: 'This file is too large for an inline preview.' });
    const buffer = Buffer.from(await object.Body.transformToByteArray());
    if (buffer.length > 15 * 1024 * 1024) return res.status(413).json({ error: 'This file is too large for an inline preview.' });
    res.set('Cache-Control', 'no-store');
    res.type('application/octet-stream').send(buffer);
  } catch (error) { respondError(res, error); }
};
