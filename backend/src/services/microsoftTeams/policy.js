const crypto = require('node:crypto');
const { userHasAnyRole } = require('../../utils/userRoles');
const GUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const id = value => String(value?._id || value || '');
const fail = (code, status = 400) => Object.assign(new Error(code), { code, status });
const admin = user => userHasAnyRole(user, ['admin', 'superadmin']);
function baseUrl() {
  const url = new URL(process.env.TEAMS_CRM_ORIGIN || 'https://crmananttattva.com');
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw fail('INVALID_CRM_ORIGIN');
  return url.origin;
}
function dayAt(date = new Date()) {
  return new Date(+date + 19800000).toISOString().slice(0, 10);
}
function dueDate(now, time = '16:45') {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw fail('INVALID_REPORT_TIME');
  const today = dayAt(now);
  return +now >= +new Date(`${today}T${time}:00+05:30`) ? today : null;
}
const previousDay = label => new Date(+new Date(`${label}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
function normalizeConfig(input, previous = {}, now = new Date()) {
  if (!input || !Array.isArray(input.departments) || input.departments.length > 30) throw fail('INVALID_TEAMS_CONFIG');
  const keys = new Set();
  const departments = input.departments.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || (row.crmTeamIds !== undefined && !Array.isArray(row.crmTeamIds))) throw fail('INVALID_DEPARTMENT');
    const key = String(row.key || '').trim();
    if (!/^[a-z][a-z0-9-]{1,39}$/.test(key) || keys.has(key)) throw fail('INVALID_DEPARTMENT_KEY');
    keys.add(key);
    if (key === 'sales' && row.consolidated) throw fail('SALES_CANNOT_BE_CONSOLIDATED');
    const name = String(row.name || '').trim();
    if (!name || name.length > 80) throw fail('INVALID_DEPARTMENT_NAME');
    const crmTeamIds = [...new Set((row.crmTeamIds || []).map(String))];
    if (crmTeamIds.some(value => !/^[a-f0-9]{24}$/i.test(value))) throw fail('INVALID_CRM_TEAM');
    const teamsTeamId = String(row.teamsTeamId || '').trim(), channelId = String(row.channelId || '').trim();
    const reportTransport = row.reportTransport || 'flow';
    if (!['flow', 'webhook'].includes(reportTransport) || (reportTransport === 'webhook' && (key !== 'sales' || row.consolidated))) throw fail('WEBHOOK_SALES_REPORTS_ONLY');
    const needsChannel = reportTransport !== 'webhook' || row.documents === true;
    if (row.enabled && ((needsChannel && (!GUID.test(teamsTeamId) || !/^19:[A-Za-z0-9_.@:-]{5,220}$/.test(channelId))) || row.audienceReviewed !== true || (!row.consolidated && key !== 'sales' && !crmTeamIds.length))) throw fail('REVIEW_DESTINATION_AND_DEPARTMENT_MEMBERSHIP');
    if (row.enabled && reportTransport === 'webhook') { require('./webhook').settings(); require('./webhook').validateDepartment({ key, crmTeamIds }); }
    const old = (previous.departments || []).find(value => value.key === key);
    return { key, name, crmTeamIds, teamsTeamId, channelId, reportTransport, consolidated: row.consolidated === true,
      enabled: row.enabled === true, audienceReviewed: row.audienceReviewed === true, dailyReport: row.dailyReport !== false,
      events: row.events === true, documents: row.documents === true,
      eventsFrom: old?.events && row.events && old.eventsFrom ? old.eventsFrom : now };
  });
  const reportTime = String(input.reportTime || '16:45'); dueDate(now, reportTime);
  return { enabled: input.enabled === true, approvals: input.approvals === true, testMode: input.testMode !== false, reportTime, departments };
}
function enabled(config) { return process.env.TEAMS_INTEGRATION_ENABLED === 'true' && config?.enabled === true; }
function safeText(value, max = 160) { return String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, max).replace(/[\\`*_{}[\]()#+!|<>]/g, '\\$&'); }
function quotationVersion(quotation) {
  return crypto.createHash('sha256').update(JSON.stringify({ updatedAt: new Date(quotation.updatedAt).toISOString(), status: quotation.status })).digest('hex');
}
function assertVersion(quotation, expected) {
  if (!quotation || !expected || +new Date(quotation.updatedAt) !== +new Date(expected.updatedAt) || quotation.status !== expected.status) throw fail('QUOTATION_CHANGED_REFRESH_APPROVAL', 409);
}
function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
module.exports = { GUID, id, fail, admin, baseUrl, dayAt, dueDate, previousDay, normalizeConfig, enabled, safeText, quotationVersion, assertVersion, sameSecret };
