const mongoose = require('mongoose');
const { Schema } = mongoose;
const department = new Schema({
  key: { type: String, required: true }, name: { type: String, required: true },
  crmTeamIds: [{ type: Schema.Types.ObjectId, ref: 'Team' }],
  teamsTeamId: String, channelId: String, reportTransport: { type: String, enum: ['flow', 'webhook'], default: 'flow' }, enabled: { type: Boolean, default: false },
  audienceReviewed: { type: Boolean, default: false }, consolidated: { type: Boolean, default: false },
  dailyReport: { type: Boolean, default: true }, events: { type: Boolean, default: false },
  documents: { type: Boolean, default: false }, eventsFrom: Date
}, { _id: false });
const config = new Schema({
  _id: { type: String, default: 'default' }, enabled: { type: Boolean, default: false },
  approvals: { type: Boolean, default: false }, testMode: { type: Boolean, default: true },
  reportTime: { type: String, default: '16:45' }, departments: { type: [department], default: [] },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });
const identity = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  tenantId: { type: String, required: true }, objectId: { type: String, required: true },
  upn: { type: String, required: true }, enabled: { type: Boolean, default: true },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }, verifiedAt: { type: Date, required: true }
}, { timestamps: true });
identity.index({ tenantId: 1, objectId: 1 }, { unique: true });
const delivery = new Schema({
  dedupeKey: { type: String, required: true, unique: true },
  kind: { type: String, enum: ['report', 'event', 'document', 'approval'], required: true },
  department: { type: String, required: true }, test: { type: Boolean, default: true },
  state: { type: String, enum: ['pending', 'claimed', 'accepted', 'posted', 'responded', 'failed', 'unknown', 'expired', 'cancelled'], default: 'pending' },
  target: { type: Schema.Types.Mixed, required: true }, payload: { type: Schema.Types.Mixed, required: true },
  scope: Schema.Types.Mixed, reference: { type: String, default: '' }, attempts: { type: Number, default: 0 },
  retryAt: { type: Date, default: Date.now }, claimId: { type: String, default: '' }, flowRunId: String,
  claimedAt: Date, expiresAt: Date, acceptedAt: Date, postedAt: Date, messageId: String, outcomeCode: String
}, { timestamps: true });
delivery.index({ state: 1, kind: 1, retryAt: 1, createdAt: 1 });
const approval = new Schema({
  key: { type: String, required: true, unique: true }, quotation: { type: Schema.Types.ObjectId, ref: 'Quotation', required: true },
  identity: { type: Schema.Types.ObjectId, ref: 'TeamsIdentity', required: true },
  expectedObjectId: { type: String, required: true }, expectedTenantId: { type: String, required: true },
  expectedUpdatedAt: { type: Date, required: true }, expectedStatus: { type: String, required: true },
  nonce: { type: String, required: true, select: false }, expiresAt: { type: Date, required: true },
  state: { type: String, enum: ['pending', 'processing', 'applied', 'blocked', 'stale', 'unknown'], default: 'pending' },
  decision: String, remarks: String, actionBy: { type: Schema.Types.ObjectId, ref: 'User' },
  responderObjectId: String, tenantId: String, flowRunId: String, messageId: String,
  appliedAt: Date, resultStatus: String, outcomeCode: String, test: { type: Boolean, default: true }
}, { timestamps: true });
const report = new Schema({
  key: { type: String, required: true, unique: true }, department: { type: String, required: true },
  date: { type: String, required: true }, snapshot: { type: Schema.Types.Mixed, required: true }, scope: { type: Schema.Types.Mixed, required: true },
  expiresAt: { type: Date, required: true }
}, { timestamps: true });
const document = new Schema({
  department: { type: String, required: true }, name: { type: String, required: true }, scope: { type: Schema.Types.Mixed, required: true },
  mime: { type: String, required: true }, bytes: { type: Buffer, required: true, select: false },
  size: { type: Number, required: true }, sha256: { type: String, required: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }, operationId: { type: String, required: true },
  shareRequested: { type: Boolean, default: false }, shareQueuedAt: Date,
  shareState: { type: String, enum: ['private','pending','queued','cancelled'], default: 'private' },
  target: Schema.Types.Mixed, test: { type: Boolean, default: true }
}, { timestamps: true });
document.index({ createdBy: 1, operationId: 1 }, { unique: true });
const workerRun = new Schema({ _id: String, kind: String }, { timestamps: true });
const cursor = new Schema({ _id: String, afterTime: Date, afterId: Schema.Types.ObjectId });
module.exports = {
  Config: mongoose.model('TeamsIntegrationConfig', config), Identity: mongoose.model('TeamsIdentity', identity),
  Delivery: mongoose.model('TeamsDelivery', delivery), Approval: mongoose.model('TeamsApprovalRequest', approval),
  Report: mongoose.model('TeamsReport', report), Document: mongoose.model('TeamsDocument', document),
  WorkerRun: mongoose.model('TeamsWorkerRun', workerRun), Cursor: mongoose.model('TeamsEventCursor', cursor)
};
