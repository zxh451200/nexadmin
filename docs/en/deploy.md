---
title: Deployment & Operations
summary: Follow a task-based path from choosing a deployment shape to production acceptance.
---

# NexAdmin Deployment & Operations Guide

After reading this guide, you can deploy by choosing a shape, preparing the database and secrets, initializing, configuring HTTPS / proxying, and completing acceptance.

First-time users can read the [Quickstart](quickstart.md); configuration keys are in the [Configuration Reference](config.md).

## Shortest production path

1. Choose a single binary, systemd, or container / Compose setup under [Choose a deployment shape](#choose-a-deployment-shape).
2. Prepare a production database, shared Redis / Valkey, JWT and static-encryption keys, and the site configuration.
3. Build, install, and start the service using the [Deployment Command Reference](deployment-command-reference.md).
4. Initialize the empty database with the browser wizard or `./nexadmin-server init --config init.yaml`.
5. Configure TLS, forwarding headers, and `server.trusted_proxies` using [Security & Reverse Proxy](security-and-reverse-proxy.md).
6. Complete the [pre-production checklist](#pre-production-checklist), confirm backups are recoverable, and open access.

Done when `/admin/` allows login, `/healthz` reports the expected state, no migrations are pending, and proxy and backup paths pass target-environment acceptance.

## Choose a deployment shape

| Shape | Use case | Entry point and limits |
| --- | --- | --- |
| Development | Local integration | Backend `go run ./cmd/server` (8080) plus separate Vite frontend (5173); no frontend hosting. `app.env=dev` allows any CORS origin and is not for public use |
| Single binary | One host with externally managed processes and reverse proxy | `sh scripts/build.sh` produces `bin/nexadmin-server`; one port serves API, health, metrics, and `/admin/` |
| systemd | Persistent Linux service | Use `deploy/nexadmin.service`; pre-create writable `backup`, install database clients, and validate live |
| Container / Compose | Containerized host or orchestrator | Use `deploy/Dockerfile` / `deploy/docker-compose.example.yml`; replace and pin sample passwords and image versions |

Also confirm:

- A single binary needs `config/default.yaml`, `migrations/`, plugin manifests, and plugin migrations.
- systemd does not create `backup` or install database clients.
- On first container start, image defaults overwrite `config/default.yaml`; site `config/config.yaml` is retained.
- Production requires shared Redis / Valkey; `app.env=production` with `memory` is rejected.

Prerequisites, steps, results, and rollback for each shape are in the [Deployment Command Reference](deployment-command-reference.md).

## Prepare the database, configuration, and secrets

1. Prepare the production database for the target engine and shared Redis / Valkey.
2. Derive site configuration from `config/default.yaml`; supply database, cache, JWT, static-encryption, and third-party secrets through environment variables or `${ENV}` references.
3. Keep `config/config.yaml` at mode 0600 and out of version control.
4. For multiple instances, give each node a different `database.node_id` and share identical JWT and static-encryption keys.
5. Install database clients on PATH: `mysqldump` / `mysql` for MySQL / MariaDB or `pg_dump` / `psql` for PostgreSQL.

Done when configuration validation passes, database and cache connections work, secrets are stored securely, and backup / restore clients are available.

## Deploy by shape

### Single binary

1. Run `sh scripts/build.sh` from the project root.
2. Run `bin/nexadmin-server version` to confirm the artifact works.
3. Publish the binary with matching `config/default.yaml`, `migrations/`, plugin manifests, and plugin migrations.
4. Start in the foreground with `./nexadmin-server`, or manage it with systemd / container orchestration.

Done when the version is correct, `/admin/` serves the embedded frontend, and startup logs show no configuration or migration errors.

### systemd

1. Place artifacts under `/opt/nexadmin` as described in the [Deployment Command Reference](deployment-command-reference.md).
2. Create `/opt/nexadmin/backup`; configure `/etc/nexadmin/nexadmin.env` as root-owned with mode 0600.
3. Install `deploy/nexadmin.service`, run `systemd-analyze verify`, and start it.

Done when systemd keeps the service running, `status` is healthy, logs use the expected directory, and restarts preserve persistent data.

### Container / Compose

1. Replace sample passwords and pin image versions using the [Deployment Command Reference](deployment-command-reference.md).
2. Place `init.yaml` in the `nexadmin_config` volume at `/app/config/init.yaml` before startup.
3. Start the database, cache, and app; check volume permissions and persistent mounts.

Done when app, database, and cache are healthy, and configuration, data, logs, and backups survive container recreation.

## Initialize the empty database

1. For a local deployment, prefer the browser wizard; by default it allows only direct local access without forwarding headers.
2. For containers or automation, run:

   ```sh
   ./nexadmin-server init --config init.yaml
   ```

3. Remote or proxied initialization requires `setup.allow_remote: true` and a one-time `X-Setup-Token`. A safer alternative is local initialization before opening the port.
4. After successful initialization, the service switches to full routes in place without a restart.

Done when `data/.initialized` and `config/config.yaml` exist, migrations and seeds complete, and the administrator can sign in. See [Initialization & Migrations](initialization-and-migrations.md) for parameters and failure handling.

## Configure HTTPS and the reverse proxy

1. Terminate TLS at the reverse proxy / load balancer; the service itself listens on plain HTTP only.
2. Set `server.trusted_proxies` precisely, set or append `X-Forwarded-For`, and forward `Host` when needed.
3. Allow enough timeout and body size for initialization SSE, message SSE, and uploads.
4. Expose only the proxy's HTTPS port; protect `/metrics` as needed, and never expose the database or Redis / Valkey directly to the internet.
5. Validate real client IPs, login, initialization, message delivery, and uploads.

Done when HTTPS access works, forwarding headers cannot be spoofed, and rate limits use real client IPs. See [Security & Reverse Proxy](security-and-reverse-proxy.md) for examples and the checklist.

## Pre-production checklist

- [ ] Pin the deployment shape, image / toolchain versions, and directory ownership; validate container volumes and run `systemd-analyze verify` plus lifecycle checks for systemd.
- [ ] Use `app.env=production`; disable development CORS and `sms.provider: log`; run `nexadmin release check` and clear FAIL items.
- [ ] Validate empty-database initialization, migrations, seeds, upgrades, and repeat-start idempotency on each target engine. Migration files are append-only.
- [ ] Perform real dump / import, pre-restore backups, partial-bundle failure handling, and coordinated key / upload recovery.
- [ ] Rehearse destructive `reinit` only in an isolated environment and confirm its deletion scope and backup recoverability.
- [ ] With shared Redis / Valkey, validate multi-instance one-time credentials, rate limits, concurrent quotas, SSE, security-version revocation, and WS disconnect broadcasts.
- [ ] Validate browser setup and login, non-super-admin rejection from platform-global APIs, tenant isolation, plugin installation and license lifecycle; test LDAP / AD / CAS against real services.
- [ ] Validate HTTPS, proxy headers, real client IPs, SSE / upload forwarding, exposed ports, log rotation, `/healthz`, and protected `/metrics`.
- [ ] Clean seeded demo data; use an isolated environment, separate database, and sandbox secrets for a public demo.
- [ ] Establish off-site backups and complete a real restore drill before opening access.

See [Monitoring & Multi-instance](monitoring-and-multi-instance.md) for health and multi-instance operations, and [Backup, Restore & Factory Reset](backup-restore-and-reinit.md) for backup scope.

## Reference pages

| Need | Reference |
| --- | --- |
| Browser / non-interactive setup, migrations, checksums, existing-database baselines | [Initialization & Migrations](initialization-and-migrations.md) |
| Builds, Docker, Compose, systemd, Windows, lifecycle, plugin recovery | [Deployment Command Reference](deployment-command-reference.md) |
| Backup scope, single-database restore, bundles, factory reset | [Backup, Restore & Factory Reset](backup-restore-and-reinit.md) |
| TLS, secrets, proxy headers, rate limits, ports, setup token | [Security & Reverse Proxy](security-and-reverse-proxy.md) |
| Health, metrics, logs, multi-instance consistency and acceptance | [Monitoring & Multi-instance](monitoring-and-multi-instance.md) |
| Framework upgrades, migration handoff, license files, public demo sites | [Upgrades & Public Demo Sites](upgrades-and-public-demo-sites.md) |
| Diagnose startup, database, authentication, plugin, and recovery symptoms | [Troubleshooting](troubleshooting.md) |

## Reference: implementation and boundaries

- Unless stated otherwise, run commands from the project root containing `config/` and `migrations/`. The program resolves `config/default.yaml`, `config/config.yaml`, `data/`, `logs/`, and `migrations/` from the current working directory.
- This is not an environment acceptance report. Builds, mocks, connection probes, and unit tests do not replace real database, Redis / Valkey multi-instance, browser, identity-source, or deployment-path acceptance.
- Container images and Compose, systemd, Windows build / lifecycle scripts, full initialization, real dump / import, factory reset, and multi-instance concurrency still have live-validation gaps.
- Migrations are append-only: never edit executed SQL; add a numbered file for structural changes. Validate migrations, checksums, and existing-database baselines on each target engine.
- Website light/dark themes, language switching, documentation, hero fallbacks, robots.txt, chat switches, and mobile deep-link return checks are in “Website acceptance supplement” under [Monitoring & Multi-instance](monitoring-and-multi-instance.md).
