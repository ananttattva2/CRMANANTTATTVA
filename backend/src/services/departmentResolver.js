// One classifier for Teams Sales scope; mirrors User Management membership precedence.
const crypto = require('node:crypto');
const key = value => String(value?._id || (typeof value?.id === 'string' ? value.id : value) || '');
const normalize = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
function resolveDepartment(user, teams) {
  const assignments = teams.filter(team => [team.manager, team.operationHead, ...(team.members || [])].some(value => key(value) === key(user)));
  const labels = [...new Set(assignments.map(team => normalize(team.name)))];
  if (labels.length > 1 || labels.includes('')) return { label: '', source: 'membership', ambiguous: true };
  return { label: labels[0] || normalize(user.team), source: assignments.length ? 'membership' : 'user.team', ambiguous: false };
}
function salesEligibility(user, teams, department = 'Sales') {
  const resolved = resolveDepartment(user, teams);
  const { getUserRoles, userHasAnyRole, normalizeRole } = require('../utils/userRoles');
  const roles = getUserRoles(user);
  const primaryRole = normalizeRole(user.role).replace(/-/g, '');
  const primaryTeam = user.teamId && teams.find(team => key(team) === key(user.teamId));
  let reason = null;
  if (user.isActive !== true) reason = 'Inactive or unconfirmed active status';
  else if (userHasAnyRole(user, ['admin', 'superadmin'])) reason = 'Management account excluded from employee calculations';
  else if (['operation', 'operations', 'operationhead', 'operationshead'].includes(primaryRole)) reason = 'Operations-primary';
  else if (resolved.ambiguous) reason = 'Conflicting Team assignments';
  else if (user.teamId && (!primaryTeam || normalize(primaryTeam.name) !== resolved.label)) reason = 'Unconfirmed or conflicting primary Team reference';
  else if (!resolved.label || resolved.label === 'no team assigned') reason = 'No confirmed department';
  else if (resolved.label !== normalize(department)) reason = 'Department is not Sales';
  else if (!roles.includes('sales')) reason = 'Sales role required';
  return { eligible: !reason, reason, department: resolved.label, source: resolved.source };
}
function salesLabel(env = process.env) {
  const label = String(env.TEAMS_SALES_DEPARTMENT || 'Sales').trim();
  if (normalize(label) !== 'sales') throw Object.assign(new Error('INVALID_SALES_DEPARTMENT'), { code: 'INVALID_SALES_DEPARTMENT' });
  return label;
}
async function salesRoster(env = process.env) {
  const [users, teams] = await Promise.all([
    require('../models/User').find({}).select('name email role roles team teamId isActive crmUserId managerId lastLogin').lean(),
    require('../models/Team').find({}).select('name members manager operationHead').lean()
  ]);
  const selectedDepartment = salesLabel(env), included = [], excluded = [];
  for (const user of users) {
    const result = salesEligibility(user, teams, selectedDepartment);
    (result.eligible ? included : excluded).push({ ...user, eligibility: result });
  }
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify(included.map(key).sort())).digest('hex');
  return { selectedDepartment, included, excluded, fingerprint };
}
module.exports = { normalize, resolveDepartment, salesEligibility, salesRoster, salesLabel };
