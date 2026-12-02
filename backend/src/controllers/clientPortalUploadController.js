const mongoose = require('mongoose');
const { validatePortalExcel } = require('../services/clientPortalExcelValidation');
const { serviceWorkspaces } = require('../services/clientPortalWorkspaces');
const Lead = require('../models/Lead');
const Upload = require('../models/ClientPortalUpload');
const { contactEmailFilter } = require('../services/clientPortal');
const { uploadBuffer, deleteStored } = require('../services/purchaseEmailProofService');
const { applicantTypes } = require('../services/clientPortalApplicantTypes');
const { notifyUpload } = require('../services/clientPortalUploadNotifications');
const publicFile = row => ({ _id: row._id, lead: row.lead, kind: row.kind, applicantType: row.applicantType, dataType: row.dataType, serviceKey: row.serviceKey, serviceContext: row.serviceContext, notificationStatus: row.notificationStatus, name: row.name, url: row.url, size: row.size, uploadedAt: row.createdAt, review: row.review, validation: row.validation });
exports.options = async (req, res) => {
  try { if (!mongoose.isValidObjectId(req.query.lead)) return res.status(400).json({ error: 'Choose a valid company.' });
    res.json(await applicantTypes(req.clientEmail, req.query.lead)); }
  catch { res.status(503).json({ error: 'Applicant types could not be loaded. Please retry.' }); }
};
exports.list = async (req, res) => {
  try {
    const leads = await Lead.find(contactEmailFilter(req.clientEmail)).select('_id').lean();
    const rows = await Upload.find({ lead: { $in: leads.map(row => row._id) } }).sort({ createdAt: -1 }).limit(200).lean();
    const reviews = await require('../services/clientUploadReviews').reviewsFor(rows);
    res.json(rows.map(row => publicFile({ ...row, review: reviews.get(String(row._id)) })));
  } catch { res.status(503).json({ error: 'Uploads could not be loaded. Please retry.' }); }
};
exports.create = async (req, res) => {
  let stored;
  try {
    if (!mongoose.isValidObjectId(req.params.lead)) return res.status(400).json({ error: 'Choose a valid company.' });
    const lead = await Lead.exists({ $and: [{ _id: req.params.lead }, contactEmailFilter(req.clientEmail)] });
    if (!lead) return res.status(403).json({ error: 'This company is not linked to your account.' });
    const kind = req.params.kind;
    const applicantType = String(req.body?.applicantType || '').trim();
    if (kind === 'excel' && !(await applicantTypes(req.clientEmail, req.params.lead)).includes(applicantType)) return res.status(422).json({ error: 'Select a valid Applicant Type before uploading your Excel file.' });
    const dataType = String(req.body?.dataType || '').trim();
    if (kind === 'excel' && dataType && (!['purchase', 'sales'].includes(dataType) || (dataType === 'sales' && !/^(producer|importer|brandowner)/.test(applicantType.toLowerCase().replace(/[^a-z]/g, ''))))) return res.status(422).json({ error: 'Choose a valid data category for this applicant.' });
    let context;
    const serviceKey = String(req.body?.serviceKey || '').trim();
    if ((kind === 'excel' && dataType) || serviceKey) {
      const source = await Lead.findById(req.params.lead).select('serviceSelections assignments applicantType subApplicantType piboCategory servicesOffered status poYearRows originalPoDetails closedAt closedBy closedByText').lean();
      context = source && serviceWorkspaces(source).find(item => item.serviceKey === serviceKey && item.applicantType === applicantType);
      if (!context) return res.status(422).json({ error: 'Choose a valid service, annual return year and purchase order before uploading.' });
    }
    if (kind === 'excel' && context?.frozen) return res.status(423).json({ error: context.freezeMessage, code: 'SPECIAL_APPROVAL_PO_OVERDUE' });
    const file = req.file;
    const ext = String(file?.originalname || '').split('.').pop().toLowerCase();
    const types = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel' };
    const allowed = kind === 'excel' ? ['xlsx', 'xls'] : kind === 'po' ? ['pdf', 'png', 'jpg', 'jpeg', 'webp'] : [];
    const b = file?.buffer;
    const signature = b && ({ pdf: b.subarray(0, 5).toString() === '%PDF-', png: b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), jpg: b[0] === 255 && b[1] === 216 && b[2] === 255, jpeg: b[0] === 255 && b[1] === 216 && b[2] === 255, webp: b.subarray(0,4).toString() === 'RIFF' && b.subarray(8,12).toString() === 'WEBP', xlsx: b.subarray(0,4).equals(Buffer.from([80,75,3,4])), xls: b.subarray(0,8).equals(Buffer.from([208,207,17,224,161,177,26,225])) })[ext];
    if (!file || !allowed.includes(ext) || !signature) return res.status(422).json({ error: 'Choose a valid file in one of the supported formats.' });
    let validation;
    if (kind === 'excel') {
      try { validation = await validatePortalExcel(b, { applicantType, dataType: dataType || 'purchase', filename: file.originalname }); }
      catch { validation = { valid: false, rowCount: 0, totalErrors: 1, errors: [{ column: 'Workbook', message: 'Automatic validation could not finish. The account team must review the original Excel file.', allowed: [] }], totalWarnings: 0, warnings: [] }; }
      // Validation is advisory: the original workbook must reach the account team.
      validation = { ...validation, submitted: true };
    }
    stored = await uploadBuffer(b, file.originalname, types[ext], `crm/client-portal/${lead._id}/${kind}`);
    const row = await Upload.create({ lead: lead._id, kind, serviceKey: context?.serviceKey, serviceContext: context ? { assignedServiceId: context.assignedServiceId, servicesOffered: context.servicesOffered, annualReturnYear: context.annualReturnYear, registrationYear: context.registrationYear, poYear: context.poYear, poNumber: context.poNumber } : undefined, dataType: kind === 'excel' ? dataType || undefined : undefined, applicantType: kind === 'excel' || context ? applicantType : undefined, validation: validation || undefined, notificationStatus: kind === 'excel' || kind === 'po' ? 'pending' : 'not_required', name: file.originalname.slice(0,255), url: stored.url, storageKey: stored.storageKey, size: file.size, uploadedBy: req.clientEmail });
    if (kind === 'po' && context?.assignedServiceId) {
      await Lead.updateOne({ _id: lead._id, assignments: { $elemMatch: { assignedServiceId: context.assignedServiceId, poStatus: 'provisional', clientPoReceivedAt: { $exists: false } } } }, { $set: { 'assignments.$.clientPoReceivedAt': new Date().toISOString(), 'assignments.$.clientPoFileUrl': row.url } }).catch(() => {});
    }
    stored = null; // The saved upload remains authoritative if review setup is retried.
    if (kind === 'excel') {
      try { row.review = require('../services/clientUploadReviews').publicReview(await require('../services/clientUploadReviews').registerUpload(row)); }
      catch (error) { console.error('Client upload review setup pending', { name: error.name }); }
    }
    if (kind === 'excel' || kind === 'po') {
      try {
        const result = await notifyUpload(row);
        row.notificationStatus = result.failed ? (result.sent ? 'partial' : 'failed') : 'sent';
      } catch { row.notificationStatus = 'failed'; }
      await Upload.updateOne({ _id: row._id }, { $set: { notificationStatus: row.notificationStatus } }).catch(() => {});
    }
    return res.status(201).json({ ...publicFile(row), ...(validation ? { validation } : {}) });
  } catch {
    if (stored) await deleteStored(stored.storageKey).catch(() => {});
    return res.status(503).json({ error: 'Upload could not be saved. Please retry.' });
  }
};
