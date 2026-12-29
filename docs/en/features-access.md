---
title: Open platform and access
summary: Create PATs, configure app signatures and webhooks, use MCP, set roles and data scopes, manage tenant quotas, and enable demo mode.
---

# Open platform and access

After reading this document, you can integrate with the open platform, configure access, manage tenant quotas, and set up demo mode, with a completion check for each task.

## What do I want to do?

| Task | Jump to |
| --- | --- |
| Create a personal access token (PAT) | [Create a PAT](#create-a-pat) |
| Configure an app and request signature | [Configure app signatures](#configure-app-signatures) |
| Subscribe to events or configure a webhook | [Subscribe to events and webhooks](#subscribe-to-events-and-webhooks) |
| View call audits and API docs | [View audits and API docs](#view-audits-and-api-docs) |
| Connect to MCP | [Use MCP](#use-mcp) |
| Configure roles and data scopes | [Configure roles and data scopes](#configure-roles-and-data-scopes) |
| Manage tenant quotas, expiry and deletion | [Manage tenant quotas and expiry](#manage-tenant-quotas-and-expiry) |
| Enable a public demo site | [Enable demo mode](#enable-demo-mode) |

The open-platform module is `openapi`, under "System → Open Platform". Its read permission is `openapi:list`; its write permission is `openapi:edit`.

## Create a PAT

### Steps

1. **Entry**: after signing in, open personal access token management in Profile.
2. **Action**: create a token and, when needed, set `rateLimit` and `rateWindowSec`.
3. **Done when**: the plaintext token looks like `nxp_<32 random chars>` and is shown once. Save it immediately, then use `Authorization: Bearer nxp_...` in API calls.

PAT creation is rate-limited per user by `ratelimit.pat_create`. A PAT acts as its owner, so never share it with an untrusted party.

### PAT security boundaries

- Only sha256 is stored; plaintext is not.
- A token cannot call the token-management endpoints themselves.
- Call audits are readable only by real login sessions, not PATs.

### Credential call quotas

Set `rateLimit` and `rateWindowSec` when creating a PAT or creating/editing an app.

- `rateLimit=0` means unlimited; a positive integer is the maximum requests in a fixed window, up to 1,000,000.
- The window is 1..86400 seconds and defaults to 60.
- A PAT quota cannot be changed after creation. Omitting quota fields in an app update preserves them.
- Counting starts only after signature, expiry, IP allowlist and forbidden-endpoint checks pass.
- Endpoint permission checks still run downstream, so a request without permission may consume quota.

Excess requests return HTTP 429 with `Retry-After`. Successful and rejected responses that pass quota checks carry `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`.

Counters are isolated by tenant and credential. Redis/Valkey shares them across instances; memory is process-local. Cache failures fail open with a warning.

## Configure app signatures

### Steps

1. **Entry**: open "System → Open Platform" and add or edit an open-platform app.
2. **Action**: save the service account, bind assignable roles from the current tenant, and optionally set an IP allowlist and call quota.
3. **Action**: sign with the app secret and send `X-App-Key`, `X-Timestamp`, `X-Nonce` and `X-Signature`.
4. **Done when**: signature, expiry and IP checks pass, and the request can access resources allowed by its bound roles. Restricted requests return 403 or 429 as described below.

### Signature formula

```text
hex(HMAC-SHA256(appSecret,
    METHOD\npath\nnormalizedQuery\nsha256hex(body)\ntimestamp\nnonce))
```

- `path` is the full URL path, including `/api/v1`, from `EscapedPath`.
- `timestamp` is Unix seconds within ±5 minutes.
- `nonce` is one-time; replay returns `nonce already used`, via cache.
- The signed body is capped at 10MB.
- Sort query keys, then sort values of the same key. Apply `url.QueryEscape` to keys and values before joining with `&`.

### Secret, role and identity boundaries

App secrets are resettable and stored as `core/secret` ciphertext. Validation failures are IP rate-limited by `ratelimit.openapi_sign`.

Apps may bind only non-builtin roles in the current tenant that the operator can assign, with no broader permissions or data scope. Disabled or soft-deleted roles grant nothing, and the frontend role picker returns the same assignable set.

App calls resolve the union of selected role data scopes live. Apps have no user or home department, so `self` / `dept` / `deptAndChild` expand to no departments. Use `custom` for department access; `all` still means everything.

Apps cannot access user-identity endpoints such as sign-in, Profile, OAuth, WebSocket tickets, open-app management or call audits. When assigning roles to users, apps are checked against their own bound roles' permissions and data scopes, never a colliding user ID.

## Subscribe to events and webhooks

### Steps

1. **Entry**: view the event catalog on the open platform, then create a webhook.
2. **Action**: enter its URL, select events and save. Use a test or manual retry to check delivery.
3. **Done when**: the test has a delivery record, and the receiver can verify the event, delivery ID, timestamp and signature in the headers.

### Event catalog

The catalog endpoint is `GET /openapi/events`. There are currently 11 events:

- Users: `user.created`, `user.updated`, `user.deleted`.
- Departments: `dept.created`, `dept.updated`, `dept.deleted`.
- Roles: `role.created`, `role.updated`, `role.deleted`.
- Other: `notice.published`, `job.finished`. The latter is published when a `core/job` task reaches a terminal state, such as an export finishing or failing.

Payloads contain only ids, necessary fields and tenant id — no password hashes or secrets. The in-process event bus has a 1024-slot queue. When full, events are dropped with a warning; business requests are never blocked.

### Webhook delivery reference

- URLs are SSRF-protected.
- Headers are `X-Nex-Event`, `X-Nex-Delivery`, `X-Nex-Timestamp` and `X-Nex-Signature`.
- Signature: `hex(HMAC-SHA256(secret, timestamp + "." + body))`.
- Each attempt times out after 5 seconds, with up to 5 attempts.
- Failure waits are 1 min, 5 min, 30 min and 2 h.
- Delivery records are kept for 30 days and support manual retry and test.
- Webhook secrets look like `whsec_...`, are resettable, and are stored encrypted.

## View audits and API docs

### Steps

1. **Entry**: use a real login session with `openapi:list`, then open the open platform.
2. **Action**: view call audits, delivery records or API documentation.
3. **Done when**: recognized credentials can be traced in the audit, and docs list only currently enabled modules and routes.

### Endpoints and retention rules

- Call audits: `GET /openapi/audits`. Real login sessions only; PAT/app principals cannot read it.
- OpenAPI: `GET /openapi.json`, version 3.0.3, raw JSON without the unified response wrapper.
- Runtime route list: `GET /openapi/routes`.
- All three require `openapi:list`; disabled modules are absent from docs.

Audits record recognized credentials' authentication outcome, route template, HTTP status, duration, IP, User-Agent and Request ID. Unknown credentials are not persisted, preventing unauthenticated table flooding.

Records are retained for 90 days and cleaned hourly. Tokens, hashes, secrets, signatures, query parameters and request/response bodies are never stored. Audit-write failures only warn and never rewrite an already-completed business response.

## Use MCP

### Steps

1. **Entry**: call `POST /mcp` with `mcp:list`; use `GET /mcp/tools` to view the catalog.
2. **Action**: initialize the JSON-RPC session, then invoke tools. For a write tool, complete browser confirmation at the returned address.
3. **Done when**: read-only tools return results; after a write tool is confirmed, call the same tool with the same `confirmationId` to receive the result.

`POST /mcp` supports JSON-RPC `initialize`, `ping`, `tools/list`, `tools/call` and notifications, with protocol version `2025-03-26`.

GET tools are invoked directly. Explicitly registered write tools use server-side confirmation; the message module currently registers `message_mark_read`. MCP never exposes arbitrary write routes or URLs. Actual invocations re-run the original route's login, permission and tenant checks. App signatures cannot be reused as user Bearer credentials.

### Session limits

- Initialization returns `Mcp-Session-Id`; send it on later calls. `DELETE /mcp` deletes the session.
- Metadata and up to 4 concurrent request slots per session live in the configured cache. Multi-instance requires shared Redis / Valkey.
- Fixed validity is the shorter of 15 minutes and the init credential's remaining lifetime. Activity and credential refresh never extend it, and it is bound to the identity and credential.
- Requests cap at 30 seconds and are bounded by credential and session expiry. Re-initialize after credential changes.
- Each instance tracks at most 1024 sessions and 64 concurrent requests.
- Cache failures reject session requests and cancel related request contexts.
- A session ID never replaces authentication.

### Write-confirmation boundaries

1. The server returns a `confirmationId` and browser confirmation URL.
2. View it at `/admin/mcp/confirmations/:id`, then approve with `POST /mcp/confirmations/:id/approve` using the session JWT and local password.
3. Confirmation is valid for 5 minutes. PATs / app signatures cannot approve in the browser.
4. Call the same tool with the same `confirmationId`; the server re-verifies and atomically consumes it. A client-sent `confirmed` cannot bypass this.

JSON or final single-SSE response wrapping is supported. Batch requests, GET long-polling, event replay, progress streams and upstream tool SSE passthrough are not.

> **Warning:**
> Real Redis multi-instance and browser flows still require acceptance. See [Permission codes and endpoints](features-permissions.md) for protocol and permission boundaries.

## Configure roles and data scopes

### Configure a role

1. **Entry**: open Role Management; choose a role when adding or editing a user.
2. **Action**: assign menu / button permissions and set the data scope.
3. **Done when**: saving applies the latest permissions, and the role's permissions and data scope do not exceed what the operator can assign.

Users → roles → menu/button permissions, with codes named `module:action`. The super admin (`*`) short-circuits. Permissions are read fresh from the login provider on every request; token snapshots are never trusted.

Matching supports exact permissions, `*` and module prefixes such as `module:*`. For example, `crm:*` covers `crm:list`, `crm:edit`, and others. New menus / permission points are visible only to the super admin by default; grant them to other roles in Role Management.

Factory roles:

- `admin`: built-in super admin; it cannot be deleted, disabled, re-coded or assigned.
- `operator`, `auditor`, `editor`, `guest`, `secadmin`: these five are demo roles with empty menu grants by default.
- `editor` is disabled by default; `secadmin` demonstrates "cannot be assigned".

Both frontend and backend support wildcard matching, but frontend `checkPerm` is only a UI aid, not a security boundary. Endpoints must be declared with `core.Perm` and enforced by backend `auth.HasPerm`; hiding controls is never access control.

### Data scopes

The role's `data_scope` field accepts:

| Value | Meaning |
| --- | --- |
| `all` | All |
| `deptAndChild` | This department and below; relies on `sys_dept.path` materialized paths and falls back to this department when unavailable |
| `dept` | This department |
| `self` | Self only |
| `custom` | Custom department set in `sys_role_dept` |

With multiple roles, scopes union: any `all` role means all; preset scopes take the widest; custom departments merge with expanded preset departments into one set. The super admin is always "all".

Operators always see themselves. Users under "this department / department and below" without a department are treated as self-only.

Scopes apply to reads and writes of users, departments, notices, operation logs and login logs. Department read clipping applies only when the department page passes `scene=manage`. Non-super-admin publishers with scopes narrower than "all" are also restricted when choosing publish targets.

### Role assignment decision

When non-super-admins assign roles to others, including user creation / editing, import and role options, three checks run independently in order and report the first failure (`core/roleassign`):

1. **Assignable**: `assignable=true`, not the built-in super-admin role, and permissions exclude `*`. Otherwise: "this role cannot be assigned by lower-level admins".
2. **No permission escalation**: the role's permission set must be a subset of the operator's current permission union. Otherwise: "the selected role's permissions exceed your own; it cannot be assigned".
3. **No wider data scope**: the role's scope cannot be wider than the operator's. Otherwise: "the selected role's data scope is wider than yours; it cannot be assigned".

In the decision table, rows are role scopes and columns are operator scopes. An operator with "All" always allows:

| Role \ Operator | All | Dept & below | Dept | Self | Custom (set S) |
| --- | --- | --- | --- | --- | --- |
| All | Allow | Deny | Deny | Deny | Deny |
| Dept & below | Allow | Allow | Deny | Deny | Allow only if S is closed under subordinates: each department's whole subtree is in S |
| Dept | Allow | Allow | Allow | Deny | Allow |
| Self | Allow | Allow | Allow | Allow | Allow |
| Custom (set R) | Allow | R ⊆ operator-visible departments | R ⊆ {this dept} | Allow only if R is empty | R ⊆ S |

Operator permissions and data scope are read live from the database. The public packages `nexadmin/core/roleassign` and `nexadmin/core/datascope` are available to business modules.

## Manage tenant quotas and expiry

These capabilities are provided by the optional free `tenant` plugin; without it the framework runs single-tenant as the default tenant.

### View and adjust

1. **Entry**: as a platform administrator, open Tenant Management and select a tenant or package.
2. **Action**: set state, expiry, package, domains and user / role / storage quotas.
3. **Done when**: the changes apply. Use `PUT /plugins/tenant/tenants/:id/renew` or `PUT /plugins/tenant/tenants/:id/status` for renewal or state changes, with `tenant:update` permission.

Tenant states are `active` / `suspended` / `expired`; an empty expiry means never. Packages and tenants can both set user, role and storage (MB) quotas; 0 means unlimited. Tenant-level quotas take precedence over the package.

The factory seeds 12 demo packages and several demo tenants.

### Expiry and revocation

- `suspended` / `expired` are rejected outright. After an expiry date, requests pass within the grace window (`StateGrace`) and are rejected beyond it.
- Grace days come from `tenant.grace_days`, default 0.
- Reminder days come from `tenant.expire_warn_days`, default 15; 0 disables reminders.
- Login, token refresh, third-party login and SSO token issuance all validate.
- Logged-in non-super-admin requests, including PATs and app-signed calls, are validated by per-request tenant middleware.
- Logout is allowed so the frontend can clean up. Rejections are HTTP 403 with `reason: TENANT_EXPIRED`.
- Platform super admins and the default (unmanaged) tenant are unaffected.

Setting a tenant to suspended / expired, deleting it, or restoring it from an unusable state advances its security version in shared cache and removes its online sessions and WebSockets.

Renewal / enablement never revives old JWTs, refresh tokens or WS tickets. The 30-second tenant-info cache is not a revocation delay.

SSO blocks new token issuance and this site's userinfo / organization reads. SSO access tokens already held by downstream apps need their introspection / denylist or natural expiry.

Within `expire_warn_days` of expiry, including grace, `GET /auth/me` carries `tenantExpireSoon` with the expiry and remaining days.

Tenant info has a 30-second in-process cache fallback; changes broadcast invalidation via `core/cluster`. This delay affects cached tenant details / quotas only. Credential revocation uses shared security versions and does not depend on the broadcast. See [Monitoring & Multi-instance](monitoring-and-multi-instance.md).

### Quota rules

Exceeding a quota returns HTTP 403 with the corresponding `reason`:

| Quota | Enforced at | reason |
| --- | --- | --- |
| Users | Creating users, importing users and third-party auto-creation; lock the tenant row with `SELECT ... FOR UPDATE` and count in the same transaction so concurrent creation cannot exceed | `TENANT_QUOTA_USERS`, with "user count reached the package limit (N)" |
| Roles | Creating roles, with the same row-lock pattern | `TENANT_QUOTA_ROLES`, with "role count reached the package limit (N)" |
| Storage | tus session creation atomically pre-allocates by declared length, checking actual usage plus in-flight reservations; completion / cancellation release them, and expired reservations are cleaned by lease (`modules/file/usage.go`) | `TENANT_QUOTA_STORAGE` |
| AI switch | Tenants can disable AI (`plg_tenant.ai_enabled`); the AI gateway checks on `/ai/*` | `TENANT_AI_DISABLED` |
| AI daily calls | Package `ai_daily_quota`: 0 = unlimited; tenant override: empty = package, 0 = unlimited; `filter`, `translate` and `write` share one count | `TENANT_QUOTA_AI` |

Gated storage uploads require the cache to implement `cache.Lease` and are rejected otherwise. Multi-instance requires shared cache; real Redis concurrency is not yet accepted.

Platform super admins and the default tenant are exempt from the AI switch and AI daily-call limit.

Packages can also limit menu scope: `MenuUnrestricted=true` means no menu limit; otherwise a user's effective permissions are intersected with the permissions of the selected package menus and their descendants (directories / menus / buttons). Selecting a directory recursively inherits every child menu and button; selecting no menu keeps only platform-level permissions and never grants everything. Platform-level operations that skip tenant isolation, meaning the super-admin side, bypass quotas.

### Tenant deletion protection

Before deletion, one transaction checks tenant business tables registered by enabled modules / plugins through `nexadmin/core/tenant.Provider`.

- Remaining functional data or soft-deleted rows block deletion.
- A configured isolated tenant database also blocks deletion.
- The registry neither scans schemas at runtime nor cascades data.
- Append-only audit / usage / history tables follow platform retention.

After approval, the tenant security version advances and sessions / connections close before the tenant row is deleted. This prevents a missing row from making old tokens look "unmanaged" and allowing them through. See "Tenant data and deletion protection" in the [Plugin development guide](plugin-dev.md) for module integration.

### Tenant self-service, branding and provisioning

- **My tenant**: `GET/PUT /plugins/tenant/tenant-self` acts only on the caller's tenant and cannot read or modify another tenant. It shows the plan, expiry, effective quotas, usage and a 30-day trend. Tenant administrators can maintain company name, contact, phone, email and logo; tenant name / domain / plan / quotas / expiry stay platform-managed.
- **No tenant membership**: platform super admins and the default tenant have no tenant record, so the endpoint returns 404 and the UI shows "This account does not belong to a tenant". HTTP 403, 500 and network failures show a retryable load error instead, never masquerading as non-membership or displaying stale cached status.
- **Branding**: when `GET /settings/public` resolves a tenant by domain or request header, `plg_tenant.name` / `plg_tenant.logo_url` override the site name and logo for that domain on the sign-in page and sidebar. Empty values fall back to platform settings.
- **Provisioning**: creating a tenant with "create administrator" seeds a root department ("Headquarters"), a default post and a "Staff" role in the same transaction. The role covers dashboard / profile / about, uses self-only data scope and is not built-in, so a new tenant starts with an org skeleton.
- **Usage snapshots**: `plg_tenant_usage_daily` is unique on `(tenant_id, day)`. Each visit to My tenant upserts that day's row. The trend shows at most 30 days, and the first day has one point.
- **Per-tenant rate limiting**: `ratelimit.tenant_api` defaults to `limit: 0` (off). When enabled, it counts every `/api/v1` request per tenant so one tenant's traffic spike cannot starve others. Requests without a resolved tenant are not counted.

## Enable demo mode

### Enable and verify

1. **Entry**: set `demo.enabled: true` in configuration; it is off by default. See §9 of the [Configuration reference](config.md) for all keys.
2. **Action**: optionally set `demo.allow`, `demo.account` and `demo.password`, then restart or apply them through the deployment process.
3. **Done when**: ordinary writes return 403, the sign-in page and top bar show "Demo mode", and allow-listed sign-in flows work.

### Allow-list rules

- Every non-read request to `/api/v1`, meaning anything but GET / HEAD / OPTIONS, returns 403 with "Demo mode: modifying data is disabled".
- The built-in allow-list covers sign in, refresh token, sign out and the WebSocket entry ticket.
- Other write endpoints must be added through `demo.allow` or a plugin's `Deps.DemoAllow`; a trailing `*` is a prefix.
- Self-service endpoints such as password change are deliberately **not** allowed, so the public demo account's password cannot be changed.
- Public pages at the site root, including the website contact form, do not pass through this gate.

The frontend reads `demo` from `GET /system/status` to show the badge. When `demo.account` / `demo.password` are set, credentials are served only by that endpoint and only in demo mode; the sign-in page can fill them with one click.

Deployment steps, including the demo account and scheduled reset, are in [Upgrades & Public Demo Sites](upgrades-and-public-demo-sites.md).
