import React, { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import BrandLoader from './BrandLoader'
import AnnouncementGate from './AnnouncementGate'
import api, { clearStoredSession, hasStoredAuthToken, storeSessionUser } from '../services/api'
import { API_ENDPOINTS } from '../services/apiEndpoints'
import { hasAnyRole } from '../constants/dashboard'
import { summaryDashboardViews, summaryDashboardLanding } from '../utils/summaryDashboardAccess.mjs'
import { defaultLandingPath } from '../utils/defaultLanding.mjs'

export default function ProtectedRoute({ children, allowedRoles, dashboardView }) {
  const roleAllowed = (user) => (!allowedRoles?.length || hasAnyRole(user, allowedRoles)) && (!dashboardView || summaryDashboardViews(user).includes(dashboardView))
  const [state, setState] = useState(() => {
    if (dashboardView || !hasStoredAuthToken()) return { loading: true, allowed: false }
    try {
      const storedUser = JSON.parse(localStorage.getItem('user') || 'null')
      return storedUser ? { loading: false, allowed: roleAllowed(storedUser), authenticated: true, user: storedUser } : { loading: true, allowed: false }
    } catch {
      return { loading: true, allowed: false }
    }
  })

  useEffect(() => {
    if (!hasStoredAuthToken()) {
      clearStoredSession()
      setState({ loading: false, allowed: false })
      return
    }

    api.get(API_ENDPOINTS.auth.me)
      .then((response) => {
        if (response.data?.user) {
          storeSessionUser(response.data.user)
        }
        setState({ loading: false, allowed: roleAllowed(response.data?.user), authenticated: true, user: response.data?.user })
      })
      .catch((error) => {
        const status = error?.response?.status
        if (status === 401 || status === 403) {
          clearStoredSession()
          setState({ loading: false, allowed: false })
          return
        }
        if (dashboardView) { setState({ loading: false, allowed: false, unavailable: true }); return }
        // Preserve a valid cached session during temporary 429/5xx outages.
        // The API interceptor will still clear genuinely invalid tokens.
        try {
          const storedUser = JSON.parse(localStorage.getItem('user') || 'null')
          setState({ loading: false, allowed: Boolean(storedUser) && roleAllowed(storedUser), authenticated: Boolean(storedUser), user: storedUser })
        } catch {
          setState({ loading: false, allowed: false })
        }
      })
  }, [dashboardView])

  if (state.loading) {
    return <BrandLoader message="Checking secure access" />
  }

  if (state.unavailable) return <div role="alert" className="p-6">Unable to verify dashboard access. <button onClick={() => window.location.reload()}>Retry</button></div>
  if (state.allowed && roleAllowed(state.user)) return <AnnouncementGate>{children}</AnnouncementGate>
  return <Navigate to={state.authenticated ? (dashboardView ? summaryDashboardLanding(state.user) : defaultLandingPath(state.user)) : '/login'} replace />
}
