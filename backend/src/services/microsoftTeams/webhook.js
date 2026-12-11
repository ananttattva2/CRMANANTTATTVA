const crypto = require('node:crypto');
const { fail, id } = require('./policy');

// Never return the signed endpoint through an API, store it in MongoDB, or log it.
function settings(env = process.env) {
  try {
    const raw = env.TEAMS_SALES_WEBHOOK_URL;
    if (typeof raw !== 'string' || raw.length > 4096 || /[\s\x00-\x1f]/.test(raw)) throw Error();
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || (url.port && url.port !== '443') ||
        !/^[a-z0-9-]{1,100}\.[a-z0-9-]{1,20}\.environment\.api\.powerplatform\.com$/.test(url.hostname) ||
        !/^\/powerautomate\/automations\/direct\/[a-z0-9-]+\/\d+\/workflows\/[a-f0-9]{32}\/triggers\/manual\/paths\/invoke$/.test(url.pathname)) throw Error();
    const params = url.searchParams;
    if ([...params.keys()].some(key => !['api-version', 'sp', 'sv', 'sig'].includes(key)) ||
        ['api-version', 'sp', 'sv', 'sig'].some(key => params.getAll(key).length !== 1) ||
        params.get('api-version') !== '1' || params.get('sp') !== '/triggers/manual/run' || params.get('sv') !== '1.0' ||
        !/^[A-Za-z0-9_-]{32,256}$/.test(params.get('sig') || '')) throw Error();
    const endpoint = url.href;
    return { endpoint, binding: crypto.createHash('sha256').update(endpoint).digest('hex') };
  } catch { throw fail('SALES_WEBHOOK_NOT_CONFIGURED', 503); }
}
function status(env = process.env) {
  let configured = false; try { settings(env); configured = true; } catch {}
  return { salesConfigured: configured, salesTeamIdConfigured: /^[a-f0-9]{24}$/i.test(env.TEAMS_SALES_CRM_TEAM_ID || ''), selectedDepartment: require('../departmentResolver').salesLabel(env), deliveryEnabled: env.TEAMS_WEBHOOK_DELIVERY_ENABLED === 'true' };
}
function validateDepartment(department, env = process.env) {
  if (department?.key !== 'sales' || department.consolidated) throw fail('SALES_TEAM_MAPPING_NOT_VERIFIED');
  require('../departmentResolver').salesLabel(env);
}
function reportTarget(department, env = process.env) {
  if (department.reportTransport !== 'webhook') return { type: 'channel', teamId: department.teamsTeamId, channelId: department.channelId };
  if (department.key !== 'sales') throw fail('WEBHOOK_SALES_REPORTS_ONLY');
  validateDepartment(department, env);
  return { type: 'webhook', department: 'sales', binding: settings(env).binding };
}
function payload(card) {
  // Webhooks are notification-only. Never post approval inputs/actions here.
  if (!card || card.type !== 'AdaptiveCard' || !Array.isArray(card.body) ||
      /"(?:type)"\s*:\s*"(?:Input\.[^"]+|Action\.(?:Submit|Execute))"/.test(JSON.stringify(card))) throw fail('INVALID_WEBHOOK_CARD');
  const body = JSON.stringify({ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: card }] });
  if (Buffer.byteLength(body) > 24576) throw fail('WEBHOOK_CARD_TOO_LARGE');
  return body;
}
function routeMatches(job, config, binding, env = process.env) {
  const department = config.departments.find(row => row.key === 'sales');
  try { validateDepartment(department, env); } catch { return false; }
  return job.scope?.membershipPolicy === 'sales-department-v2' && ['report', 'event'].includes(job.kind) && job.department === 'sales' && job.target?.type === 'webhook' && job.target.department === 'sales' &&
    job.target.binding === binding && department?.reportTransport === 'webhook' && department.enabled && department.audienceReviewed &&
    (job.kind === 'report' ? department.dailyReport : department.events) && job.test === config.testMode && !department.consolidated && !job.scope.consolidated &&
    job.scope.departmentLabel === require('../departmentResolver').normalize(require('../departmentResolver').salesLabel(env));
}
async function deliver(config, options = {}) {
  const env = options.env || process.env;
  // No feature switch, no DB claim, no network. TEST mode still needs explicit send activation.
  if (env.TEAMS_INTEGRATION_ENABLED !== 'true' || !config?.enabled || env.TEAMS_WEBHOOK_DELIVERY_ENABLED !== 'true') return { disabled: true };
  const { endpoint, binding } = settings(env);
  await require('./storage').assertReady();
  const { Delivery, Config } = require('../../models/TeamsIntegration');
  const now = options.now || new Date(), claimId = crypto.randomUUID();
  const job = await Delivery.findOneAndUpdate({ state: 'pending', kind: { $in: ['report', 'event'] }, department: 'sales', 'target.type': 'webhook',
    attempts: { $lt: 3 }, retryAt: { $lte: now } },
  { $set: { state: 'claimed', claimId, claimedAt: now, outcomeCode: 'WEBHOOK_ATTEMPT_STARTED' }, $inc: { attempts: 1 } },
  { new: true, sort: { createdAt: 1 } }).lean();
  if (!job) return { idle: true };
  const filter = { _id: job._id, state: 'claimed', claimId };
  let body;
  try {
    const current = await Config.findById('default').lean();
    if (!current?.enabled || !routeMatches(job, current, binding, env) || settings(env).binding !== binding || !await require('./salesDelivery').revalidate(job, env)) {
      await Delivery.updateOne(filter, { $set: { state: 'cancelled', outcomeCode: 'WEBHOOK_ROUTE_REVOKED' } });
      return { state: 'cancelled' };
    }
    body = payload(job.payload);
  } catch {
    await Delivery.updateOne(filter, { $set: { state: 'failed', outcomeCode: 'WEBHOOK_PRE_SEND_VALIDATION_FAILED' } });
    return { state: 'failed' };
  }
  try {
    const response = await (options.fetch || global.fetch)(endpoint, { method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', 'X-CRM-Delivery-ID': id(job) }, body });
    // Do not ingest response bodies: they may echo the signed URL or private data.
    try { await response.body?.cancel(); } catch {}
    const accepted = response.status >= 200 && response.status < 300;
    // A custom Flow can return an error after posting. Even HTTP errors are uncertain.
    const state = accepted ? 'accepted' : 'unknown';
    await Delivery.updateOne(filter, { $set: { state, ...(accepted ? { acceptedAt: new Date() } : {}),
      outcomeCode: accepted ? 'WEBHOOK_ACCEPTED_NOT_DELIVERY_CONFIRMED' : 'WEBHOOK_OUTCOME_UNCONFIRMED' } });
    return { state };
  } catch {
    // The workflow might already have run. Keep durable uncertainty; never replay the POST.
    await Delivery.updateOne(filter, { $set: { state: 'unknown', outcomeCode: 'WEBHOOK_OUTCOME_UNCONFIRMED' } }).catch(() => {});
    return { state: 'unknown' };
  }
}
module.exports = { settings, status, validateDepartment, reportTarget, payload, routeMatches, deliver };
