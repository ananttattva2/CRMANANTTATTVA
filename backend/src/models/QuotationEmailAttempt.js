const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  quotation: { type: mongoose.Schema.Types.ObjectId, ref: 'Quotation', required: true },
  to: String,
  cc: [String],
  subject: String,
  body: String,
  html: String,
  sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  senderName: String,
  senderEmail: String,
  revision: Number,
  sentAt: Date,
  rejectedRecipients: [String],
  status: { type: String, enum: ['processing', 'accepted', 'failed'], required: true },
  error: String,
  filename: String,
  pdf: { type: Buffer, select: false }
}, { timestamps: true });

schema.index({ quotation: 1, createdAt: -1 });

module.exports = mongoose.model('QuotationEmailAttempt', schema);
