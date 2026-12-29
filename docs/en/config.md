---
title: Configuration Reference
summary: Task-based setup, loading precedence, the complete key reference, Settings mappings, and startup validation.
---

# NexAdmin Configuration Reference

Read this page to change configuration by task, resolve Settings-versus-YAML precedence, and complete startup validation and real-environment checks.

## Task index: what to change and how to verify

| Task | Change | Verify |
| --- | --- | --- |
| Deploy production | `app.env: production`, `cache.driver: redis`, `cache.addr`, a unique `database.node_id` per instance, and `app.timezone` | Restart; confirm JSON logs, Redis connectivity, and instance state. Resolve pending migrations before disabling auto-migration |
| Configure sign-in | `auth.methods`, `auth.providers`, `auth.jwt_secret`, and SMS or passkey keys | Test each enabled method with a real account, including callbacks and permissions |
| Use a reverse proxy | `server.trusted_proxies`, `server.cors_origins`, and HTTPS keys | Test inside and outside the proxy; check client IP, rate limits, CORS, and cookies |
| Change file storage | `storage.driver` and `storage.s3.*` in YAML only | Upload and download a private file and inspect the object; saving `storage` in Settings must return 400 |
| Enable scheduled backups | `backup.dir`, `backup.keep_days`, `backup.keep_count`, `backup.schedule` | Check the schedule on the backup page and rehearse an isolated restore using the [Backup guide](backup-restore-and-reinit.md) |
| Back up encryption keys | `data/secret.key` or `NEXADMIN_SECRET_KEY`; one value across instances | After restore, decrypt provider credentials and SMTP passwords; do not leave the only key on the runtime host |
| Enable or disable plugins | `disabled_plugins`; the runtime switch writes a node-local overlay | Check page state, routes, and menus; switch each node or distribute one configuration |
| Maintain languages | `languages` before initialization; Settings after initialization | Check `sys_language` and page language; restart after language-set or prefix changes |
| Protect a demo site | `demo.enabled`, `demo.account`, `demo.password`, `demo.allow` | Write APIs return 403 while allowed APIs work; follow [Upgrades & Public Demo Sites](upgrades-and-public-demo-sites.md) |

## Change configuration safely

1. Prerequisites: back up `config/config.yaml`, keys, and the database; confirm the service working directory and deployment layout.
2. Action: write only changed keys to `config/config.yaml`. **Never modify `config/default.yaml`**; it belongs to the framework area and is overwritten during upgrades.
3. Action: pass secrets through environment variables. They have the highest priority and override YAML; do not keep conflicting values in both places.
4. Done: restart, pass the "Validation appendix," and run the real feature check listed in the task index.

## Configuration loading and precedence

Read order is `config/default.yaml` → `config/config.yaml` (ignored if absent) → environment variables; later layers win. `config/default.yaml` must not be edited.

- Merge style: maps merge key by key; lists are replaced wholesale. `disabled_modules`, `languages`, `auth.methods`, `server.cors_origins`, and `server.trusted_proxies` must be written in full.
- Path base: config, `data/`, `logs/`, `config/locales/`, and `migrations/` are relative to the process working directory. Start from the project root or an equivalent layout; `data/` and `config/locales/` are fixed directory names with no keys.
- Environment variables: prefix `NEXADMIN_`, upper-case the key, and replace `.` with `_`. For example, `server.port` → `NEXADMIN_SERVER_PORT`, `database.password` → `NEXADMIN_DATABASE_PASSWORD`, `ratelimit.login.limit` → `NEXADMIN_RATELIMIT_LOGIN_LIMIT`, and `ratelimit.pat_create.window` → `NEXADMIN_RATELIMIT_PAT_CREATE_WINDOW`.
- Types: integers, booleans, durations (`45m`, `2h`), and comma-separated lists such as `NEXADMIN_DISABLED_MODULES=post,notice`, `NEXADMIN_SERVER_CORS_ORIGINS=https://a.com,https://b.com`, and `NEXADMIN_AUTH_METHODS=password,phone`. Environment overrides for `languages` (an object list) and `auth.providers` (a map) are unverified; prefer YAML.
- `${ENV}` references: string fields of `auth.providers.*` expand `${NAME}`; an unset value becomes empty and the provider counts as unconfigured. `storage.s3.*` also expands them, but an unset value fails with `config: environment variable NAME is not set`. Other keys do not expand `${}`.

**Runtime plugin-disable overlay**: at startup, the manager reads `data/licenses/disabled.json` (`{"ids":["plugin-id"]}`); the Plugin Management switch also writes it. Effective disabled IDs are its union with `disabled_plugins`, after trimming and lowercasing both.

- **Configuration takes precedence**: a configuration-disabled plugin cannot be enabled by the runtime switch; remove it from configuration and restart.
- Overlay-only changes apply immediately and persist across restarts. A missing file means empty; unreadable or malformed content only logs a warning and does not block startup.
- The file is node-local and does not synchronize across nodes; back it up separately.

## app / server / database / cache

| Key | Type | Default | Purpose | When to change |
| --- | --- | --- | --- | --- |
| `app.env` | string | `dev` | `dev` or `production`. production: Gin release mode, JSON logs to stdout and `logs/nexadmin.log`, CORS whitelist-only, `reinit` / `restore` additionally require typing the database name; dev: console logs, CORS allows any origin | Must be `production` in real environments |
| `app.name` | string | `NexAdmin` | The `SiteName` in email-binding verification emails. The login page, top bar, PWA manifest, and notifications still use `siteName` from Settings → Site (`sys_setting`); changing `app.name` only changes that email's site name, not page display | When the email site name should differ from the displayed name |
| `app.timezone` | string | `UTC` | IANA timezone name. Dashboard statistics, logs, backup schedule (`backup.schedule`) and the AI prompt's "today" read it; the wizard validates and writes the chosen timezone | Match the business timezone |
| `app.auto_migrate` | bool | `true` | Controls platform-database auto-migration at startup for initialized services; tenant databases additionally require `database.isolation.auto_migrate=true`. With auto-migration off, pending migrations are still checked and any pending item refuses startup until `nexadmin-server migrate` runs | Set `false` to separate upgrades from startup in production |
| `server.port` | int | `8080` | HTTP listen port (listens `:port`, all interfaces) | Port conflicts or container mapping |
| `server.cors_origins` | list | `[]` | CORS origin whitelist, exact match, no `*`; empty means same-origin only. dev ignores the whitelist and allows any origin | When frontend and backend deploy on different origins |
| `server.trusted_proxies` | list | `[]` | Trusted reverse-proxy IPs / CIDRs (env `NEXADMIN_SERVER_TRUSTED_PROXIES=127.0.0.1,10.0.0.0/8`).<br>Empty = trust no proxy; the real client IP is only the TCP peer and forged `X-Forwarded-For` / `X-Real-IP` are ineffective; non-empty = these headers are trusted only when the peer is in the list, taking the rightmost address not in the list.<br>Used by: rate limiting, login / operation log IPs, online sessions, open-app IP whitelists; the wizard's local check, the `/metrics` loopback check and the local shutdown endpoint always use the peer address.<br>Every entry must be a valid IP or CIDR or startup fails with `config: server.trusted_proxies has invalid IP/CIDR ...` | **Required behind a reverse proxy (nginx / LB)**, otherwise all users share the proxy's rate-limit buckets; too wide lets anyone forge source IPs |
| `server.hsts_enabled` | bool | `true` | Emit `Strict-Transport-Security: max-age=31536000; includeSubDomains` on every response. Browsers ignore the header on plain-HTTP responses, so dev is unaffected; behind a TLS-terminating reverse proxy it tells browsers to use HTTPS site-wide afterwards | Set `false` when the gateway does not terminate TLS (plain HTTP externally) |
| `server.secure_cookies` | bool | `false` | Cookies issued by the server carry the `Secure` flag (current consumer: the website's anonymous analytics cookie `nex-vid`). `Secure` cookies are only accepted over HTTPS; on plain-HTTP deployments they would never be stored | Set `true` in production behind a TLS-terminating reverse proxy (HTTPS site-wide) |
| `database.type` | string | `mysql` | `mysql` / `mariadb` / `postgres` (the wizard's `postgresql` is written as `postgres`) | Match your database |
| `database.host` / `database.port` | string / int | `127.0.0.1` / `3306` | Database address | PostgreSQL usually 5432 |
| `database.user` / `database.password` | string | `root` / empty | Database credentials; the password never enters logs, and the wizard writes `config.yaml` with file mode 0600 | Pass passwords via env in production |
| `database.name` | string | `nexadmin` | Database name; the wizard can optionally auto-create it | Match your database |
| `database.node_id` | int | `0` | Snowflake ID node number 0–1023, which must be set explicitly; **`-1` automatic selection is not supported**. Multi-instance nodes must differ; with redis cache, startup uses a TTL lease to detect duplicates and refuses startup when another live instance holds it (no detection with `memory`), see [Monitoring & Multi-instance](monitoring-and-multi-instance.md) | Assign different node numbers manually for multi-instance deployments; keep `0` for a single instance |
| `cache.driver` | string | `memory` | `memory` (in-process, dev only) or `redis` (Valkey-compatible, required in production). <br>Token revocation, user / tenant security versions, captchas, rate-limit counters and online sessions all live in cache; security versions have no TTL. Login lockout is additionally persisted in `sys_login_lock` | `app.env=production` requires `redis` (memory refuses to start); <br>multi-instance deployments also require `redis`; atomic storage-quota reservation requires the cache to implement `cache.Lease` (both built-in drivers do; a custom implementation without it makes quota-gated uploads return 503) |
| `cache.addr` / `cache.password` | string | empty / empty | Redis address (e.g. `valkey:6379`) and password; `driver=redis` requires addr, and unreachable fails startup with `cache: redis/valkey at <addr> is unavailable` | When using redis |

### database.isolation (optional, off by default)

Fields are defined in `core/config/config.go`; pool and table boundaries are validated by `core/database/isolation.go`. The current default example contains comments only; the following documents the configuration shape — not present in existing deployment configs.

| Key (all under `database.isolation`) | Default / fallback | Purpose |
| --- | --- | --- |
| `enabled` | `false` | Enables tenant business-database routing configured on the server; existing data is never split or migrated automatically |
| `auto_migrate` | `false` | For initialized services, tenant migrations run only when both this and `app.auto_migrate` are `true`; otherwise they are checked and pending items refuse startup. The wizard / `init` explicitly run platform migrations, with tenant parts run or checked only per this switch; manual `migrate` is not restricted by either automatic switch |
| `max_pools` / `max_open` / `max_idle` / `lifetime` | `16` / `10` / `0` / `30m` | The first two and lifetime fall back to defaults when 0; configured tenant count must not exceed max_pools, and max_idle must not exceed max_open |
| `tables` | empty | Required list of tenant business tables; must not start with `sys_` nor overlap platform tables |
| `platform_tables` | empty | Platform tables beyond the built-in control-plane ones; must match actual model and SQL table names |
| `tenants` | empty | Required connection map; keys are canonical tenant IDs (no leading zeros), values contain `type`, `host`, `port`, `user`, `name`, `password_env`. With the free `tenant` plugin installed, at startup every pool must have a matching `plg_tenant` row; otherwise startup is refused (e.g. a tenant was deleted but its config entry remains) |

Configuration shape example (for future reference only — not a validated configuration):

```yaml
database:
  isolation:
    enabled: false
    auto_migrate: false
    max_pools: 16
    max_open: 10
    max_idle: 0
    lifetime: 30m
    tables: [biz_order]             # replace with real business tables; cannot enable with empty
    platform_tables: []            # add plg_assistant_conversation when enabling assistant, see below
    tenants:
      "123":
        type: mysql                # must match the platform database's normalized engine
        host: db-tenant.example.com
        port: 3306
        user: tenant_app
        name: tenant_123
        password_env: TENANT_123_DB_PASSWORD
```

`password_env` names an environment variable that must exist and be non-empty at runtime; connection info never comes from the tenant table. Platform and tenant connection targets must differ.

Built-in `sys_*` control-plane tables (auth, org, operations) stay in the platform database — carrying `tenant_id` does not mean moving into a separate database; only business tables in `tables` route to tenant databases. Unknown tables, native SQL / joins that cannot prove single-database boundaries, and cross-database operations are rejected; business and plugin migrations must declare platform / tenant targets explicitly.

Migration scope is in [Initialization & Migrations](initialization-and-migrations.md); backup/restore scope is in [Backup, Restore & Factory Reset](backup-restore-and-reinit.md). The scope of `migrate --tenant` is in the [Deployment Guide](deploy.md).

The `assistant` manifest declares `migration_target: platform`. With separate-database isolation enabled:

- Add `plg_assistant_conversation` to `platform_tables` — **not** to the tenant business `tables`.
- Keep that table name identical in the Go model, all three SQL engines and the PostgreSQL index.
- The primary key `id` is a `string`: `newID()` takes 16 bytes from `crypto/rand` and hex-encodes them into 32 lowercase characters; SQL type is `CHAR(32)`. `validConversationID` checks length and the `0–9` / `a–f` charset — not `pkg/idgen` or snowflake IDs.
- Every conversation query carries explicit `tenant_id` and `user_id`; transient run/lease IDs are random too.
- The 001 migration was edited directly during development (framework 0.1.0 is unreleased); databases that already ran the old 001 must drop and recreate the table.

This pass only reviewed code and corrected documentation — no tests or real SQL were run, and adding the config does not create the table.

`workflow` also declares `migration_target: platform`. With separate-database isolation enabled, add `plg_workflow_def`, `plg_workflow_def_version`, `plg_workflow_inst`, `plg_workflow_task` and `plg_workflow_action` to `platform_tables`, not the tenant business `tables`. Definitions, approvals and engine state must stay transactionally aligned with control-plane data; these five tables are not currently supported across tenant databases.

The free optional `tenant` plugin provides multi-tenant management, quotas and domain resolution; without it the framework runs single-tenant as default tenant `1`. With separate-database isolation enabled, add `plg_tenant`, `plg_tenant_pkg` and `plg_tenant_usage_daily` to `platform_tables`, not the tenant business `tables`.

Likewise, the optional operations and integration plugins `sso`, `monitor`, `sendlog` and `backup` are platform-level: add `plg_sso_*`, `plg_monitor_*`, `plg_sendlog` and `plg_backup*` to `platform_tables` rather than the tenant business `tables`.

### MCP cache dependency

MCP session metadata and four concurrency slots per session live in the configured cache, which must implement atomic `cache.Locker`; multi-instance requires shared Redis / Valkey — `memory` is process-local.

Initialization returns `Mcp-Session-Id`. Sessions have a fixed validity no longer than 15 minutes and the init credential's expiry; activity and credential refresh never extend it. Sessions bind to the user, tenant and specific credentials and cannot replace login.

Each instance tracks at most 1024 sessions and 64 concurrent requests — these are code constants, not YAML keys. Per-request cap 30 seconds, also bounded by credential and session expiry.

Cache failures reject session requests; re-initialize after credential changes. Protocol and write-confirmation boundaries are in the Features & Permissions document.

## languages / auth / sms

| Key | Type | Default | Purpose | When to change |
| --- | --- | --- | --- | --- |
| `languages` | list | `zh-CN` (default), `en-US` | Seeds only an empty `sys_language`; entries may contain `code, name, dir, default, short, htmlLang, ogLocale, prefix, dateFormat`. <br>Once populated, `sys_language` governs switching, negotiation and the website; YAML does not overwrite it | Platform super admins maintain initialized systems through System Settings → Advanced → Languages. <br>Language-set or prefix changes require restart; source dictionaries and Markdown require rebuilding |
| `auth.methods` | list | `[password]` | Login methods: `password`, `phone`. `phone` additionally requires `sms.provider`, otherwise hidden. Once Settings → Sign-in methods has been saved, that section wins (effective immediately); this key is used only before the section is saved | Enabling phone login |
| `auth.passkey_enabled` | bool | `false` | Fallback switch for passkeys (WebAuthn). Once Settings → Sign-in methods is saved, that page wins; this key is used only when an older saved section lacks the field. Requires HTTPS on a domain or localhost. When disabled, on an invalid origin, or in an unsupported browser, the login button and Profile → Passkeys tab are hidden and WebAuthn endpoints reject calls. Disabling does not delete existing credentials | Enabling passkey login |
| `auth.providers` | map | `{}` | Third-party login keyed by `wecom` / `dingtalk` / `feishu` / `google` / `github` / `oidc`; <br>missing `client_id` / `client_secret` / `redirect_uris` counts as unconfigured — hidden from the login page without errors. <br>`wecom` also needs `agent_id`; `oidc` needs `issuer`, or all of `auth_url`, `token_url`, `jwks_url`. See "auth.providers.<name> fields" below. **<br>Settings → Sign-in methods is the runtime source of truth**: toggles, credentials, redirect URIs and matching rules saved there take effect on the next request, and this key becomes the fallback/seed (used when the section was never saved, and for fields left empty there) | Enabling third-party login |
| `auth.proxy` | string | empty | HTTP(S) proxy for outbound requests (third-party login, SMS etc.); empty = direct. A non-empty proxy saved on the settings page wins | When the server cannot reach Google / GitHub |
| `auth.jwt_secret` | string | empty | JWT signing key, at least 32 characters. Empty auto-generates on first start and saves to `data/jwt.secret` (mode 0600) | Multi-instance must match everywhere (share the file or configure explicitly) |
| `auth.access_ttl` | duration | `30m` | Access token validity, must be positive | Per security requirements |
| `auth.refresh_ttl` | duration | `168h` | Fallback refresh-token idle window, must be positive. Factory Settings → Security policy is 120 idle minutes and a 12-hour maximum session, which takes precedence; idle `0` uses this value, and maximum `0` removes the absolute cap. The policy is read at sign-in and refresh | Changing the fallback when idle is 0, or changing session policy in Settings |
| `auth.single_session` | bool | `false` | When on, only the user's latest login tokens are accepted; refresh uses atomic compare-and-swap so old sessions cannot reclaim a new login. Tokens issued before enabling require re-login. Multi-instance must share Redis with identical config, the cache must implement `cache.Lease`, and cache failures reject | When requiring one session per account |
| `auth.allow_register` | bool | `false` | Self-registration switch: the login page gains a register entry, and the register page also offers "quick sign-up" (account creation via a provider; see Features §2.1).<br>Password registration (`POST /auth/register`) enforces a graphic captcha (same as login, IP-bound, one-time; not required when the captcha switch in Settings → Sign-in security is off) and IP rate limiting (10/hour); the username rule matches the wizard admin (letter start, 3-32 letters/digits/underscore).<br>Both paths register into the currently resolved tenant (the default tenant without domain binding), are bounded by its package user quota, and publish `user.created` on success | Public deployments with self-registration |
| `auth.register_roles` | list | `[]` | Default role codes for registered users (resolved in the current tenant, e.g. `[guest]`), shared by password registration and third-party quick sign-up; <br>if configured and any role is missing, registration fails entirely (no silent downgrading). <br>Empty = no roles; registered users can log in with an empty sidebar until an admin assigns roles | Default permissions for registrants |
| `sms.provider` | string | empty | SMS channel: empty (off), `log` (dev only), `webhook`, `aliyun`, `tencent` | Enabling phone login / phone binding |
| `sms.template` | string | `login` | Captcha template identifier: Aliyun takes the approved TemplateCode (variable `${code}`); webhook puts it verbatim into the request body's `template` field | When using Aliyun |
| `sms.webhook.url` / `sms.webhook.secret` | string | empty / empty | Webhook channel: POSTs JSON to your gateway with `X-Timestamp` / `X-Nonce` / `X-Signature: sha256=<hex>`, signature = HMAC-SHA256(secret, timestamp + "." + nonce + "." + body) | With `provider=webhook` |
| `sms.aliyun.access_key_id` / `access_key_secret` / `sign_name` / `endpoint` | string | empty | Aliyun SMS (Dysmsapi); empty `endpoint` defaults to `https://dysmsapi.aliyuncs.com`; use a RAM sub-account with SMS-only permissions | With `provider=aliyun` |

Tencent Cloud SMS: `sms.tencent.secret_id`, `secret_key`, `sdk_app_id`, `sign_name` are required credentials and support env references. `region` defaults to `ap-guangzhou`, `endpoint` to `https://sms.tencentcloudapi.com`.

Captchas use `sms.template`; notifications use `sms.tencent.notify_template` (empty skips notification SMS). `sms.tencent.param_order` pins variable order per template ID, e.g. `"123456": [code]`; unset sorts by parameter name — multi-parameter templates must verify order.

Actual sending requires Tencent-approved signatures, templates and SMS permissions.

### auth.providers.<name> fields

| Field | Description |
| --- | --- |
| `client_id` / `client_secret` | App credentials; WeCom client_id = CorpID, client_secret = app Secret; DingTalk AppKey / AppSecret; Feishu App ID / App Secret. Use `${ENV}` references — never plaintext in the repo |
| `redirect_uris` | Callback whitelist, exact match, equal to the frontend callback page `/admin/login/oauth/<provider>` full URL |
| `match_by` | Basis for first-login auto-matching: `phone` / `email` / `employee_no`, empty = no auto-match. `email` requires a verified email; `employee_no` maps to the local username; unmatched accounts are told to "bind an existing account" |
| `auto_create` | Auto-create the account (passwordless) when unmatched **on the login side**, default `false`; the role comes from `default_role`. The register page's "quick sign-up" ignores this switch — it is gated by the self-registration switch and takes roles from `auth.register_roles` |
| `default_role` | Role code granted on `auto_create`, `guest` when empty; built-in roles are never auto-granted |
| `allowed_email_domains` | Only these email domains may log in (requiring verified email), unrestricted by default |
| `agent_id` | WeCom only, required |
| `issuer` / `name` / `scopes` | `oidc` only (`google` may override `issuer`): issuer must serve `/.well-known/openid-configuration`; `name` is the login-page display name |
| `auth_url` / `token_url` / `userinfo_url` / `jwks_url` | Usually unneeded; manual endpoints for `oidc` without discovery |

Settings → Sign-in methods stores runtime overrides in `GET/PUT /settings/auth`, read on every request and effective immediately:

- Enabled providers override `enabled`; non-empty fields override the corresponding configuration keys. Empty fields and empty secrets continue to use this file's values.
- A disabled provider stays inactive even when configured here.
- Section-level account matching, automatic account creation and allowed email domains only fill provider keys absent from YAML.
- A non-empty outbound proxy overrides `auth.proxy`.
- Saving validates the merged result: if enabled providers still lack `client_id`, `client_secret` or `redirect_uris` (plus `agent_id` for WeCom, or `issuer` for OIDC), the save is rejected so a successful save never leaves the provider invisible on the login page.

### Notification channels (Settings)

System Settings → Storage & integrations → Notification channels stores email (SMTP) and group robot settings in the `notify` section of `sys_setting`. DingTalk, Feishu and WeCom robots are supported, with unique names and a maximum of 20 robots; Webhook URLs must use HTTPS.

Robots appear in a compact list, while adding and editing happen in a right-side drawer. Send test in the drawer uses the current unsaved draft. After adding a robot or applying edits, click Save at the bottom of the page to persist the change. Removals also take effect only after the page is saved.

## upload / storage / message / job / export / setup / ai / disabled_modules

| Key | Type | Default | Purpose | When to change |
| --- | --- | --- | --- | --- |
| `upload.max_size_image_mb` / `max_size_video_mb` / `max_size_file_mb` | int | `0` | Fallback upload size caps (MB).<br>Effective rule: the file module's limit = the "System Parameters" page "Upload Limits" (`sys_config`'s `upload.max_size_*_mb`) entries that are set; unset items (0 / empty) fall back to here, and only when both are 0 is it unlimited. Setting 0 on the page cannot relax a cap set here.<br>Timing: page saves take effect on this instance immediately, up to 5 seconds later on multi-instance (short cache).<br>Allowed file types are page-only (no config.yaml key); factory defaults are images / mp4 / webm / pdf / doc(x) / xls(x) / zip, clearing means no restriction.<br>Other readers of the same group: website images (`upload.max_size_image_mb`, also capped at 5MB), IM & ticket attachments (transport caps each at 50MB), import center & user import, region data source. The last four read the whole file into memory, so caps can **only be lowered** — raising them cannot lift the built-in limits (import 20MB, CSV 2MB / XLSX 5MB, region 16MB) | Deployment-level upload caps, or when the page isn't set yet |
| `storage.driver` | string | `local` | `local`: save to `data/uploads/files` (resumable temp files in `data/uploads/tmp`); `s3`: S3-compatible storage | When using object storage |
| `storage.s3.endpoint` | string | empty | e.g. `https://s3.amazonaws.com`, `http://minio:9000`, `https://oss-cn-hangzhou.aliyuncs.com` | Required with `driver=s3` |
| `storage.s3.bucket` / `access_key` / `secret_key` | string | empty | Bucket and credentials, required with `driver=s3`; supports `${ENV}` — never commit secrets | `driver=s3` |
| `storage.s3.region` | string | empty | Empty defaults to `us-east-1` | When the provider requires a region |
| `storage.s3.prefix` | string | empty | Optional key prefix, e.g. `nexadmin` | Sharing one bucket across systems |
| `storage.s3.path_style` | bool | `false` | `true`: `endpoint/bucket/key` (MinIO); `false`: `bucket.endpoint/key` (OSS / COS / AWS) | MinIO etc. |
| `storage.s3.insecure_skip_verify` | bool | `false` | Skip TLS verification — internal self-signed only | Internal self-signed |
| `storage.s3.presign_redirect` | bool | `false` | `false`: private files are proxied by the backend, hiding the bucket; `true`: 302 to a presigned URL | Offloading download traffic from the app server |
| `storage.s3.part_size_mb` | int | `8` | Part size, minimum 5 | Large-file tuning |
| `storage.s3.multipart_threshold_mb` | int | `16` | Above this size, multipart upload kicks in | Large-file tuning |
| `message.retention_days` | int | `90` | Read-message retention in days, cleaned daily; `<=0` disables cleanup | Adjusting retention |
| `recycle.retention_days` | int | `0` | Recycle-bin retention in days. Expired source rows and their related rows are purged daily; `<=0` disables automatic purging. Cleanup results go to the application log. Restart after changing this setting | Automatically purging recycled data |
| `job.workers` | int | `2` | Async task (export center etc.) worker concurrency; `<=0` uses the default | With many export jobs |
| `job.keep_days` | int | `7` | Task record and result file retention; files cleaned together at expiry | Adjusting retention |
| `job.max_per_user` | int | `3` | Per-user in-flight (queued + running) task cap | Anti-abuse tuning |
| `log.export_max_rows` | int | `50000` | Row cap for operation / login log export jobs (in-task cap; exceeding fails the whole task and suggests narrower filters); `<=0` uses 50000 | Large log volumes or tightening exports |
| `ticket.attachment_max_count` | int | `0` (= 20 files) | Ticket plugin (`plugins/ticket`): maximum attachments per ticket; `<=0` uses the factory default of 20 | Raise when attachment quota blocks valid tickets, or lower to deter abuse |
| `ticket.attachment_max_mb` | int | `0` (= 100MB) | Ticket plugin: total attachment bytes allowed per ticket, in MB; `<=0` uses the factory default of 100MB. This is separate from each file's `upload.*` cap under System Parameters → Upload Limits | Allow more/larger attachments on one ticket |
| `ticket.export_limit` | int | `0` (= 5000 rows) | Ticket plugin: `ticket.export` job row cap (in-task cap; exceeding fails the whole task and suggests narrower filters); `<=0` uses the factory default of 5000 | Raise for large exports, or lower to protect the database |
| `setup.allow_remote` | bool | `false` | Whether non-local machines may access the setup wizard. Local requires a TCP loopback peer without forwarding headers. <br>When allowed, the console-printed `X-Setup-Token` is required; the wizard page can input the token and attach it to all setup requests — the token lives only in component memory | Usually `false`; only for remote or proxied initialization |
| `ai.base_url` / `ai.api_key` / `ai.model` | string | empty | OpenAI-compatible endpoint, key and model name. These are fallbacks: once the settings page "AI" section is saved it wins; if neither is configured the AI entries hide | Enabling AI capabilities |
| `ai.embed_base_url` / `ai.embed_api_key` | string | empty / empty | Separate embedding endpoint and key. Empty endpoint inherits `ai.base_url`; empty key inherits `ai.api_key` only when the endpoint is inherited. A separate public endpoint needs its own key; local, private, or single-label container hosts may omit it, but private access still follows `ai.allow_private_base_url`. Matching Settings fields take precedence | When chat and embeddings use different providers |
| `ai.allow_private_base_url` | bool | `false` | Set `true` to allow `ai.base_url` and `ai.embed_base_url` on private or loopback addresses (Ollama, vLLM, internal gateways); link-local and cloud-metadata addresses are always refused | When using an internal AI service |
| `disabled_modules` | list | `[]` | Disable modules by `Name()` (routes not assembled, absent from API docs) without deleting code; menus are data — already-written menu rows remain, hide them in "Menu Management". Names in the Features & Permissions document | When a built-in module is unneeded |
| `disabled_plugins` | list | `[]` | Disable plugins by id (e.g. `[website]`): nothing mounts at all (routes, migrations, menu seeds all skipped), the admin page shows "disabled" and `plugin list` shows `disabled`. Effective disablement is unioned with the node-local `data/licenses/disabled.json` operator overlay; configuration wins and such a plugin cannot be enabled from the runtime switch. Free plugins have no license gate; pro plugins may also be disabled without revoking a license, but license import is unavailable while disabled — enable the plugin first. To remove data as well, stop the service, back up the database and run `nexadmin plugin remove --purge <id>` | Temporarily taking a plugin offline |

## backup

| Key | Type | Default | Purpose | When to change |
| --- | --- | --- | --- | --- |
| `backup.dir` | string | `./backup` | Backup directory (dir mode 0700, files 0600) — used by the backup page, `reinit`'s backup (`nexadmin-reinit-*.sql.gz`) and `restore`'s pre-restore backups; <br>requires local `mysqldump` (or `mariadb-dump`) / `pg_dump`. <br>The official Dockerfile overrides with `NEXADMIN_BACKUP_DIR=/app/data/backup` (env wins over config.yaml); the systemd example's `ReadWritePaths` includes the default `/opt/nexadmin/backup` | Wherever there is space and write permission |
| `backup.keep_days` | int | `30` | Retention days, 0 disables day-based cleanup | First start only as the initial value; the page governs afterwards |
| `backup.keep_count` | int | `10` | Retention count, 0 disables count-based cleanup | Same |
| `backup.schedule` | string | empty | Daily time `HH:MM` (per `app.timezone`), empty disables scheduled backups | Enabling scheduled backups (same, then the page governs) |

## ratelimit

Fixed-window rate limiting: the same key allows at most `limit` requests per `window`, exceeding returns HTTP 429 with `Retry-After`. `limit <= 0` disables that rule; `ratelimit.enabled=false` disables all.

Counters live in `cache`: `redis` shares across instances, `memory` is process-local. On cache errors, `login`, `refresh`, `captcha`, `sms_code`, `token`, and `setup` reject with 503; other rules pass through with throttled warnings (fail-open). Each rule's sub-keys are `limit` (int) and `window` (duration), e.g. `NEXADMIN_RATELIMIT_LOGIN_LIMIT`.

| Key | Default | Dimension & endpoints |
| --- | --- | --- |
| `ratelimit.enabled` | `true` | Master switch |
| `ratelimit.login` | 20 / `1m` | IP + route; `POST /auth/login`, third-party login callbacks and similar login endpoints |
| `ratelimit.refresh` | 30 / `1m` | IP + route; token-refresh endpoints |
| `ratelimit.password_change` | 10 / `1m` | IP + route; password-change endpoints |
| `ratelimit.captcha` | 30 / `1m` | IP + route; `GET /auth/captcha` |
| `ratelimit.sms_code` | 5 / `1m` | IP + route; `POST /auth/sms-code` |
| `ratelimit.token` | 10 / `1m` | SSO `/oauth/token` failures (per IP or IP + client), 429 on exceed |
| `ratelimit.setup` | 30 / `1m` | IP; setup wizard `/api/v1/setup/*` (in-process memory counting while uninitialized) |
| `ratelimit.upload` | 120 / `1m` | Logged-in users; file uploads (tus create & append) |
| `ratelimit.ai` | 30 / `1m` | Logged-in users; `/ai/*`. The AI gateway also defaults to 20/min per user internally |
| `ratelimit.pat_create` | 10 / `1h` | Logged-in users; creating personal access tokens |
| `ratelimit.openapi_sign` | 30 / `1m` | IP; open-platform token / app-signature validation failures |
| `ratelimit.client_error` | 30 / `1m` | IP; `POST /api/v1/plugins/monitor/client-errors` frontend error reports (legacy alias `/api/v1/client-errors`) |
| `ratelimit.dashboard_layout` | 30 / `1m` | Logged-in users; `/api/v1/dashboard/layout` reads & writes |
| `ratelimit.tenant_api` | 0 (off) / `1m` | Per-tenant aggregate cap for all admin `/api/v1` endpoints, isolating abnormal traffic from one tenant; `0` disables the rule |
| `ratelimit.mcp` | 120 / `1m` | Logged-in users; `POST`, `GET`, and `DELETE /api/v1/mcp` |
| `ratelimit.mcp_confirm` | 5 / `10m` | Logged-in user + confirmation ID; failed passwords for MCP write confirmation; exceeding invalidates the confirmation |

## metrics

| Key | Type | Default | Purpose | When to change |
| --- | --- | --- | --- | --- |
| `metrics.enabled` | bool | `true` | Mounts `/metrics` at the root (Prometheus text format, outside `/api/v1`, no login); `false` skips registration | Disable when metrics are unneeded |
| `metrics.token` | string | empty | Empty: loopback-only access, and any request with `X-Forwarded-For` / `X-Real-IP` is refused (403); non-empty: every source must send `Authorization: Bearer <token>` (constant-time compare, missing or wrong returns 401) | Required for remote Prometheus scraping or exposure via a reverse proxy |

## region (region data sync)

| Key | Type | Default | Purpose | When to change |
| --- | --- | --- | --- | --- |
| `region.source_url` | string | `https://raw.githubusercontent.com/mumuy/data_location/master/list.json` | Default source for syncing region data; pre-fills the field under Settings → Region data. HTTPS only, private/loopback addresses are rejected at dial time. Empty = built-in snapshot only | Point it at your own mirror when the default source is unreachable |
| `region.source_license` | string | `MIT` | License declared by that source; recorded with each synced snapshot for provenance | Change it when switching to another source |
| `region.auto_sync_hours` | int | `0` | Auto-sync interval (hours): <br>the service checks hourly and, if longer than this interval has elapsed since the last sync (or it never synced), starts a background sync from the default source (snapshot operator recorded as `auto`); <br>failures are logged and retried next round. Shares the concurrency gate with manual sync, which takes priority | Turn on to keep region data fresh (e.g. `168`); factory `0` = off, no outbound requests |

Hong Kong, Macao and Taiwan do not depend on the source: the default source only carries Hong Kong and Macao (Taiwan is absent from every public flat dataset), so any of them missing after a sync is topped up from `core/region/data/regions_sar.json`, while entries the source does provide win. Taiwan stops at the province level — its sub-divisions have no authoritative public source, and the framework does not invent them.

## secret (static encryption)

Business-sensitive fields are encrypted by `core/secret`. The master key comes from `NEXADMIN_SECRET_KEY` or `data/secret.key`. Switching AES to SM4 keeps old ciphertext readable; after SM4 ciphertext exists, do not switch directly back to AES.

| Key | Type | Default | Purpose | When to change |
| --- | --- | --- | --- | --- |
| `secret.algorithm` | string | `aes-gcm` | New ciphertext uses AES-256-GCM (`enc:v1:`) or SM4-GCM (`enc:v2:`). AES → SM4 keeps old v1 decryptable; switching back to AES after v2 exists makes v2 undecryptable. Empty also means `aes-gcm` | Set `sm4-gcm` when required; never switch back directly after production v2 ciphertext exists |

## demo (public demo mode)

Write protection for public demos: with `demo.enabled=true`, every non-read-only request under `/api/v1` (anything other than GET/HEAD/OPTIONS) returns 403 with "demo mode, data changes are not allowed". Exceptions are a built-in whitelist (login / refresh token / logout / WebSocket ticket) and endpoints registered via `demo.allow` or a plugin's `Deps.DemoAllow`.

Public pages at the root (including the contact form) do not pass through this gate and are unaffected. The login page and top bar show a "Demo mode" badge (from `GET /system/status`'s `demo` field).

For full demo-site deployment steps (demo account, scheduled reset) see [Upgrades & Public Demo Sites](upgrades-and-public-demo-sites.md).

| Key | Type | Default | Purpose | When to change |
| --- | --- | --- | --- | --- |
| `demo.enabled` | bool | `false` | Enable demo write protection. Only gates `/api/v1`; the setup wizard (pre-init stage) is unaffected | Public demo sites only |
| `demo.account` | string | empty | Demo account username; when `enabled` and non-empty it is returned by `GET /system/status`, shown on the login page and supports one-click fill | Public demo sites; attach only a minimal role such as guest |
| `demo.password` | string | empty | Demo account password. Demo credentials are public by nature, so plain text in config.yaml is allowed; returned only when `enabled` | Same as above; do not use the admin password |
| `demo.allow` | string[] | `[]` | Extra write endpoints to allow; each item is formatted `"POST /api/v1/xxx"` (full path, uppercase method, trailing `*` for prefix match, e.g. `"DELETE /api/v1/pay/*"`). Malformed entries are ignored without error | When the demo must open a plugin callback; plugins can also register via `Deps.DemoAllow` in code, no config needed |

## Keys read by code but absent from default.yaml

The following keys are read by their owning modules directly from `config/default.yaml`, `config/config.yaml` and environment variables (same `NEXADMIN_` rules), bypassing `core/config` validation:

| Key | Read by | Purpose |
| --- | --- | --- |
| `sso.issuer` | `sso` plugin (`plugins/sso`) | OIDC issuer. Default `<site>/api/v1/oauth`; configure explicitly in production. Env `NEXADMIN_SSO_ISSUER`. Its host also participates in plugin-license domain checks |
| `site.domain` / `site.domains` | `core/plugin` | Site domains, used only for plugin-license `domains` comparison. With none configured, the first request carrying a Host is used |
| `license.allow_dev_hosts` | `core/plugin` | When `true`, license domain checks treat `localhost`, `127.0.0.1`, `::1` and `*.localhost` as matches (local development) |
| `identity.allow_private_hosts` | `plugins/identity` | Default `false`: LDAP addresses and CAS `serverUrl` refuse loopback / private / link-local / CGNAT / cloud-metadata addresses <br>(literal check on save, all A/AAAA resolved before connect and actual IPs re-checked at connect). <br>Internal directory and CAS deployments are naturally on private networks — set explicitly to `true` to connect. Env `NEXADMIN_IDENTITY_ALLOW_PRIVATE_HOSTS`; hot-mounting grants but never withdraws it |
| `saml.allow_private_hosts` | `plugins/saml` | Default `false`: the IdP metadata URL of a SAML source is fetched by the server (form "fetch from URL" and "test"), and loopback / private / link-local / CGNAT / cloud-metadata addresses are refused <br>(all A/AAAA resolved before connect, actual IPs re-checked at connect, at most 2 redirects, 10s timeout, 1 MiB cap). <br>Enable explicitly when the internal IdP publishes metadata on a private address. Env `NEXADMIN_SAML_ALLOW_PRIVATE_HOSTS` |
| `saml.metadata_refresh_hours` | `plugins/saml` | Default `24`: the background worker re-fetches metadata from `idp_metadata_url` every N hours (one sweep at startup) and only replaces it when the Entity ID still matches the selected one and the metadata still carries an SSO endpoint and signing certificate; set `0` to disable. Env `NEXADMIN_SAML_METADATA_REFRESH_HOURS` |
| `saml.acs_rate_per_minute` | `plugins/saml` | Default `120`: per-IP requests per minute allowed on the ACS callback; excess requests get 429. Set `0` to disable. Env `NEXADMIN_SAML_ACS_RATE_PER_MINUTE` |
| `saml.clock_skew_seconds` | `plugins/saml` | Defaults to the library value `180`: clock skew tolerated when validating assertions and logout messages; raise it when the IdP clock drifts. Env `NEXADMIN_SAML_CLOCK_SKEW_SECONDS` |
| `saml.max_issue_delay_seconds` | `plugins/saml` | Defaults to the library value `90`: maximum assertion issue delay; anything older is rejected as expired. Env `NEXADMIN_SAML_MAX_ISSUE_DELAY_SECONDS` |

For enabled sources, the current and standby SAML SP certificates and IdP signing certificates are checked every 6 hours, starting 30 days before expiry. In-app alerts go to enabled users with `saml:edit` in the owning tenant and are deduplicated per certificate and day.

This is independent of `saml.metadata_refresh_hours`: setting it to `0` disables automatic metadata refresh only, not certificate alerts. Metadata summaries and self-tests show `validUntil` / `cacheDuration`: passing `cacheDuration` only prompts a refresh, while remote metadata past `validUntil` or containing an expired IdP signing certificate is rejected for refresh.

SP metadata advertises only the implemented HTTP-POST ACS, not an HTTP-Artifact endpoint. The certificate dialog shows subject, issuer, serial number, validity, algorithms, and copyable SHA-256 / SHA-1 fingerprints. The SHA-1 thumbprint is only for matching the value in the IdP console; it is not used for signing or security validation.

## Environment-variable-only items

| Variable | Purpose |
| --- | --- |
| `NEXADMIN_SECRET_KEY` | Static-encryption master key (32 bytes, hex or base64). Used with AES-256-GCM by default, or with `secret.algorithm: sm4-gcm`. Takes precedence over `data/secret.key`; unset, the first start generates `data/secret.key` (hex, mode 0600). Losing the master key makes encrypted values unrecoverable — back it up with the database |
| `NEXADMIN_MIGRATIONS_DIR` | Points to the `migrations/framework` directory; business migrations sit beside it in `business`. Unset, it searches the current directory and ancestors, then the executable's directory and ancestors for `migrations/framework` |
| `NEXADMIN_SHUTDOWN_TOKEN` | Internal: `start` uses it to pass the shutdown token to the background process, which clears it after reading. Do not set manually |

## Settings page vs configuration file

System Settings (`/admin/system/settings`) has 13 sections, served by three kinds of endpoint:

| Endpoint | Sections | Storage |
| --- | --- | --- |
| `/settings/:section` | site, security, auth, storage, ai, sms, notify, cache | `sys_setting`; cache is read-only from `config.yaml` |
| `/plugins/ldap/*` | ldap | plugin config |
| `/plugins/sso/*` | sso | plugin config |
| `/plugins/maps/*` | maps | plugin config |
| `/languages` | language | `sys_language` |
| `/configs` | params | `sys_config` |

All of them are platform-global and managed by the platform super admin. For permission boundaries and navigation groups see [Features & permissions](features.md). Resolution order and caveats:

- `ai`: the settings section wins; never saved, falls back to `ai.*`.
- Login security (consecutive failures, lock minutes): settings `security` section → system params `login.max_retry` / `login.lock_minutes` → default 5 failures / 15 minutes.
- `storage`: file storage follows `config/config.yaml`. Saving the settings page's `storage` section is rejected with 400 rather than reporting success without effect.
- Runtime relationships between the remaining sections (`cache`, `sms`, `auth`, `notify`, `site`) and YAML have not been verified item by item. For deployment decisions, trust YAML.

## Validation appendix

1. Prerequisites: save the configuration and ensure database, cache, and storage connections are available.
2. Action: restart and inspect the `core/config` `validate` result; then run the feature check from the task index.
3. Done: every constraint below passes, and no pending migration blocks startup.

| Key | Accepted values |
| --- | --- |
| `app.env` | `dev` / `production` |
| `server.port` | 1–65535 |
| `database.type` | `mysql` / `mariadb` / `postgres` |
| `database.node_id` | 0–1023 |
| `cache.driver` | `memory` / `redis`; redis needs `cache.addr`; `app.env=production` requires redis |
| `languages` | must not be empty |
| `auth.access_ttl` / `auth.refresh_ttl` | must be positive |
| `storage.driver` | `local` / `s3`; s3 needs endpoint, bucket, access_key, secret_key |
| `backup.schedule` | empty or `HH:MM` |
| `backup.keep_days` / `backup.keep_count` | must not be negative |
| `secret.algorithm` | empty, `aes-gcm`, or `sm4-gcm` |

A failed check reports e.g. `config: server.port 99999 out of range`.

### Reference sources and review scope

The key tables come from `config/default.yaml`, `core/config/config.go`, `core/config/providers.go`, and consumer code. A script expanded the initial table from default.yaml, and the descriptions were checked manually against code. Relationships marked "unverified" are not accepted conclusions.
