# Sales daily report webhook

Local implementation; no real webhook was called and no production settings were changed. The previously deployed application does not yet contain this adapter. Production activation and a real TEST send remain separate acceptance steps. The signed URL supplied in chat was deliberately not copied into source, tests, logs, MongoDB, frontend, documentation or a local env file. Rotate it in Microsoft before installing its replacement privately; do not send the replacement through chat.

## Scope

Sales daily report only, default 16:45 Asia/Kolkata, using the existing daily snapshot and scheduler. Other departments, private document sharing and selected events retain the authenticated polling Flow. CEO quotation approvals retain the verified personal-chat response flow. A webhook never approves a quotation. No Cron or timer is added, and no existing mail/Sunday or backup logic changes.

For the Sales department choose `Daily report delivery → Sales webhook`. Map the single independently verified CRM Sales Team and review the full membership of the webhook's fixed Teams destination. The webhook URL determines the actual destination inside the Microsoft Flow; entering a Team/Channel ID in CRM cannot change it. CRM cannot inspect Microsoft channel membership. Do not use a shared Team exposing Sales data to unauthorized staff. Reconfirm the audience after a destination, CRM scope or transport change.

Only the Sales report may use this adapter. Microsoft Team/Channel IDs are optional for a webhook-only Sales daily report; they remain required if Sales events or document sharing are also enabled, because those still use the polling Flow. Consolidated Management reports cannot use the Sales webhook.

## Microsoft Flow contract

This adapter supports a signed `When a Teams webhook request is received` trigger in **Anyone** mode. Tenant-user/specific-user authenticated triggers require an OAuth token and are not supported by this adapter; use the existing authenticated polling integration if your tenant policy requires that. Do not weaken a tenant policy to make a test pass. The URL alone does not prove the selected authentication setting. Microsoft documents these trigger authentication choices and the Adaptive Card attachment schema: [Teams connector](https://learn.microsoft.com/en-us/connectors/teams/).

Select a reviewed workflow which posts the received Adaptive Card to the fixed Sales channel. Body format is `{ "type": "message", "attachments": [{ "contentType": "application/vnd.microsoft.card.adaptive", "contentUrl": null, "content": CARD }] }`. Secure Flow inputs/outputs because run history can contain report data. Restrict owners/edit access and name a trusted backup owner. Review connector permissions, message size and licensing with the tenant admin. Files remain authenticated CRM links; no file is made public. This webhook must not contain interactive approval actions.

The adapter allows only the new Microsoft Power Platform environment endpoint format, HTTPS port 443, the expected manual trigger path and one set of signed query parameters. Arbitrary URLs, legacy endpoints, redirects, credentials-in-URL and extra/duplicate query parameters are rejected. If Microsoft supplies a new endpoint format, review it before extending the allowlist; do not disable validation.

## Protected server configuration, after review

Use the existing protected backend environment mechanism, without printing the secret. The existing loader reads backend/.env. This change does not create, edit or commit that file. Install the **rotated** URL privately as:

| Variable | Setting |
|---|---|
| TEAMS_SALES_CRM_TEAM_ID | Exact verified Sales Team MongoDB ObjectId; keep unset until membership review |
| TEAMS_SALES_WEBHOOK_URL | Rotated signed URL, protected server configuration only |
| TEAMS_WEBHOOK_DELIVERY_ENABLED | Leave false until explicit real TEST approval; defaults OFF |
| TEAMS_INTEGRATION_ENABLED | Existing integration gate; leave OFF until approved setup |

The URL is never included in an API response or MongoDB target. Admins see only configured/OFF booleans. Jobs contain a SHA256 binding so URL rotation invalidates already queued old-route jobs; it does not resend previously accepted reports. A URL change must be reviewed as a possible destination change, not automatically trusted as a harmless credential rotation. Never put the URL in shell command arguments, frontend, GitHub variables, screenshots or CI logs. Use your approved protected secret/config editor. Do not source an untrusted env file as a root shell script.

Configure the department and TEST mode first. The two protected switches, saved integration enabled, reviewed Sales department audience and configured URL all need to be in place before a message can be sent. TEST mode labels a message; it is not a no-send switch. Preview is the no-send action. A past 16:45 deadline can cause a report to be queued on the next background tick after enablement; keep the send switch OFF until that behavior is explicitly accepted. Previously saved report times are not silently overwritten.

No production deployment, env change, reload or message send is authorized by these instructions alone. Application deployment follows RUNBOOK.md; a backend reload is needed only through the separately approved normal deployment/config process. Existing Spaces backup and Cron remain untouched.

## No-send tests and preview

```powershell
node --test backend/test/microsoftTeamsWebhook.test.js
node backend/src/scripts/previewTeamsAutomation.js --scenario webhook --output .tmp/sales-webhook-preview-NEW.json
```

The preview contains simulated TEST data and the exact envelope in `webhookPayload`; it never loads the webhook URL, contacts Microsoft, queries MongoDB or sends a message. It refuses to overwrite an output file. Do not POST the entire preview wrapper.

Before any real TEST, obtain explicit approval. Then verify the rotated secret is privately installed, trigger authentication is compatible, the exact Sales CRM team mapping and channel membership are confirmed, and the intended report period/time are correct. Approve one labelled TEST report using the normal durable queue and protected send gate. The queued report contains actual department metrics, so authorize that data scope explicitly; use the offline synthetic envelope instead if real report data is not approved. Confirm the message with a recipient and compare the secure PDF/XLSX links after CRM login. Keep Live mode OFF until those acceptance results are reviewed. No real TEST command has been executed here.

## Delivery semantics and recovery

The existing unique report key prevents another daily report transaction. The sender atomically claims one pending Sales webhook report per existing background tick, writes its claim before the POST and has a 15-second timeout. Polling workers exclude webhook jobs; the two transports cannot claim the same report. Route, original CRM scope, current enabled settings, TEST/LIVE mode and endpoint binding are checked again before POST. Approval/input cards and payloads over 24 KiB are rejected before network access.

`accepted` means only HTTP 2xx from the workflow trigger. It is not confirmation of a Teams message or recipient delivery. No provider message ID is fabricated. Any HTTP error, redirect, timeout, network interruption or missing local success receipt is `unknown`: a custom Flow might already have posted. There is no automatic webhook POST retry or automatic replay after restart. A stranded claim is handled by the existing stale-claim sweep as unknown. An invalid/revoked route is cancelled before send; malformed payload is failed before send.

Operator procedure: inspect CRM delivery ID/outcome and secured Microsoft Flow history, confirm whether posting happened, resolve the underlying configuration issue and record recipient confirmation. Never reset unknown/accepted/claimed rows to pending to force a resend. Any manual reissue needs separate approval after checking the remote outcome. Do not rerun storage backups, invoices or business transactions to recover a notification. Disabling the protected webhook send switch stops subsequent claims; it cannot retract an in-flight request. Roll back the adapter with the normal reviewed application rollback, preserving all delivery receipts.

## Sales membership and destination review gate

The user confirmed the signed webhook trigger is in Anyone mode. Intended Microsoft destination: Team **Ananttattva Sales**, channel **Sales Alerts**. Channel membership is still unverified. Keep all delivery gates OFF until the user confirms only authorized Sales/Management can access that destination and explicitly approves testing.

Do not infer the CRM Team from the Microsoft Team display name. The CRM Team name, ObjectId and member list must be shown to the user before finalizing the configuration. The read-only collection lookup has not yet run: automatic approval review rejected transmitting even the encrypted employee-membership result into GitHub Actions logs without explicit destination permission. No Team identity/member list is claimed as verified.

The local audit code uses the native MongoDB driver, projected Team/user fields, bounded reads and encrypted output. It does not load CRM models, create indexes, write data, change environment/configuration or invoke backup/email/Teams jobs. Its one-time private decryption key stays local under Windows DPAPI protection. The diagnostic-only branch does not trigger the DigitalOcean deployment workflow. Use of that route awaits explicit permission for the encrypted GitHub output destination; the alternative is an authenticated CRM UI lookup with no GitHub export.

After review, the exact CRM Sales Team ObjectId must be pinned in protected `TEAMS_SALES_CRM_TEAM_ID`; an unverified ID, multiple mapped teams or a different ID fails closed. The Sales daily report uses active direct `Team.members` whose primary `User.teamId` equals that Team. It excludes Operations-primary users, inactive accounts and automatically attached managers/operation heads. Leadership is shown separately in the audit, not silently included. If a user has inconsistent or multi-team assignments, review them rather than widening the report to match a role/title.

These strict snapshots have a separate membership-policy key, so an older broad department snapshot is not reused. Switching from a prior Flow report to this new strict report can create a distinct queued report for the same date; review any prior remote delivery before approving the switch. The original strict scope is retained for access and send checks. Other reports retain their previous membership rules.

## Subsequent deployment authorization

The user subsequently requested DigitalOcean deployment of this adapter. Application deployment is authorized with delivery gates left OFF. That approval does not authorize the blocked employee-membership export, final Sales mapping, secret installation, destination-membership confirmation or any real TEST send. The existing read-only diagnostic operation must not be dispatched without the separately requested destination permission. The release workflow only deploys the application; it does not run that diagnostic operation. Actual release SHA, Actions outcome and public health checks are recorded in local deployment evidence after completion.
