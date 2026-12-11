const { normalizeRole, userHasAnyRole } = require('./userRoles');
function summaryDashboardViews(user) {
  if (!user || user.isActive === false) return [];
  if (userHasAnyRole(user, ['admin', 'superadmin'])) return ['sales', 'operations'];
  const primary = normalizeRole(user.role);
  if (primary === 'sales') return ['sales'];
  if (primary === 'operation' || primary === 'operations') return ['operations'];
  return []; // Manager/other primary roles never inherit dashboard access from secondary roles.
}
function requireSummaryDashboardView(view) {
  return (req, res, next) => {
    if (!summaryDashboardViews(req.user).includes(view)) {
      res.set('Cache-Control', 'private, no-store');
      return res.status(403).json({ error: 'This dashboard is not available for your primary role.', code: 'DASHBOARD_ACCESS_DENIED' });
    }
    return next();
  };
}
module.exports = { summaryDashboardViews, requireSummaryDashboardView };
