# Sales webhook and department scope

This local implementation supports Sales daily reports and authorized Sales event notices. It is not deployed or activated. No signed URL is stored here. See [SALES-DEPARTMENT-IMPLEMENTATION.md](SALES-DEPARTMENT-IMPLEMENTATION.md) for the implementation report, evidence and acceptance gates.

## Configuration

| Variable | Required setting |
|---|---|
| TEAMS_SALES_DEPARTMENT | Sales; defaults to Sales; case and whitespace normalized |
| TEAMS_SALES_WEBHOOK_URL | Existing protected signed URL; leave untouched |
| TEAMS_INTEGRATION_ENABLED | false during review |
| TEAMS_WEBHOOK_DELIVERY_ENABLED | false during review |
| TEAMS_SALES_CRM_TEAM_ID | Deprecated; not required and not used to select Sales employees |

Do not create a Sales Team document just to obtain an ObjectId. Existing Team A and Team B assignments remain unchanged. Other departments retain their existing Team ID mapping. Old Sales queue scopes cannot silently authorize the new policy.

## Destination and Microsoft Flow contract

Intended Microsoft destination: Ananttattva Sales / Sales Alerts. The signed URL fixes the actual Microsoft destination; entering Team/Channel IDs in CRM cannot change it. CRM cannot independently verify channel membership. A tenant administrator must verify only authorized Sales and Management members can read the channel, including shared-channel and guest access, and review Flow owners and run-history access.

The existing adapter accepts only a validated HTTPS Power Platform signed manual-trigger URL in Anyone mode. It does not add an OAuth bypass. Keep tenant policy intact. It rejects arbitrary endpoints, redirects and malformed or duplicate signature parameters. Never print the signed URL, put it in browser code, API responses, Git, shell arguments or CI logs. The configuration API exposes only configured/not-configured status.

The Flow receives a Teams message attachment envelope containing an Adaptive Card. It posts to the reviewed fixed channel. Cards contain no approval inputs or submit actions. Quotation decisions continue through the existing authenticated, verified personal-approver Flow. Private documents retain authenticated CRM download links and the polling Flow.

## Schedule and delivery semantics

The existing scheduler remains in use. Default report time is 16:45 Asia/Kolkata, covering the previous IST calendar day. No Cron or additional scheduler is created. Events use the existing background tick; this is polling latency, not instantaneous push.

An atomic durable claim and unique dedupe key prevent concurrent duplicate posts. Before delivery the sender reloads configuration, eligible Sales membership and the original permission source. A changed cohort, revoked route, TEST/LIVE change or legacy scope cancels the pending job. Webhook rotation invalidates old endpoint bindings. No automatic reissue occurs just because membership changed.

HTTP 2xx means the workflow accepted the request, not confirmed channel delivery. Timeouts, redirects, HTTP errors and ambiguous receipt failures remain unknown and are never automatically reposted. The webhook request timeout remains 15 seconds. Operators must inspect secured Flow history before approving any manual reissue; never reset unknown, claimed or accepted deliveries to pending.

## Safety gates

Both protected switches and saved integration configuration must permit delivery. TEST mode also requires explicit delivery activation; it is not a no-network mode. Preview is the no-send action. During this local task no environment file or saved database configuration was changed, no Teams request was made and no production connection occurred.

Any future activation requires independent source review, successful browser acceptance, verified live employee selection, channel-audience confirmation and separate explicit approval for TEST delivery. Production approval must be requested separately after TEST recipient confirmation. An older deployment request is not authorization for this local implementation.
