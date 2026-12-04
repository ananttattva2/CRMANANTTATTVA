const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: String, lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true, index: true },
  applicantType: String, dataType: String, serviceKey: String,
  latestUpload: { type: mongoose.Schema.Types.ObjectId, ref: 'ClientPortalUpload' }, latestCreatedAt: Date,
  status: { type: String, enum: ['received', 'in_review', 'partial', 'resubmitted', 'raw', 'complete'], default: 'received' },
  revision: { type: Number, default: 0 }, tasks: { type: [mongoose.Schema.Types.Mixed], default: [] },
  rounds: { type: [mongoose.Schema.Types.Mixed], default: [] }, history: { type: [mongoose.Schema.Types.Mixed], default: [] },
  downloadedAt: Date, downloadedBy: { type: mongoose.Schema.Types.Mixed }, reminderAt: { type: Date, index: true },
  reminderLease: Date, completedAt: Date,
  reviewDueAt: Date, graceDueAt: Date, managerDueAt: Date,
  escalationStage: { type: String, enum: ['review', 'grace', 'manager', 'admin'], default: 'review' }
}, { timestamps: true });
module.exports = mongoose.model('ClientUploadReview', schema);
