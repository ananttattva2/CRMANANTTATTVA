const { fail } = require('./policy');
const REQUIRED = { Delivery: ['dedupeKey'], Approval: ['key'], Report: ['key'], Identity: ['tenantId', 'objectId'], Document: ['createdBy', 'operationId'] };
function hasUniqueIndex(indexes, fields) {
  return indexes.some(index => index.unique === true && !index.partialFilterExpression && !index.sparse &&
    Object.keys(index.key || {}).join(',') === fields.join(',') && fields.every(key => index.key[key] === 1));
}
async function checkIndexes(models) {
  for (const [name, fields] of Object.entries(REQUIRED)) {
    const indexes = await models[name].collection.indexes();
    if (!hasUniqueIndex(indexes, fields) || indexes.some(index => index.expireAfterSeconds !== undefined)) throw fail('TEAMS_STORAGE_NOT_READY', 503);
    if (name === 'Identity' && !hasUniqueIndex(indexes, ['user'])) throw fail('TEAMS_STORAGE_NOT_READY', 503);
  }
  if ((await models.WorkerRun.collection.indexes()).some(index => index.expireAfterSeconds !== undefined)) throw fail('TEAMS_STORAGE_NOT_READY', 503);
}
let checkedUntil = 0, pending;
async function assertReady() {
  if (Date.now() < checkedUntil) return;
  if (!pending) pending = checkIndexes(require('../../models/TeamsIntegration')).then(() => { checkedUntil = Date.now() + 60000; })
    .catch(() => { throw fail('TEAMS_STORAGE_NOT_READY', 503); }).finally(() => { pending = null; });
  return pending;
}
module.exports = { assertReady, checkIndexes, hasUniqueIndex, REQUIRED };
