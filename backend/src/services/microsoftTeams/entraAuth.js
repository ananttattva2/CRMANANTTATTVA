const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const { GUID, fail } = require('./policy');
let cached = { at: 0, keys: [] }, refresh;
async function verifyWorkerToken(token, options = {}) {
  const env = options.env || process.env;
  const tenant = String(env.TEAMS_TENANT_ID || '').toLowerCase(), client = String(env.TEAMS_FLOW_CLIENT_ID || '').toLowerCase(), audience = String(env.TEAMS_API_AUDIENCE || '').toLowerCase();
  if (!GUID.test(tenant || '') || !GUID.test(client || '') || !GUID.test(audience || '') || env.TEAMS_INTEGRATION_ENABLED !== 'true') throw fail('TEAMS_AUTH_NOT_CONFIGURED', 503);
  if (typeof token !== 'string' || token.length > 16000) throw fail('INVALID_TEAMS_WORKER_TOKEN', 401);
  const decoded = jwt.decode(token, { complete: true });
  if (decoded?.header?.alg !== 'RS256' || !/^[A-Za-z0-9_-]{1,160}$/.test(decoded.header.kid || '')) throw fail('INVALID_TEAMS_WORKER_TOKEN', 401);
  let keys = options.keys;
  if (!keys) {
    if (Date.now() - cached.at > 600000) {
      if (!refresh) refresh = (async () => {
        const response = await fetch(`https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
        if (!response.ok) throw fail('MICROSOFT_KEYS_UNAVAILABLE', 503);
        const text = await response.text(); if (text.length > 262144) throw fail('MICROSOFT_KEYS_UNAVAILABLE', 503);
        const body = JSON.parse(text);
        if (!Array.isArray(body.keys) || body.keys.length > 50) throw fail('MICROSOFT_KEYS_UNAVAILABLE', 503);
        cached = { at: Date.now(), keys: body.keys };
      })().finally(() => { refresh = null; });
      await refresh;
    }
    keys = cached.keys;
  }
  const key = keys.find(item => item.kid === decoded.header.kid && item.kty === 'RSA' && (!item.use || item.use === 'sig'));
  if (!key) throw fail('UNKNOWN_MICROSOFT_SIGNING_KEY', 401);
  let claims;
  try {
    claims = jwt.verify(token, crypto.createPublicKey({ key, format: 'jwk' }), {
      algorithms: ['RS256'], audience, issuer: `https://login.microsoftonline.com/${tenant}/v2.0`, clockTolerance: 30,
      maxAge: '90m', ...(options.clockTimestamp ? { clockTimestamp: options.clockTimestamp } : {})
    });
  } catch { throw fail('INVALID_OR_EXPIRED_TEAMS_WORKER_TOKEN', 401); }
  if (claims.tid !== tenant || claims.azp !== client || claims.ver !== '2.0' || claims.scp || !Number.isFinite(claims.exp) || !Array.isArray(claims.roles) || !claims.roles.includes('CRM.Teams.Worker')) throw fail('TEAMS_WORKER_NOT_AUTHORIZED', 403);
  return claims;
}
async function requireTeamsWorker(req, res, next) {
  try {
    const token = /^Bearer (.+)$/.exec(req.get('authorization') || '')?.[1];
    req.teamsWorker = await verifyWorkerToken(token);
    res.set('Cache-Control', 'no-store'); next();
  } catch (error) { res.status(error.status || 503).json({ error: error.code || 'TEAMS_AUTH_UNAVAILABLE' }); }
}
module.exports = { verifyWorkerToken, requireTeamsWorker };
