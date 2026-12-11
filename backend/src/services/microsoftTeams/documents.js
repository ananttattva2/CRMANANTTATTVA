const crypto = require('node:crypto');
const path = require('node:path');
const { fail } = require('./policy');
const MIME = {
  '.pdf': 'application/pdf', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.doc': 'application/msword', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'
};
function validateDocument(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || !file.buffer.length || file.buffer.length > 8 * 1024 * 1024) throw fail('DOCUMENT_LIMIT_8_MB');
  const name = path.basename(String(file.originalname || '').replace(/\\/g, '/')).replace(/[\x00-\x1f\x7f"<>]/g, '').slice(0, 120);
  const extension = path.extname(name).toLowerCase(), mime = MIME[extension], bytes = file.buffer;
  const magic = extension === '.pdf' ? bytes.subarray(0, 5).toString() === '%PDF-'
    : ['.xlsx', '.docx'].includes(extension) ? bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4
      : ['.xls', '.doc'].includes(extension) ? bytes.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1'
        : extension === '.png' ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
          : ['.jpg', '.jpeg'].includes(extension) ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
            : extension === '.webp' ? bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' : false;
  if (!mime || !magic || file.mimetype !== mime) throw fail('UNSUPPORTED_OR_MISMATCHED_DOCUMENT');
  return { name, mime, size: bytes.length, bytes, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}
module.exports = { validateDocument, MIME };
async function queueDocument(document, config) {
  const { enabled, id, baseUrl } = require('./policy');
  const department = config.departments.find(row => row.key === document.department);
  if (document.shareQueuedAt) return document.shareState === 'queued';
  if (!enabled(config) || !document.shareRequested) return false;
  const salesAllowed = document.department !== 'sales' || await require('./salesDelivery').revalidate({ department: 'sales', kind: 'document', scope: document.scope, reference: id(document) });
  const allowed = salesAllowed && department?.enabled && department.documents && department.audienceReviewed && document.test === config.testMode &&
    document.target?.teamId === department.teamsTeamId && document.target?.channelId === department.channelId &&
    Boolean(document.scope.consolidated) === Boolean(department.consolidated) &&
    JSON.stringify((document.scope.crmTeamIds || []).map(id).sort()) === JSON.stringify((department.crmTeamIds || []).map(id).sort());
  if (allowed) await require('./queue').enqueue({ dedupeKey: `document:${document._id}`, kind: 'document', department: department.key,
    scope: document.scope, reference: id(document), test: document.test, target: document.target,
    payload: require('./cards').card('CRM document shared', [['Department', department.name], ['Document', document.name], ['Access', 'CRM login and department access required']],
      `${baseUrl()}/integrations/teams?document=${document._id}`, [], document.test) });
  const queuedAt = new Date();
  await require('../../models/TeamsIntegration').Document.updateOne({ _id: document._id, shareQueuedAt: null }, { $set: { shareQueuedAt: queuedAt, shareState: allowed ? 'queued' : 'cancelled' } });
  document.shareState = allowed ? 'queued' : 'cancelled';
  document.shareQueuedAt = queuedAt;
  return allowed;
}
module.exports.queueDocument = queueDocument;
