# Microsoft setup and Flow wiring

Status: LOCAL IMPLEMENTATION ONLY. No tenant resource, Flow, real send or production activation has been performed. Complete an independent technical review and explicit deployment/acceptance approval before using these steps with live data.

## Chosen transport

A Power Automate worker pulls durable CRM jobs over an authenticated API, then uses the Microsoft Teams connector. A separate approval Flow waits for the authenticated Teams response and calls the same CRM quotation approval controller. Existing Graph mail credentials and Sunday suppression are unchanged. Microsoft documents ordinary Graph channel posting as delegated, with app-only support reserved for migration; the integration does not misuse migration permissions. [Graph permissions](https://learn.microsoft.com/en-us/graph/api/channel-post-messages?view=graph-rest-1.0)

The current connector action for interactive cards is `Post adaptive card and wait for a response` (operation ID `PostCardAndWaitForResponse`). Do not select the deprecated user/channel-specific actions or legacy incoming connectors. Connector messages are kept below 24 KB in our builder; files are private links. The Workflows app must be allowed in the tenant. [Teams connector](https://learn.microsoft.com/en-us/connectors/teams/)

## 1. Ownership, licensing and audiences

Have a Microsoft tenant administrator confirm Teams access and the applicable Power Automate licence for HTTP/premium actions. User-owned and service-principal-owned flows have different licensing/ownership considerations; use an approved licensed owner arrangement, not a shared-account workaround. Provide a trusted backup owner and documented credential rotation/recovery. [Licensing](https://learn.microsoft.com/en-us/power-platform/admin/power-automate-licensing/faqs), [Flow ownership](https://learn.microsoft.com/en-us/power-automate/guidance/coding-guidelines/understand-access-to-flows)

Create/choose the Team and department channels. A standard channel exposes its messages to the entire parent Team: do not put restricted Finance/Management summaries there if that Team contains unauthorized staff. Use restricted Teams/private channels only where supported by the actual connector/connection, and validate with TEST. Confirm the connector account can post to each destination. Copy the Team GUID and channel ID from the Teams channel link (`groupId` is the Team ID; decode the channel ID segment). Never substitute the CRM Team ID for the Microsoft Team GUID.

Map CRM teams explicitly in the CRM configuration. Review actual Microsoft membership before checking audience confirmation. This implementation cannot independently query Microsoft channel membership, so that verification is an acceptance gate. Admin/Super Admin see all CRM department reports; ordinary users are limited to current and original report department scope. Individual staff rows follow existing work-report permissions.

## 2. Register the resource API

In Microsoft Entra admin centre, App registrations → New registration:

- Name: `Ananttattva CRM Teams API`.
- Accounts: this organizational directory only.
- No browser redirect URI is needed for this app-only API.
- Record its Application (client) ID and Directory (tenant) ID; these IDs are not secrets.
- Expose an API: Application ID URI `api://RESOURCE_API_CLIENT_ID`.
- App roles: create a NEW role ID, display name `CRM Teams Worker`, allowed member type **Applications**, value exactly `CRM.Teams.Worker`, enabled.
- In the resource app manifest, set `api.requestedAccessTokenVersion` to `2` and retain the rest of the existing manifest. Do not replace unrelated manifest content.

The resource determines access-token version. The backend expects a v2 token whose audience is the resource Application client ID GUID, issuer is the configured tenant v2 issuer, caller `azp` is the dedicated Flow app ID, no delegated `scp`, and an exact application role. [Token versions](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens), [Application roles/permissions](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc)

## 3. Register the caller

Create a second single-tenant app: `Ananttattva CRM Teams Flow Caller`.

- API permissions → My APIs → the resource API above → **Application permissions** → `CRM.Teams.Worker`.
- Grant tenant administrator consent for this specific API role.
- Record caller Application client ID.
- Create a credential using your organization's policy. Store its value only in the protected Power Automate HTTP authentication/connection configuration. Do not paste it into chat, source, frontend, cards, API request bodies or screenshots. Record expiry/rotation ownership privately.
- Do not add `Teamwork.Migrate.All`, broad Graph file permissions or new email permissions for this integration.

Backend proposed non-secret settings (do not activate them during local development):

```text
TEAMS_INTEGRATION_ENABLED=false
TEAMS_TENANT_ID=tenant-guid-in-lowercase
TEAMS_FLOW_CLIENT_ID=caller-client-guid-in-lowercase
TEAMS_API_AUDIENCE=resource-api-client-guid-in-lowercase
TEAMS_CRM_ORIGIN=https://crmananttattva.com
```

The caller secret is NOT needed in the CRM backend. The backend validates Microsoft signatures with tenant JWKS, caches public keys briefly and fails closed on unknown keys/unavailable discovery. Normal staff CRM JWTs cannot authenticate worker APIs. All runtime switches default OFF.

## 4. Configure HTTP authentication consistently

For every HTTP action calling CRM:

- HTTPS URL under `/api/integrations/microsoft-teams/worker/...` on the approved CRM origin.
- Content-Type `application/json`.
- Authentication type: Active Directory OAuth (or the approved equivalent connector configuration that obtains the same app-only token).
- Tenant: tenant GUID.
- Audience/resource: `api://RESOURCE_API_CLIENT_ID`.
- Client ID: dedicated Flow caller ID.
- Credential: protected caller credential from step 3.
- Secure Inputs and Secure Outputs enabled, especially for claim and callback steps.

If your connector cannot obtain the required v2 app-role token or exposes different authentication controls, stop and have the tenant admin configure the equivalent supported connection; do not downgrade to an anonymous webhook or a shared query-string secret.

The Flow app is a **trusted identity attester**. Its token authenticates the integration service, not a CEO browser session. Only that restricted Flow may supply the responder Object ID, sourced from Microsoft's authenticated connector result. Anyone allowed to edit the Flow or access its app credentials could forge that assertion, so keep those privileges with trusted integration administrators. Never derive identity from Adaptive Card fields, typed email, display name or a URL parameter.

## 5. Notification Flow

Create a scheduled cloud flow for delivery polling, not for generating reports. The existing CRM background tick alone generates daily reports at 16:45 IST. The worker polling is a separate transport task and does not create another CRM Cron job.

1. Recurrence: every minute, concurrency 1 initially. Confirm your plan supports the selected interval.
2. HTTP `Claim notification`: POST `/worker/claim`, body:

```json
{"kind":"notification","flowRunId":"DYNAMIC workflow().run.name"}
```

Insert the expression `workflow().run.name` as the value rather than the literal example above. Disable retry for this claim action. A Flow run is allowed exactly one claim. An HTTP 204 means no work: end successfully. HTTP 409 means the same run has already claimed: stop, do not post again. A timeout/lost claim response must not be replayed blindly.

3. For a 200 result, parse with `claim-response.schema.json`.
4. Use the current noninteractive Teams card-posting action (operation `PostCardToConversation`), posting as the approved connector identity to the returned channel. Use `target.teamId` and `target.channelId` and the entire returned `card` object. Do not override its department with a hardcoded common channel.
5. Disable retry on the Teams post action. A timeout or 5xx may occur after a message was created.
6. Only after the connector confirms successful posting, HTTP POST `/worker/ack` using the original claim's delivery ID, claim ID and Flow run ID, `outcome: posted`, and the actual posted message ID. See `api-contracts.json`.
7. Configure failure/timeout handling. Use `unknown` for any potentially posted request. Only conclusively pre-post rejection may use `AUTH_REJECTED`, `THROTTLED_BEFORE_POST` or `CONFIG_REJECTED_BEFORE_POST`. The backend bounds safe requeue to three attempts. Never classify an ambiguous exception as pre-post failure.

Receipt retries are safe with identical binding fields; a repeated receipt does not post another message. Posting success does not establish that users read or downloaded the file. If acknowledgement is missing for 30 minutes, the backend marks non-approval delivery unknown and does not auto-resend.

One job is claimed per Flow run. Department reports therefore reach channels as workers run after 16:45 generation, rather than all at exactly the same second. Monitor pending age; review approved worker throughput/licensing before scaling, without adding a duplicate report scheduler.

## 6. Quotation approval Flow

Use a SEPARATE scheduled Flow so a CEO's unanswered card does not stop notification delivery.

1. Poll `/worker/claim` with `kind: approval` and the actual Flow run name. Disable claim retry. Handle 204/409 as above.
2. Use the returned personal target, never a public channel. Set the interactive Teams action to a personal Flow-bot chat with `target.upn` (the verified work sign-in identity). Confirm actual tenant support during TEST.
3. Supply the returned `card`. Keep the server's `approvalBinding` only in secured Flow state; do NOT add its nonce to the card. The card's submission contains only decision and remarks. Set a bounded wait timeout of no more than one day. The CRM independently enforces the card's displayed expiry.
4. The action's immediate update text should say **response received, CRM validation pending**, not approved.
5. After the authenticated response arrives, POST `/worker/respond`. Map:

| API field | Trusted source |
|---|---|
| requestId | original claim → approvalBinding.requestId |
| nonce | original claim → approvalBinding.nonce |
| flowRunId | original claim → flowRunId |
| responderObjectId | authenticated Teams connector responder's Entra Object ID |
| decision | response data decision, exactly APPROVED or REJECTED |
| remarks | response data remarks; empty allowed for approval, required for rejection; maximum 500 chars |
| messageId | actual Teams card message ID from connector response |

Do not obtain request binding or responder identity from user-edited submission data. Response outputs are dynamic: validate the actual connector output in the approved TEST run. If the authenticated responder Object ID is unavailable in your connector/tenant, STOP setup and resolve it with the Microsoft administrator; do not fall back to matching typed email or display name. Tenant ID is taken from the verified worker token by the server, not trusted from a body field.

6. The callback may retry transient HTTP failures with the EXACT same request binding and decision (maximum three attempts). It is idempotent. Never rerun the Teams card post because callback delivery failed.
7. On HTTP 200, show the returned actual CRM state. `admin_approved` means final Super Admin approval remains pending. `approved`/`rejected` are final. `TEST_NO_CRM_CHANGE` confirms simulation only. Duplicate responses return the existing result.
8. On 403/409 or an unknown result, show **not applied / review in CRM**, preserving the returned state rather than claiming approval. Stale/revised/expired cards and revoked identities cannot act. Do not let a normal Admin impersonate final Super Admin through the Flow.
9. If the Teams post/wait action itself fails or times out, send the bounded/unknown receipt to `/worker/ack` using its original claim. An approval cannot be acknowledged merely as posted; only a verified callback can apply a decision.

Requests expire after 24 hours. Automatic scans do not blindly reissue unchanged expired cards. After reviewing the prior Flow outcome, an authorized Admin can explicitly queue a fresh card from the CRM panel; a unique operation ID and quotation revision bind it. Quotation updates invalidate old cards even if the price did not change. A processing/unknown callback with no committed quotation marker requires operator investigation, not a forced replay.

## 7. Identity mapping and department review

After separately approved deployment/index preparation, use CRM → Communication & Planning → Teams Reports. Save department destinations first, with time 16:45 and TEST mode. Match each CRM Team to the intended Microsoft audience. Changing scope or destination clears the UI audience checkbox and invalidates queued jobs for the old mapping.

Only Super Admin can bind or revoke a Microsoft identity. Select the actual active CRM Admin/Super Admin user; enter the resource tenant GUID, verified user Object ID and work UPN from Entra; confirm directory verification. This does not grant or change a CRM role. Map both intended Admin and Super Admin users if both review stages should be available. Their current CRM role is checked again at response time. CEO email/Object ID remains pending from the user's Microsoft setup.

## 8. Approved acceptance, then live

Complete the local tests in RUNBOOK.md. Then obtain explicit permission for one labelled TEST notification, file and quotation card. Verify the actual recipient, authenticated responder Object ID, private file access, message/result mapping and repeated response behavior. Test Admin and Super Admin stages separately. Confirm delivery manually; an API receipt alone is insufficient.

Do not change the server switch, enable live mode or deploy automatically. Only after review and NEW explicit activation approval may the protected server switch and saved config be enabled. Start in TEST; disable TEST only after the approved live-acceptance plan is agreed. No Microsoft resources have been provisioned by this local implementation.
