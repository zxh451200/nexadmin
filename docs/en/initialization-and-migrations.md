---
title: Initialization & Migrations
summary: Initialize with a browser or CLI, check and run migrations, and recover from setup or migration failures.
---

# Initialization & Migrations

After reading this guide, you can initialize an empty database in a browser or non-interactively, then check, run, and recover database migrations.

Run commands from the project root. Deployment shapes are in the [Deployment Command Reference](deployment-command-reference.md); backup and restore are in [Backup, Restore & Factory Reset](backup-restore-and-reinit.md).

## Shortest path

1. First deployment: start the service and follow [Browser initialization](#browser-initialization); containers and automation use [Non-interactive initialization](#non-interactive-initialization).
2. Before upgrading: back up, then run `nexadmin-server migrate --status` and `nexadmin-server migrate --dry-run`.
3. Run migrations with `nexadmin-server migrate`, or follow the `app.auto_migrate` setting.
4. On failure, read the original error, repair the database or migration file, then decide whether to rerun or mark manually.

Done when the administrator can sign in, migration status has no pending files or CHECKSUM mismatches, and business APIs no longer return `NOT_INITIALIZED`.

## Browser initialization

### Open the wizard

1. Start the service; while uninitialized, it exposes only the wizard and status endpoints.
2. Get the wizard URL and one-time token from the console; for background starts, check `logs/nexadmin.out`.
3. Open the wizard over a direct local connection. By default, the TCP peer must be loopback with no `X-Forwarded-For`, `X-Real-IP`, `Forwarded`, or `X-Forwarded-Host`.
4. For remote or proxied setup, set `setup.allow_remote: true` and enter the console token on the page; API clients send `X-Setup-Token`.

Note: same-machine nginx forwarding also counts as proxied. Do not expose an unprotected service publicly just for remote setup; see [Security & Reverse Proxy](security-and-reverse-proxy.md).

### Fill in and execute

1. Complete 6 steps: environment check → database → cache → admin & site → optional config → confirm & execute.
2. Test database, cache, S3, and AI connections separately; successful probes do not replace end-to-end acceptance.
3. Confirm the parameters and execute; the page shows real stage progress through POST SSE.
4. Wait for `data/.initialized`, then sign in to `/admin/` with the administrator account.

Done when the wizard completes, the service switches to full routes in place, `/api/v1/setup/*` is unavailable, and no restart is needed.

### Account and site rules

- Usernames match `^[A-Za-z][A-Za-z0-9_]{2,31}$`.
- Passwords have no strength rules but must be non-empty and at most 72 bytes. bcrypt reads only the first 72 bytes, so longer input is rejected.
- Site names are non-empty and at most 60 characters; timezones must be valid IANA names; languages must be listed in `languages`.
- Password recovery requires a bound email / phone to be unique among enabled accounts. Duplicates are treated as “not found” and require an administrator reset.
- Admin creation, Excel import, and profile binding currently validate format only; administrators must guarantee email / phone uniqueness.

## Non-interactive initialization

### Prepare init.yaml

The file may be JSON or YAML with the same body as the wizard's `POST /api/v1/setup/execute`:

```yaml
db:
  type: postgresql        # mysql | mariadb | postgresql
  host: 127.0.0.1
  port: 5432
  username: nexadmin
  password: "<database password>"
  database: nexadmin      # letters, digits, underscore only, max 64
  autoCreate: false       # true: create the database if absent
cache:
  type: redis             # production must use redis; memory is dev-only and refused in production
  addr: valkey:6379
  password: "<cache password>"
admin:
  username: admin
  password: "<non-empty, max 72 bytes; no strength rules>"
  siteName: NexAdmin
  language: zh-CN
  timezone: Asia/Shanghai
optional:                 # the whole section may be omitted
  demoData: false         # true writes demo users, tenants, packages, and other sample data
  storage: local          # local | s3
  # s3Endpoint / s3Bucket / s3AccessKey / s3SecretKey / s3Region / s3Prefix / s3PathStyle
  # aiEnabled / aiBaseUrl / aiApiKey / aiModel
```

Note: the file contains credentials. Restrict permissions, handle it securely after use, and never commit it. In containers, `/app/config/init.yaml` must already exist in the `nexadmin_config` volume.

### Execute and confirm

1. Run:

   ```sh
   ./nexadmin-server init --config init.yaml
   ```

2. Check the five stages: `writeConfig` / `migrate` / `seed` / `createAdmin` / `writeMark`. Passwords are not printed.
3. After exit code 0, open `/admin/` and validate administrator login.
4. If any stage fails, follow [Failure handling](#failure-handling) to check for partial database writes; do not rerun blindly.

## Pre-upgrade checks

1. Back up the database and separately back up keys, configuration, licenses, and uploads.
2. Confirm the target version, current source / artifacts, and local changes; the full upgrade flow is in [Upgrades & Public Demo Sites](upgrades-and-public-demo-sites.md).
3. Inspect migration status:

   ```sh
   nexadmin-server migrate --status
   ```

4. List pending files and statement counts without changing the database:

   ```sh
   nexadmin-server migrate --dry-run
   ```

5. Compare every migration with the real schema. Never modify an executed file; put new structures in newly numbered SQL.

Done when CHECKSUM mismatches are zero, the pending list is reviewed file by file, and the backup is recoverable.

## Run migrations

| Command | Purpose |
| --- | --- |
| `nexadmin-server migrate` | Run all pending migrations; print `migrations are up to date` when none remain |
| `nexadmin-server migrate --status` | List `applied` / `manually marked` / `pending` / `CHECKSUM mismatch` per scope with the first 12 checksum characters |
| `nexadmin-server migrate --dry-run` | List pending files and statement counts; print `N pending migrations in total (dry-run, database untouched)` |
| `nexadmin-server migrate --mark-applied <scope>/<file> [--yes]` | After a mid-file MySQL DDL failure repaired manually, mark the whole file applied without running SQL |
| `nexadmin-server migrate --unmark <scope>/<file> [--yes]` | Remove only `source=manual`; real executions, `legacy`, and `adopt` cannot be removed |

1. With `app.auto_migrate=true` (default), startup runs pending migrations and idempotently tops up factory data such as menus.
2. With `app.auto_migrate=false`, startup only checks and refuses to start when migrations are pending; migrate before starting after an upgrade.
3. `--tenant platform` processes only the platform; `--tenant <canonical tenant ID>` processes only that configured tenant.
4. Omitting `--tenant` processes the platform followed by all configured tenants. With separate databases, `--mark-applied` must specify `--tenant`.
5. Run `--status` again; both pending and checksum-mismatch totals in `applied N, pending N, checksum mismatches N` must be zero.

Note: `migrate --dry-run` still requires a database connection and migration-state reads; it is not offline validation.

## Failure handling

### Initialization failures

- Any failed stage exits non-zero with `init failed at <step>: <reason>` and rolls back the written `config/config.yaml`.
- Empty or over-72-byte admin password: `init failed at writeConfig: admin password must be 1-72 bytes`; password fragments in errors are masked as `***`.
- Unreachable database: `init failed at migrate: database: connect postgres 127.0.0.1:5432: ...`.
- Already initialized or unable to confirm: `System already initialized (or cannot confirm), refusing duplicate initialization; use reinit for factory reset`.
- Missing `--config`: `init requires --config <file>`.

Action:

1. `writeConfig`: fix permissions or parameters, then retry.
2. `migrate`, `seed`, `createAdmin`, or `writeMark`: stop the service, back up, and inspect migration records, the administrator, and `data/.initialized` before repairing the failed stage.
3. Retry directly only when the database is confirmed empty and uninitialized. With partial structures or data, follow the recovery flow; use `reinit` for a fresh start only after explicitly accepting data loss.
4. Never bypass initialization-state detection.

### Migration failures

- Checksum mismatch: `migration file modified after execution (violates append-only), refusing to start`. Restore the file and put changes in newly numbered SQL.
- Automatic migration disabled: `N pending migrations... app.auto_migrate=false`. Run `nexadmin-server migrate` first.
- Missing migration directory: check the project root and current-engine subdirectory, or set `NEXADMIN_MIGRATIONS_DIR`.
- MySQL / MariaDB: `executed N/M statements, statement N+1 failed, file not recorded, repair manually first`. DDL cannot roll back; repair the whole database first.
- PostgreSQL: `statement N/M failed, file rolled back entirely`. Repair and rerun the whole file.
- Lock timeout: `migrate: migration lock wait timed out (2m0s), another instance may still be migrating`. Check whether another instance is stuck.
- Pending migration reports an existing object: table / index existence does not establish a baseline; compare the whole migration with the schema.

### Manual marking

1. Use `--mark-applied` only after a MySQL / MariaDB DDL file was repaired manually across the whole database.
2. Missing files, existing records, and checksum mismatches are refused.
3. Confirmation is interactive by default; `--yes` skips it. A mark records `source=manual`, operator `system user@host`, and time.
4. `--unmark` deletes only manual marks; the next migration executes the SQL for real, so confirm the database does not need the file.

Note: never edit the version table to clear a checksum mismatch or mark a partially matching file as complete.

## Reference: implementation and boundaries

### Wizard and initialization state

- While uninitialized, business APIs return HTTP 503: `{"code":503,"message":"System not initialized","data":null,"reason":"NOT_INITIALIZED"}`.
- `/healthz`, `/metrics`, `GET /api/v1/system/status` (`{"initialized":false}`), `GET /api/v1/i18n/languages`, and `/api/v1/setup/*` remain available.
- `POST /api/v1/setup/execute` runs `writeConfig` (writes `config/config.yaml`, mode 0600) → `migrate` → `seed` → `createAdmin` → `writeMark` (writes `data/.initialized`).
- Any failure rolls back only the written `config.yaml`; database creation, DDL, seed data, and administrator writes are not automatically rolled back. Only one initialization runs at a time. The one-time token lives only in component memory, is cleared on success, and never enters browser storage.
- `setup.IsInitialized` checks in this order:
  - Existing `data/.initialized` means initialized; missing `config/config.yaml` means uninitialized; no admin checker means initialized.
  - A definitely missing configured database means uninitialized. An unreachable database, wrong password, or other uncertain connection state counts as initialized.
  - With a reachable database, the admin-check result is returned directly. If that check errors, only a reachable database with zero tables is uninitialized; other read failures count as initialized.

### Seed data

- Initialization `Seed` always writes factory menus, dictionaries, parameters, and roles, including `operator`, `auditor`, `editor`, `guest`, and `secadmin`.
- Demo users, departments, posts, notices, messages, logs, demo tenants, and packages are added only when `optional.demoData=true`; the field defaults to `false`. Validate demo-user login separately; do not assume a usable default password.
- Rows follow “insert if absent, never modify if present.” `Seed` runs only during initialization; each startup tops up `StartupSeeder` items such as menus.
- The site name is written to `sys_setting.site.siteName` for the login page, top bar, and PWA manifest. It is also written to `config.yaml` as `app.name`, used as the site name in email-binding verification emails.

### Migration scopes and rules

| Scope | Directory | Notes |
| --- | --- | --- |
| `framework` | `migrations/framework/<engine>/` | Framework migrations, overwritten on upgrade; must exist |
| `business` | `migrations/business/<engine>/` | Business migrations; a missing directory means none |
| `plugin:<id>` | The plugin's migration directory | Only licensed and mounted plugins |

- Engines are `mysql`, `mariadb`, and `postgres`; MariaDB falls back to `mysql` without a dedicated directory. Use actual release files; `nexadmin add module` generates all three engine variants.
- Files run in name order within each scope, and recorded files are skipped. Scope order is framework → business → plugins.
- SQL uses engine lexical rules and removes ordinary comments. Single quotes, double quotes, backticks, and escapes are recognized; PostgreSQL dollar quotes are recognized too.
- `DELIMITER` is a client directive. Stored-procedure / function / trigger / event bodies cannot be split reliably and are rejected. Use ordinary DDL, or disable automatic migration and use the native database client.
- `INSERT` / `UPDATE` / `DELETE` in migrations only WARN; factory data belongs in idempotent module seeds.

### Automatic migration and tenant boundaries

- With `database.isolation.enabled`, automatic tenant-database migration requires `app.auto_migrate && database.isolation.auto_migrate`; the latter defaults to `false`.
- With either automatic switch off, pending tenant migrations are still checked and refuse startup.
- The wizard / `init` explicitly runs platform migrations; tenant parts run or are checked according to `isolation.auto_migrate`. Manual `migrate` is not restricted by automatic switches.
- The platform runs framework and platform-target migrations; tenants run business and tenant-target migrations. Additional sources without explicit targets are refused.
- Each database records and locks separately; this is not an atomic cross-database migration and never moves existing data.

### Checksums and existing-database baselines

Each fingerprint is the content sha256 after normalizing `\r\n` to `\n`, avoiding git autocrlf false positives. First execution writes it to `sys_migration`.

The runner no longer infers a baseline from existing tables or indexes. A file absent from `sys_migration` is pending, even if its target table already exists.

| Source | Trusted evidence | Behavior |
| --- | --- | --- |
| Real execution | Empty `source` and matching full checksum in `sys_migration` | Normally skipped; mismatch is refused |
| `legacy` | Exact plugin-ID + migration-filename match in old `sys_plugin_migration` | Imports only matching plugin files; runs no SQL |
| `manual` | CLI `--mark-applied` after the operator confirms the whole file | Runs no SQL |
| `adopt` | Program API `(*migrate.Runner).AdoptBaseline` | Explicit whole-file adoption; runs no SQL |

`AdoptBaseline(ref, actor, reason, confirm)` requires non-empty `actor` and `reason` plus caller-supplied interactive confirmation. Verify every structure, including later `ALTER` statements and indexes. Actor, reason, UTC time, and full checksum go to the audit log. The API has no CLI entry point, and `--unmark` cannot remove `adopt`.

### Locks and validation boundaries

- Multi-instance startup is serialized by database locks: MySQL / MariaDB `GET_LOCK`, PostgreSQL `pg_try_advisory_lock`; the version table is re-read after locking.
- Maximum lock wait is 2 minutes. The MySQL lock is `nexadmin_migrate_<dbname>` and releases when the session ends.
- While uninitialized, all `migrate` variants only print “nothing to migrate,” which is not acceptance evidence.
- The full real-database flow for table creation, seeding, and super-admin creation has not been verified live and requires target-engine acceptance.
- Back up existing databases before upgrading and review each file with `--status` / `--dry-run`. Adopt only a whole-file match; repair partial differences or append a migration.
