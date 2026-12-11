import { isSummaryDashboardAdmin } from './defaultLanding.mjs'
const normalize = value => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export function summaryDashboardViews(user) {
  if (!user || user.isActive === false) return []
  if (isSummaryDashboardAdmin(user)) return ['sales', 'operations']
  const primary = normalize(user.role)
  if (primary === 'sales') return ['sales']
  if (primary === 'operation' || primary === 'operations') return ['operations']
  return []
}
export function summaryDashboardLanding(user) {
  const views = summaryDashboardViews(user)
  return views.includes('sales') ? '/summary-dashboard' : views.includes('operations') ? '/summary-dashboard/operations' : '/overall-dashboard'
}
