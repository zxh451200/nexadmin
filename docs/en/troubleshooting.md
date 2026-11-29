---
title: Troubleshooting
summary: Start with status, health, and logs, then diagnose startup, database, migration, authentication, plugin, and recovery issues.
---

# Troubleshooting

After reading this guide, you can narrow an issue from status, health checks, and logs into startup, database, migration, authentication, plugin, or recovery tasks.

Exact error text may vary by version, operating system, and language; use the original logs. Configuration validation is in the [Configuration Reference](config.md), migration recovery in [Initialization & Migrations](initialization-and-migrations.md), and restore safeguards in [Backup, Restore & Factory Reset](backup-restore-and-reinit.md).

## Where to look first

1. Run `nexadmin-server status` to check the process, PID, listen address, and initialization state.
2. Call `/healthz`; while uninitialized it reports process liveness only and does not prove database health.
3. Read `logs/nexadmin.out` for background starts, `logs/nexadmin.log` for production JSON logs, or the development console.
4. Record the first original error, its time, and the latest change; do not guess from the page message alone.
5. Enter the matching category below, then recheck status, health, and login after the fix.

| Symptom | Check first |
| --- | --- |
| Service will not start or port is unreachable | [Startup and configuration](#startup-and-configuration) |
| Database / cache connection failure | [Database and cache](#database-and-cache) |
| 503, wizard, migration, or CHECKSUM | [Initialization and migrations](#initialization-and-migrations) |
| Login, 403, 429, or WS disconnect | [Authentication, cache, and sessions](#authentication-cache-and-sessions) |
| Plugin 503 / 404 or failed change | [Plugins](#plugins) |
| Cannot stop, restore refused, or validation failure | [Recovery and shutdown](#recovery-and-shutdown) |

## Startup and configuration

### Configuration, ports, and modules

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| `config: read config/default.yaml: open config/default.yaml: no such file or directory` | Started outside the project root or missing defaults | Run from the project root; check systemd `WorkingDirectory`; Windows launchers must first `cd /d` |
| `config: server.port 99999 out of range`, `config: app.env must be dev or production, got "prod"` | Configuration validation failed; environment variables trigger it too | Fix configuration / environment; see other validation text in the [Configuration Reference](config.md) |
| `listen tcp :8080: bind: address already in use` | Port occupied | Run `nexadmin-server status` first to see whether your instance is already running, then change `server.port` or stop the occupant |
| Startup log `file module disabled: storage init failed` | Storage initialization failed, such as S3 configuration or unset `${ENV}` | Read the error on the same line; file-module routes were not registered |
| `core: duplicate module name "xxx"` | Business module / plugin duplicates a built-in name | Rename `Name()` and update permission-code and table prefixes |

### Background processes and Windows

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| `process exited (<reason>), see logs/nexadmin.out` / `timed out waiting for service start` | Background startup failed or was not ready within 20 seconds | Read the first error in `logs/nexadmin.out` |
| Windows port environment variable has no effect | Wrong segment, such as `NEXADMIN_APP_PORT` | Use `NEXADMIN_SERVER_PORT`; env-key rules are in the [Configuration Reference](config.md) |
| New Windows executable blocked | Antivirus false positive | Verify source and signature, then allowlist `bin/` if necessary |

Note: Windows foreground processes have no PID; stop them with Ctrl+C in the original terminal. Do not use `stop` for another supervisor's process.

## Database and cache

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| `database: connect mysql 127.0.0.1:3306: dial tcp ...: connection refused`; PostgreSQL: `database: connect postgres host:port: ...` | Unreachable address / port / credentials / firewall / stopped database | Check `database.*`, database state, and networking; `restore` / `reinit` report `cannot reach the database, aborted` |
| `database: unsupported type "x" (want mysql, mariadb or postgres)` | Invalid database engine | Engines are `mysql` / `mariadb` / `postgres` |
| `database: invalid database name "x" (letters, digits, underscore only)` | Invalid database name | Only letters, digits, and underscore are allowed |
| `cache: redis/valkey at <addr> is unavailable: ...` | Cache unreachable | Check `cache.*`, Redis / Valkey state, and networking |
| `config: cache.addr is required when cache.driver is redis` | Cache address missing | Set `cache.addr`; production requires shared Redis / Valkey |

Note: production rejects `memory`. Do not bypass cache validation and weaken token revocation or rate-limit consistency.

## Initialization and migrations

### Initialization state

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| Business APIs return 503, `reason: NOT_INITIALIZED` | System uninitialized | Use the wizard or `init --config`; do not bypass initialization-state detection |
| After losing `data/`, startup errors on the database instead of entering the wizard | Without `.initialized` but with `config.yaml`, the service looks for an admin; unreachable counts as initialized, then full-route assembly fails | Restore database connectivity; if an admin really exists, restore the marker file. See state rules in [Initialization & Migrations](initialization-and-migrations.md) |

### Migration files and locks

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| `migration file modified after execution (violates append-only), refusing to start` | An executed migration changed | Restore the file; put new changes in newly numbered SQL; use `migrate --status` to find CHECKSUM mismatches |
| `N pending migrations... app.auto_migrate=false` | Automatic migration disabled and an upgrade added files | Run `nexadmin-server migrate` |
| `migrate: cannot find framework migration directory <path> (engine <engine>; run from the project root or set NEXADMIN_MIGRATIONS_DIR)` | Missing `migrations/` or current-engine subdirectory | Put it under the working directory (or an ancestor / beside the executable), or set `NEXADMIN_MIGRATIONS_DIR` |
| `migrate: cannot find framework migration directory migrations/framework (...)` | Missing framework migration root | Same as above; do not omit `migrations/` from systemd / container deployments |
| `migrate: migration lock wait timed out (2m0s), another instance may still be migrating` | Another instance held the lock over 2 minutes | Check for a stuck instance; the MySQL lock is `nexadmin_migrate_<dbname>` and releases when the session ends |

Note: applied migrations are append-only. Never edit the version table to clear a checksum mismatch.

### DDL, objects, and baselines

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| `migrate: <scope>/<file>: executed N/M statements, statement N+1 failed, file not recorded, repair manually first: ...` (MySQL / MariaDB) | DDL cannot roll back; the file half-ran | Repair the whole database, then run `nexadmin-server migrate --mark-applied <scope>/<file>` |
| PostgreSQL: `statement N/M failed, file rolled back entirely` | Single-file transaction rolled back | Repair and rerun the whole file |
| All SQL ran but version recording failed | Data and version-table state diverged | MySQL requires schema verification and manual version-table repair; PostgreSQL rolled back the whole file |
| A pending migration reports an existing table / index / other object | No `sys_migration` record; table existence does not establish a baseline | Compare the whole migration with the real schema. If entirely consistent, explicitly adopt through `AdoptBaseline`; for a partial match, repair differences or append a migration — do not simply skip |

Note: `--mark-applied` is only for a whole file completed manually; a partial match must not be marked complete.

## Authentication, cache, and sessions

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| `auth: auth.jwt_secret must be at least 32 characters` | Explicit JWT secret too short | Use at least 32 characters or leave empty to auto-generate; keep instances consistent |
| `secret: key from <source> must be 32 bytes encoded as hex (64 chars) or base64` | Malformed static-encryption key | Use 32 bytes as hex (64 characters) or base64 |
| After login, APIs return 403, `reason: TENANT_EXPIRED` | Tenant expired / suspended beyond grace | Renew or enable it; old tokens whose security version advanced do not revive, so users must sign in again. The 30-second detail cache does not delay credential revocation |
| Old pages keep returning unauthenticated after disabling / deleting a user or changing a password | User security version advanced, invalidating old JWTs, refresh tokens, and WS tickets | Sign in again. A Profile password change only needs the rotated token pair returned by the API on the current device; other devices must sign in again |
| WebSocket disconnects periodically | Handshake / 30-second re-check found an unusable user / tenant, mismatched security version, or cache failure | Check user / tenant state, shared Redis, and cross-instance broadcasts; do not bypass re-checks to preserve connections |
| HTTP 429 with `Retry-After` | Rate limit hit | Check ratelimit in the [Configuration Reference](config.md); behind a proxy, check real IPs and `trusted_proxies` in [Security & Reverse Proxy](security-and-reverse-proxy.md) |

Note: on cache errors, login, refresh, CAPTCHA, SMS code, token validation, and setup rate limits return HTTP 503; other general rate limits pass through with a warning. Open Platform credential quotas also fail open. Do not replace production shared cache with process-local `memory`.

## Plugins

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| Plugin routes return HTTP 503 with `Retry-After: 1` | `Starter.Start` has not finished; the readiness gate blocks registered routes | Retry shortly and inspect logs. A `Start` error / panic sets `needRestart=true`; `/plugins/active` and menus become unavailable, requiring a restart after repair |
| Plugin root routes 404 while startup is silent | Missing `plugins/<id>/plugin.yaml`, so the plugin is not mounted | Restore the manifest and migrations; check `data/licenses/<id>.lic` for Pro plugins. Licence-domain checks are in [Security & Reverse Proxy](security-and-reverse-proxy.md) |
| Marketplace install / update / rebuild fails | Failure while landing sources or replacing dependencies, build artifacts, or the executable | Read the task log; detectable failures restore this run's sources, dependency manifests, frontend artifacts, install ledger, and replaced exe |

Handle a failed plugin change in this order:

1. Run `nexadmin-server recover-plugin-change --status` to inspect unresolved transactions.
2. Stop the service and run `nexadmin-server recover-plugin-change --rollback --yes`, or, after deciding to accept the current version, run `nexadmin-server recover-plugin-change --accept-current --yes`.
3. Restart and check plugin routes, menus, and `/plugins/active`.

Note: databases, licenses, uploads, and user data are not rolled back. An old exe alone is not a complete recovery point. Unresolved transactions block startup and new changes; canonical-path / SHA gates refuse startup from a copy or old `.old` binary.

## Recovery and shutdown

### Service shutdown

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| `service is running but was not started by start (no pid file); stop it with Ctrl+C in its terminal` | Foreground process has no PID file | Press Ctrl+C in its terminal; do not use `stop` for another supervisor's process |
| `shutdown refused (HTTP 403): the pid file's token does not match the running process` | Stale or altered PID file | Verify the process, end it manually, and delete the PID file |

### Backup and restore

| Symptom / original error | Cause | Action |
| --- | --- | --- |
| `service is running, restore refused; run stop first` | Restore attempted while running | Run `stop` first; restore overwrites live data |
| `cannot find <backup>.sha256 — integrity cannot be verified; provide --sha256 <value> manually, aborted` | Missing sidecar checksum | Restore `.sha256` or provide `--sha256 <value>`; blind restore is refused |
| `mysqldump / mariadb-dump not found on this machine...` | Backup / reinit client absent from PATH | Install and add to PATH on bare hosts; the repository Dockerfile includes it, but check custom images. Restore also needs mysql / psql |

Note: partial bundle restore is not rolled back automatically, and the service stays stopped. Recover manually and complete acceptance before deciding to start; see [Backup, Restore & Factory Reset](backup-restore-and-reinit.md).
