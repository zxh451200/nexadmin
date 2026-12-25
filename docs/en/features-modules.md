---
title: Built-in module list
summary: Find admin modules by task, check entries and restrictions, and look up settings and development boundaries.
---

# Built-in module list

After reading this guide, you can find the module and menu entry for a task, see who may use it and which operations are restricted, and look up system settings quickly.

> For “which page manages what,” read the [Admin tour](overview.md). For the APIs behind a permission code, read [Permission codes and endpoints](features-permissions.md).

## Find a module by task

Admin paths are relative to `/admin`; for example, `/system/user` opens at `/admin/system/user`. Rows follow admin-menu order.

| Module | Entry | Purpose and restrictions |
| --- | --- | --- |
| `dashboard` | Dashboard `/dashboard` | View statistics and trends; each signed-in user can adjust their own layout |
| `user` | System → Users | Manage accounts, import/export and reset passwords; also the login provider, and **must not be disabled** |
| `role` | System → Roles | Assign menus, button permissions and data scopes |
| `menu` | System → Menus | Three-level menu tree; platform-level configuration |
| `dept` | System → Departments | Org tree and posts; cross-level dragging |
| `post` | Departments → Posts | Create, edit, delete and export posts |
| `dict` | System → Dictionaries | Central dropdown options; platform-level configuration |
| `config` | Settings → Advanced → Parameters | Maintain parameter key-value pairs and upload limits; platform-level configuration |
| `language` | Settings → Advanced → Languages | Save the whole language list; platform-level configuration |
| `recycle` | System → Recycle bin | Restore or permanently delete soft-deleted records |
| `plugin` | Development & security → Plugins | Install, license and toggle; some operations need a restart |
| `backup` | System → Backups | Manual / scheduled backup and download; super admin only |
| `openapi` | Development & security → Open platform | Apps, credential quotas, webhooks, deliveries, call audits and API docs |
| `sso` | Settings → Security & sign-in → SSO | This site acts as an OIDC (sign-in protocol) Provider for downstream apps; App portal is also at `/portal` |
| `notice` | System → Announcements | Rich-text notices, scheduled publishing and read statistics |
| `notifytemplate` | System → Notify Templates | Per-tenant SMS / email / WeChat templates with enable/disable and variable descriptions |
| `message` | Top-bar bell → Message center `/message` | Personal messages, unread counts and real-time push |
| `file` | System → Files | Folders, resumable uploads and public / signed downloads |
| `exportcenter` | Import & export → Export center `/jobs` | Download, cancel and retry asynchronous exports |
| `log` | Monitoring → Operation logs / Sign-in logs | Query, prune and export |
| `sendlog` | Monitoring → Delivery logs | SMS / email / bot delivery results and failure reasons |
| `online` | Monitoring → Online users | View active sessions and force sign-out |
| `server-monitor` | Monitoring → Server monitor | CPU / memory / disk / Go runtime and frontend errors |
| `client-error` | Server monitor → Frontend errors | JS error reporting; anonymous access with IP rate limits |
| `cache-monitor` | Monitoring → Cache monitor | Redis / Valkey memory, hit rate and key count |
| `api-monitor` | Monitoring → API monitor | QPS, latency and error rate over the last 30 seconds |
| `tenant` | Tenants → Tenants / Packages | Platform super admins maintain tenants and packages; tenant admins use My tenant |
| `profile` | Profile `/profile` | Manage your own details, password, bindings, devices and access tokens |
| `about` | About `/about` | Version, build time and dependency licences |
| `region` | No menu | Province/city/district data and synchronization |
| `ai` | No menu | AI status, natural-language filtering, translation and writing |

## Look up system settings

1. Open Settings and find the section by group.
2. Enter configuration and run a connectivity test where the section supports probing.
3. Save, then verify through a real page or API.

**Done when:** settings save and related features use the new values; read-only sections such as cache are not changed accidentally.

| Group | Section | Served by |
| --- | --- | --- |
| Site | Site information `site` | Settings endpoints in `config` |
| Security & sign-in | Sign-in security `security`, Sign-in methods `auth`, LDAP `ldap`, SSO `sso` | settings for the first two; `/plugins/ldap/*` for LDAP; `/sso/*` for SSO |
| Storage & integrations | File storage `storage`, AI model `ai`, SMS `sms`, Notifications `notify`, Maps `maps` | settings for the first four; `/plugins/maps/*` for maps |
| Advanced | Languages `language`, Parameters `params` | `/languages` for languages; `/configs` for parameters |
| Runtime | Cache `cache` (read-only) | Shown by the settings API only; driver and address come from `cache.*` in `config.yaml` at startup |

> **Warning:**
> **13 sections do not mean 13 `/settings/:section` or `?tab=` values.** That endpoint accepts only eight: `site`, `security`, `cache`, `storage`, `ai`, `sms`, `auth` and `notify`, with `cache` read-only. Languages, parameters, LDAP, SSO and maps have separate read/write APIs. Tests are available only for sections with supported probes.

View live cache state under Monitoring → Cache monitor.

## Check platform and tenant permissions

1. First check whether the module is enabled, then whether your role has its permissions.
2. For shared platform settings, also check whether you are a platform caller; a permission point does not grant the right to overwrite a shared row.
3. If a save is rejected, use the 403 and `error.platform_only` message to contact a platform administrator rather than repeatedly changing roles.
4. Backups, tenants and packages have stronger super-admin restrictions and cannot be operated with ordinary module permissions.

**Done when:** allowed operations succeed and tenant administrators cannot change shared rows or super-admin-only features without authorization.

Some configuration is one row shared by every tenant, with no `tenant_id` (tenant ownership column). “May use the module” and “may change this row” are therefore different questions. A platform caller is a super admin or a request resolved to the default tenant. In a single-tenant deployment everyone is in the default tenant; the distinction matters mainly with multiple tenants.

Even with `ticket:edit`, `dict:update`, `menu:update` or `settings:update`, a tenant admin's save of shared configuration returns 403. The UI uses `<PlatformNotice />` to disable write buttons and show an explanation instead of hiding the entry.

> **Warning:**
> A table without `tenant_id` must register what protects it: whole-group closure, a write-route gate, a stronger guard, no HTTP write path, or parent-row ownership. Before enabling tenant self-service, add the tenant column and reshape unique keys, then remove the protection registration.

## Use or maintain modules

### System

- `user`: supports batch account maintenance, enable/disable, password reset, unlock, role / department / post assignment and xlsx import/export. It handles sign-in and super-admin creation in Setup, so **do not disable it or sign-in will be unavailable**.
- `dept`: reads return the full org tree by default for department dropdowns. The management page clips it by data scope; a non-super-admin whose scope is not All sees in-scope nodes and ancestors up to the root, while out-of-scope details return 403.
- `dict`: factory types cannot be deleted or re-coded, and factory items cannot be deleted or re-valued; violations return 409 `dict.builtin`. Names, labels, sort, style and status remain editable.
- `notice`: supports drafts, publishing, revocation, scheduled publication and expiry, pinning, important-announcement login popups and read statistics; deletion goes to the recycle bin. A non-super-admin whose scope is not All cannot select Everyone or platform announcements; specified departments / users must be in scope, while specified roles are unrestricted.
- `notifytemplate`: maintains SMS / email / WeChat notification templates per tenant; template codes are unique within a tenant and soft-deleted rows do not reserve the code; supports enable/disable and variable descriptions.
- `recycle`: covers soft-deleted users, announcements, roles, dictionary types and data, posts and CRM customers, filterable by name, type and deletion date. Restores keep related rows; only permanent deletion cascades.
- `recycle`: restore and permanent deletion are operation-logged. Batch operations roll back as a whole on unexpected errors and return per-item results. Automatic cleanup is off by default.
- `file`: supports folders, resumable uploads, previews, public / signed links, move, rename and deletion; both local and S3 storage are limited by the tenant's storage quota.
- `backup`: immediate and scheduled backup, retention, download and deletion; also requires super admin.
- `tenant`: platform super admins maintain tenants, packages, expiry, suspension and deletion guards. State changes, renewal and deletion revoke credentials and connections according to the lifecycle; old tokens never revive after restoration. See [Open platform and access](features-access.md) for the full contract.

### Monitoring

- `log`: operation and sign-in logs support query, deletion, pruning and export. Exports go to the export center with a column whitelist excluding request params, responses and stack traces. `log.export_max_rows` is a per-job cap; exceeding it fails the whole job.
- `sendlog`: records channel, scene, recipient, title or template name, status, failure reason and duration. Recipients are masked; codes, bodies and keys are never stored. Asynchronous logging failures do not affect sending, and in-app messages are not recorded.
- Server, cache and API monitoring sample every 30 seconds and keep data for 7 days. With the memory cache driver, cache monitoring shows only process memory and uptime; key count and hit rate are 0.
- API monitoring is in-process and resets on restart.
- `online`: shows users and forces sign-out using cache session indexes, with no database table. Unified disable/password-change revocation also advances security versions and closes WebSockets without relying on a complete online list.
- Data scope applies to users, departments, announcements, operation logs and sign-in logs; only the department management page clips department reads.

### Development, security and menu-less features

- `plugin`: shows version and licence status and enables/disables plugins. Disabling immediately closes plugin routes and menus; plugins with workers (background task processes) need a restart after re-enabling. See the [plugin development guide](plugin-dev.md).
- `openapi`: manages open apps, event catalogs, webhooks and deliveries, call audits and online docs; personal access tokens live in Profile.
- `sso`: this site acts as an OIDC Provider for downstream app registration, secret reset and signing-key rotation; `/portal` lists apps the user can enter.
- `region`: a login allows province/city/district reads; sync status needs `region:sync`, and five write endpoints also need a platform caller. Changes affect data used by every tenant's address picker.
- `ai`: entries are hidden until a model is configured; tenants can disable AI or set a daily call cap. Natural-language filtering, translation and writing polish appear in related business forms.
- `identity`: viewing, editing/toggling, testing, directory sync and username-based account binding require five permission levels. Admin APIs return 401 anonymously and 403 without permission.
- `identity`: LDAP / AD directory sync is manual only and needs sync permission, a valid licence, an enabled LDAP source and `directorySync.enabled`. Accounts missing from the directory are not deactivated by default.
- `assistant`: personal named sessions require `assistant:use` and are capped at 30 per tenant per user.
- `about`: shows version, build time, database engine, Go version and open-source licences for backend dependencies.

## Install, license or toggle plugins

1. Open Development & security → Plugins to review installed plugins or install from the marketplace.
2. Free plugins need no `.lic`; a platform super admin imports a pro licence.
3. Restart when prompted, then check menus and actual APIs.
4. Use the plugin switch for temporary disabling; assess impact before removing source or purging data.

**Done when:** an enabled plugin's features work, and a disabled plugin's routes and menus close.

Base services and optional general-purpose plugins are free; business enhancements are paid. The initial free plan covers `cron`, `codegen`, `imports`, `totp`, `ldap`, `maps`, `crm` and `realname`; others are planned as pro. Formal purchase terms have not been published, so the catalogue is not a price or licence commitment.

> **Warning:**
> A free plan does not convert existing pro packages. The master repo compiles and mounts `totp` and `ldap`; a manifest or source tree for another free plugin does not prove it is compiled and mounted.
>
> Release packs contain no plugins, and `nexadmin new` includes only `totp` by default (disable it with `--without-totp`); install the rest on demand or name them with `--plugins <id>,<id>` at derivation time.

`plugin list` reads disk only and shows `-` in the free licence column; use `GET /plugins`, startup logs and actual APIs for runtime state. The LDAP settings page accepts one or more PEM CA certificates for internal self-signed LDAPS / StartTLS; leaving them empty trusts system roots only.

## Reference: implementation and boundaries

### Module names, paths and permissions

- `disabled_modules` contains module names, which are each module's `Name()`; the list is replaced wholesale and must be complete.
- Abbreviated permission codes inherit the module prefix: `create` on user means `user:create`.
- See [Permission codes and endpoints](features-permissions.md) for exact routes and permissions.
- `core.IsPlatformCaller` (`core/router.go:51`) identifies a platform caller from the single source `tenant.IsPlatformCallerID`, sent to the frontend per session as `auth.User.Platform`.
- Beyond the permission point, `core.RequirePlatform()` (`core/router.go:63`) adds a platform gate to 55 write routes; both must pass.

### Platform write routes

| Write routes | Count | Code |
| --- | --- | --- |
| Ticket shared config: canned replies / SLA and named policies / groups and members / automation rules / custom fields / plugin settings | 17 | `plugins/ticket/handler.go` |
| Code generator: install and save config | 4 | `plugins/codegen/plugin.go` |
| Parameters and settings sections | 8 | `modules/system/config/module.go` |
| Dictionary types and items, including two sort routes | 10 | `modules/system/dict/module.go` |
| Menus, including drag sort and move | 6 | `modules/system/menu/module.go` |
| Whole-list language save | 1 | `modules/system/language/module.go` |
| Region `preview` / `import` / `sync` / `reset` / `rollback` | 5 | `modules/region/module.go` |
| LDAP / Maps / Media credential pages | 4 | — |

- Backups use `superOnly()`, and tenants / packages use group-level `RequireSuper`; they are not among the 55 routes.
- Enabling shared configuration for tenant self-service requires tenant-scoping through three-engine migrations adding `tenant_id` and reshaping unique keys. This is a design decision, not a backlog item.
- [Permission codes and endpoints](features-permissions.md) marks each route that “also requires platform level.”
- LDAP, SSO and map menu rows remain but are hidden. Do not delete them or change their parent; permission codes remain assignable.
- Legacy `/ldap/config`, `/system/sso-apps` and `/system/map` URLs redirect to their sections.

### Data and API implementation

- The `dept` tree uses `parent_id` and a materialized path. A cross-level drag through `PUT /depts/:id/move` rewrites the subtree path in one transaction. The clipping scene is `scene=manage`, and retained ancestors are marked `readonly:true`.
- Dictionary types and items each have a `/sort` endpoint; dropdowns and tags read `GET /dicts/:code/items` with a login.
- `recycle.retention_days` controls automatic recycle-bin cleanup and is disabled by default.
- File uploads use tus resumable uploads with local or S3 storage.
- Exports above `log.export_max_rows` fail and ask for narrower filters rather than returning partial output.
- Delivery scenes include captcha, notice, phone bind, account notice, security alert and test; masking examples are `138****1234` and `a***@x.com`.
- The three monitors share `sys_monitor_snapshot`.
- The message center uses SSE real-time push and keeps personal unread counts.
- Region data ships embedded in `core/region`; synced snapshots live in `sys_region_snapshot`, which has no `tenant_id`.
- AI endpoints include `GET /ai/status`, `POST /ai/filter`, `/ai/translate` and `/ai/write`. Writing handles caller-submitted text and is entered from the announcement form.
- `assistant`'s `plg_assistant_conversation` belongs to platform-database migrations, not tenant business tables.

### Directory sync and menu-less modules

- The five `identity` permissions are `identity:list`, `identity:edit`, `identity:test`, `identity:sync` and `identity:match`.
- The public CAS entry `/plugins/identity/cas/*` has an in-process IP fallback limit of 600 per minute.
- Manual sync uses `POST /plugins/identity/sources/:id/sync` to submit a job and `GET` on the same path for status.
- Enumeration follows RFC 2696 `SearchPaged`, with 100 per page and 5,000 per run; it fails above 100 entries if the server ignores paging controls.
- `deactivateMissing` is off by default. “Bound accounts absent from this run” are deactivated only after complete enumeration and full write success.
- Super admins and built-in-role accounts are not deactivated, and reappearing accounts are not restored automatically.
- A partial failure can leave some accounts written; **real-directory acceptance is still pending**.

### Operators, placeholders and guards

- Factory menus include a Help Docs external link to `https://example.com/docs` with `docs:view`; it is disabled by default and is a placeholder.
- `internal/modules/example` is a sample business module named `example`, exposing `GET /example/hello` and `/example/ping`; it is not part of the framework.
- `core/auth`'s `ContextWithUser` / `UserFromContext` are for attribution only, not Claims, and pass no permission checks.
- `core/job` puts the submitter and `job:<type>` into context.
- The `audit` plugin resolves operators in this order: `WithOperator` → `ClaimsFromContext` → `UserFromContext` → system.
- A table without `tenant_id` must be protected by whole-group closure, a write-route ledger, a stronger gate, no HTTP write path or parent-row ownership. Add the tenant column before removing the protection registration.
