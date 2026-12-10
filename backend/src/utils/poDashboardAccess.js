const { getUserRoles, userHasAnyRole, normalizeRole } = require('./userRoles');

function canViewPoAmountDashboard(user) {
  if (!getUserRoles(user || {}).length) return false;
  const operationsTeam = /^operations?(?:team)?$/.test(normalizeRole(user?.team?.name || user?.team || '').replace(/-/g, ''));
  return userHasAnyRole(user, ['admin', 'superadmin']) || (!operationsTeam && !userHasAnyRole(user, ['operation', 'operations']));
}
function requirePoAmountDashboard(req, res, next) {
  if (canViewPoAmountDashboard(req.user)) return next();
  res.set('Cache-Control', 'private, no-store');
  return res.status(403).json({ error: 'PO amount dashboard is not available for Operations users.' });
}
module.exports = { canViewPoAmountDashboard, requirePoAmountDashboard };
