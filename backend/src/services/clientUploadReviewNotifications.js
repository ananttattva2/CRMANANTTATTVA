const Review = require('../models/ClientUploadReview');
const Upload = require('../models/ClientPortalUpload');
const Lead = require('../models/Lead');
const User = require('../models/User');
const mailer = require('../utils/mailer');
const { addBusinessDaysInIst } = require('../utils/provisionalClosureDeadline');
const escape = value => String(value || '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
async function supervisors() {
  return User.find({ isActive: { $ne: false }, $or: [{ role: /^super[\s_-]*admin$/i }, { roles: /^super[\s_-]*admin$/i }] }).select('email').lean();
}
function renderReviewEmail({ company, row, round }) {
  const completed = round.tasks.filter(task => task.done), pending = round.tasks.filter(task => !task.done);
  const list = (tasks, done) => tasks.length ? tasks.map(task => `<tr><td style="padding:12px;border-bottom:1px solid #e5eaf0;color:${done ? '#718479' : '#24364b'};${done ? 'text-decoration:line-through;' : ''}">${done ? '&#10003;' : '&#9675;'} ${escape(task.text)}</td></tr>`).join('') : '<tr><td style="padding:12px;color:#8190a3">No points in this section.</td></tr>';
  return `<!doctype html><html><body style="margin:0;background:#f2f6f7;font-family:Arial,sans-serif;color:#20364a"><table role="presentation" style="max-width:660px;width:100%;margin:24px auto;background:#fff;border:1px solid #dce8e5;border-radius:16px"><tr><td style="padding:26px;background:#edf9f3"><strong style="color:#f26522;font-size:21px">ANANT TATTVA</strong><p style="font-size:11px;letter-spacing:2px;color:#48746b">CLIENT DATA REVIEW</p><h1 style="font-size:25px">${round.status === 'complete' ? 'Your data review is complete' : 'A few points need your attention'}</h1></td></tr><tr><td style="padding:26px"><h2 style="font-size:18px">${escape(company)}</h2><p style="color:#728399;line-height:1.7">${escape(row.applicantType)} · ${escape(row.dataType || 'Excel')} · ${escape(row.serviceContext?.annualReturnYear || row.serviceContext?.registrationYear || '')}<br>PO ${escape(row.serviceContext?.poNumber || 'Not recorded')}<br>Reviewed file: ${escape(row.name)}</p><p>Please review the complete checklist below. Previously resolved points remain visible for your reference.</p><h3 style="color:#18835d">Completed (${completed.length})</h3><table width="100%" style="background:#f1faf5;border-radius:9px">${list(completed,true)}</table><h3 style="color:#b8791c">Pending (${pending.length})</h3><table width="100%" style="background:#fff9ed;border-radius:9px">${list(pending,false)}</table><h3>Account team remarks</h3><p style="white-space:pre-wrap;background:#f5f8fb;padding:16px;border-radius:9px">${escape(round.remarks)}</p><p>Reviewed by <strong>${escape(round.by.name)}</strong>. ${round.status === 'complete' ? 'Thank you. Your submission has been marked Complete.' : 'Please correct the pending points and upload the revised Excel in your Client Portal.'}</p><p style="color:#71849a;font-size:12px">You can view your current stage and full review history in Client Portal → Data Upload.</p></td></tr></table></body></html>`;
}
async function deliverRound(reviewId, roundId, now = new Date()) {
  const lease = new Date(now.getTime() + 5 * 60 * 1000);
  const review = await Review.findOneAndUpdate({ _id: reviewId, rounds: { $elemMatch: { id: roundId, emailStatus: { $in: ['pending', 'failed'] }, $or: [{ emailLease: { $exists: false } }, { emailLease: null }, { emailLease: { $lte: now } }] } } },
    { $set: { 'rounds.$.emailLease': lease }, $inc: { 'rounds.$.attempts': 1 } }, { new: true }).lean();
  if (!review) return;
  const round = review.rounds.find(item => item.id === roundId);
  try {
    const row = await Upload.findById(round.uploadId).lean(), lead = row && await Lead.findById(row.lead).select('company').lean();
    if (!row || !validEmail(row.uploadedBy)) throw new Error('Client recipient unavailable');
    const cc = [...new Set([round.by.email, ...(await supervisors()).map(person => person.email)].filter(validEmail).map(email => email.trim().toLowerCase()))].filter(email => email !== row.uploadedBy.toLowerCase());
    await mailer.sendMail(row.uploadedBy, `${round.status === 'complete' ? 'Data review complete' : 'Data corrections requested'} — ${lead?.company || 'Client data'}`,
      renderReviewEmail({ company: lead?.company || 'Client company', row, round }), { cc, branded: false });
    await Review.updateOne({ _id: reviewId, rounds: { $elemMatch: { id: roundId, emailLease: lease } } }, { $set: { 'rounds.$.emailStatus': 'sent', 'rounds.$.emailLease': null } });
  } catch (error) {
    await Review.updateOne({ _id: reviewId, rounds: { $elemMatch: { id: roundId, emailLease: lease } } }, { $set: { 'rounds.$.emailStatus': 'failed', 'rounds.$.emailLease': new Date(now.getTime() + 60 * 60 * 1000) } });
  }
}
async function runClientUploadReviewReminders(now = new Date()) {
  const due = await Review.find({ reminderAt: { $lte: now }, status: 'in_review', $or: [{ reminderLease: null }, { reminderLease: { $lte: now } }] }).limit(100).lean();
  let sent = 0;
  for (const item of due) {
    const lease = new Date(now.getTime() + 10 * 60 * 1000);
    const claimed = await Review.findOneAndUpdate({ _id: item._id, revision: item.revision, reminderAt: item.reminderAt, status: 'in_review', $or: [{ reminderLease: null }, { reminderLease: { $lte: now } }] }, { $set: { reminderLease: lease } }, { new: true }).lean();
    if (!claimed) continue;
    try {
      const row = await Upload.findById(item.latestUpload).lean(), lead = row && await Lead.findById(row.lead).select('company').lean();
      const to = item.downloadedBy?.email;
      if (!row || !validEmail(to)) throw new Error('Review owner unavailable');
      const admins = await supervisors();
      const cc = admins.map(person => person.email).filter(email => validEmail(email) && email !== to);
      const mongoose = require('mongoose');
      const audience = [item.downloadedBy?.id, ...admins.map(person => person._id)].filter(mongoose.isValidObjectId);
      if (audience.length) await require('../models/Notification').updateOne({ crmNotificationId: `upload-review:${item._id}:${new Date(item.reminderAt).toISOString()}` }, { $setOnInsert: {
        title: 'Client Excel review is due', description: `Review ${row.name} for ${lead?.company || 'the client'} and submit Complete or Partial data receipt.`,
        kind: 'client_upload_review', audience, source: 'crm', metadata: { reviewId: item._id, uploadId: String(row._id), path: '/client-data-uploads' }
      } }, { upsert: true });
      await mailer.sendMail(to, `Data review reminder — ${lead?.company || 'Client'}`, `<h2>Client Excel review is due</h2><p>You downloaded <strong>${escape(row.name)}</strong> for ${escape(lead?.company)}. Seven working days have passed without a Complete or Partial review.</p><p>Please open <strong>Client Data Uploads → Add task</strong>, submit your task points and remarks, or mark the data Complete.</p>`, { cc });
      await Review.updateOne({ _id: item._id, revision: item.revision, reminderLease: lease, status: 'in_review' }, { $set: { reminderAt: addBusinessDaysInIst(now, 7), reminderLease: null }, $push: { history: { id: require('node:crypto').randomUUID(), type: 'reminder_sent', at: now, actor: { name: 'Account team reminder' } } } });
      sent++;
    } catch { await Review.updateOne({ _id: item._id, reminderLease: lease }, { $set: { reminderLease: new Date(now.getTime() + 60 * 60 * 1000) } }); }
  }
  const pending = await Review.find({ rounds: { $elemMatch: { emailStatus: { $in: ['pending', 'failed'] }, $or: [{ emailLease: { $exists: false } }, { emailLease: null }, { emailLease: { $lte: now } }] } } }).limit(50).lean();
  for (const review of pending) for (const round of review.rounds.filter(item => ['pending', 'failed'].includes(item.emailStatus) && (!item.emailLease || new Date(item.emailLease) <= now))) await deliverRound(review._id, round.id, now);
  return { remindersSent: sent };
}
let timer;
function startClientUploadReviewScheduler() {
  if (timer) return;
  const run = () => runClientUploadReviewReminders().catch(error => console.error('Client upload review reminders failed', { name: error.name }));
  void run(); timer = setInterval(run, 60 * 60 * 1000); timer.unref?.();
}
module.exports = { renderReviewEmail, deliverRound, runClientUploadReviewReminders, startClientUploadReviewScheduler };
