const crypto = require('node:crypto');
const { Delivery, WorkerRun } = require('../../models/TeamsIntegration');
const { fail, GUID } = require('./policy');
async function enqueue(data) {
  await require('./storage').assertReady();
  try { return await Delivery.create(data); }
  catch (error) { if (error.code !== 11000) throw error; return null; }
}
async function claim(kind, flowRunId, now = new Date()) {
  if (!['notification', 'approval'].includes(kind) || !/^[A-Za-z0-9_.:-]{8,160}$/.test(flowRunId || '')) throw fail('INVALID_WORKER_CLAIM');
  await require('./storage').assertReady();
  const claimId = crypto.randomUUID();
  // A claimed item is never automatically reclaimed: a lost HTTP response may
  // already have caused a Teams post. The same run cannot pull a second item.
  try { await WorkerRun.create({ _id: flowRunId, kind }); }
  catch (error) { if (error.code === 11000) throw fail('FLOW_RUN_ALREADY_CLAIMED', 409); throw error; }
  return Delivery.findOneAndUpdate({ state: 'pending', 'target.type': { $ne: 'webhook' }, attempts: { $lt: 3 }, kind: kind === 'approval' ? 'approval' : { $in: ['report', 'event', 'document'] }, retryAt: { $lte: now }, $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
    { $set: { state: 'claimed', claimId, flowRunId, claimedAt: now }, $inc: { attempts: 1 } }, { new: true, sort: { createdAt: 1 } }).lean();
}
function ackTransition(delivery, outcome, now = new Date()) {
  if (delivery.kind === 'approval' && outcome === 'posted') throw fail('APPROVAL_REQUIRES_VERIFIED_RESPONSE', 409);
  if (outcome === 'posted') return { state: 'posted', postedAt: now, outcomeCode: 'TEAMS_CONNECTOR_POSTED' };
  if (['AUTH_REJECTED', 'THROTTLED_BEFORE_POST'].includes(outcome)) return delivery.attempts < 3
    ? { state: 'pending', retryAt: new Date(+now + 30000 * delivery.attempts), outcomeCode: outcome }
    : { state: 'failed', outcomeCode: outcome };
  if (outcome === 'CONFIG_REJECTED_BEFORE_POST') return { state: 'failed', outcomeCode: outcome };
  return { state: 'unknown', outcomeCode: 'POST_DELIVERY_UNCONFIRMED' };
}
async function ack({ deliveryId, claimId, flowRunId, outcome, messageId }) {
  if (!GUID.test(claimId || '') || !/^[A-Za-z0-9_.:-]{8,160}$/.test(flowRunId || '') ||
      !['posted', 'AUTH_REJECTED', 'THROTTLED_BEFORE_POST', 'CONFIG_REJECTED_BEFORE_POST', 'unknown'].includes(outcome) ||
      (outcome === 'posted' && !/^[A-Za-z0-9_.:@/-]{1,200}$/.test(messageId || ''))) throw fail('INVALID_WORKER_ACKNOWLEDGEMENT');
  const delivery = await Delivery.findOne({ _id: deliveryId, claimId, flowRunId }).lean();
  if (!delivery) throw fail('WORKER_CLAIM_NOT_FOUND', 404);
  if (delivery.state !== 'claimed') return { duplicate: true, state: delivery.state };
  const update = ackTransition(delivery, outcome);
  if (messageId && /^[A-Za-z0-9_.:@/-]{1,200}$/.test(messageId)) update.messageId = messageId;
  const saved = await Delivery.findOneAndUpdate({ _id: deliveryId, state: 'claimed', claimId }, { $set: update }, { new: true }).lean();
  return { state: saved?.state || 'unknown' };
}
module.exports = { enqueue, claim, ack, ackTransition };
