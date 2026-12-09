# Microsoft Teams implementation runbook

Status: LOCAL IMPLEMENTATION ONLY. Not activated or cleared for production. No push, merge, deployment, PM2 restart, tenant change, real message, email or live backup was performed. The Spaces backup V3 hold remains in force.

## Local verification

Run from the repository root with the declared backend and frontend dependencies installed. ExcelJS is already declared in backend/package.json; no new production dependency is introduced. This checkout's shared node_modules lacked ExcelJS, so local tests used an isolated installation in `.tmp/teams-test-deps` via NODE_PATH. Do not copy that directory to production.

```powershell
$env:NODE_PATH=(Resolve-Path '.tmp/teams-test-deps/node_modules').Path
node --test backend/test/microsoftTeamsAutomation.test.js backend/test/microsoftTeamsApprovals.test.js
node --test backend/test/microsoftTeamsHttp.test.js
$env:QUOTATION_CHROME_PATH='C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
node --test backend/test/microsoftTeamsBrowser.test.js
npm --prefix frontend run build
```

HTTP tests listen only on localhost and mock Microsoft discovery. Browser tests intercept every browser request and use synthetic data. Neither invokes live quotation approval, mail delivery or Teams delivery. Offline previews never load production environment or access MongoDB:

```powershell
node backend/src/scripts/previewTeamsAutomation.js --scenario report --output .tmp/teams-report-NEW.json
node backend/src/scripts/previewTeamsAutomation.js --scenario approval --output .tmp/teams-approval-NEW.json
```

Output paths must not already exist. Preview is not a delivery test.

## Environment and trust

Existing backend `src/config/loadEnv.js` loads backend/.env with override:true. Keep secrets in the approved server configuration; do not put them into UI, Git, exported Flow JSON or chat. New backend settings are:

| Variable | Meaning |
|---|---|
| TEAMS_INTEGRATION_ENABLED | Defaults OFF; only literal true permits scheduling/worker authorization |
| TEAMS_TENANT_ID | Approved Entra directory GUID |
| TEAMS_API_AUDIENCE | Resource API application/client GUID, v2 access tokens |
| TEAMS_FLOW_CLIENT_ID | Dedicated trusted Flow caller application GUID |
| TEAMS_CRM_ORIGIN | Approved HTTPS CRM origin, no path/query; default https://crmananttattva.com |

CRM never needs the Flow caller secret. Microsoft owns the protected client credential connection. Existing mailer settings, Microsoft Graph mail app, Sunday policy, backup script and Cron are unchanged. The Flow caller is a privileged identity attester: its credentials and Flow edit rights must be restricted. The CRM validates its JWT, original claim, nonce, tenant, mapped responder Object ID, current CRM role, quote version and expiry; it cannot independently prove a user clicked a card if the trusted Flow itself is compromised.

## Proposed installation, not executed

1. Independently review source/diff/evidence. Obtain explicit application deployment approval separately from the held Spaces work. Do not push this branch to main: existing CI/CD may deploy automatically.
2. Complete SETUP-HINDI.md and POWER-AUTOMATE.md. Review licensing, private-channel connector support, connector response identity fields and the complete audience of each destination. Management destinations must be restricted. Record actual verified CEO work sign-in email and tenant Object ID; role names alone are insufficient.
3. In an approved isolated staging environment install declared dependencies using its normal lockfile process, build frontend, provision test MongoDB and leave feature OFF. Check only the NEW Teams model collections/indexes:

```bash
cd /var/www/CRMANANTTATTVA/backend
node src/scripts/prepareTeamsIndexes.js --check
# Only after separately authorized Teams-only index creation:
node src/scripts/prepareTeamsIndexes.js --create --approved
node src/scripts/prepareTeamsIndexes.js --check
```

These are proposed server paths, not verified installation paths. The `--approved` flag is operator intent, not evidence of independent approval. The create command writes only Teams model collections/indexes. Never run it against production without the new authorization. Runtime fails closed when required uniqueness indexes are absent or unsafe TTLs exist. Do not add TTL deletion to unresolved delivery, approval or worker receipts.

4. After approved staging application deployment, configure env and saved integration in TEST mode. Check one department and management scope with real test staff accounts. Enable only the reviewed destinations/identities. No new Cron is required: the existing 60-second CRM background tick generates yesterday's IST report from 16:45 IST onward; the two Flow polling schedules handle delivery independently. Missed days are not backfilled automatically.
5. Explicitly authorized TEST acceptance must cover a report, supported private document, correct CEO approval and rejection; a TEST decision never changes a quotation. Confirm actual recipient delivery, Flow authentication, no exposed nonce, callback identity and correct message ID. Then use a disposable staging quotation in LIVE mode to verify actual Admin preliminary/Super Admin final transitions, concurrency, revision rejection, restart recovery and role revocation against real MongoDB. Obtain recipient confirmation, including Sunday if applicable. Do not treat a mock test or posted acknowledgement as recipient/read confirmation.
6. Only after new production activation approval use the normal reviewed deployment pipeline. Application changes require the normal approved backend reload and frontend publication; no restart is authorized by this document. Do not alter backup infrastructure. Independently enable feature env and saved config only at the approved activation gate. There is no automated tenant creation or production activation command.

## Operations and delivery recovery

Admin delivery history distinguishes pending, claimed, posted, unknown, failed and expired. A successful POST acknowledges platform acceptance, not reading. One job is claimed per unique Flow run. Only definite pre-post authentication/throttling rejections have bounded retries (maximum three claims); timeouts, missing receipts and uncertain sends remain unknown. Never retry the Teams posting action automatically. A claimed non-approval job becomes unknown after 30 minutes. Approval cards expire after 24 hours. Callback retries reuse the same request/claim/run; they do not repost a card. Existing quotation decision markers recover committed results without repeating business side effects.

If a Flow stalls, inspect its secured history with the owner and CRM request/job IDs. Verify actual provider message/decision before deciding on reissue. Do not manually reset unknown/claimed records to pending, drop uniqueness indexes, or delete receipts to force retry. Manual reissue is an explicit Admin action for a still-pending current quotation, with a new operation ID; review the old card first. Definitive unqueued private document notifications recover from the saved document's pending share state without re-uploading it.

Report snapshots become inaccessible after 90 days; this is not automatic physical deletion. Claims/audits and private document blobs persist. Monitor Teams collection sizes/counts, MongoDB free disk and backup capacity with approved read-only database monitoring. Review weekly; warn at 70% of allocated storage, escalate at 85%, and stop new uploads/disable document sharing at 90% pending capacity remediation. Review unknown/claimed age daily. Do not delete unresolved records. Any retention/purge policy requires a separate reviewed archival plan preserving deduplication evidence. Uploaded file magic/MIME checks are not antivirus scanning; apply the organization's file scanning policy before live enablement.

## Rollback, after separate authorization

Disable the saved integration first, pause both Power Automate flows, then set TEAMS_INTEGRATION_ENABLED=false using the approved server configuration mechanism and normal approved application reload. These stop new work; an already-in-flight business decision cannot be undone by toggling configuration. Review its durable receipt. Restore the previous independently verified application release through the existing deployment rollback procedure; do not use git reset --hard or delete MongoDB records. Preserve Teams collections, indexes, identities, receipts and quote decision markers for reconciliation. Revoke/rotate only dedicated Teams caller credentials if compromised, through the tenant administrator. Do not alter existing Graph mail credentials, Spaces keys, root backup shell, Cron, PM2 configuration or unrelated CRM functionality.

## Remaining acceptance gates

Real tenant consent/licensing and JWT acquisition, connector membership/private-channel behavior, responder identity output, confirmed CEO mapping, recipient delivery, real-Mongo crash/concurrency tests, approved environment inventory and independent security review are pending. No production-ready claim is made until those pass and activation is explicitly approved.

## Exact release selection commands (future operator use only)

The existing `.github/workflows/digitalocean-deploy.yml` supports workflow_dispatch, verifies an artifact bound to github.sha and uses the protected production environment. It deploys/reloads the application. These commands are NOT read-only and NOT authorized for execution now. An immutable reviewed tag must already identify an independently approved complete release; do not create/push a tag or merge main merely to run these commands. A feature-env-only change also requires the separately approved application configuration/reload process.

```powershell
# Fill only after new explicit release/deployment approval and acceptance review.
$approvedReleaseTag = 'REPLACE_WITH_APPROVED_IMMUTABLE_RELEASE_TAG'
$approvedReleaseSha = 'REPLACE_WITH_APPROVED_40_HEX_SHA'
if ($approvedReleaseTag.StartsWith('REPLACE_') -or $approvedReleaseSha -notmatch '^[a-f0-9]{40}$') { throw 'Approved release identity required' }
if ((git rev-parse "$approvedReleaseTag^{commit}") -ne $approvedReleaseSha) { throw 'Release identity mismatch' }
gh workflow run digitalocean-deploy.yml --ref $approvedReleaseTag
gh run list --workflow digitalocean-deploy.yml --limit 5
# Select the run whose headSha equals the approved SHA; record its actual run ID.
gh run view REPLACE_WITH_VERIFIED_RUN_ID --json headSha,status,conclusion,url
```

For an independently approved application rollback, first follow the disable/pause steps above. Select a verified known-good immutable release tag whose complete source/artifact is appropriate for rollback, then use the same protected workflow:

```powershell
$rollbackTag = 'REPLACE_WITH_APPROVED_KNOWN_GOOD_TAG'
$rollbackSha = 'REPLACE_WITH_APPROVED_40_HEX_SHA'
if ($rollbackTag.StartsWith('REPLACE_') -or $rollbackSha -notmatch '^[a-f0-9]{40}$') { throw 'Approved rollback identity required' }
if ((git rev-parse "$rollbackTag^{commit}") -ne $rollbackSha) { throw 'Rollback identity mismatch' }
gh workflow run digitalocean-deploy.yml --ref $rollbackTag
gh run list --workflow digitalocean-deploy.yml --limit 5
```

Remote tag identity, deployment access and old-release build compatibility must be verified by the operator before dispatch. No production settings, credentials, actual approved tag or rollback SHA were supplied or guessed. Do not run an old release's workflow if independent review finds its deploy procedure unsuitable; prepare a reviewed rollback release instead. No GitHub workflow or deployment driver was changed in this implementation.
