---
title: Backup, Restore & Factory Reset
summary: Choose the right backup or restore task, protect live data, and understand destructive factory-reset scope.
---

# Backup, Restore & Factory Reset

After reading this guide, you can distinguish routine backups, single-platform restore, platform-and-tenant bundle restore, and factory reset, then complete each safely.

Database backups contain only the database, not keys, configuration, licenses, or uploads. See [Initialization & Migrations](initialization-and-migrations.md) and the [Deployment Command Reference](deployment-command-reference.md).

## Shortest path

1. Routine copy: use “System → Data Backup,” or export a bundle with `backup --output`.
2. One platform database: stop the service, validate `.sha256`, and run `restore`.
3. Platform and tenant databases: stop the service, run `restore-bundle --dry-run`, then run `--yes`.
4. Start over: confirm deletion scope, rehearse `reinit --dry-run` in isolation, then run `reinit`.

Note: every restore and `reinit` can overwrite or destroy data. Rehearse in an isolated environment and confirm the backup is recoverable before touching live data.

## Choose the task

| Task | Method | Scope |
| --- | --- | --- |
| Routine backup | Page backup or `backup --output` | Database copy only; excludes keys, configuration, licenses, and uploads |
| Restore one platform database | `restore <file>` | Platform database only; tables in the backup are dropped and recreated |
| Restore a bundle | `restore-bundle --dir <directory>` | Platform and all configured tenants by default; one tenant can be selected |
| Factory reset | `reinit` | Drops all database tables, clears shared cache and local uploads, and deletes initialization state |

## Back up

### Confirm backup scope

Back up the following separately and keep them aligned with the corresponding database backup:

| Path | Content | Loss or change limitation |
| --- | --- | --- |
| `data/secret.key` or `NEXADMIN_SECRET_KEY` | Static-encryption master key | Encrypted third-party keys, SMTP passwords, and other values cannot be recovered |
| `data/jwt.secret` or `auth.jwt_secret` | JWT signing key | Regeneration forces every user to sign in again |
| `data/sso-keys/` | SSO (OIDC Provider) signing keys | Published JWKS comes from here; behavior after loss is unverified |
| `data/uploads/` | Locally stored uploads | With `storage.driver=s3`, back up / version-protect object storage separately |
| `data/licenses/` | Plugin licenses and node-local `disabled.json` | Unioned with `disabled_plugins`, config wins; not synchronized across nodes |
| `config/config.yaml` | Site configuration, including the database password | Mode should be 0600; never commit it |

SQL bundles exclude the same items. `.sha256` validates integrity but does not replace access control or off-site storage.

### Create a page backup

1. As super admin, open “System → Data Backup”; permissions are `backup:list` / `backup:edit` / `backup:download`.
2. Confirm PATH contains `mysqldump` or `mariadb-dump` for MySQL / MariaDB, or `pg_dump` for PostgreSQL.
3. Start an immediate backup; it runs asynchronously, so poll the result list.
4. Download or copy the `.sql.gz` and matching `.sha256`, and separately back up the files listed above.

Done when the list reports success, both backup and checksum files exist, and media access is restricted.

### Create a bundle

1. Confirm the parent exists, the output directory does not, and the path contains no `..` or symlinks.
2. Run:

   ```sh
   nexadmin-server backup --output /absolute/existing-parent/new-bundle
   ```

3. Check `manifest.json`, each database's `.sql.gz`, and `.sha256`.
4. Store the bundle together with keys, configuration, licenses, and uploads.

Note: bundles are sequential independent dumps, not an atomic cross-database snapshot. Pause relevant writes when a consistent point in time is required. A partial directory left by failure is not a complete backup.

## Restore one platform database

There is no web restore entry; use the CLI only.

Note: restore overwrites live data. Stop the service and external writers, then validate the backup. Blind restore without `.sha256` is refused.

1. Stop the service:

   ```sh
   nexadmin-server stop
   ```

2. Preflight the backup:

   ```sh
   nexadmin-server restore backup/nexadmin-mysql-v0.1.0-20261020-120000.sql.gz --dry-run
   ```

3. Restore:

   ```sh
   nexadmin-server restore backup/nexadmin-mysql-v0.1.0-20261020-120000.sql.gz
   ```

4. Type the database name in production; automation can use `--yes`.
5. After successful import, validate the data, then run `nexadmin-server start`.

Done when restore succeeds, key business data is queryable, and the administrator can sign in.

In isolation mode, `restore` (including `--dry-run`) requires explicit `--platform-only` and touches only the platform database. Use bundle commands for the full configured database set.

## Restore a platform-and-tenant bundle

Note: even `--dry-run` requires the service stopped with no PID file. Partial restore is not rolled back automatically; after failure the service stays stopped for manual recovery and acceptance.

1. Obtain a complete bundle and stop the service:

   ```sh
   nexadmin-server stop
   ```

2. Validate the complete bundle:

   ```sh
   nexadmin-server restore-bundle --dir /absolute/existing-parent/new-bundle --dry-run
   ```

3. For one tenant, replace `123` with a configured canonical tenant ID and preflight again:

   ```sh
   nexadmin-server restore-bundle --dir /absolute/existing-parent/new-bundle --tenant 123 --dry-run
   ```

4. Confirm and execute:

   ```sh
   nexadmin-server restore-bundle --dir /absolute/existing-parent/new-bundle --tenant 123 --yes
   ```

5. The default restores everything; `--tenant <ID>` imports only that tenant and does not accept `platform`.
6. Check reported targets and the pre-restore backup directory, complete acceptance, then start the service.

Done when all selected targets restore successfully, bundle validation passes, the pre-restore backup is retained, and business acceptance passes.

## Factory reset (reinit)

**Destructive: this drops every database table, clears shared cache and local uploads, and deletes initialization state. Rehearse only in isolation and confirm the backup is recoverable first.**

1. Preview the deletion scope:

   ```sh
   nexadmin-server reinit --dry-run
   ```

2. Review the database, `nex:*` cache keys, and `data/uploads` files in the manifest.
3. Execute:

   ```sh
   nexadmin-server reinit
   ```

4. Confirmation defaults to N; only `y` executes. Production also requires the database name.
5. After automatic stop, cleanup, and restart, initialize again through the wizard.

Done when the service returns to the uninitialized wizard and platform tables are empty; tenant databases remain untouched when `--platform-only` is used.

Isolation mode requires `reinit --platform-only`, including previews. It resets only the platform database but still cleans shared cache, uploads, and initialization state; it does not reset tenant business databases.

## Reference: implementation and boundaries

### Backup tools and files

- Restore also requires `mysql` / `mariadb` or `psql`. The repository Dockerfile includes both client sets; bare-metal / systemd hosts install them, and custom images need separate checks.
- Alpine 3.20 uses `postgresql16-client`, not an unversioned `postgresql-client`.
- Page backup names are `nexadmin-<engine>-v<framework version>-<yyyymmdd-hhmmss>.sql.gz` with a `.sha256` sidecar. Directory mode is 0700 and file mode 0600; files move from `.tmp` only after completion.
- Database passwords reach subprocesses through `MYSQL_PWD` / `PGPASSWORD`, never command lines, logs, or error text.
- Missing tools report `mysqldump / mariadb-dump not found on this machine; install the database client and add it to PATH`; PostgreSQL reports `pg_dump`.
- `backup.dir` selects the directory. `backup.keep_days` (30), `backup.keep_count` (10), and `backup.schedule` (`HH:MM`, per `app.timezone`) are initial values only; page settings govern afterward.
- Containers default to `NEXADMIN_BACKUP_DIR=/app/data/backup`. Environment variables override `config.yaml`; change the environment variable / Compose setting with the directory.
- Multi-instance deployments allow one backup at a time, and an unexpired `running` record counts as busy. A database claim marker lets only one instance win simultaneous schedules.

### Single-database execution order

1. Only system-produced `.sql.gz` files are accepted. A running service refuses execution except for `--dry-run`.
2. sha256 comes from `<backup>.sha256` or `--sha256 <value>`; with neither, restore refuses. Validation failures leave data untouched.
3. Import tools and dump tools for the pre-restore backup are both required; missing either aborts.
4. The command prints database, engine, host, port, table count, rows, and size. Tables in the backup are dropped and recreated; tables absent from it are retained.
5. `confirm restore? [y/N]` requires `y`; `app.env=production` also requires the database name.
6. It first writes `nexadmin-pre-restore-<engine>-v<version>-<time>.sql.gz`; failure aborts. Import failure reports possible partial state and the pre-restore backup path for rollback with `restore`.

### Bundle boundaries

- `backup --output` exports the platform and all configured tenant databases. `manifest.json` contains targets, sizes, and sha256, not credentials or password environment-variable names.
- Restore requires exactly one of `--dry-run` / `--yes`; there is no implicit interactive mode.
- Single-tenant restore still validates the full bundle and every configured target and needs password environment variables and dump / import clients for all databases.
- Member paths, sizes, sha256, gzip, engine, and configured targets are verified. Bundles cannot remap automatically to different databases.
- `--dry-run` validates local files and tools only: no database connection, database commands, or created files.
- Before actual `--yes` import, `backup.dir` must exist with no symlinks in its path. A `pre-restore-bundle-*` is generated and verified for all configured databases, including single-tenant restore.
- Inputs are re-verified, then selected databases are imported sequentially. SQL objects absent from dumps are not deleted. Failure may leave a partial restore with no automatic rollback.

### reinit flow and deletion scope

- `config/config.yaml` must exist, otherwise: `no config/config.yaml — never initialized, no factory reset needed`.
- A read-only manifest is generated first. Only services started by `start` can auto-stop; any unreadable item aborts.
- By default, `mysqldump` / `pg_dump` writes `nexadmin-reinit-<engine>-v<framework version>-<yyyymmdd-hhmmss>.sql.gz` to `backup.dir`, with `.sha256`, directory 0700, and files 0600.
- Missing tools are marked “not backed up,” leaving the decision to the operator. `--dry-run` lists only: no backup or execution.
- Execution order: stop service → drop all tables → clear cache `nex:*` → delete `data/uploads` → delete `data/.initialized` → auto-start. Completed steps are not rolled back after later failures.
- Untouched: `config/config.yaml`, `internal/`, `migrations/business/`, logs, remote object-storage files, `data/secret.key`, and `data/jwt.secret`.
- Full reinit and real dump / import still require isolated-environment acceptance; backup-format unit tests do not prove recoverability.
