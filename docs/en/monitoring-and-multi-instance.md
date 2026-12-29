---
title: Monitoring & Multi-instance
summary: Run daily health checks, configure logs, Prometheus, and multiple instances, then complete acceptance.
---

# Monitoring & Multi-instance

After reading this guide, you can establish an operations flow for daily health checks, logs and alerts, Prometheus, multi-instance configuration, and multi-instance acceptance.

See [Security & Reverse Proxy](security-and-reverse-proxy.md), the [Deployment Command Reference](deployment-command-reference.md), and the acceptance checklist in the [Deployment & Operations Guide](deploy.md).

## Daily health checks

### Load-balancer and container probes

1. Call root endpoint `GET /healthz`; it requires no login.
2. When initialized, a successful database Ping returns HTTP 200:

   ```json
   {"code":0,"message":"ok","data":{"status":"ok"}}
   ```

3. Database failure returns a unified 503 error; while uninitialized, the endpoint reports process liveness only and always returns 200.
4. Check cache, storage, and migrations separately; `/healthz` alone is not complete health coverage.

Done when probes report the expected state, the health-details page has no `fail`, and no migrations are pending.

### Admin health details

The admin pages and endpoints below come from the optional free `monitor` plugin; without it only the root `/healthz` probe exists.

1. As a user with `monitor:serverList`, open “Monitoring → Server Monitor.”
2. Review `db`, `cache`, `storage`, `migrations`, `plugins`, and `disk`.
3. Review server, cache, and API monitors; API statistics cover the last 30 seconds and reset on restart.
4. Record the cause, impact, and action for every `warn` and `fail`.

`GET /api/v1/monitor/health` provides concurrent health checks; `GET /api/v1/monitor/server` provides server and Go runtime information.

## Logs and alerts

### Log locations

- `app.env=dev`: console output.
- `production`: JSON to stdout and `logs/nexadmin.log`; there is no built-in rotation, so configure logrotate or similar.
- Processes started via `start` also write `logs/nexadmin.out`.
- Each request logs method, path, status, latency, and ip.

`copytruncate` behavior is unverified. After rotation, confirm the application writes to the new file.

### Frontend errors and alerts

1. The frontend reports runtime errors to `POST /api/v1/plugins/monitor/client-errors` (legacy alias `/api/v1/client-errors`), with or without login.
2. The endpoint uses IP rate limit `ratelimit.client_error` (default 30/min) and caps request bodies at 8KB.
3. Administrators use `GET /api/v1/monitor/client-errors` in the server monitor's “frontend errors” tab with `monitor:serverList`.
4. Records are retained for 14 days and cleaned hourly.
5. At minimum, alert on health `fail`, pending migrations, high disk usage, cache errors, and growth in AI quota fail-open counts.

Note: on cache errors, login, refresh, CAPTCHA, SMS code, token validation, and setup rate limits reject requests with HTTP 503; other rules fail open with throttled warnings.

## Prometheus

### Configure before scraping

1. Confirm `metrics.enabled=true` (default); `false` means the `/metrics` route is not registered.
2. With an empty token, only loopback requests without `X-Forwarded-For` / `X-Real-IP` are allowed; forwarding headers produce 403.
3. For proxied or remote scraping, set `metrics.token` and send:

   ```text
   Authorization: Bearer <token>
   ```

4. Missing or incorrect tokens return 401 with `WWW-Authenticate`.

### Scrape and observe

1. Scrape root endpoint `GET /metrics`; it returns Prometheus text with `Cache-Control: no-store`.
2. Start with HTTP, cache, database-connection, and Go runtime metrics.
3. After modules are enabled, observe job-queue, plugin-license, and AI quota metrics.
4. Growth in `nexadmin_ai_quota_fail_open_total` indicates a possible cache or policy-source problem.

Done when Prometheus scrapes continuously, unauthorized sources are rejected, and key metrics have trends and alerts. The full metric table is under [Reference: implementation and boundaries](#reference-implementation-and-boundaries).

## Configure multiple instances

1. Give every instance a different `database.node_id` in the range 0–1023; the export center also uses it to distinguish nodes.
2. Use `cache.driver=redis` and shared Redis / Valkey everywhere; production with `memory` is rejected at startup.
3. Share the same `auth.jwt_secret`; when empty, share `data/jwt.secret` or configure an identical explicit value.
4. Share `data/secret.key` / `NEXADMIN_SECRET_KEY` so ciphertext decrypts across instances.
5. Confirm database locks serialize migrations and backups / export jobs use optimistic claiming so they do not run twice.
6. Protect shared cache and database networking, authentication, and backups; do not treat cache as a persistent database.

Done when all instances start, node IDs do not conflict, and login and token revocation take effect on other instances immediately.

## Multi-instance acceptance

Note: these paths have not completed real multi-instance acceptance; mocks and unit tests are not substitutes.

1. Start at least two instances against the same database and shared Redis / Valkey, with different `database.node_id` values and identical secrets.
2. Sign in on instance A and verify session, online state, and permissions on B.
3. Log out or disable a user / tenant on A and verify B rejects old JWTs, refresh tokens, and WS tickets.
4. Concurrently test SMS / forgot-password captchas, graphic captchas, login lockout, and rate-limit counters.
5. Concurrently create users, roles, and uploads; verify plan quotas and storage reservations do not exceed limits.
6. Validate message SSE, tenant-detail invalidation, and per-user / per-tenant WS disconnect broadcasts.
7. Simulate cache outages, Pub/Sub reconnects, and network partitions; check fail-open, rejection, and post-recovery reconciliation.
8. Record actual broadcast loss, subscription reconnect, session-index, and detail-cache delays.

Done when one-time credentials work once, revocation crosses instances, quotas stay within limits, reconnects recover, and residual windows are documented.

## Reference: implementation and boundaries

### Metrics dictionary

| Source | Metrics |
| --- | --- |
| HTTP | `nexadmin_http_requests_total{method,route,status}`, `nexadmin_http_request_duration_seconds` (histogram), `nexadmin_http_requests_in_flight` |
| Cache | `nexadmin_cache_requests_total`, `nexadmin_cache_errors_total` |
| Go runtime | `go_goroutines`, `go_memstats_alloc_bytes`, `go_memstats_heap_inuse_bytes`, `go_memstats_sys_bytes`, `go_gc_cycles_total`, `go_gc_pause_seconds_total` |
| Database (after initialization) | `nexadmin_db_connections_{open,in_use,idle,max_open}`, `nexadmin_db_wait_total`, `nexadmin_db_wait_seconds_total`, `nexadmin_migrations_pending`, `nexadmin_migrations_check_ok` |
| Business (module enabled) | `nexadmin_job_queue_length`, `nexadmin_plugin_licensed`, `nexadmin_ai_quota_fail_open_total` |

The last two groups depend on their modules, and post-initialization output has not been verified live.

### Health-detail implementation and history

- `GET /api/v1/monitor/health` checks six items concurrently with an independent 3-second timeout each. Overall state is the worst: `ok` < `warn` < `fail`.
- Database slower than 500ms, cache slower than 200ms, or storage slower than 1500ms is warn; pending migrations warn; plugin licenses expired, invalid, or expiring within 30 days warn.
- The highest disk-use partition is warn at ≥85% and fail at ≥95%.
- `GET /api/v1/monitor/server` reads `/proc` on Linux; other systems expose Go runtime information only.
- Server monitor / frontend errors use `monitor:serverList`, cache monitor uses `monitor:cacheList`, and API monitor uses `monitor:apiList`; all also require a platform-level caller.
- `GET /api/v1/monitor/{server,cache,api}/history?hours=6` returns real history; `hours` is 1–168, default 6; `GET /api/v1/monitor/sql` returns slow-SQL statistics.
- The three monitors are provided by the optional `monitor` plugin; each collector writes one flat metric set every 30s to `plg_monitor_snapshot` (`kind` + `ts` + JSON `payload`), retained for 7 days and purged hourly.
- Queries average into at most 300 buckets, with `stepSeconds` as actual width. Unavailable metrics are not stored as 0, avoiding a fake flat line.

### Multi-instance detection and persistence

- Redis uses a 30-second TTL lease renewed every 10 seconds to detect duplicate `database.node_id` values. A live claim refuses startup; restarting a crashed node with the same ID may be refused for up to 30 seconds. `memory` single-instance mode skips detection.
- Security versions have no TTL and advance when admin operations make a tenant unusable, delete it, or restore access. Natural expiry is rejected in real time and restoration also advances the version.
- Login lockout is additionally persisted in `sys_login_lock` (tenant + username), with cache as a fast path. A locked account still rejects the correct password after restart or on another instance. Expired rows are swept at most hourly.

### Atomicized operations

- **One-time credential fetch and void**: SSO code exchange, successful SMS / forgot-password captcha validation, third-party login `state`, and `bindToken` use `cache.GetDel`. Login graphic captchas are valid for exactly one attempt regardless of correctness.
- Redis `cache.GetDel` uses one Lua GET+DEL; memory uses one lock. External caches without optional `cache.AtomicGetDel` fall back to non-atomic Get then Del and warn.
- **Quota count then insert**: user creation / import / third-party auto-creation and role creation first `SELECT ... FOR UPDATE` the tenant row in the same transaction, then count, preventing `maxUsers` / `maxRoles` overflow.
- Quota 0, the default tenant, and platform-level operations skip the lock and extra query.
- **Failure counters**: wrong SMS / forgot-password captchas, bind-token attempts, login failures (username + IP), and SMS daily / hourly-per-IP caps use `cache.Incr`.
- `cache.Incr` sets TTL on first creation and uses Lua on Redis. Captcha counters increment before comparison, so concurrent guessing gets at most the first 5 comparisons. Keys carry a captcha salt, so resending restarts at 0.
- Captcha semantics remain 5 attempts void, 60s cooldown, and daily caps; the login-failure 15-minute window starts at the first failure instead of sliding.
- Caches without `cache.Counter` fall back to in-process locked Get+Set and warn; multi-instance counting is then imprecise.
- **Storage quota**: creating a tus session atomically reserves the declared length against actual usage plus in-flight reservations. Completion / cancellation releases it, and leases clean expired reservations. Gated uploads require `cache.Lease` and are rejected otherwise.

### Remaining windows and limits

- **Online sessions** use one key per session plus a sorted-set index, so concurrent logins lose no sessions and forced logout affects only the target. Simultaneous registration of one session on two instances is last-writer-wins, losing only display fields (last-active time / token jti); cleanup racing re-registration may delete an index entry, briefly hiding it until the next registration.
- Caches without sorted sets fall back to process-local storage, invisible across instances; built-in memory / Redis both support them.
- **Cross-instance broadcast**: message SSE, tenant-detail invalidation, and per-user / per-tenant WS disconnect events use `core/cluster`. Redis uses Pub/Sub with reconnect and full resync; memory remains local.
- WS subscription reconnect closes all local connections, with shared security versions and periodic checks as backstop. Broadcast only accelerates disconnects and is not the security source of truth.
- **Tenant detail cache**: expiry / quotas retain a 30-second in-process fallback. Changes broadcast invalidation and usually reach other instances immediately; a lost broadcast delays visibility by at most 30 seconds. This does not delay JWT, refresh-token, or WS-ticket revocation.
- Overall real multi-instance behavior, atomic `cache.GetDel` / `cache.Incr` Lua execution, quota `FOR UPDATE` row locks, and consistency during network failures still require acceptance.

### Website acceptance supplement

- Check light/dark themes, language switching, and documentation pages. Edit technical documents only under `docs/`; rebuild and deploy after embedded Markdown or source-dictionary changes. Use the CMS for marketing pages; restart after changes to the `sys_language` set or route prefixes.
- Upload separate light/dark hero images: light-only must also supply the dark fallback, while two empty fields restore theme defaults.
- After saving a robots.txt override, `/robots.txt` returns it with `{sitemap}` replaced by the site's absolute sitemap URL; clearing it restores generated rules including Sitemap.
- With website chat disabled, the page has no chat DOM and loads neither `chat-widget.js` nor `chat-enhance.js`; re-enable it with IM available to restore the widget.
- A configured message-notification recipient overrides the contact email; an empty recipient falls back to the contact email.
- On mobile, Live chat and Tickets provide a direct return to the queue. Invalid, unauthorized, or failed `?conv=` / `?ticket=` deep links also need a return action that clears the URL parameter without reopening stale state; browser back/forward must synchronize the selected item.
