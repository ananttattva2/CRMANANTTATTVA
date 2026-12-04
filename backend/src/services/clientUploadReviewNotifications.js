const Review = require('../models/ClientUploadReview');
const Upload = require('../models/ClientPortalUpload');
const Lead = require('../models/Lead');
const User = require('../models/User');
const mailer = require('../utils/mailer');
const TWO_DAYS = 48 * 60 * 60 * 1000;
const escape = value => String(value || '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
async function supervisors() {
  return User.find({ isActive: { $ne: false }, $or: [{ role: /^super[\s_-]*admin$/i }, { roles: /^super[\s_-]*admin$/i }] }).select('email').lean();
}
function renderReviewEmail({ company, row, round }) {
  const completed = round.tasks.filter(task => task.done), pending = round.tasks.filter(task => !task.done);
  const list = (tasks, done) => tasks.length ? tasks.map(task => `<tr><td style="padding:12px;border-bottom:1px solid #e5eaf0;color:${done ? '#718479' : '#24364b'};${done ? 'text-decoration:line-through;' : ''}">${done ? '&#10003;' : '&#9675;'} ${escape(task.text)}</td></tr>`).join('') : '<tr><td style="padding:12px;color:#8190a3">No points in this section.</td></tr>';
  return `<!doctype html><html><body style="margin:0;background:#f2f6f7;font-family:Arial,sans-serif;color:#20364a"><table role="presentation" style="max-width:660px;width:100%;margin:24px auto;background:#fff;border:1px solid #dce8e5;border-radius:16px"><tr><td style="padding:26px;background:#edf9f3"><strong style="color:#f26522;font-size:21px">ANANT TATTVA</strong><p style="font-size:11px;letter-spacing:2px;color:#48746b">CLIENT DATA REVIEW</p><h1 style="font-size:25px">${round.status === 'complete' ? 'Your data review is complete' : round.status === 'raw' ? 'Your file is being reviewed as raw data' : 'A few points need your attention'}</h1></td></tr><tr><td style="padding:26px"><h2 style="font-size:18px">${escape(company)}</h2><p style="color:#728399;line-height:1.7">${escape(row.applicantType)} · ${escape(row.dataType || 'Excel')} · ${escape(row.serviceContext?.annualReturnYear || row.serviceContext?.registrationYear || '')}<br>PO ${escape(row.serviceContext?.poNumber || 'Not recorded')}<br>Reviewed file: ${escape(row.name)}</p><p>${round.status === 'raw' ? 'The data is not as per the template. Your SPOC will check the data and update you.' : 'Please review the complete checklist below. Previously resolved points remain visible for your reference.'}</p><h3 style="color:#18835d">Completed (${completed.length})</h3><table width="100%" style="background:#f1faf5;border-radius:9px">${list(completed,true)}</table><h3 style="color:#b8791c">Pending (${pending.length})</h3><table width="100%" style="background:#fff9ed;border-radius:9px">${list(pending,false)}</table><h3>Account team remarks</h3><p style="white-space:pre-wrap;background:#f5f8fb;padding:16px;border-radius:9px">${escape(round.remarks)}</p><p>Reviewed by <strong>${escape(round.by.name)}</strong>. ${round.status === 'complete' ? 'Thank you. Your submission has been marked Complete.' : round.status === 'raw' ? 'The data is not as per the template. Your SPOC will check the data and update you.' : 'Please correct the pending points and upload the revised Excel in your Client Portal.'}</p><p style="color:#71849a;font-size:12px">You can view your current stage and full review history in Client Portal → Data Upload.</p></td></tr></table></body></html>`;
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
    const delivery = await mailer.sendMail(row.uploadedBy, `${round.status === 'complete' ? 'Data review complete' : round.status === 'raw' ? 'Raw data received for review' : 'Data corrections requested'} — ${lead?.company || 'Client data'}`,
      renderReviewEmail({ company: lead?.company || 'Client company', row, round }), { cc, branded: false });
    if (delivery?.skipped) throw new Error('Email deferred by mail policy');
    await Review.updateOne({ _id: reviewId, rounds: { $elemMatch: { id: roundId, emailLease: lease } } }, { $set: { 'rounds.$.emailStatus': 'sent', 'rounds.$.emailLease': null } });
  } catch (error) {
    await Review.updateOne({ _id: reviewId, rounds: { $elemMatch: { id: roundId, emailLease: lease } } }, { $set: { 'rounds.$.emailStatus': 'failed', 'rounds.$.emailLease': new Date(now.getTime() + 60 * 60 * 1000) } });
  }
}
function escalationPlan(item, now) {
  const stage = item.escalationStage || 'review';
  if (stage === 'review') return { stage: 'grace', title: 'Review overdue: 48-hour grace period', text: 'The 7-day review period has ended without completion. You have an additional 48 hours to complete the data review.', nextAt: new Date(now.getTime() + TWO_DAYS), deadline: 'graceDueAt' };
  if (stage === 'grace') return { stage: 'manager', title: 'Manager escalation: data review incomplete', text: 'The initial 7 days and additional 48-hour grace period have passed. The data is still not complete. Please ensure completion within the next 2 days.', nextAt: new Date(now.getTime() + TWO_DAYS), deadline: 'managerDueAt' };
  return { stage: 'admin', title: 'Admin escalation: data review still incomplete', text: 'The data review is still incomplete after the 7-day period, 48-hour grace period and a further 2 days following manager escalation. Admin and Super Admin intervention is required.', nextAt: null };
}
async function escalationRecipients(item, stage) {
  const owner = item.downloadedBy || {};
  if (stage === 'grace') return validEmail(owner.email) ? [owner.email.trim().toLowerCase()] : [];
  const person = require('mongoose').isValidObjectId(owner.id)
    ? await User.findById(owner.id).select('email managerId').lean()
    : validEmail(owner.email) ? await User.findOne({ email: String(owner.email).toLowerCase() }).select('email managerId').lean() : null;
  const manager = person?.managerId ? await User.findOne({ _id: person.managerId, isActive: { $ne: false } }).select('email').lean() : null;
  const admins = stage === 'admin' ? await User.find({ isActive: { $ne: false }, $or: [{ role: /^(super[\s_-]*)?admin$/i }, { roles: /^(super[\s_-]*)?admin$/i }] }).select('email').lean() : [];
  const addresses = (stage === 'admin' ? [...admins.map(user => user.email), manager?.email, owner.email] : stage === 'manager' ? [manager?.email, owner.email] : [owner.email])
    .filter(validEmail).map(value => value.trim().toLowerCase());
  return [...new Set(addresses)];
}
async function runClientUploadReviewReminders(now = new Date()) {
  // Upgrade existing incomplete reviews to calendar-day deadlines once.
  await Review.updateMany({ status: { $ne: 'complete' }, downloadedAt: { $type: 'date' }, reviewDueAt: null }, [{ $set: {
    reviewDueAt: { $add: ['$downloadedAt', 7 * 86400000] }, graceDueAt: { $add: ['$downloadedAt', 9 * 86400000] }, managerDueAt: { $add: ['$downloadedAt', 11 * 86400000] },
    reminderAt: { $add: ['$downloadedAt', 7 * 86400000] }, escalationStage: 'review', reminderLease: null, revision: { $add: [{ $ifNull: ['$revision', 0] }, 1] }
  } }]);
  const active = { $nin: ['complete'] };
  const due = await Review.find({ reminderAt: { $lte: now, $ne: null }, status: active, downloadedAt: { $ne: null }, $or: [{ reminderLease: null }, { reminderLease: { $lte: now } }] }).limit(100).lean();
  let sent = 0;
  for (const item of due) {
    const lease = new Date(now.getTime() + 10 * 60 * 1000);
    const claimed = await Review.findOneAndUpdate({ _id: item._id, revision: item.revision, reminderAt: item.reminderAt, status: active, $or: [{ reminderLease: null }, { reminderLease: { $lte: now } }] }, { $set: { reminderLease: lease } }, { new: true }).lean();
    if (!claimed) continue;
    try {
      const row = await Upload.findById(item.latestUpload).lean(), lead = row && await Lead.findById(row.lead).select('company').lean();
      const plan = escalationPlan(item, now);
      const recipients = await escalationRecipients(item, plan.stage);
      if (!row || !recipients.length) throw new Error('Review recipients unavailable');
      const delivery = await mailer.sendMail(recipients[0], `${plan.title} - ${lead?.company || 'Client'}`, `<h2>${escape(plan.title)}</h2><p>${escape(plan.text)}</p><p><strong>Client:</strong> ${escape(lead?.company)}<br><strong>File:</strong> ${escape(row.name)}<br><strong>Review owner:</strong> ${escape(item.downloadedBy?.name || item.downloadedBy?.email)}<br><strong>Current status:</strong> ${escape(item.status)}</p><p>Open <strong>Client Data Uploads</strong> to review the file and mark it Complete. Raw data and Partially received remain open until completion.</p>`, { cc: recipients.slice(1) });
      if (delivery?.skipped) throw new Error('Email deferred by mail policy');
      await Review.updateOne({ _id: item._id, revision: item.revision, reminderLease: lease, status: active }, { $set: { reminderAt: plan.nextAt, reminderLease: null, escalationStage: plan.stage, ...(plan.deadline ? { [plan.deadline]: plan.nextAt } : {}) }, $push: { history: { id: require('node:crypto').randomUUID(), type: `escalation_${plan.stage}`, at: now, actor: { name: 'Data review reminder' }, recipients } } });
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
module.exports = { escalationPlan, escalationRecipients, renderReviewEmail, deliverRound, runClientUploadReviewReminders, startClientUploadReviewScheduler };
