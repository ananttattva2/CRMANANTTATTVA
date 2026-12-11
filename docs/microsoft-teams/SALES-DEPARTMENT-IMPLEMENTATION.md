# Sales department integration: local implementation report

Status: LOCAL IMPLEMENTATION ONLY. NOT CLEARED FOR PRODUCTION OR TEAMS DELIVERY.
Date: 11 December 2026, Asia/Kolkata.

## Root cause and before/after

User Management labels a user with their actual Team membership/leadership names first and User.team only when no such Team exists. Sales is also a built-in user-form text option; it need not be a document in the teams collection. User.team and User.teamId are separately stored fields. The old webhook report instead required a pinned Team ObjectId, direct Team membership and matching primary teamId. It also accepted missing active flags and lacked a positive Sales-role condition.

The new shared backend resolver follows the UI's precedence, normalizes case and whitespace and fails closed for multiple different membership labels. Eligibility requires isActive === true, resolved Sales department and a Sales role. Operations-primary and Admin/Super Admin accounts are excluded. A dangling or conflicting primary teamId also fails closed; this is an additional safety check beyond the visual card label. Multiple non-Operations-primary roles are allowed when the Sales role and department are confirmed. Names, emails and employee IDs never form a business allowlist.

Management viewing permission remains separate: existing Admin/Super Admin access is retained while their accounts are excluded from Sales employee totals. Existing Team A/B records and employee assignments are never changed. Other departments retain their existing membership and event-tag selection. No new dependency, schema migration, cron, backup, mailer or deployment workflow change is required.

## Source changes

| File | Change |
|---|---|
| backend/src/services/departmentResolver.js | New pure department/eligibility functions and dynamic projected roster query |
| backend/src/services/microsoftTeams/salesDelivery.js | New current-cohort, original-audience, report and document revalidation |
| backend/src/services/microsoftTeams/salesLeadEvents.js | New bounded read-only new-lead source using the CRM's existing leadAccessFilter for every eligible recipient |
| backend/src/services/microsoftTeams/reports.js | Shared Sales eligibility for source queries and report rows; retire legacy Sales employee scope |
| backend/src/services/microsoftTeams/automation.js | Versioned Sales scopes, cohort fingerprints, authorized events, new-lead scan and existing deduplication |
| backend/src/services/microsoftTeams/webhook.js | Department setting replaces mandatory Team pin; report/event transport and current-permission revalidation |
| backend/src/services/microsoftTeams/policy.js | Permit department-based Sales configuration without Team IDs; reject Sales consolidated scope |
| backend/src/services/microsoftTeams/documents.js | Revalidate Sales document creator/cohort; retain active management sharing separately from employee totals |
| backend/src/controllers/microsoftTeamsController.js | Admin-only roster preview; validate Sales report downloads and polling deliveries; capture document cohort |
| frontend/src/pages/MicrosoftTeamsIntegration.jsx | Sales department mapping, included/excluded employee lists, reasons, count, schedule and safe status indicators |
| backend/test/salesDepartmentPolicy.test.js | New resolver, scope, aggregate, event, source and safety regressions |
| backend/test/microsoftTeamsAutomation.test.js | Update Sales fixtures to explicit active department fields; keep non-Sales document regression |
| backend/test/microsoftTeamsWebhook.test.js | Department-based routing and source tests; retain concurrency, uncertainty and disabled-delivery coverage |
| backend/test/microsoftTeamsHttp.test.js | Retain ordinary non-Sales Flow HTTP regression fixture separately from Sales policy |
| backend/test/microsoftTeamsBrowser.test.js | Add synthetic eligibility UI fixture, reasons and absence of mandatory Sales Team selector |
| docs/microsoft-teams/SALES-WEBHOOK.md | Updated configuration and delivery contract |
| docs/microsoft-teams/SALES-DEPARTMENT-IMPLEMENTATION.md | This report and runbook |

## Reports and queued deliveries

Daily report default remains 4:45 PM IST, timezone Asia/Kolkata, previous IST calendar day. PDF/Excel export, authenticated links, preview and TEST/live distinctions remain intact. Every source query is limited to eligible employee IDs. Reports retain a versioned policy and cohort fingerprint; legacy scopes and changed cohorts do not send or download as current Sales reports. Old saved reports are not rewritten. Preview can generate a current read-only snapshot.

Member changes are queried dynamically without a name list or membership cache. Pending messages are checked against current eligibility before a webhook POST or polling-worker handoff. A changed cohort cancels the old message; it is not automatically regenerated or resent. Source changes after the final permission check but before an external post remain an unavoidable distributed-system race; authenticated CRM links always enforce current permissions at access time.

## Event coverage and confidentiality

Sales notification tags include lead assignments/approvals/service updates, follow-up and overdue flags, quotation submissions/decisions, PO approvals, Finance Approval, Department Handoff, invoices and payments. Existing Notification records remain the permission authority: every eligible Sales employee must be in the original audience or an allowed visibility role, and none may have hidden the notice. A Sales actor or explicitly addressed Sales employee must be involved. Generic notices link to authenticated CRM; descriptions, document content, company names, amounts and invoice/customer identifiers are not copied into event cards.

New leads additionally use a bounded source-record scan because no existing notification producer was found. The existing exported CRM leadAccessFilter is applied to each eligible recipient against the current lead record at enqueue and again before delivery. A creator/generated-for/on-behalf-of relation must involve an eligible Sales employee. No lead is written. The cursor advances only through processed source records; queue failure does not advance it, and unique dedupe keys handle recovery.

An event type with no existing CRM Notification producer cannot be inferred from a tag alone. Finance/handoff/decision event variants must be checked against actual live workflow producers during acceptance. Notifications restricted to one employee or Management deliberately do not become channel-wide messages. No confidential broadcast authorization is manufactured to increase coverage. The existing tick determines latency; no new realtime transport or scheduler is installed.

## Environment configuration

After deployment is separately approved, use the existing protected environment mechanism:

```env
TEAMS_SALES_DEPARTMENT=Sales
TEAMS_INTEGRATION_ENABLED=false
TEAMS_WEBHOOK_DELIVERY_ENABLED=false
```

Keep the existing TEAMS_SALES_WEBHOOK_URL untouched. TEAMS_SALES_CRM_TEAM_ID can remain temporarily for compatibility with older deployments, but the new Sales selection ignores it and does not require it. Its legacy configured-status response remains for API compatibility. No actual .env file was read, written or committed during implementation. The report time defaults to 16:45; an existing saved override is not silently changed and must be verified in the UI.

## Local verification

Fixture-based evidence is under outputs/sales-department-review. Focused Node tests exercise actual service code with mocked database/external delivery, including actual local HTTP routing. Tests never connect to production storage or send Teams/email messages. A synthetic screenshot fixture reproduces the user's expected six inclusions and Morvi/Ritul exclusions; those names appear only in a test, not selection logic. It does not prove their current production fields, roles or memberships.

Test commands from repository root:

```powershell
node --test backend/test/salesDepartmentPolicy.test.js backend/test/microsoftTeamsAutomation.test.js backend/test/microsoftTeamsWebhook.test.js backend/test/microsoftTeamsApprovals.test.js backend/test/microsoftTeamsSalesAudit.test.js backend/test/microsoftTeamsHttp.test.js
cd frontend
npm run build
```

This workspace's backend dependency tree lacks exceljs. Verification used an already installed adjacent checkout via a process-local NODE_PATH, without modifying dependency files. A clean acceptance environment should run the repository's normal dependency installation with the committed lockfile, then use the commands above. Browser tests additionally require a working isolated Puppeteer browser. No downloaded browser or node_modules is part of the source change.

### Recorded result

- Focused Node/isolated HTTP suite: **86 passed, 0 failed, 0 skipped**. After the final management-document-sharing correction, the relevant policy suite was rerun: **24 passed, 0 failed**.
- Full frontend build: passed, 3,675 modules transformed.
- Browser acceptance: **2 tests blocked**, not counted as passes or skips.
- `git diff --check`: passed.
- Evidence: `outputs/sales-department-review/node-tests.txt`, `final-policy-tests.txt`, `validation-summary.json` and `implementation.diff`.

## Pending acceptance and remaining risks

- No production database query was performed. Confirm the six expected users, active flags, primary roles, membership and primary Team pointers through an authorized read-only preview. Stale pointers may safely exclude a user despite a Sales card label; review rather than silently changing their assignment.
- Confirm Ananttattva Sales / Sales Alerts audience, guests/shared channels, Flow ownership and protected run-history access.
- Two browser tests remain unverified: the configured Puppeteer Chrome binary is missing; the available isolated Edge process failed to launch. JSX bundling/full frontend build passes. Complete desktop/mobile browser acceptance before deployment approval.
- Verify actual Finance, handoff and workflow-specific notification producers and restrictive audiences. Unemitted events cannot be delivered, and private notices intentionally remain private.
- Confirm the current saved report schedule is 16:45; code preserves existing configuration instead of modifying the database.
- During a future migration, inspect old same-date report receipts before approving delivery of the new versioned snapshot. A distinct policy key may create a new report for a previously delivered date. Never replay unknown/accepted jobs.
- Eligible membership may change between a final pre-send check and external delivery; there is no cross-system transaction with Microsoft. Future channel membership changes require a fresh audience review.
- Roster queries load projected users and Team membership on each validation. Assess production-scale latency; never cache membership without a revocation strategy.
- Build reports existing large-chunk and stale Browserslist-data warnings. No unrelated frontend optimization is included.

## Deployment plan: not executed

1. Independently review the complete source diff, focused test evidence and these remaining gates. Do not push/merge this working tree while approval is pending; main may trigger CI/CD.
2. Complete isolated browser acceptance and authorized read-only live roster/producer/channel review. Compare the six expected employees; resolve any discrepancy without automatically changing Team A/B or user assignments.
3. Obtain explicit deployment approval. Record the current application release and protected configuration backup through the approved operator process; do not export secrets to this report or CI logs.
4. Use the existing reviewed application deployment pipeline with both protected switches false. Do not add cron jobs, run backup scripts or change the backup notification infrastructure. Any required application process reload belongs to that separately approved deployment.
5. Open Teams Reports as Admin/Super Admin. Review department Sales, inclusion/exclusion reasons, 16:45 Asia/Kolkata, TEST mode, configured webhook boolean and OFF delivery status. Reconfirm audience review for the new cohort.
6. Use Preview only. Verify PDF/Excel and report-access denials with isolated acceptance data. Verify Operations behavior is unchanged.
7. Stop. A real TEST message requires separate explicit approval and controlled temporary activation. Record recipient confirmation and ambiguous delivery outcomes before requesting production delivery approval.

## Rollback plan: not executed

1. Through an approved operator change, disable the integration/webhook send switches before rolling back. An in-flight Microsoft request cannot be retracted.
2. Restore the previously recorded application release through the existing deployment process. Preserve delivery, cursor, report and worker-run receipts; do not delete them or reset uncertain jobs.
3. Keep delivery disabled. Older code still requires its original verified Team mapping; do not enable it using an invented Sales Team ID. The deprecated environment value may be retained until all older-release rollback requirements are resolved.
4. Verify CRM health, Operations access and ordinary email/approval workflows. No Team/user/database business rollback is needed because this implementation does not mutate those records.

Explicit approval is still required before deployment, environment changes or any Teams delivery.
