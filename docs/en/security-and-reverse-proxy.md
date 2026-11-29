---
title: Security & Reverse Proxy
summary: Configure a reverse proxy first, then complete an external-deployment security checklist.
---

# Security & Reverse Proxy

After reading this guide, you can configure a reverse proxy and protect secrets, ports, initialization, rate limits, and multi-instance consistency.

The service uses `ListenAndServe` for plain HTTP only and has no TLS option; HTTPS must terminate at a front reverse proxy / load balancer. See the [Configuration Reference](config.md) and [Upgrades & Public Demo Sites](upgrades-and-public-demo-sites.md).

## Shortest path

1. List only trusted proxies in application configuration.
2. Set or append forwarding headers and forward `Host` at the proxy.
3. Complete the [external-deployment checklist](#external-deployment-checklist) for secrets, ports, setup, and logs.
4. Validate rate limits with real client IPs and validate login, SSE, and uploads in a browser.

## Configure the reverse proxy first

### Trusted proxies

1. For same-machine nginx, set `server.trusted_proxies` to `["127.0.0.1"]`; containers use the appropriate network subnet.
2. Environment-variable example:

   ```text
   NEXADMIN_SERVER_TRUSTED_PROXIES=127.0.0.1,10.0.0.0/8
   ```

3. List only actual trusted proxies, never public or overly broad ranges.
4. The proxy must overwrite or append forwarding headers rather than passing client-provided headers through unchanged.

Note: `10.0.0.0/8` is an example, not a default. Overly broad trust lets users in that range forge source IPs.

### nginx forwarding

```nginx
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
```

`X-Real-IP` may be used instead. The proxy must also forward `Host` and pass TLS, SSE, and upload requests correctly.

Done when the application sees real client IPs, forged left-side forwarding addresses do not affect limits, and proxied setup requests are treated as proxied.

## External-deployment checklist

- [ ] Use `app.env=production`: Gin release mode, whitelist-only CORS, and an extra database-name prompt for `reinit` / `restore`. Never use `dev` publicly.
- [ ] An empty JWT secret auto-generates `data/jwt.secret` (0600); explicit values need at least 32 characters or startup reports `auth: auth.jwt_secret must be at least 32 characters`. Keep instances consistent through `NEXADMIN_AUTH_JWT_SECRET`.
- [ ] Use `data/secret.key` (0600) or `NEXADMIN_SECRET_KEY` (32 bytes as 64 hex characters or base64) for static encryption, and store it with database backups.
- [ ] Set `metrics.token` when exposing `/metrics` publicly or scraping through a proxy; empty allows only loopback peers without forwarding headers.
- [ ] `server.cors_origins` lists only required origins with exact matching and no `*`; leave empty for same-origin frontend and backend.
- [ ] Keep `setup.allow_remote=false`; initialize locally before opening ports. Containers / automation use `init --config`.
- [ ] Pass the database password through `NEXADMIN_DATABASE_PASSWORD`; keep `config/config.yaml` at mode 0600 and out of version control.
- [ ] Use `${ENV}` for `auth.providers.*.client_secret`, `storage.s3.secret_key`, and similar values; never store plaintext in the repository.
- [ ] Never use `sms.provider: log` in production; codes go to logs, and production emits a startup warning.
- [ ] Expose only the reverse proxy's HTTPS port; never expose the backend, database, Redis / Valkey, or metrics directly to the internet.
- [ ] `/healthz` needs no login and probes only the database, so it is not a complete health check.
- [ ] Open-platform personal access tokens store only sha256; app and Webhook secrets use `core/secret`; configure app IP whitelists and `ratelimit.openapi_sign` as needed.
- [ ] Before release, run `nexadmin release check` in the framework repository and clear FAIL items such as development keys, demo licenses, `config/config.yaml`, and installed plugins.

## Initialization, TLS, SSE, and uploads

### TLS and Host

1. Manage TLS certificates and keys at the proxy / load balancer; restrict backend-to-proxy connections to trusted networks.
2. Forward `Host`; tenant domain binding and plugin-license domain checks read it.
3. Empty plugin license `domains` means unrestricted; a non-empty list checks the Host. Exercise domain-bound licenses under visitors' real domain.

### SSE

1. Pass initialization POST SSE and in-app message `GET /api/v1/messages/stream` through immediately.
2. Use sufficiently long proxy read timeouts; message responses already send `X-Accel-Buffering: no`.
3. Validate frontend reconnection, fallback, and message delivery after disconnects.

### Uploads

1. Uploads use 5MB chunks (frontend `CHUNK_SIZE = 5MB`, tus `PATCH`).
2. Limits such as nginx `client_max_body_size` cannot be smaller than a chunk; disabling request buffering on upload paths is recommended.
3. Application-layer size / type limits are under “System Settings → Advanced → Parameters,” effective within seconds and at most 5 seconds later across instances.
4. Unset items fall back to `upload.max_size_*` in `config.yaml`; see the [Configuration Reference](config.md).

## Multi-instance keys and cache

1. Production instances set `cache.driver=redis`, share Redis / Valkey, and use different `database.node_id` values in the range 0–1023.
2. `auth.jwt_secret` must match; when empty, share `data/jwt.secret` or configure the same explicit value.
3. Share `data/secret.key` / `NEXADMIN_SECRET_KEY` so ciphertext decrypts across instances.
4. Confirm token revocation, user / tenant security versions, captchas, rate limits, and online sessions use shared cache.

Note: `memory` is process-local. A token logged out on instance A may remain valid on B, and captchas cannot validate across instances. Production rejects this combination.

## Logs and system hardening

- In `production`, JSON logs go to stdout and `logs/nexadmin.log`; there is no built-in rotation. Configure logrotate or similar; `copytruncate` behavior is unverified.
- Processes started via `start` also write `logs/nexadmin.out`.
- The systemd unit retains `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`, `ProtectKernel*`, `ProtectControlGroups`, `RestrictSUIDSGID`, `RestrictRealtime`, and `LockPersonality`; only `config`, `data`, `logs`, and `backup` are writable.
- Restrict network and file access to databases, caches, and backup media. Backups contain business data; `.sha256` does not replace access control or off-site storage.
- systemd directory and database-client requirements are in the [Deployment Command Reference](deployment-command-reference.md).

## Reference: implementation and boundaries

### Two address types and trust boundaries

- **Real client IP** (`c.ClientIP()`) is determined by `server.trusted_proxies` (an IP / CIDR list). Empty means no trusted proxy and only the TCP peer is used.
- Once configured, forwarding headers are trusted only for peers in the list, using the **rightmost address not in the list**. Proxies append in order, so a forged client entry at the far left has no effect.
- **TCP peer address** (`RemoteAddr`) drives “is this local” security decisions, never reads forwarding headers, and is unaffected by `trusted_proxies`.
- TCP peers drive the wizard's local check, the `/metrics` loopback check, and the local shutdown endpoint used by `stop`.

### Consequences of missing trust configuration

These consequences come from code and unit tests and have not been verified live:

- Every per-IP limit counts against the proxy, so all users share one bucket; default `ratelimit.login` (20/min) becomes site-wide.
- Login logs and online sessions record the proxy IP; open-app whitelists compare against it too.
- Same-machine proxied wizard requests have loopback peers but forwarding headers, so the wizard no longer treats them as local and refuses by default.
- Proxied initialization needs `setup.allow_remote=true` with `X-Setup-Token`, or direct `init --config`.
- Without a token, `/metrics` accepts only loopback peers without `X-Forwarded-For` / `X-Real-IP`; proxied scraping requires `metrics.token`.

### Where real client IPs are used

Real client IPs drive per-IP limits for login, captchas, SMS, tokens, frontend error reporting, open-platform failures, and SSO tokens. They also appear in login / operation logs and online sessions and drive open-app whitelists and forgot-password limits. Hot-mounted plugin sub-engines use the same configuration.

The setup token is memory-only by default, cleared on success, and never stored in the browser; full constraints are in [Initialization & Migrations](initialization-and-migrations.md).
