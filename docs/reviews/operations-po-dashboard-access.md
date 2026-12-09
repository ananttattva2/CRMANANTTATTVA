# Operations access to the PO amount dashboard

The PO Amount (GST Excluded) matrix is no longer available to Operations accounts. The Application Dashboard omits its PO tab and cannot mount the PO view for a denied account. The PO component independently refuses to mount its data-loading/export content. This prevents hidden background PO requests, rather than merely applying CSS to an already loaded financial table.

The authenticated `/api/dashboard-insights/purchase-orders` route rejects denied accounts with HTTP 403 and private/no-store headers **before cache lookup or controller execution**, including monthly and alternate query variants. Existing authentication still obtains the current active CRM user. No client query/body role can override it.

Operations role aliases, secondary Operations roles and a primary Team named Operation/Operations/Operations Team are denied. Admin/Super Admin permissions retain their existing precedence, including mixed-role accounts. Other roles retain existing scoped PO dashboard access. Operational purchase-order processing routes and the Application, Purchase/Sales progress and upload dashboards are not changed by this restriction. This is a restriction on the pictured financial dashboard, not a blanket change to every PO or accounting workflow.

Changed source:

- `backend/src/utils/poDashboardAccess.js`: server-side role/team permission and rejection middleware.
- `backend/src/routes/dashboardInsights.js`: permission check between authentication and cache middleware.
- `frontend/src/constants/dashboard.js`: equivalent UI permission policy.
- `frontend/src/pages/OverallDashboard.jsx`: tab filtering, safe fallback and mount guard.
- `frontend/src/components/dashboard/POMonthlyDashboard.jsx`: standalone component guard before data-loading hooks mount.

Verification:

- 17 role/route, PO aggregation, owner attribution, fiscal-month, category and export tests passed.
- Existing dashboard-tab browser regression passed with an explicit authenticated Sales fixture.
- New browser test passed across Operations aliases, a Sales account with a secondary Operations role, an Operations-team manager, and allowed Sales/Manager/Admin/Super Admin accounts. It checks real PO component mounting and API calls, not just a label.
- Production frontend build passed; existing Browserslist-age and large-chunk warnings remain.
- Backend syntax and git diff formatting checks passed.
- The initial browser fixture needed the API error helper and automatic JSX runtime used by the real app; those fixture issues were corrected before the passing run.

No user roles, Teams memberships, MongoDB records, email settings, webhook flags or backup/Cron settings were changed. Teams sending remains unconfigured/disabled pending its existing membership verification and explicit TEST approval. Only application deployment is authorized here. Deployment SHA, Actions result, public health checks and full-CI comparison are recorded in local review evidence after completion; no live authenticated Operations session was accessed during local testing.
