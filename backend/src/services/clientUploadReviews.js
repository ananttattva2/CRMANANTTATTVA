const { createHash, randomUUID } = require('node:crypto');
const Review = require('../models/ClientUploadReview');
const Upload = require('../models/ClientPortalUpload');
const DAY = 24 * 60 * 60 * 1000;
const reviewDeadlines = now => ({ reviewDueAt: new Date(now.getTime() + 7 * DAY), graceDueAt: new Date(now.getTime() + 9 * DAY), managerDueAt: new Date(now.getTime() + 11 * DAY) });
const text = value => String(value || '').trim();
const idOf = row => createHash('sha256').update(JSON.stringify([String(row.lead), text(row.applicantType).toLowerCase(), row.dataType || 'legacy', row.serviceKey || 'legacy'])).digest('hex');
const scopeFilter = row => ({ lead: row.lead, kind: 'excel', applicantType: row.applicantType, dataType: row.dataType || { $exists: false }, serviceKey: row.serviceKey || { $exists: false } });
const actorOf = user => ({ id: String(user._id || user.id || ''), name: user.name || user.email || 'Account team', email: user.email || '' });
const event = (type, at, actor, details = {}) => ({ id: randomUUID(), type, at, actor, ...details });
async function registerUpload(row) {
  if (row.kind !== 'excel') return null;
  const id = idOf(row), at = new Date(row.createdAt);
  try {
    await Review.updateOne({ _id: id }, { $setOnInsert: { lead: row.lead, applicantType: row.applicantType, dataType: row.dataType, serviceKey: row.serviceKey,
      latestUpload: row._id, latestCreatedAt: at, status: row.validation?.valid === false ? 'raw' : 'received', revision: 0, tasks: [], rounds: [],
      history: [event('uploaded', at, { name: 'Client', email: row.uploadedBy }, { uploadId: String(row._id), filename: row.name })] } }, { upsert: true });
  } catch (error) { if (error.code !== 11000) throw error; }
  await Review.updateOne({ _id: id, $or: [{ latestCreatedAt: { $lt: at } }, { latestCreatedAt: at, latestUpload: { $lt: row._id } }] }, { $set: { latestUpload: row._id, latestCreatedAt: at, status: row.validation?.valid === false ? 'raw' : 'resubmitted', downloadedAt: null, downloadedBy: null, reminderAt: null, reminderLease: null, completedAt: null, reviewDueAt: null, graceDueAt: null, managerDueAt: null, escalationStage: 'review' },
    $inc: { revision: 1 }, $push: { history: event('resubmitted', at, { name: 'Client', email: row.uploadedBy }, { uploadId: String(row._id), filename: row.name }) } });
  return Review.findById(id).lean();
}
async function getReview(row) {
  const latest = await Upload.findOne(scopeFilter(row)).sort({ createdAt: -1, _id: -1 }).lean();
  return registerUpload(latest || row);
}
const publicReview = review => review ? { id: review._id, status: review.status, revision: review.revision, latestUpload: review.latestUpload, uploadedAt: review.latestCreatedAt,
  tasks: review.tasks || [], rounds: (review.rounds || []).map(({ emailLease, attempts, ...round }) => round), history: review.history || [],
  downloadedAt: review.downloadedAt, reminderAt: review.reminderAt, reviewDueAt: review.reviewDueAt, graceDueAt: review.graceDueAt, managerDueAt: review.managerDueAt, escalationStage: review.escalationStage, downloadedBy: review.downloadedBy, completedAt: review.completedAt } : null;
async function reviewsFor(rows) {
  const ids = [...new Set(rows.filter(row => row.kind !== 'po').map(idOf))];
  const reviews = ids.length ? await Review.find({ _id: { $in: ids } }).lean() : [];
  const map = new Map(reviews.map(review => [review._id, publicReview(review)]));
  return new Map(rows.map(row => [String(row._id), map.get(idOf(row)) || null]));
}
function prepareReview(previous, body, user, now = new Date()) {
  const old = previous.tasks || [], incoming = Array.isArray(body.tasks) ? body.tasks : [];
  if (!['complete', 'partial', 'raw'].includes(body.status)) throw Object.assign(new Error('Choose Complete, Partially received or Raw data.'), { status: 400 });
  const remarks = text(body.remarks);
  if (!remarks || remarks.length > 2500) throw Object.assign(new Error('Enter remarks, up to 2,500 characters.'), { status: 400 });
  if (incoming.length > 100) throw Object.assign(new Error('A review supports up to 100 task points.'), { status: 400 });
  const incomingById = new Map(incoming.filter(task => task.id).map(task => [String(task.id), task]));
  if (incoming.some(task => task.id && !old.some(item => item.id === task.id))) throw Object.assign(new Error('A task changed. Reload the latest review.'), { status: 409 });
  const actor = actorOf(user);
  const tasks = old.map(task => {
    const done = body.status === 'complete' || (incomingById.has(task.id) ? incomingById.get(task.id).done === true : task.done === true);
    return { ...task, done, resolvedAt: done ? task.resolvedAt || now : null, resolvedBy: done ? task.resolvedBy || actor.name : null };
  });
  for (const item of incoming.filter(task => !task.id)) {
    const value = text(item.text);
    if (!value || value.length > 1000) throw Object.assign(new Error('Task points must contain 1–1,000 characters.'), { status: 400 });
    tasks.push({ id: randomUUID(), text: value, done: body.status === 'complete', createdAt: now, createdBy: actor.name, resolvedAt: body.status === 'complete' ? now : null });
  }
  if (tasks.length > 100) throw Object.assign(new Error('A review supports up to 100 task points.'), { status: 400 });
  if (body.status === 'partial' && !tasks.some(task => !task.done)) throw Object.assign(new Error('Add at least one pending point, or mark the data Complete.'), { status: 400 });
  const status = body.status, round = { id: randomUUID(), at: now, by: actor, uploadId: String(previous.latestUpload), status, remarks, tasks, emailStatus: 'pending', attempts: 0 };
  return { status, tasks, round, completedAt: status === 'complete' ? now : null,
    historyEvent: event(status === 'complete' ? 'completed' : status === 'raw' ? 'raw_data' : 'review_sent', now, actor, { roundId: round.id, remarks, resolved: tasks.filter(task => task.done).length, pending: tasks.filter(task => !task.done).length }) };
}
async function recordDownload(row, user, now = new Date()) {
  const review = await getReview(row);
  if (String(review.latestUpload) !== String(row._id)) return publicReview(review);
  const updated = await Review.findOneAndUpdate({ _id: review._id, latestUpload: row._id, downloadedAt: null, status: { $ne: 'complete' } }, {
    $set: { downloadedAt: now, downloadedBy: actorOf(user), ...reviewDeadlines(now), reminderAt: reviewDeadlines(now).reviewDueAt, reminderLease: null, escalationStage: 'review', status: ['raw', 'partial'].includes(review.status) ? review.status : 'in_review' },
    $inc: { revision: 1 }, $push: { history: event('downloaded', now, actorOf(user), { uploadId: String(row._id), filename: row.name }) }
  }, { new: true }).lean();
  return publicReview(updated || review);
}
async function submitReview(row, body, user) {
  const previous = await getReview(row);
  if (String(previous.latestUpload) !== String(row._id)) throw Object.assign(new Error('A newer Excel is available. Open its latest review.'), { status: 409 });
  if (Number(body.revision) !== previous.revision) throw Object.assign(new Error('This review changed. Close and reopen it before saving.'), { status: 409 });
  const next = prepareReview(previous, body, user);
  const saved = await Review.findOneAndUpdate({ _id: previous._id, revision: previous.revision, latestUpload: row._id }, {
    $set: { status: next.status, tasks: next.tasks, completedAt: next.completedAt, ...(next.status === 'complete' ? { reminderAt: null, reminderLease: null } : previous.status === 'complete' ? { downloadedAt: null, downloadedBy: null, reminderAt: null, reminderLease: null, reviewDueAt: null, graceDueAt: null, managerDueAt: null, escalationStage: 'review' } : {}) },
    $inc: { revision: 1 }, $push: { rounds: next.round, history: next.historyEvent }
  }, { new: true }).lean();
  if (!saved) throw Object.assign(new Error('A newer upload or review arrived. Reopen the latest review.'), { status: 409 });
  await require('./clientUploadReviewNotifications').deliverRound(saved._id, next.round.id).catch(() => {});
  return publicReview(await Review.findById(saved._id).lean());
}
module.exports = { reviewDeadlines, idOf, scopeFilter, actorOf, event, registerUpload, getReview, reviewsFor, publicReview, prepareReview, recordDownload, submitReview };
